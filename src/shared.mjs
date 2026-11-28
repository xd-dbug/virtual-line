import { timingSafeEqual } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";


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

// Constant-time compare, so response timing can't reveal how much of a guess was right
export const isOwner = (meta, event) => {
  const given = Buffer.from(event.headers?.["x-owner-token"] ?? "");
  const real = Buffer.from(meta.ownerToken);
  return given.length === real.length && timingSafeEqual(given, real);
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
