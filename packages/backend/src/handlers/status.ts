import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import { getAutopsyMeta, getAutopsyResult } from '../adapters/dynamodb';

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
  const autopsyId = event.pathParameters?.id;
  if (!autopsyId) return json({ error: 'Missing autopsy id' }, 400);

  const meta = await getAutopsyMeta(autopsyId);
  if (!meta) return json({ error: 'Not found' }, 404);

  const response: Record<string, unknown> = {
    status: meta['status'],
    progress: {
      completed: (meta['completedDeps'] as number) ?? 0,
      total: (meta['totalDeps'] as number) ?? 0,
    },
  };

  if (meta['errorMessage']) response['errorMessage'] = meta['errorMessage'];

  if (meta['status'] === 'DONE') {
    const result = await getAutopsyResult(autopsyId);
    if (result) {
      // Strip DynamoDB housekeeping keys before returning to the client
      const { PK: _pk, SK: _sk, ttl: _ttl, ...clean } = result;
      response['result'] = clean;
    }
  }

  return json(response);
};
