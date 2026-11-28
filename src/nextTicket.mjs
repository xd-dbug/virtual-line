import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, loadQueue, isOwner, waitingTickets, ticketKey } from "./shared.mjs";

export const handler = async (event) => {
  const { id } = event.pathParameters;
  const { meta, tickets } = await loadQueue(id);
  if (!meta) return json(404, { error: "Queue not found" });
  if (!isOwner(meta, event)) return json(403, { error: "Only the owner can call next" });

  const [next] = waitingTickets(meta, tickets);
  if (!next) return json(409, { error: "Nobody is waiting" });

  try {
    // Both writes happen together or not at all
    await ddb.send(new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: TABLE,
            Key: { PK: `QUEUE#${id}`, SK: "META" },
            UpdateExpression: "SET nowServing = :next",
            ConditionExpression: "nowServing = :current",  // nobody moved the line since we read it
            ExpressionAttributeValues: { ":next": next.ticket, ":current": meta.nowServing },
          },
        },
        {
          Update: {
            TableName: TABLE,
            Key: { PK: `QUEUE#${id}`, SK: ticketKey(next.ticket) },
            UpdateExpression: "SET #status = :served, servedAt = :now",
            ConditionExpression: "#status = :waiting",  // they haven't just left
            ExpressionAttributeNames: { "#status": "status" },
            ExpressionAttributeValues: {
              ":served": "served",
              ":waiting": "waiting",
              ":now": new Date().toISOString(),
            },
          },
        },
      ],
    }));
  } catch (err) {
    if (err.name !== "TransactionCanceledException") throw err;
    return json(409, { error: "The line just changed. Refresh and try again." });
  }

  return json(200, { nowServing: next.ticket, name: next.name });
};