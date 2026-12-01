import { randomBytes } from "node:crypto";
import { PutCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, parseBody, metric, loadHost, isHost, broadcast } from "./shared.mjs";

const OPEN_HOURS = 8;

export const handler = async (event) => {
  const body = parseBody(event);
  if (!body) return json(400, { error: "Body must be JSON" });

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 60) {
    return json(400, { error: "name is required (1-60 characters)" });
  }
  const { hostId } = body;  // optional: open the line on this host's permanent link
  if (hostId !== undefined && typeof hostId !== "string") return json(400, { error: "hostId must be a string" });

  const id = randomBytes(4).toString("hex");                 // 8 chars: short URL, small QR
  const ownerToken = randomBytes(24).toString("base64url");  // 192 bits: the only secret
  const closesAt = new Date(Date.now() + OPEN_HOURS * 3_600_000).toISOString();
  const meta = {
    PK: `QUEUE#${id}`,
    SK: "META",
    name,
    ownerToken,
    status: "open",
    closesAt,
    nextTicket: 0,   // last ticket number handed out
    nowServing: 0,   // ticket currently being served (0 = nobody yet)
  };
  const createLine = {
    TableName: TABLE,
    Item: meta,
    ConditionExpression: "attribute_not_exists(PK)",  // never overwrite an existing queue
  };

  if (hostId === undefined) {  // a one-off line with its own QR code
    await ddb.send(new PutCommand(createLine));
    metric("QueuesCreated");
    return json(201, { id, ownerToken, name, closesAt });
  }

  const host = await loadHost(hostId);
  if (!host || !isHost(host, event)) return json(403, { error: "This device can't open lines on that link" });
  meta.hostId = hostId;

  // One line per link: in one transaction, create the line, point the link at it, and end the line it
  // pointed at before (a no-op if that one already ended). The link must still point where we read it,
  // so two devices opening lines at the same moment can't both win.
  const previous = host.queueId;
  const now = new Date().toISOString();
  try {
    await ddb.send(new TransactWriteCommand({
      TransactItems: [
        { Put: createLine },
        {
          Update: {
            TableName: TABLE,
            Key: { PK: `HOST#${hostId}`, SK: "META" },
            UpdateExpression: "SET queueId = :id",
            ConditionExpression: previous ? "queueId = :previous" : "attribute_not_exists(queueId)",
            ExpressionAttributeValues: { ":id": id, ...(previous && { ":previous": previous }) },
          },
        },
        ...(previous ? [{
          Update: {
            TableName: TABLE,
            Key: { PK: `QUEUE#${previous}`, SK: "META" },
            UpdateExpression: "SET #status = :ended, endedAt = if_not_exists(endedAt, :now)",
            ExpressionAttributeNames: { "#status": "status" },
            ExpressionAttributeValues: { ":ended": "ended", ":now": now },
          },
        }] : []),
      ],
    }));
  } catch (err) {
    if (err.name !== "TransactionCanceledException") throw err;
    return json(409, { error: "Your link just changed on another device. Please try again." });
  }

  metric("QueuesCreated");
  if (previous) await broadcast(previous);  // anyone still on the old line sees it end now
  return json(201, { id, ownerToken, name, closesAt, hostId });
};
