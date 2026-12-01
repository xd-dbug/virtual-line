// Owner page: index.html creates a line; index.html?q={queueId} manages it
const queueId = new URLSearchParams(location.search).get("q");
const tokenKey = (id) => `virtual-line:owner:${id}`;
const ownerToken = queueId && localStorage.getItem(tokenKey(queueId));
const $ = (id) => document.getElementById(id);
let current = null;  // last state shown; Next sends its nowServing as `from`
let busy = false;    // a Next request is in flight
const rows = new Map();  // ticket number → its row in the waiting list, so rows are kept, not redrawn

const formatWait = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);
function waitedFor(joinedAt) {
  const minutes = Math.floor((Date.now() - Date.parse(joinedAt)) / 60000);
  return minutes < 1 ? "just now" : `${minutes}m`;
}

// Restart a one-shot CSS animation (style.css), e.g. the serving number nudging up when it changes
function replay(element, className) {
  element.classList.remove(className);
  void element.offsetWidth;  // a reflow in between, or the browser skips the restart
  element.classList.add(className);
}

// One row per person: their ticket, name, and how long they've waited. A new row slides in;
// existing rows are updated in place, so only the newcomers move.
function renderWaiting(waiting) {
  const keep = new Set(waiting.map((w) => w.ticket));
  for (const [ticket, li] of rows) {
    if (!keep.has(ticket)) {
      li.remove();
      rows.delete(ticket);
    }
  }
  const items = waiting.map((w) => {
    let li = rows.get(w.ticket);
    if (!li) {
      li = document.createElement("li");
      li.append(...["ticket-chip", "who", "waited"].map((className) =>
        Object.assign(document.createElement("span"), { className })));
      li.children[0].textContent = `#${w.ticket}`;
      li.children[1].textContent = w.name;
      if (current) li.classList.add("enter");  // not on page load: only people joining while you watch
      li.addEventListener("animationend", () => li.classList.remove("enter"));  // or every re-order replays it
      rows.set(w.ticket, li);
    }
    li.children[2].textContent = waitedFor(w.joinedAt);
    return li;
  });
  $("waiting").replaceChildren(...items);  // moves kept rows into order; doesn't restart their animation
}

function render(queue) {
  const moved = current && current.nowServing !== queue.nowServing;
  renderWaiting(queue.waiting);
  current = queue;
  $("title").textContent = queue.name;
  $("state").textContent = { open: "Open", closed: "Closed to new joins", ended: "Ended" }[queue.status];
  $("state").dataset.status = queue.status;  // style.css colours the marker
  $("empty").hidden = queue.waiting.length > 0;
  $("empty").textContent = queue.status === "open" ? "Nobody's waiting yet. Share the QR code or the link." :
    queue.status === "ended" ? "This line has ended." : "Nobody's waiting.";
  $("serving-number").textContent = queue.nowServing ? `#${queue.nowServing}` : "–";
  $("serving-name").textContent = !queue.nowServing ? "Nobody yet" :
    `${queue.servingName ?? ""}${queue.servingDone ? " · finished" : ""}`;
  if (moved) replay($("serving-number"), "bump");
  const [first] = queue.waiting;
  $("next").textContent = first ? `Next: #${first.ticket} ${first.name}` : "Next";  // who you're about to call
  $("count").textContent = queue.waiting.length;
  $("avg-wait").textContent = queue.avgWaitSeconds == null ? "–" : formatWait(queue.avgWaitSeconds);
  $("per-person").textContent = queue.avgServeSeconds == null ? "–" : formatWait(queue.avgServeSeconds);
  $("next").disabled = busy || queue.waiting.length === 0;
  $("next").hidden = queue.status === "ended";  // an ended line has nobody left to call
  $("close").hidden = queue.status !== "open";
}

async function refresh() {
  const { status, data } = await api("GET", `/queues/${queueId}`, { headers: { "x-owner-token": ownerToken } });
  if (status === 200) render(data);
}

$("create-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("create-form").querySelector("button");
  button.disabled = true;
  const { status, data } = await api("POST", "/queues", { body: { name: $("queue-name").value } });
  if (status !== 201) {
    button.disabled = false;
    $("message").textContent = data.error ?? "Couldn't create the line. Please try again.";
    return;
  }
  localStorage.setItem(tokenKey(data.id), data.ownerToken);
  location.search = `?q=${data.id}`;  // reload into the manage view for this line
});

$("next").addEventListener("click", async () => {
  busy = true;
  $("next").disabled = true;
  const { status, data } = await api("POST", `/queues/${queueId}/next`, {
    body: { from: current.nowServing },
    headers: { "x-owner-token": ownerToken },
  });
  busy = false;
  $("message").textContent = status === 200 ? "" : data.error ?? "Couldn't call the next person.";
  await refresh();
});

$("close").addEventListener("click", async () => {
  if (!confirm("Close the line to new people? Everyone already in line can still be served.")) return;
  await api("POST", `/queues/${queueId}/close`, { headers: { "x-owner-token": ownerToken } });
  refresh();
});

// Starting another line from here ends this one, so nobody is left waiting in a line you've walked away from.
// (Running two at once: open the home page in a new tab instead.)
$("new-line").addEventListener("click", async (event) => {
  if (current?.status === "ended") return;  // nothing to end: just follow the link
  event.preventDefault();
  if (!confirm("Start another line? This ends the current one, and everyone still in it is told it's over.")) return;
  const { status, data } = await api("POST", `/queues/${queueId}/end`, { headers: { "x-owner-token": ownerToken } });
  if (status !== 200) {
    $("message").textContent = data.error ?? "Couldn't end this line. Please try again.";
    return;
  }
  location.href = "./";
});

$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("join-link").href);
    $("copy").textContent = "Copied!";
  } catch {
    $("copy").textContent = "Couldn't copy: select the link above";  // e.g. clipboard blocked on plain http
  }
  setTimeout(() => { $("copy").textContent = "Copy link"; }, 2000);
});

if (!queueId) {
  $("intro").hidden = false;
  $("create-form").hidden = false;
} else if (!ownerToken) {
  $("message").textContent = "This device doesn't have the owner key for this line.";
} else {
  const joinUrl = new URL(`join.html?q=${queueId}`, location.href).href;
  $("join-link").href = joinUrl;
  $("join-link").textContent = joinUrl;
  if (typeof qrcode === "function") {  // CDN unreachable? the text link above still works
    const qr = qrcode(0, "M");  // 0 = smallest QR that fits; M = still scans with ~15% damaged or glared
    qr.addData(joinUrl);
    qr.make();
    $("qr").src = qr.createDataURL(8, 4);  // 8 px per square, 4-square blank border scanners need
  }
  document.body.classList.add("managing");  // style.css widens the page for two columns
  $("manage").hidden = false;
  refresh();
  setInterval(refresh, 3000);
  subscribe(queueId, refresh, (live) => { $("live").hidden = !live; });
}
