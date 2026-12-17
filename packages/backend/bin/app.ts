#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { RepoAutopsyStack } from '../lib/repo-autopsy-stack';

const app = new cdk.App();
new RepoAutopsyStack(app, 'RepoAutopsyStack', {
  // us-east-1 is required for Bedrock Nova Lite availability
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-1' },
  description: 'Repo Autopsy v1 — DynamoDB, SQS, API Gateway HTTP API, three Lambdas',
});
