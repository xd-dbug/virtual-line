// Service worker: shows notifications (Android Chrome only shows them through one, see alerts.js) and
// receives Web Push from the server (src/push.mjs), which arrives here even with the page closed.
// It caches nothing, so the site always loads fresh from the network.

// Take over as soon as a new version is deployed, instead of waiting for every tab of the site to close
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// "You're next" / "It's your turn!" from the server. Every push must show a notification: browsers take
// push away from sites that receive pushes without showing anything.
self.addEventListener("push", (event) => {
  let message = {};
  try { message = event.data?.json() ?? {}; } catch {}
  const turn = message.stage === "turn";
  event.waitUntil(self.registration.showNotification(message.title ?? "Virtual Line", {
    body: message.body,
    icon: "icon-192.png",
    tag: "virtual-line",  // same tag as the page's own notifications (alerts.js): one replaces the other
    renotify: true,
    requireInteraction: turn,  // your turn stays on screen until you act on it
    vibrate: turn ? [400, 200, 400, 200, 800] : [200],
    data: { url: new URL(`join.html?q=${encodeURIComponent(message.queueId ?? "")}`, self.registration.scope).href },
  }));
});

// Tapping a "your turn" notification brings the line's tab back, or reopens it if it was closed
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url;
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((tabs) => {
    const tab = tabs.find((t) => t.url === url);
    return tab ? tab.focus() : url && self.clients.openWindow(url);
  }));
});
