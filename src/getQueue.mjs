import { json, loadQueue, isOwner, waitingTickets } from "./shared.mjs";

export const handler = async (event) => {
  const { id } = event.pathParameters;
  const { meta, tickets } = await loadQueue(id);
  if (!meta) return json(404, { error: "Queue not found" });

  const owner = isOwner(meta, event);
  const waiting = waitingTickets(meta, tickets).map((t) =>
    owner ? { ticket: t.ticket, name: t.name } : { ticket: t.ticket });
  const serving = tickets.find((t) => t.ticket === meta.nowServing);

  return json(200, {
    id,
    name: meta.name,
    status: meta.status,
    closesAt: meta.closesAt,
    nowServing: meta.nowServing,
    waiting,
    ...(owner && { servingName: serving?.name ?? null }),
  });
};