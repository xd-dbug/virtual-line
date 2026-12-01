// Service worker: only here because Android Chrome shows notifications through one (alerts.js).
// It caches nothing, so the site always loads fresh from the network.

// Tapping a "your turn" notification brings the line's tab back, or reopens it if it was closed
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url;
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((tabs) => {
    const tab = tabs.find((t) => t.url === url);
    return tab ? tab.focus() : url && self.clients.openWindow(url);
  }));
});
