// Web Push: "you're next" and "it's your turn" reach a participant's phone or laptop even with the page
// closed or the screen locked. The browser gave us a subscription (savePush.mjs); we sign each message with
// our VAPID key (shared.mjs vapidKeys) and post it, encrypted, to that browser's push service (Google,
// Mozilla, Apple or Microsoft), which delivers it to the service worker (site/sw.js).
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, loadQueue, waitingTickets, ticketKey, vapidKeys, metric } from "./shared.mjs";

// Push services require a contact for whoever sends; this project's page is that contact
const SUBJECT = "https://github.com/xd-dbug/virtual-line";

const message = {
  next: (line) => ({ title: "You're next", body: `${line}: get ready, you're at the front of the line.` }),
  turn: (line, ticket) => ({ title: "It's your turn!", body: `${line}: head up now (ticket #${ticket}).` }),
};

// After the line moves (Next, "I'm done", someone leaving): alert the person now being served and the
// person now at the front of the line. Each alert goes out at most once per ticket. Never throws: the
// change that triggered it has already happened, and an open page alerts by itself anyway.
export const notifyFront = async (id) => {
  try {
    const { meta, tickets } = await loadQueue(id);
    if (!meta || meta.status === "ended") return;
    const serving = tickets.find((t) => t.ticket === meta.nowServing && t.status === "served");
    const [first] = waitingTickets(meta, tickets);
    await Promise.all([serving && send(id, meta, serving, "turn"), first && send(id, meta, first, "next")]);
  } catch (err) {
    console.error("notifyFront failed", id, err.name, err.message);
  }
};

async function send(id, meta, ticket, stage) {
  if (!ticket.pushSubscription) return;  // alerts never turned on, or the browser can't do push
  const Key = { PK: `QUEUE#${id}`, SK: ticketKey(ticket.ticket) };
  try {
    // Claim the alert before sending it, so two Lambdas handling overlapping changes can't both send it.
    // "next" only goes to someone never alerted; "turn" also goes to someone who already got "next".
    await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key,
      UpdateExpression: "SET alerted = :stage",
      ConditionExpression: stage === "turn"
        ? "attribute_exists(pushSubscription) AND (attribute_not_exists(alerted) OR alerted = :next)"
        : "attribute_exists(pushSubscription) AND attribute_not_exists(alerted)",
      ExpressionAttributeValues: { ":stage": stage, ...(stage === "turn" && { ":next": "next" }) },
    }));
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") return;  // already alerted
    throw err;
  }

  const { publicKey, privateKey } = await vapidKeys();
  // Loaded on first use, like broadcast()'s SDK: a deploy missing the package can't break Next or Leave
  const { sendNotification } = await import("web-push");
  const payload = JSON.stringify({ ...message[stage](meta.name, ticket.ticket), stage, queueId: id, ticket: ticket.ticket });
  try {
    await sendNotification(ticket.pushSubscription, payload, {
      vapidDetails: { subject: SUBJECT, publicKey, privateKey },
      TTL: 15 * 60,           // a phone that's offline longer than 15 min gets nothing: it would be stale by then
      urgency: "high",        // deliver now, even to a phone saving battery
      topic: "virtual-line",  // a "turn" still waiting for delivery replaces an undelivered "next"
      timeout: 5000,          // don't hold up the Next press for a slow push service
    });
    metric("PushSent");
  } catch (err) {
    if (err.statusCode === 404 || err.statusCode === 410) {
      // The subscription is gone for good (site data cleared, permission revoked): stop using it
      await ddb.send(new UpdateCommand({ TableName: TABLE, Key, UpdateExpression: "REMOVE pushSubscription" }));
    } else {
      console.error("push failed", id, ticket.ticket, err.statusCode ?? err.name, err.body ?? err.message);
    }
    metric("PushFailed");
  }
}
