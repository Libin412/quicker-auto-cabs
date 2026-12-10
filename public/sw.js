self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: "New Auto Ride Request!", body: event.data ? event.data.text() : "" };
  }

  const tag = payload.rideId ? `ride-${payload.rideId}` : "quicker-ride-alert";

  if (payload.type === "ride_taken") {
    event.waitUntil(
      self.registration.getNotifications({ tag }).then((list) => {
        list.forEach((n) => n.close());
      })
    );
    return;
  }

  const title = payload.title || "🛺 New Quicker Auto Ride!";
  const options = {
    body: payload.body || "Tap to open Driver Portal and Accept or Reject.",
    icon: "/icon.svg",
    badge: "/icon.svg",
    tag,
    renotify: true,
    requireInteraction: true,
    silent: false,
    vibrate: [600, 200, 600, 200, 800, 200, 800],
    data: {
      url: payload.url || "/driver",
      rideId: payload.rideId || null,
    },
    actions: [
      { action: "open", title: "Open & Accept Ride" },
    ],
  };

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => {
          client.postMessage({ type: "PUSH_RIDE_ALERT", rideId: payload.rideId || null });
        });
      }),
    ])
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/driver";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes("/driver") && "focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
