import { json, loadQueue, isOwner, waitingTickets } from "./shared.mjs";

export const handler = async (event) => {
  const { id } = event.pathParameters;
  const { meta, tickets } = await loadQueue(id);
  if (!meta) return json(404, { error: "Queue not found" });

  const owner = isOwner(meta, event);
  const waiting = waitingTickets(meta, tickets).map((t) =>
    owner ? { ticket: t.ticket, name: t.name } : { ticket: t.ticket });
  const serving = tickets.find((t) => t.ticket === meta.nowServing);

  // Average time from joining to being called, over everyone served so far
  const served = tickets.filter((t) => t.servedAt);
  const avgWaitSeconds = served.length
    ? Math.round(served.reduce((sum, t) => sum + Date.parse(t.servedAt) - Date.parse(t.joinedAt), 0) / served.length / 1000)
    : null;

  return json(200, {
    id,
    name: meta.name,
    status: meta.status,
    closesAt: meta.closesAt,
    nowServing: meta.nowServing,
    servingDone: serving?.status === "done",  // they pressed "I'm done" and nobody was waiting to call up
    waiting,
    ...(owner && { servingName: serving?.name ?? null, avgWaitSeconds }),
  });
};