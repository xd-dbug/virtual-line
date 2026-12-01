// Owner page: index.html creates a line; index.html?q={queueId} manages it
const queueId = new URLSearchParams(location.search).get("q");
const tokenKey = (id) => `virtual-line:owner:${id}`;
const ownerToken = queueId && localStorage.getItem(tokenKey(queueId));
const $ = (id) => document.getElementById(id);
let current = null;  // last state shown; Next sends its nowServing as `from`
let busy = false;    // a Next request is in flight

const formatWait = (s) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);

function render(queue) {
  current = queue;
  $("title").textContent = queue.name;
  $("status").textContent = { open: "Open", closed: "Closed to new joins", ended: "Ended" }[queue.status];
  $("serving").textContent = !queue.nowServing ? "Nobody yet" :
    `#${queue.nowServing} ${queue.servingName ?? ""}${queue.servingDone ? " (finished)" : ""}`;
  $("avg-wait").textContent = queue.avgWaitSeconds == null ? "No one served yet" : formatWait(queue.avgWaitSeconds);
  $("count").textContent = queue.waiting.length;
  $("waiting").replaceChildren(...queue.waiting.map((w) => {
    const li = document.createElement("li");
    li.textContent = `#${w.ticket} ${w.name}`;
    return li;
  }));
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

if (!queueId) {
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
  $("manage").hidden = false;
  refresh();
  setInterval(refresh, 3000);
  subscribe(queueId, refresh);
}