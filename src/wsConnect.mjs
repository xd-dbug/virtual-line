import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "./shared.mjs";

const CONN_TTL_SECONDS = 2 * 60 * 60;

// $connect: wss://…?queueId=abc12345 — remember this connection under the queue
export const handler = async (event) => {
  const queueId = event.queryStringParameters?.queueId ?? "";
  if (!/^[0-9a-f]{8}$/.test(queueId)) return { statusCode: 400 };  // refuse the socket

  const { connectionId } = event.requestContext;
  const ttl = Math.floor(Date.now() / 1000) + CONN_TTL_SECONDS;
  await Promise.all([
    // Lives in the queue's partition, so broadcast() finds it with one Query
    ddb.send(new PutCommand({ TableName: TABLE, Item: { PK: `QUEUE#${queueId}`, SK: `CONN#${connectionId}`, ttl } })),
    // Reverse lookup: $disconnect only knows the connectionId, not the queue
    ddb.send(new PutCommand({ TableName: TABLE, Item: { PK: `CONN#${connectionId}`, SK: "META", queueId, ttl } })),
  ]);
  return { statusCode: 200 };
};
