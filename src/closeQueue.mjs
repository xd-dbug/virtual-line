import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, loadQueue, isOwner, broadcast } from "./shared.mjs";

export const handler = async (event) => {
  const { id } = event.pathParameters;
  const { meta } = await loadQueue(id);
  if (!meta) return json(404, { error: "Queue not found" });
  if (!isOwner(meta, event)) return json(403, { error: "Only the owner can close the line" });

  await ddb.send(new UpdateCommand({
    TableName: TABLE,
    Key: { PK: `QUEUE#${id}`, SK: "META" },
    UpdateExpression: "SET #status = :closed",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: { ":closed": "closed" },
  }));

  await broadcast(id);
  return json(200, { status: "closed" });
};