import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, parseBody, loadQueue, waitingTickets, ticketKey, callNextItems, metric, broadcast } from "./shared.mjs";
import { notifyFront } from "./push.mjs";

// The person being helped says they're finished; the line moves on as if the owner pressed Next
export const handler = async (event) => {
  const { id } = event.pathParameters;
  const ticket = parseBody(event)?.ticket;
  if (!Number.isInteger(ticket) || ticket < 1) {
    return json(400, { error: "ticket (a positive integer) is required" });
  }

  const { meta, tickets } = await loadQueue(id);
  if (!meta) return json(404, { error: "Queue not found" });
  if (meta.status === "ended") return json(409, { error: "This line has ended" });
  if (meta.nowServing !== ticket) return json(409, { error: "It isn't your turn right now" });
  const [next] = waitingTickets(meta, tickets);

  try {
    await ddb.send(new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: TABLE,
            Key: { PK: `QUEUE#${id}`, SK: ticketKey(ticket) },
            UpdateExpression: "SET #status = :done, doneAt = :now",
            // Only whoever holds this ticket's entryToken, and only once
            ConditionExpression: "entryToken = :token AND #status = :served",
            ExpressionAttributeNames: { "#status": "status" },
            ExpressionAttributeValues: {
              ":done": "done",
              ":served": "served",
              ":now": new Date().toISOString(),
              ":token": event.headers?.["x-entry-token"] ?? "",
            },
          },
        },
        // Someone waiting: call them up in the same transaction (which also checks the line is still on
        // this ticket). Nobody waiting: just make that check, so a finished turn can't be marked done.
        ...(next ? callNextItems(id, ticket, next) : [{
          ConditionCheck: {
            TableName: TABLE,
            Key: { PK: `QUEUE#${id}`, SK: "META" },
            ConditionExpression: "nowServing = :me",
            ExpressionAttributeValues: { ":me": ticket },
          },
        }]),
      ],
    }));
  } catch (err) {
    if (err.name !== "TransactionCanceledException") throw err;
    // Reasons come back in TransactItems order; [0] is the caller's own ticket
    return err.CancellationReasons?.[0]?.Code === "ConditionalCheckFailed"
      ? json(403, { error: "Not your ticket, or your turn already ended" })
      : json(409, { error: "The line just changed. Try again." });
  }

  metric("SelfDone");
  if (next) {
    metric("Served");
    metric("WaitSeconds", Math.round((Date.now() - Date.parse(next.joinedAt)) / 1000), "Seconds");
  }
  await Promise.all([broadcast(id), notifyFront(id)]);  // open pages, and closed ones by push
  return json(200, { ticket, status: "done", nowServing: next?.ticket ?? ticket });
};
