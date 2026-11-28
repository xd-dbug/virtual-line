import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json } from "./shared.mjs";

export const handler = async (event) => {
  const { id } = event.pathParameters;

  const { Item } = await ddb.send(new GetCommand({
    TableName: TABLE,
    Key: { PK: `QUEUE#${id}`, SK: "META" },
    ConsistentRead: true,  // never show a stale "now serving"
  }));
  if (!Item) return json(404, { error: "Queue not found" });

  // Allowlist, so ownerToken (or any field added later) can't leak
  return json(200, {
    id,
    name: Item.name,
    status: Item.status,
    closesAt: Item.closesAt,
    nextTicket: Item.nextTicket,
    nowServing: Item.nowServing,
  });
};
