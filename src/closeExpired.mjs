import { ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, metric, broadcast } from "./shared.mjs";

// Runs on a schedule: closes every open line whose closesAt has passed
export const handler = async () => {
  const now = new Date().toISOString();  // ISO strings in UTC compare correctly as text
  let closed = 0;
  let ExclusiveStartKey;

  do {
    // No index on closesAt, so scan; fine at hackathon scale (one META item per line)
    const page = await ddb.send(new ScanCommand({
      TableName: TABLE,
      // Only META items ever have status "open" (tickets are waiting/served/left)
      FilterExpression: "#status = :open AND closesAt < :now",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":open": "open", ":now": now },
      ProjectionExpression: "PK",
      ExclusiveStartKey,
    }));

    for (const { PK } of page.Items) {
      try {
        await ddb.send(new UpdateCommand({
          TableName: TABLE,
          Key: { PK, SK: "META" },
          UpdateExpression: "SET #status = :closed",
          ConditionExpression: "#status = :open",  // the owner may have closed it meanwhile
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: { ":closed": "closed", ":open": "open" },
        }));
        closed++;
        await broadcast(PK.slice("QUEUE#".length));  // open pages see it close now, not on their next poll
      } catch (err) {
        if (err.name !== "ConditionalCheckFailedException") throw err;
      }
    }
    ExclusiveStartKey = page.LastEvaluatedKey;  // Scan returns at most 1 MB per page
  } while (ExclusiveStartKey);

  if (closed) metric("QueuesAutoClosed", closed);
  return { closed };
};
