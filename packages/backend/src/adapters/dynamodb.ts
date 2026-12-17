import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { AutopsyResult, AutopsyStatus } from '@repo-autopsy/core';

// DynamoDBDocumentClient automatically marshals JS objects to/from DynamoDB's
// AttributeValue format, so we can work with plain JS types throughout.
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const TABLE = process.env.TABLE_NAME!;

const ttlSeconds = (fromNowSeconds: number): number =>
  Math.floor(Date.now() / 1000) + fromNowSeconds;

const TTL_24H = () => ttlSeconds(86_400);
const TTL_7D = () => ttlSeconds(604_800);

// ---- Keys -------------------------------------------------------------------

const metaKey = (autopsyId: string) => ({
  PK: `AUTOPSY#${autopsyId}`,
  SK: 'META',
});

const resultKey = (autopsyId: string) => ({
  PK: `AUTOPSY#${autopsyId}`,
  SK: 'RESULT',
});

const cacheKey = (owner: string, repo: string) => ({
  PK: `REPO#${owner}/${repo}`,
  SK: 'LATEST',
});

// ---- Writes -----------------------------------------------------------------

export async function createAutopsyMeta(params: {
  autopsyId: string;
  repoUrl: string;
  owner: string;
  repo: string;
}): Promise<void> {
  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: {
        ...metaKey(params.autopsyId),
        repoUrl: params.repoUrl,
        owner: params.owner,
        repo: params.repo,
        status: 'QUEUED' as AutopsyStatus,
        totalDeps: 0,
        completedDeps: 0,
        createdAt: new Date().toISOString(),
        ttl: TTL_7D(),
      },
    })
  );
}

export async function updateAutopsyStatus(
  autopsyId: string,
  status: AutopsyStatus,
  extras: Record<string, unknown> = {}
): Promise<void> {
  // Build the SET expression dynamically so callers can pass optional counters
  // (e.g. totalDeps, completedDeps) alongside the status in a single write.
  const extraEntries = Object.entries(extras);
  const names: Record<string, string> = { '#s': 'status' };
  const values: Record<string, unknown> = { ':s': status };
  const setParts = ['#s = :s'];

  extraEntries.forEach(([k, v], i) => {
    names[`#e${i}`] = k;
    values[`:e${i}`] = v;
    setParts.push(`#e${i} = :e${i}`);
  });

  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: metaKey(autopsyId),
      UpdateExpression: `SET ${setParts.join(', ')}`,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    })
  );
}

export async function saveAutopsyResult(
  autopsyId: string,
  result: AutopsyResult
): Promise<void> {
  // PutItem is naturally idempotent: re-running the worker writes the same
  // item, satisfying SQS at-least-once delivery.
  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: {
        ...resultKey(autopsyId),
        ...result,
        ttl: TTL_7D(),
      },
    })
  );
}

// ---- Reads ------------------------------------------------------------------

export async function getAutopsyMeta(
  autopsyId: string
): Promise<Record<string, unknown> | undefined> {
  const { Item } = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: metaKey(autopsyId) })
  );
  return Item as Record<string, unknown> | undefined;
}

export async function getAutopsyResult(
  autopsyId: string
): Promise<Record<string, unknown> | undefined> {
  const { Item } = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: resultKey(autopsyId) })
  );
  return Item as Record<string, unknown> | undefined;
}

// ---- Cache ------------------------------------------------------------------

export async function getCachedAutopsyId(
  owner: string,
  repo: string
): Promise<string | undefined> {
  const { Item } = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: cacheKey(owner, repo) })
  );
  return Item?.autopsyId as string | undefined;
}

export async function setCachedAutopsyId(
  owner: string,
  repo: string,
  autopsyId: string
): Promise<void> {
  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: {
        ...cacheKey(owner, repo),
        autopsyId,
        ttl: TTL_24H(),
      },
    })
  );
}
