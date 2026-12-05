import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, parseBody, ticketKey } from "./shared.mjs";

// The server will POST to whatever endpoint is saved here, so only the browsers' own push services are
// accepted: Google (Chrome, Android, Opera, Samsung), Mozilla (Firefox), Apple (Safari, iPhone) and
// Microsoft (Edge on Windows). Anything else would let a page make our Lambda call a site of its choosing.
const PUSH_SERVICES = ["googleapis.com", "google.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];
const isPushService = (endpoint) => {
  try {
    const { protocol, hostname } = new URL(endpoint);
    return protocol === "https:" && PUSH_SERVICES.some((d) => hostname === d || hostname.endsWith(`.${d}`));
  } catch {
    return false;  // not a URL at all
  }
};
const byteLength = (value) => typeof value === "string" && /^[A-Za-z0-9_-]+={0,2}$/.test(value)
  ? Buffer.from(value, "base64url").length
  : 0;

// A participant's browser hands over its push subscription, so push.mjs can alert them with the page closed.
// It's stored on their ticket, and only whoever holds the ticket's entryToken can set it, while still waiting.
export const handler = async (event) => {
  const { id } = event.pathParameters;
  const body = parseBody(event);
  const ticket = body?.ticket;
  if (!Number.isInteger(ticket) || ticket < 1) {
    return json(400, { error: "ticket (a positive integer) is required" });
  }
  const { endpoint, keys } = body.subscription ?? {};
  if (typeof endpoint !== "string" || endpoint.length > 1024 || !isPushService(endpoint)) {
    return json(400, { error: "subscription.endpoint must be a browser push service URL" });
  }
  // p256dh: the browser's P-256 public key (65 bytes); auth: a 16-byte secret. Together they encrypt each message.
  if (byteLength(keys?.p256dh) !== 65 || byteLength(keys?.auth) !== 16) {
    return json(400, { error: "subscription.keys must have p256dh (65 bytes) and auth (16 bytes), base64url" });
  }

  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `QUEUE#${id}`, SK: ticketKey(ticket) },
      UpdateExpression: "SET pushSubscription = :subscription",
      ConditionExpression: "entryToken = :token AND #status = :waiting",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: {
        ":subscription": { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },  // only the fields we use
        ":waiting": "waiting",
        ":token": event.headers?.["x-entry-token"] ?? "",
      },
    }));
  } catch (err) {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    return json(403, { error: "Not your ticket, or it is no longer waiting" });
  }
  return json(200, { ticket, push: "on" });
};
