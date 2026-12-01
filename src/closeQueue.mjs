import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, loadQueue, isOwner, broadcast } from "./shared.mjs";

export const handler = async (event) => {
  const { id } = event.pathParameters;
  const { meta } = await loadQueue(id);
  if (!meta) return json(404, { error: "Queue not found" });
  if (!isOwner(meta, event)) return json(403, { error: "Only the owner can close the line" });

  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `QUEUE#${id}`, SK: "META" },
      UpdateExpression: "SET #status = :closed",
      ConditionExpression: "#status <> :ended",  // closing must never bring an ended line back
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":closed": "closed", ":ended": "ended" },
    }));
  } catch (err) {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    return json(409, { error: "This line has ended" });
  }

  await broadcast(id);
  return json(200, { status: "closed" });
};