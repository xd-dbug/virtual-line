import { randomBytes } from "node:crypto";
import { PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, parseBody, ticketKey, metric, broadcast } from "./shared.mjs";

const TICKET_TTL_SECONDS = 24 * 60 * 60;

export const handler = async (event) => {
  const { id } = event.pathParameters;
  const body = parseBody(event);
  if (!body) return json(400, { error: "Body must be JSON" });

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 40) {
    return json(400, { error: "name is required (1-40 characters)" });
  }

  // Atomically take the next number; refused if the line is closed or missing
  let ticket;
  try {
    const { Attributes } = await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `QUEUE#${id}`, SK: "META" },
      UpdateExpression: "ADD nextTicket :one",
      ConditionExpression: "#status = :open",
      ExpressionAttributeNames: { "#status": "status" },  // "status" is a reserved word
      ExpressionAttributeValues: { ":one": 1, ":open": "open" },
      ReturnValues: "UPDATED_NEW",
      ReturnValuesOnConditionCheckFailure: "ALL_OLD",
    }));
    ticket = Attributes.nextTicket;
  } catch (err) {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    return err.Item
      ? json(409, { error: "This line is closed" })
      : json(404, { error: "Queue not found" });
  }

  const entryToken = randomBytes(24).toString("base64url");
  await ddb.send(new PutCommand({
    TableName: TABLE,
    Item: {
      PK: `QUEUE#${id}`,
      SK: ticketKey(ticket),
      ticket,
      name,
      status: "waiting",
      entryToken,
      joinedAt: new Date().toISOString(),
      ttl: Math.floor(Date.now() / 1000) + TICKET_TTL_SECONDS,
    },
  }));

  metric("Joins");
  await broadcast(id);
  return json(201, { ticket, entryToken });
};