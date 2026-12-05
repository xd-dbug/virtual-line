// Participant alerts: a chime, vibration, a system notification, and a tab icon and title that change.
// Browsers only allow sound and notifications after a tap on the page, so unlock() runs on the
// "Join the line" tap, or on the "Turn on alerts" button after a reload.
const alerts = (() => {
  let audio;       // AudioContext, created on the first tap
  let flashTimer;  // blinks the tab title while the page is in the background
  let onReadyChange = () => {};  // the page re-renders, e.g. to drop its "Turn on" button straight away
  let pushOn = false;  // the server pushes to this browser (sw.js shows it), so notify() leaves it to that

  // Android Chrome only shows notifications through a service worker (sw.js)
  navigator.serviceWorker?.register("sw.js").catch(() => {});

  const canNotify = () => "Notification" in window;

  // Web Push needs a service worker, notification permission, and a browser that has it. iPhone and iPad
  // have it only for pages added to the Home Screen.
  const canPush = () => "serviceWorker" in navigator && "PushManager" in window && canNotify() &&
    Notification.permission === "granted";

  // This browser's push subscription for the server's public key (getQueue's pushKey), made if needed
  async function pushSubscription(serverKey) {
    const key = Uint8Array.from(atob(serverKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const registration = await navigator.serviceWorker.ready;
    const existing = await registration.pushManager.getSubscription();
    const existingKey = existing?.options.applicationServerKey;
    if (existingKey && new Uint8Array(existingKey).every((byte, i) => byte === key[i])) return existing;
    await existing?.unsubscribe();  // made for another key, so the push service would refuse it: start again
    return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  }

  // Sound only (the game's first tap uses this, so playing doesn't pop up a permission prompt)
  function unlockSound() {
    if (!audio) {
      audio = new (window.AudioContext || window.webkitAudioContext)();
      audio.onstatechange = () => onReadyChange();
    }
    audio.resume();
  }

  function unlock() {
    unlockSound();
    if (canNotify() && Notification.permission === "default") Notification.requestPermission().then(() => onReadyChange());
  }

  // Sound is on, and notifications are allowed or already decided (or not supported, e.g. iPhone Safari)
  const ready = () => audio?.state === "running" && !(canNotify() && Notification.permission === "default");

  // Generated tones, so there's no sound file to load. notes: [[frequency in Hz, start in seconds], ...]
  // length: seconds each note rings for (short blips for the game, longer for alerts)
  function chime(notes, volume = 0.3, length = 0.9) {
    if (audio?.state !== "running") return;
    for (const [frequency, at] of notes) {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.value = frequency;
      const start = audio.currentTime + at;
      gain.gain.setValueAtTime(0.0001, start);                         // fade in and out: no clicks
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
      tone.connect(gain).connect(audio.destination);
      tone.start(start);
      tone.stop(start + length);
    }
  }

  // Only when the page is out of sight: if it's on screen, the page already shows it. With push on, the
  // server's push shows it instead, so the same alert doesn't ring twice.
  async function notify(title, body) {
    if (pushOn || !document.hidden || !canNotify() || Notification.permission !== "granted") return;
    const options = { body, tag: "virtual-line", renotify: true, requireInteraction: true, data: { url: location.href } };
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      if (registration?.active) return await registration.showNotification(title, options);
    } catch {}
    try { new Notification(title, options); } catch {}  // throws on Android Chrome; the service worker covers it
  }

  function flashTitle(text) {
    clearInterval(flashTimer);
    const normal = document.title;
    flashTimer = setInterval(() => {
      if (!document.hidden) {
        document.title = normal;
        return calm();
      }
      document.title = document.title === text ? normal : text;
    }, 1000);
  }

  function calm() {
    clearInterval(flashTimer);
    flashTimer = null;
  }

  // Tab icon: your place in line, or "!" on your turn. text is only ever digits, "99+" or "!".
  function setIcon(text) {
    const urgent = text === "!";  // Neumont yellow instead of charcoal, so your turn stands out in a row of tabs
    const small = text.length > 2;
    // Colors match style.css (--yellow, --ink, --charcoal). An SVG icon can't load web fonts, so a system font.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
      <rect width="32" height="32" rx="6" fill="${urgent ? "#ffdd00" : "#434241"}"/>
      <text x="16" y="${small ? 21 : 24}" text-anchor="middle" font-family="Verdana,sans-serif" font-weight="bold"
        font-size="${small ? 13 : 23}" fill="${urgent ? "#1f1f1f" : "#ffffff"}">${text}</text></svg>`;
    let link = document.querySelector("link[rel=icon]");
    if (!link) link = document.head.appendChild(Object.assign(document.createElement("link"), { rel: "icon" }));
    link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }

  return {
    unlock,
    unlockSound,
    tone: chime,  // shared with the waiting game (game.js)
    ready,
    whenReadyChanges(fn) { onReadyChange = fn; },
    calm,
    setIcon,
    canPush,
    pushSubscription,
    usePush() { pushOn = true; },
    // The "Turn on alerts" button: a soft blip so the person knows sound works
    test() {
      unlock();
      setTimeout(() => chime([[660, 0]], 0.15), 50);  // give resume() a moment
      navigator.vibrate?.(50);
    },
    youreNext(lineName) {
      chime([[660, 0]]);
      navigator.vibrate?.(200);
      notify("You're next", `${lineName}: get ready, you're at the front of the line.`);
    },
    yourTurn(lineName, ticket) {
      chime([[523, 0], [659, 0.15], [784, 0.3], [523, 1.1], [659, 1.25], [784, 1.4]]);  // C-E-G, twice
      navigator.vibrate?.([400, 200, 400, 200, 800]);
      notify("It's your turn!", `${lineName}: head up now (ticket #${ticket}).`);
      if (document.hidden) flashTitle("🔔 IT'S YOUR TURN");
    },
  };
})();
