import { json, loadQueue, isOwner, waitingTickets, vapidKeys } from "./shared.mjs";

export const handler = async (event) => {
  const { id } = event.pathParameters;
  const { meta, tickets } = await loadQueue(id);
  if (!meta) return json(404, { error: "Queue not found" });

  const owner = isOwner(meta, event);
  const waiting = waitingTickets(meta, tickets).map((t) =>
    owner ? { ticket: t.ticket, name: t.name, joinedAt: t.joinedAt } : { ticket: t.ticket });
  const serving = tickets.find((t) => t.ticket === meta.nowServing);

  // Average time from joining to being called, over everyone served so far
  const served = tickets.filter((t) => t.servedAt);
  const avgWaitSeconds = served.length
    ? Math.round(served.reduce((sum, t) => sum + Date.parse(t.servedAt) - Date.parse(t.joinedAt), 0) / served.length / 1000)
    : null;

  // How long each person takes at the front, averaged over the last 5 handoffs; participants turn it
  // into "about 12 min to go". A gap starts once the next person could have been called (the one
  // before was called and they had joined), so time with nobody waiting doesn't count.
  const calls = [...served].sort((a, b) => a.servedAt.localeCompare(b.servedAt));
  const gaps = calls.slice(1).map((t, i) =>
    Date.parse(t.servedAt) - Math.max(Date.parse(calls[i].servedAt), Date.parse(t.joinedAt))).slice(-5);
  const avgServeSeconds = gaps.length ? Math.round(gaps.reduce((sum, g) => sum + g, 0) / gaps.length / 1000) : null;

  // The public half of our push key: a browser needs it to subscribe (it's public by design). Null if it
  // can't be had, so the page just skips push instead of failing.
  const pushKey = await vapidKeys().then((k) => k.publicKey, (err) => (console.error("no push key", err.message), null));

  return json(200, {
    id,
    name: meta.name,
    status: meta.status,
    closesAt: meta.closesAt,
    nowServing: meta.nowServing,
    servingDone: serving?.status === "done",  // they pressed "I'm done" and nobody was waiting to call up
    waiting,
    avgServeSeconds,  // no names or tokens in it, so everyone gets it
    pushKey,
    // hostId: the line is on the owner's permanent link, so the owner page shows that link's QR code
    ...(owner && { servingName: serving?.name ?? null, avgWaitSeconds, hostId: meta.hostId ?? null }),
  });
};