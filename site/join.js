// Participant page: join.html?q={queueId} for one line, or join.html?h={hostId} for a host's permanent link,
// which opens whatever line that host has open now
const params = new URLSearchParams(location.search);
const hostId = params.get("h");
let queueId = params.get("q");  // for an h link, set once the host is looked up
let storageKey, mine;           // set by start(); mine is { ticket, entryToken, startAhead } once joined
let hostWatch = null;           // h links: the timer checking for the host's next line
let thanks = "";  // shown after "I'm done" until the page is reloaded
let lastStage = null;  // "waiting" | "next" | "turn" at the last render; alerts fire when it changes
let lastQueue = null;  // the last state shown, so the page can re-render without waiting for a poll
let pushTried = false;  // one try per page load, so a browser the server refuses isn't retried every poll

const $ = (id) => document.getElementById(id);

function show({ form = false, ticket = false, message = "" }) {
  $("join-form").hidden = !form;
  $("ticket-view").hidden = !ticket;
  $("message").textContent = message;
}

const remember = () => localStorage.setItem(storageKey, JSON.stringify(mine));  // survives a refresh

function forget() {
  mine = null;
  localStorage.removeItem(storageKey);
}

// "about 12 min": the people ahead, plus the person at the front (about halfway done, on average), times
// how long each person has been taking. Blank until the line has had a couple of handoffs to go on.
function etaText(ahead, avgServeSeconds) {
  if (avgServeSeconds == null) return "";
  const minutes = Math.round(((ahead + 0.5) * avgServeSeconds) / 60);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `about ${minutes} min`;
  return `about ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

// Restart a one-shot CSS animation (style.css), e.g. the status line nudging up when it changes
function replay(element, className) {
  element.classList.remove(className);
  void element.offsetWidth;  // a reflow in between, or the browser skips the restart
  element.classList.add(className);
}

// Where you are in this line: null (not in it), "waiting", "next" or "turn"
function stageOf(queue) {
  if (queue.status === "ended") forget();  // the line is over, so nobody is in it any more
  if (!mine) return null;
  if (queue.nowServing === mine.ticket && !queue.servingDone) return "turn";
  const ahead = aheadOf(queue);
  if (ahead === -1) {
    forget();  // served earlier, finished, or left from another tab: no longer in line
    return null;
  }
  return ahead === 0 ? "next" : "waiting";
}

const aheadOf = (queue) => queue.waiting.findIndex((w) => w.ticket === mine.ticket);

// Alert only when the line moves while you're watching, not on page load
function alertOnChange(stage, queue) {
  if (lastStage && stage !== lastStage) {
    if (stage === "turn") alerts.yourTurn(queue.name, mine.ticket);
    if (stage === "next") alerts.youreNext(queue.name);
  }
  if (stage !== "turn") alerts.calm();
  lastStage = stage;
}

// Closing only stops new joins, so people already in line are told they still get served
const closedNote = (queue, myTurn) =>
  queue.status === "open" ? "" :
  myTurn ? "This line is now closed to new people." :
  "This line is now closed to new people. You keep your place.";

// h links: check the host now and every 5 s, and reload into its next line as soon as one opens
function watchHost() {
  if (!hostId || hostWatch) return;
  const check = async () => {
    const { status, data } = await api("GET", `/hosts/${encodeURIComponent(hostId)}`);
    if (status === 200 && data.queueId && data.queueId !== queueId) location.reload();
  };
  check();
  hostWatch = setInterval(check, 5000);
}

// Hand the server this browser's push subscription, once per ticket, so "you're next" and "it's your turn"
// reach you with the page closed or the phone locked. Where push isn't available this does nothing, and the
// page's own alerts still work while it's open.
async function savePush(queue) {
  if (mine.pushOn) return alerts.usePush();
  if (pushTried || !queue.pushKey || !alerts.canPush()) return;
  pushTried = true;
  const ticket = mine;  // the ticket this is for, in case you leave meanwhile
  try {
    const subscription = await alerts.pushSubscription(queue.pushKey);
    const { status } = await api("POST", `/queues/${queueId}/push`, {
      body: { ticket: ticket.ticket, subscription: subscription.toJSON() },
      headers: { "x-entry-token": ticket.entryToken },
    });
    if (status === 200 && mine === ticket) {
      mine.pushOn = true;
      remember();
      alerts.usePush();
    }
  } catch {}  // e.g. the browser's push service is unreachable: the page's own alerts still work
}

function renderNotInLine(queue) {
  alerts.setIcon("");
  game.show(false);
  const count = queue.waiting.length;
  const eta = etaText(count, queue.avgServeSeconds);
  $("line-info").textContent = count === 0 ? "Nobody's waiting. Join now and you're next." :
    `${count} ${count === 1 ? "person" : "people"} waiting${eta ? ` · ${eta} wait` : ""}`;
  show(queue.status === "open"
    ? { form: true, message: thanks }
    : { message: thanks || (queue.status !== "ended" ? "This line is closed." :
        hostId ? "This line has ended. This page will open the next one by itself." : "This line has ended.") });
  if (queue.status === "ended") watchHost();
}

function renderTicket(queue, stage) {
  const myTurn = stage === "turn";
  const ahead = aheadOf(queue);
  if (!myTurn && (mine.startAhead == null || ahead > mine.startAhead)) {  // first look since joining: the track's start
    mine.startAhead = ahead;
    remember();
  }
  $("my-ticket").textContent = `#${mine.ticket}`;
  $("now-serving").textContent = queue.nowServing ? `#${queue.nowServing}` : "nobody yet";
  const status =
    myTurn ? "It's your turn!" :
    stage === "next" ? "You're next!" :
    `${ahead} ahead of you`;
  if ($("status").textContent !== status) {
    $("status").textContent = status;
    replay($("status"), "bump");  // the line moved: a small nudge so the change catches your eye
  }
  const eta = myTurn ? "" : etaText(ahead, queue.avgServeSeconds);
  $("eta").textContent = eta && `${eta[0].toUpperCase()}${eta.slice(1)} to go`;
  $("track").hidden = myTurn;          // you're at the front: nothing left to show
  $("serving-line").hidden = myTurn;   // ...and "now serving" is you
  $("leave").hidden = myTurn;   // waiting: you can leave
  $("done").hidden = !myTurn;   // being helped: you can finish
  $("alerts").hidden = myTurn || alerts.ready();  // e.g. after a reload, sound needs a fresh tap
  $("ticket-view").classList.toggle("turn", myTurn);  // style.css makes this state stand out
  game.show(!myTurn);  // something to do while waiting; gone the moment it's your turn
  alerts.setIcon(myTurn ? "!" : ahead + 1 > 99 ? "99+" : String(ahead + 1));  // your place in line
  show({ ticket: true, message: closedNote(queue, myTurn) });
  if (!myTurn) {  // after show(), so the track has a width to lay out in
    savePush(queue);
    track.render({
      ahead: queue.waiting.slice(0, ahead).map((w) => w.ticket),
      nowServing: queue.nowServing,
      serving: queue.nowServing > 0 && !queue.servingDone,
      startAhead: mine.startAhead,
    });
  }
}

function render(queue) {
  lastQueue = queue;
  $("queue-name").textContent = queue.name;
  const stage = stageOf(queue);
  document.title = stage === "turn" ? "It's your turn! · Join the line" : "Join the line";  // visible from another tab
  alertOnChange(stage, queue);
  if (stage) renderTicket(queue, stage);
  else renderNotInLine(queue);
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
  remember();
  $("ticket-view").classList.add("print");  // the ticket feeds out like a paper one, this once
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

// Sound just unlocked (say, by starting the game) or notifications decided: update the buttons now.
// Waiting for the next poll would shift the game panel up mid-game when "Turn on" disappears.
alerts.whenReadyChanges(() => lastQueue && render(lastQueue));

$("ticket-view").addEventListener("animationend", (event) => {
  if (event.target === event.currentTarget) event.currentTarget.classList.remove("print");  // not on every re-show
});

// iPhone and iPad only allow push for pages added to the Home Screen. navigator.standalone exists only
// there, and it's false in a Safari tab, so that's when to suggest it.
$("ios-note").hidden = navigator.standalone !== false;

async function start() {
  if (hostId) {
    const { status, data } = await api("GET", `/hosts/${encodeURIComponent(hostId)}`);
    if (status === 404) return show({ message: "This link doesn't exist. Check the link or QR code." });
    if (status !== 200) return setTimeout(start, 3000);
    if (!data.queueId) {  // nothing open on this link right now
      $("queue-name").textContent = data.name ?? "Virtual Line";
      show({ message: `${data.name ? `${data.name} isn't` : "No line is"} open right now. This page will update by itself when it opens.` });
      return watchHost();
    }
    queueId = data.queueId;
  }
  storageKey = `virtual-line:${queueId}`;
  mine = JSON.parse(localStorage.getItem(storageKey) || "null");
  refresh();
  setInterval(refresh, 3000);
  subscribe(queueId, refresh, (live) => { $("live").hidden = !live; });  // "Live": pushes are arriving
}

start();