import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, json, loadHost, isHost } from "./shared.mjs";

// What a host's permanent link points at. Everyone gets the line open on it now (if any), plus the
// latest line's name and status, for "CS Office Hours isn't open right now". With the host token you also
// get that line's owner token, so a device you opened your private host link on can manage the line.
export const handler = async (event) => {
  const { id } = event.pathParameters;
  const host = await loadHost(id);
  if (!host) return json(404, { error: "Link not found" });

  const line = host.queueId && (await ddb.send(new GetCommand({
    TableName: TABLE,
    Key: { PK: `QUEUE#${host.queueId}`, SK: "META" },
    ConsistentRead: true,
  }))).Item;
  const live = Boolean(line) && line.status !== "ended";  // ended (by the owner or after 8 h): nothing to join

  return json(200, {
    id,
    queueId: live ? host.queueId : null,
    name: line?.name ?? null,
    status: line?.status ?? null,
    ...(isHost(host, event) && { ownerToken: live ? line.ownerToken : null }),
  });
};
