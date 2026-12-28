// PKC NetLink web-push service worker for the /app PWA. Shows notifications
// pushed from the send-push edge function and opens the app when one is tapped.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "PKC NetLink", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "PKC NetLink";
  const options = {
    body: data.body || "",
    icon: "/app/favicon.ico",
    badge: "/app/favicon.ico",
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    data: { url: data.url || "/app" },
    vibrate: [80, 40, 80],
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "/app";
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of all) {
        if ("focus" in client) {
          try {
            await client.navigate(target);
          } catch {
            // Navigation blocked: just focus the existing tab.
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
    })(),
  );
});
