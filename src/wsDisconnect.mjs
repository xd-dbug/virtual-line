import { GetCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "./shared.mjs";

// $disconnect: forget the connection (TTL and broadcast's 410 cleanup cover missed disconnects)
export const handler = async (event) => {
  const { connectionId } = event.requestContext;
  const { Item } = await ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `CONN#${connectionId}`, SK: "META" } }));
  if (Item) {
    await Promise.all([
      ddb.send(new DeleteCommand({ TableName: TABLE, Key: { PK: `QUEUE#${Item.queueId}`, SK: `CONN#${connectionId}` } })),
      ddb.send(new DeleteCommand({ TableName: TABLE, Key: { PK: `CONN#${connectionId}`, SK: "META" } })),
    ]);
  }
  return { statusCode: 200 };
};
