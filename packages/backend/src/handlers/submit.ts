import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import { SubmitRequestSchema } from '@repo-autopsy/core';
import {
  createAutopsyMeta,
  getCachedAutopsyId,
  setCachedAutopsyId,
} from '../adapters/dynamodb';

const sqs = new SQSClient({});
const QUEUE_URL = process.env.QUEUE_URL!;

function json(body: unknown, statusCode = 200): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export const handler = async (
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2> => {
  const parsed = SubmitRequestSchema.safeParse(
    JSON.parse(event.body ?? '{}')
  );
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0].message }, 400);
  }

  const { repoUrl } = parsed.data;
  // URL is validated by the schema; splitting is safe
  const [, , , owner, repo] = repoUrl.split('/');

  // Return the cached result if a fresh autopsy exists for this repo.
  // The DynamoDB item TTL is 24 h, so once it expires getCachedAutopsyId
  // returns undefined and we start a new autopsy.
  const cachedId = await getCachedAutopsyId(owner, repo);
  if (cachedId) return json({ autopsyId: cachedId });

  // crypto.randomUUID() is built into Node.js 15+ — no extra dependency needed
  const autopsyId = crypto.randomUUID();

  await createAutopsyMeta({ autopsyId, repoUrl, owner, repo });
  await setCachedAutopsyId(owner, repo, autopsyId);

  await sqs.send(
    new SendMessageCommand({
      QueueUrl: QUEUE_URL,
      MessageBody: JSON.stringify({ autopsyId, owner, repo }),
    })
  );

  return json({ autopsyId }, 202);
};
