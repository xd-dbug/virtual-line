import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, loadQueue, isOwner, metric, broadcast } from "./shared.mjs";

// The line is over: no joins, no Next, and every open participant page says it has ended
export const handler = async (event) => {
  const { id } = event.pathParameters;
  const { meta } = await loadQueue(id);
  if (!meta) return json(404, { error: "Queue not found" });
  if (!isOwner(meta, event)) return json(403, { error: "Only the owner can end the line" });

  await ddb.send(new UpdateCommand({
    TableName: TABLE,
    Key: { PK: `QUEUE#${id}`, SK: "META" },
    UpdateExpression: "SET #status = :ended, endedAt = :now",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: { ":ended": "ended", ":now": new Date().toISOString() },
  }));

  metric("QueuesEnded");
  await broadcast(id);
  return json(200, { status: "ended" });
};
