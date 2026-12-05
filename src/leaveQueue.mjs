import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, parseBody, ticketKey, metric, broadcast } from "./shared.mjs";
import { notifyFront } from "./push.mjs";

export const handler = async (event) => {
  const { id } = event.pathParameters;
  const ticket = parseBody(event)?.ticket;
  if (!Number.isInteger(ticket) || ticket < 1) {
    return json(400, { error: "ticket (a positive integer) is required" });
  }

  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `QUEUE#${id}`, SK: ticketKey(ticket) },
      UpdateExpression: "SET #status = :left",
      // Only whoever holds this ticket's entryToken, and only while still waiting
      ConditionExpression: "entryToken = :token AND #status = :waiting",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":left": "left",
        ":waiting": "waiting",
        ":token": event.headers?.["x-entry-token"] ?? "",
      },
    }));
  } catch (err) {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    return json(403, { error: "Not your ticket, or it is no longer waiting" });
  }

  metric("Leaves");
  await Promise.all([broadcast(id), notifyFront(id)]);  // open pages, and closed ones by push
  return json(200, { ticket, status: "left" });
};