import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaEventSources from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as apigwv2 from '@aws-cdk/aws-apigatewayv2-alpha';
import { HttpLambdaIntegration } from '@aws-cdk/aws-apigatewayv2-integrations-alpha';
import { Construct } from 'constructs';
import * as path from 'path';

export class RepoAutopsyStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // -------------------------------------------------------------------------
    // DynamoDB — single table design
    //
    // PAY_PER_REQUEST: no capacity planning; scales to zero when idle.
    // timeToLiveAttribute: DynamoDB auto-deletes items once the Unix epoch in
    //   the 'ttl' attribute passes. Zero-cost housekeeping for 24-h cache rows.
    // DESTROY: lets us re-deploy freely during dev without manual table cleanup.
    //   Change to RETAIN before going to production.
    // -------------------------------------------------------------------------
    const table = new dynamodb.Table(this, 'AutopsyTable', {
      tableName: 'RepoAutopsyTable',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // -------------------------------------------------------------------------
    // SQS — dead-letter queue first, then the main queue
    //
    // DLQ: holds messages that failed processing 3 times so we can inspect them
    //   without losing work. 14-day retention gives us time to investigate.
    //
    // Main queue visibility timeout must be >= worker Lambda timeout (60 s) so
    //   the message stays hidden while the worker is running. We use 90 s to
    //   give a small buffer.
    //
    // maxReceiveCount: 3 means three failed invocations move the message to the
    //   DLQ. SQS delivers at-least-once, so the worker must be idempotent.
    // -------------------------------------------------------------------------
    const dlq = new sqs.Queue(this, 'AutopsyDLQ', {
      queueName: 'RepoAutopsyDLQ',
      retentionPeriod: cdk.Duration.days(14),
    });

    const autopsyQueue = new sqs.Queue(this, 'AutopsyQueue', {
      queueName: 'RepoAutopsyQueue',
      visibilityTimeout: cdk.Duration.seconds(90),
      deadLetterQueue: { queue: dlq, maxReceiveCount: 3 },
    });

    const handlersDir = path.join(__dirname, '../src/handlers');

    // Shared bundling: exclude AWS SDK v3 packages because they ship with the
    // Lambda Node.js 18+ runtime — no need to bloat the bundle.
    const bundling = { externalModules: ['@aws-sdk/*'] };
    const commonEnv = { TABLE_NAME: table.tableName };

    // -------------------------------------------------------------------------
    // Submit Lambda
    //
    // Validates the GitHub URL, checks the 24-h DynamoDB cache, creates a job
    // META record, writes the cache pointer, and enqueues an SQS message.
    // Returns immediately (202) — the actual work happens in the worker.
    // -------------------------------------------------------------------------
    const submitFn = new NodejsFunction(this, 'SubmitFn', {
      functionName: 'repo-autopsy-submit',
      entry: path.join(handlersDir, 'submit.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      timeout: cdk.Duration.seconds(10),
      bundling,
      environment: {
        ...commonEnv,
        QUEUE_URL: autopsyQueue.queueUrl,
      },
    });
    // grant* uses CDK's IAM grant helpers — least-privilege, no wildcard policies
    table.grantReadWriteData(submitFn);
    autopsyQueue.grantSendMessages(submitFn);

    // -------------------------------------------------------------------------
    // Status Lambda
    //
    // Reads META (and RESULT when status is DONE) and returns a progress
    // snapshot to the frontend. Read-only, so only grantReadData.
    // -------------------------------------------------------------------------
    const statusFn = new NodejsFunction(this, 'StatusFn', {
      functionName: 'repo-autopsy-status',
      entry: path.join(handlersDir, 'status.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      timeout: cdk.Duration.seconds(5),
      bundling,
      environment: commonEnv,
    });
    table.grantReadData(statusFn);

    // -------------------------------------------------------------------------
    // Autopsy Worker Lambda
    //
    // Long-running: fetches repo + deps, scores, generates narrative, persists.
    // reservedConcurrentExecutions caps outbound concurrency to protect npm /
    //   GitHub rate limits and keep Bedrock costs predictable.
    //
    // SqsEventSource wires the queue to this Lambda. batchSize: 1 means each
    //   Lambda invocation processes exactly one autopsy — a slow autopsy never
    //   blocks others from starting, and partial failures don't affect others.
    // -------------------------------------------------------------------------
    const workerFn = new NodejsFunction(this, 'WorkerFn', {
      functionName: 'repo-autopsy-worker',
      entry: path.join(handlersDir, 'autopsy-worker.ts'),
      handler: 'handler',
      runtime: lambda.Runtime.NODEJS_22_X,
      timeout: cdk.Duration.seconds(60),
      reservedConcurrentExecutions: 5,
      bundling,
      environment: commonEnv,
    });
    table.grantReadWriteData(workerFn);

    workerFn.addEventSource(
      new lambdaEventSources.SqsEventSource(autopsyQueue, {
        batchSize: 1,
        // reportBatchItemFailures lets Lambda mark individual records as failed
        // without poisoning the whole batch — important for at-least-once safety.
        reportBatchItemFailures: true,
      })
    );

    // -------------------------------------------------------------------------
    // HTTP API (API Gateway v2)
    //
    // Cheaper and lower-latency than the REST API (v1). No usage plans or API
    // keys needed for v1; we rely on Lambda reserved concurrency as a throttle.
    //
    // CORS is restricted to the Vite dev origin; add the Netlify URL here before
    // deploying to production.
    // -------------------------------------------------------------------------
    const api = new apigwv2.HttpApi(this, 'AutopsyApi', {
      apiName: 'repo-autopsy-api',
      corsPreflight: {
        allowOrigins: ['http://localhost:5173'],
        allowMethods: [apigwv2.CorsHttpMethod.GET, apigwv2.CorsHttpMethod.POST],
        allowHeaders: ['Content-Type'],
        maxAge: cdk.Duration.hours(1),
      },
    });

    api.addRoutes({
      path: '/autopsies',
      methods: [apigwv2.HttpMethod.POST],
      integration: new HttpLambdaIntegration('SubmitIntegration', submitFn),
    });

    api.addRoutes({
      path: '/autopsies/{id}',
      methods: [apigwv2.HttpMethod.GET],
      integration: new HttpLambdaIntegration('StatusIntegration', statusFn),
    });

    // Print the API URL after deploy so we can paste it into VITE_API_URL
    new cdk.CfnOutput(this, 'ApiUrl', {
      value: api.apiEndpoint,
      description: 'Paste this into VITE_API_URL for the frontend',
    });
  }
}
