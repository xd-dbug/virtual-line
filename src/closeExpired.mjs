import { ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, metric, broadcast } from "./shared.mjs";

// Runs on a schedule: ends every line whose closesAt has passed, so nobody is left in a stale line
export const handler = async () => {
  const now = new Date().toISOString();  // ISO strings in UTC compare correctly as text
  let ended = 0;
  let ExclusiveStartKey;

  do {
    // No index on closesAt, so scan; fine at hackathon scale (one META item per line)
    const page = await ddb.send(new ScanCommand({
      TableName: TABLE,
      // Only META items ever have status "open" or "closed" (tickets are waiting/served/done/left)
      FilterExpression: "#status IN (:open, :closed) AND closesAt < :now",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":open": "open", ":closed": "closed", ":now": now },
      ProjectionExpression: "PK",
      ExclusiveStartKey,
    }));

    for (const { PK } of page.Items) {
      try {
        await ddb.send(new UpdateCommand({
          TableName: TABLE,
          Key: { PK, SK: "META" },
          UpdateExpression: "SET #status = :ended, endedAt = :now",
          ConditionExpression: "#status <> :ended",  // the owner may have ended it meanwhile
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: { ":ended": "ended", ":now": now },
        }));
        ended++;
        await broadcast(PK.slice("QUEUE#".length));  // open pages see it close now, not on their next poll
      } catch (err) {
        if (err.name !== "ConditionalCheckFailedException") throw err;
      }
    }
    ExclusiveStartKey = page.LastEvaluatedKey;  // Scan returns at most 1 MB per page
  } while (ExclusiveStartKey);

  if (ended) metric("QueuesAutoEnded", ended);
  return { ended };
};
