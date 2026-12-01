// Participant page: join.html?q={queueId}
const queueId = new URLSearchParams(location.search).get("q");
const storageKey = `virtual-line:${queueId}`;
let mine = JSON.parse(localStorage.getItem(storageKey) || "null");  // { ticket, entryToken } once joined
let thanks = "";  // shown after "I'm done" until the page is reloaded
let lastStage = null;  // "waiting" | "next" | "turn" at the last render; alerts fire when it changes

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
  const myTurn = !!mine && queue.nowServing === mine.ticket && !queue.servingDone;
  document.title = myTurn ? "It's your turn! · Join the line" : "Join the line";  // visible from another tab
  if (!mine) {
    lastStage = null;
    alerts.calm();
    alerts.setIcon("");
    return show(queue.status === "open"
      ? { form: true, message: thanks }
      : { message: thanks || "This line is closed." });
  }

  const ahead = queue.waiting.findIndex((w) => w.ticket === mine.ticket);
  if (!myTurn && ahead === -1) {
    forget();  // served earlier, finished, or left from another tab: no longer in line
    return render(queue);
  }

  $("my-ticket").textContent = `#${mine.ticket}`;
  $("now-serving").textContent = queue.nowServing ? `#${queue.nowServing}` : "nobody yet";
  $("status").textContent =
    myTurn ? "It's your turn!" :
    ahead === 0 ? "You're next!" :
    `${ahead} ahead of you`;
  $("leave").hidden = myTurn;   // waiting: you can leave
  $("done").hidden = !myTurn;   // being helped: you can finish
  $("alerts").hidden = myTurn || alerts.ready();  // e.g. after a reload, sound needs a fresh tap

  // Alert only when the line moves while you're watching, not on page load
  const stage = myTurn ? "turn" : ahead === 0 ? "next" : "waiting";
  if (lastStage && stage !== lastStage) {
    if (stage === "turn") alerts.yourTurn(queue.name, mine.ticket);
    if (stage === "next") alerts.youreNext(queue.name);
  }
  if (stage !== "turn") alerts.calm();
  lastStage = stage;
  alerts.setIcon(myTurn ? "!" : ahead + 1 > 99 ? "99+" : String(ahead + 1));  // your place in line
  $("ticket-view").classList.toggle("turn", myTurn);  // style.css makes this state stand out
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
  alerts.unlock();  // this tap is what lets the page play sound and ask to notify later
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

$("alerts").addEventListener("click", () => {
  alerts.test();
  $("alerts").hidden = true;  // the next render shows it again if notifications are still undecided
});

$("done").addEventListener("click", async () => {
  if (!confirm("All done? This calls the next person up.")) return;
  $("done").disabled = true;  // no double-sends
  const { status, data } = await api("POST", `/queues/${queueId}/done`, {
    body: { ticket: mine.ticket },
    headers: { "x-entry-token": mine.entryToken },
  });
  $("done").disabled = false;
  if (status !== 200) {
    $("message").textContent = data.error ?? "Couldn't finish right now. Please try again.";
    return;
  }
  forget();
  thanks = "You're all set. Thanks for waiting!";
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