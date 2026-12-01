// Owner page. index.html: home (your QR code and the line open on it); index.html?q={queueId}: manage a line.
const queueId = new URLSearchParams(location.search).get("q");
const tokenKey = (id) => `virtual-line:owner:${id}`;
const HOST_KEY = "virtual-line:host";  // { id, token }: this device's permanent link (createHost.mjs)
let ownerToken = queueId && localStorage.getItem(tokenKey(queueId));
let host = JSON.parse(localStorage.getItem(HOST_KEY) || "null");
const $ = (id) => document.getElementById(id);
let current = null;  // last state shown; Next sends its nowServing as `from`
let busy = false;    // a Next request is in flight
let separate = false;  // home: the create form makes a one-off line, because your QR code is in use
const rows = new Map();  // ticket number → its row in the waiting list, so rows are kept, not redrawn

const hostAuth = () => ({ "x-host-token": host.token });
const joinUrl = (query) => new URL(`join.html?${query}`, location.href).href;
// The private host link signs another device in to your QR code. The key rides in the #fragment, which
// browsers never send to a server.
const privateHostLink = () => new URL(`./#host=${host.id}&key=${host.token}`, location.href).href;

function rememberHost(next) {
  host = next;
  localStorage.setItem(HOST_KEY, JSON.stringify(host));
}

// The host's details as this device's key sees them; ownerToken is present only if the key is right
const getHost = (h) => api("GET", `/hosts/${encodeURIComponent(h.id)}`, { headers: { "x-host-token": h.token } });

// Opened from a private host link: wipe the key from the address bar and history, check it works (a link
// cut short in copying must not replace a good one), then sign this device in with it
async function adoptHostFromLink() {
  const link = new URLSearchParams(location.hash.slice(1));
  const incoming = { id: link.get("host"), token: link.get("key") };
  if (!incoming.id || !incoming.token) return;
  history.replaceState(null, "", location.pathname + location.search);
  if (host?.id === incoming.id && host.token === incoming.token) return;
  const { status, data } = await getHost(incoming);
  if (status !== 200 || !("ownerToken" in data)) {
    $("message").textContent = "That host link didn't work. Check that you copied all of it.";
    return;
  }
  if (host && !confirm("This device already has its own QR code. Switch it to the one from this link?")) return;
  rememberHost(incoming);
}

function showQr(img, link, url) {
  link.href = url;
  link.textContent = url;
  if (typeof qrcode !== "function") return;  // CDN unreachable? the text link still works
  const qr = qrcode(0, "M");  // 0 = smallest QR that fits; M = still scans with ~15% damaged or glared
  qr.addData(url);
  qr.make();
  img.src = qr.createDataURL(8, 4);  // 8 px per square, 4-square blank border scanners need
}

// Copy, and say so on the button for 2 s. No clipboard (e.g. plain http): a dialog with the text selected.
async function copy(button, text) {
  button.dataset.label ??= button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied!";
    setTimeout(() => { button.textContent = button.dataset.label; }, 2000);
  } catch {
    prompt("Copy this link:", text);
  }
}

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
  if (!current) {  // first render: a line on your host link shows that link, the same QR code every time
    showQr($("qr"), $("join-link"), queue.hostId ? joinUrl(`h=${queue.hostId}`) : joinUrl(`q=${queueId}`));
    $("qr-note").hidden = !queue.hostId;
  }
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

// Home. First visit: the intro and the form. With a host: the line open on your QR code (if any), the form
// (a line on your QR code, or a separate one while yours is in use), your QR code, and your private link.
async function showHome() {
  if (!host) {
    $("intro").hidden = false;
    $("create-form").hidden = false;
    return;
  }
  const { status, data } = await getHost(host);
  if (status !== 200 && status !== 404) {
    $("message").textContent = "Couldn't load your QR code. Refresh to try again.";
    return;
  }
  if (status === 404 || !("ownerToken" in data)) {  // unknown host, or this device's key doesn't match it
    localStorage.removeItem(HOST_KEY);
    host = null;
    $("message").textContent = "This device's host key didn't work, so your next line gets a new QR code.";
    return showHome();
  }
  separate = Boolean(data.queueId);
  if (separate) {
    localStorage.setItem(tokenKey(data.queueId), data.ownerToken);  // so Manage works on any of your devices
    $("current-name").textContent = data.name;
    $("current-state").textContent = data.status === "open" ? "Open" : "Closed to new joins";
    $("manage-current").onclick = () => { location.search = `?q=${data.queueId}`; };
    $("current").hidden = false;
    $("create-label").textContent = "Need a second line at the same time?";
    $("create-note").textContent = "It gets its own QR code, and the line above keeps running.";
    $("create").textContent = "Create a separate line";
  } else {
    $("create-note").textContent = "It opens on your QR code below.";
    $("create").textContent = "Open line";
  }
  $("create-form").hidden = false;
  showQr($("host-qr"), $("host-join-link"), joinUrl(`h=${host.id}`));
  $("host-link").hidden = false;
  $("host-key").hidden = false;
}

$("create-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("create").disabled = true;
  const fail = (data) => {
    $("create").disabled = false;
    $("message").textContent = data.error ?? "Couldn't create the line. Please try again.";
  };
  if (!host) {  // this device's first line: make its permanent link, and open the line on it
    const { status, data } = await api("POST", "/hosts");
    if (status !== 201) return fail(data);
    rememberHost({ id: data.id, token: data.hostToken });
  }
  const { status, data } = await api("POST", "/queues", separate
    ? { body: { name: $("queue-name").value } }
    : { body: { name: $("queue-name").value, hostId: host.id }, headers: hostAuth() });
  if (status !== 201) return fail(data);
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

$("copy").addEventListener("click", () => copy($("copy"), $("join-link").href));
$("copy-host-join").addEventListener("click", () => copy($("copy-host-join"), $("host-join-link").href));
$("copy-host-key").addEventListener("click", () => copy($("copy-host-key"), privateHostLink()));

async function manage() {
  if (!ownerToken && host) {  // e.g. this line's page opened on another of your devices: ask your host link
    const { status, data } = await getHost(host);
    if (status === 200 && data.queueId === queueId && data.ownerToken) {
      ownerToken = data.ownerToken;
      localStorage.setItem(tokenKey(queueId), ownerToken);
    }
  }
  if (!ownerToken) {
    $("message").textContent = "This device doesn't have the owner key for this line.";
    return;
  }
  document.body.classList.add("managing");  // style.css widens the page for two columns
  $("manage").hidden = false;
  refresh();
  setInterval(refresh, 3000);
  subscribe(queueId, refresh, (live) => { $("live").hidden = !live; });
}

adoptHostFromLink().then(() => (queueId ? manage() : showHome()));
