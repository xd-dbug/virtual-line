import { timingSafeEqual } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand, DeleteCommand, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";


// Created once per Lambda container, reused across invocations
export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
export const TABLE = process.env.TABLE_NAME;

export const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// HTTP API base64-encodes bodies it doesn't treat as text
export const parseBody = (event) => {
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body ?? "", "base64").toString()
    : event.body;
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return null;
  }
};

// TICKET#000042: zero-padded so DynamoDB's string sort matches numeric order
export const ticketKey = (n) => `TICKET#${String(n).padStart(6, "0")}`;

// One Query returns the whole queue: META plus every TICKET item
export const loadQueue = async (id) => {
  const { Items = [] } = await ddb.send(new QueryCommand({
    TableName: TABLE,
    KeyConditionExpression: "PK = :pk",
    ExpressionAttributeValues: { ":pk": `QUEUE#${id}` },
    ConsistentRead: true,
  }));
  return {
    meta: Items.find((item) => item.SK === "META"),
    tickets: Items.filter((item) => item.SK.startsWith("TICKET#")),
  };
};

// Still in line: not served or left, and behind whoever is being served
export const waitingTickets = (meta, tickets) =>
  tickets.filter((t) => t.status === "waiting" && t.ticket > meta.nowServing);

// The two writes that call `next` up while the line is on ticket `from`. Both are conditional, and
// they go in one transaction, so a stale or overlapping request (double-click, second tab, someone
// leaving at that moment) changes nothing.
export const callNextItems = (id, from, next) => [
  {
    Update: {
      TableName: TABLE,
      Key: { PK: `QUEUE#${id}`, SK: "META" },
      UpdateExpression: "SET nowServing = :next",
      ConditionExpression: "nowServing = :current",  // nobody moved the line since we read it
      ExpressionAttributeValues: { ":next": next.ticket, ":current": from },
    },
  },
  {
    Update: {
      TableName: TABLE,
      Key: { PK: `QUEUE#${id}`, SK: ticketKey(next.ticket) },
      UpdateExpression: "SET #status = :served, servedAt = :now",
      ConditionExpression: "#status = :waiting",  // they haven't just left
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":served": "served", ":waiting": "waiting", ":now": new Date().toISOString() },
    },
  },
];

// Constant-time compare, so response timing can't reveal how much of a guess was right
const sameToken = (given = "", real) => {
  const a = Buffer.from(given);
  const b = Buffer.from(real);
  return a.length === b.length && timingSafeEqual(a, b);
};
export const isOwner = (meta, event) => sameToken(event.headers?.["x-owner-token"], meta.ownerToken);
export const isHost = (host, event) => sameToken(event.headers?.["x-host-token"], host.hostToken);

// A host is a permanent join link (join.html?h={id}) that points at whichever line its owner has open
export const loadHost = async (id) => (await ddb.send(new GetCommand({
  TableName: TABLE,
  Key: { PK: `HOST#${id}`, SK: "META" },
  ConsistentRead: true,
}))).Item;

// The server's Web Push (VAPID) key pair. Browsers bind each push subscription to the public key; the
// private key signs every push (push.mjs). Made on first use and kept in this table, so a deploy needs no
// secret set up by hand. The table already holds every entry and owner token, so storing the key here
// exposes nothing new. Cached per Lambda container. Rotating it (deleting the item) drops every
// subscription; pages subscribe again with the new key on their next visit.
const VAPID_KEY = { PK: "CONFIG", SK: "VAPID" };
let vapid;
export const vapidKeys = async () => {
  if (vapid) return vapid;
  const { Item } = await ddb.send(new GetCommand({ TableName: TABLE, Key: VAPID_KEY, ConsistentRead: true }));
  if (Item) return (vapid = Item);
  const { generateVAPIDKeys } = await import("web-push");  // only the very first time, ever
  const fresh = { ...VAPID_KEY, ...generateVAPIDKeys(), createdAt: new Date().toISOString() };
  try {
    await ddb.send(new PutCommand({ TableName: TABLE, Item: fresh, ConditionExpression: "attribute_not_exists(PK)" }));
    return (vapid = fresh);
  } catch (err) {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    return vapidKeys();  // another Lambda made one at the same moment: everyone uses theirs
  }
};

// CloudWatch Embedded Metric Format: one JSON log line becomes a custom metric (no API call).
// process.stdout.write, not console.log, so Lambda doesn't prefix the line and break the JSON.
export const metric = (name, value = 1, unit = "Count") =>
  process.stdout.write(JSON.stringify({
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [{ Namespace: "VirtualLine", Dimensions: [["Service"]], Metrics: [{ Name: name, Unit: unit }] }],
    },
    Service: "virtual-line",
    [name]: value,
  }) + "\n");

// Tell every open page on this queue "something changed"; pages re-fetch via GET (names stay owner-only).
// Never throws: a failed push must not fail the join/next that triggered it. Polling covers any gap.
let ws;  // { client, Post }: loaded on first use, so a missing SDK module can't break other handlers
export const broadcast = async (queueId) => {
  if (!process.env.WS_ENDPOINT) return;
  try {
    if (!ws) {
      const sdk = await import("@aws-sdk/client-apigatewaymanagementapi");
      // maxAttempts 1: don't hold up a join retrying a push; polling covers a missed one
      const client = new sdk.ApiGatewayManagementApiClient({ endpoint: process.env.WS_ENDPOINT, maxAttempts: 1 });
      ws = { client, Post: sdk.PostToConnectionCommand };
    }
    const { Items = [] } = await ddb.send(new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :conn)",
      ExpressionAttributeValues: { ":pk": `QUEUE#${queueId}`, ":conn": "CONN#" },
    }));
    const Data = JSON.stringify({ type: "changed" });
    await Promise.all(Items.map(async ({ SK }) => {
      try {
        await ws.client.send(new ws.Post({ ConnectionId: SK.slice("CONN#".length), Data }));
      } catch (err) {
        if (err.$metadata?.httpStatusCode === 410) {
          // 410 Gone: the page closed without a clean $disconnect
          await ddb.send(new DeleteCommand({ TableName: TABLE, Key: { PK: `QUEUE#${queueId}`, SK } }));
        } else {
          console.error("push failed", SK, err.name);  // each push fails alone; the others still finish
        }
      }
    }));
  } catch (err) {
    console.error("broadcast failed", queueId, err.name, err.message);
  }
};
