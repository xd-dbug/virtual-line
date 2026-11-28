import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, parseBody, loadQueue, isOwner, waitingTickets, ticketKey, metric, broadcast } from "./shared.mjs";

export const handler = async (event) => {
    const { id } = event.pathParameters;
    const { meta, tickets } = await loadQueue(id);
    if (!meta) return json(404, { error: "Queue not found" });
    if (!isOwner(meta, event)) return json(403, { error: "Only the owner can call next" });
    // The nowServing the owner's screen showed; a stale second click won't match
    const from = parseBody(event)?.from;
    if (!Number.isInteger(from)) return json(400, { error: "from (the nowServing you see) is required" });
    if (from !== meta.nowServing) return json(409, { error: "The line already moved. Refresh and try again." });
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

    metric("Served");
    await broadcast(id);
    metric("WaitSeconds", Math.round((Date.now() - Date.parse(next.joinedAt)) / 1000), "Seconds");
    return json(200, { nowServing: next.ticket, name: next.name });
};