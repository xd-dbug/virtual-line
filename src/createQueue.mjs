import { randomBytes } from "node:crypto";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, parseBody, metric } from "./shared.mjs";

const OPEN_HOURS = 8;

export const handler = async (event) => {
  const body = parseBody(event);
  if (!body) return json(400, { error: "Body must be JSON" });

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 60) {
    return json(400, { error: "name is required (1-60 characters)" });
  }

  const id = randomBytes(4).toString("hex");                 // 8 chars: short URL, small QR
  const ownerToken = randomBytes(24).toString("base64url");  // 192 bits: the only secret
  const closesAt = new Date(Date.now() + OPEN_HOURS * 3_600_000).toISOString();

  await ddb.send(new PutCommand({
    TableName: TABLE,
    Item: {
      PK: `QUEUE#${id}`,
      SK: "META",
      name,
      ownerToken,
      status: "open",
      closesAt,
      nextTicket: 0,   // last ticket number handed out
      nowServing: 0,   // ticket currently being served (0 = nobody yet)
    },
    ConditionExpression: "attribute_not_exists(PK)",  // never overwrite an existing queue
  }));

  metric("QueuesCreated");
  return json(201, { id, ownerToken, name, closesAt });
};
