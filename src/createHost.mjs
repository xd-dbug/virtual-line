import { randomBytes } from "node:crypto";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, metric } from "./shared.mjs";

// A host is one permanent join link, so an owner can print one QR code and reuse it for every line.
// There's no name or password: the hostToken, kept in the browser and in the private host link, is the proof.
export const handler = async () => {
  const id = randomBytes(4).toString("hex");                // 8 chars, like a line's id: short URL, small QR
  const hostToken = randomBytes(24).toString("base64url");  // 192 bits
  await ddb.send(new PutCommand({
    TableName: TABLE,
    Item: { PK: `HOST#${id}`, SK: "META", hostToken, createdAt: new Date().toISOString() },  // no ttl: permanent
    ConditionExpression: "attribute_not_exists(PK)",  // never overwrite an existing host
  }));
  metric("HostsCreated");
  return json(201, { id, hostToken });
};
