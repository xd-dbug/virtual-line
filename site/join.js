// Participant page: join.html?q={queueId}
const queueId = new URLSearchParams(location.search).get("q");
const storageKey = `virtual-line:${queueId}`;
let mine = JSON.parse(localStorage.getItem(storageKey) || "null");  // { ticket, entryToken } once joined

const $ = (id) => document.getElementById(id);

function show({ form = false, ticket = false, message = "" }) {
  $("join-form").hidden = !form;
  $("ticket-view").hidden = !ticket;
  $("message").textContent = message;
}

function forget() {
  mine = null;
  localStorage.removeItem(storageKey);
}

function render(queue) {
  $("queue-name").textContent = queue.name;
  if (!mine) {
    return show(queue.status === "open" ? { form: true } : { message: "This line is closed." });
  }

  const ahead = queue.waiting.findIndex((w) => w.ticket === mine.ticket);
  if (queue.nowServing !== mine.ticket && ahead === -1) {
    forget();  // served earlier, or left from another tab: no longer in line
    return render(queue);
  }

  $("my-ticket").textContent = `#${mine.ticket}`;
  $("now-serving").textContent = queue.nowServing ? `#${queue.nowServing}` : "nobody yet";
  $("status").textContent =
    queue.nowServing === mine.ticket ? "It's your turn!" :
    ahead === 0 ? "You're next!" :
    `${ahead} ahead of you`;
  const myTurn = queue.nowServing === mine.ticket;
  $("leave").hidden = myTurn;
  $("ticket-view").classList.toggle("turn", myTurn);  // style.css makes this state stand out
  document.title = myTurn ? "It's your turn! · Join the line" : "Join the line";  // visible from another tab
  // Closing only stops new joins, so people already in line are told they still get served
  const closedNote =
    queue.status === "open" ? "" :
    myTurn ? "This line is now closed to new people." :
    "This line is now closed to new people. You keep your place.";
  show({ ticket: true, message: closedNote });
}

async function refresh() {
  const { status, data } = await api("GET", `/queues/${queueId}`);
  if (status === 404) return show({ message: "This line doesn't exist. Check the link or QR code." });
  if (status === 200) render(data);  // anything else: keep the last screen, try again next tick
}

$("join-form").addEventListener("submit", async (event) => {
  event.preventDefault();  // stay on this page instead of a form navigation
  const button = $("join-form").querySelector("button");
  button.disabled = true;  // no double-joins
  const { status, data } = await api("POST", `/queues/${queueId}/join`, { body: { name: $("name").value } });
  button.disabled = false;
  if (status !== 201) {
    $("message").textContent = data.error ?? "Couldn't join right now. Please try again.";
    return;
  }
  mine = data;
  localStorage.setItem(storageKey, JSON.stringify(mine));
  refresh();
});

$("leave").addEventListener("click", async () => {
  if (!confirm("Leave the line? You'll lose your place.")) return;
  await api("POST", `/queues/${queueId}/leave`, {
    body: { ticket: mine.ticket },
    headers: { "x-entry-token": mine.entryToken },
  });
  forget();
  refresh();
});

refresh();
setInterval(refresh, 3000);
subscribe(queueId, refresh);