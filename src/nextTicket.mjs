import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, json, parseBody, loadQueue, isOwner, waitingTickets, callNextItems, metric, broadcast } from "./shared.mjs";
import { notifyFront } from "./push.mjs";

export const handler = async (event) => {
    const { id } = event.pathParameters;
    const { meta, tickets } = await loadQueue(id);
    if (!meta) return json(404, { error: "Queue not found" });
    if (!isOwner(meta, event)) return json(403, { error: "Only the owner can call next" });
    if (meta.status === "ended") return json(409, { error: "This line has ended" });
    // The nowServing the owner's screen showed; a stale second click won't match
    const from = parseBody(event)?.from;
    if (!Number.isInteger(from)) return json(400, { error: "from (the nowServing you see) is required" });
    if (from !== meta.nowServing) return json(409, { error: "The line already moved. Refresh and try again." });
    const [next] = waitingTickets(meta, tickets);
    if (!next) return json(409, { error: "Nobody is waiting" });

    try {
        // Both writes happen together or not at all
        await ddb.send(new TransactWriteCommand({ TransactItems: callNextItems(id, meta.nowServing, next) }));
    } catch (err) {
        if (err.name !== "TransactionCanceledException") throw err;
        return json(409, { error: "The line just changed. Refresh and try again." });
    }

    metric("Served");
    await Promise.all([broadcast(id), notifyFront(id)]);  // open pages, and closed ones by push
    metric("WaitSeconds", Math.round((Date.now() - Date.parse(next.joinedAt)) / 1000), "Seconds");
    return json(200, { nowServing: next.ticket, name: next.name });
};