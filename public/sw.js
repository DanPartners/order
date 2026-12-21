/*
 * The ordering site's service worker (RK, 21 Dec 2026, DAN-187). It does one
 * job: when the Dan cloud says an order is ready, it shows the notification,
 * and when the customer taps it, it opens the order's page.
 *
 * It answers no request and keeps no copy of the site: every page still comes
 * from the network, as before. The only thing it reads is the page's address
 * that the order page left on this phone (src/lib/notify.ts), under the
 * notification's own name, so the order's private link is never sent to a
 * push service.
 */
const KEPT = "dan-notify";
const NAME = /^[0-9a-f]{32}$/;
const LONGEST = 120;

/** Text from the cloud, cut to what a notification shows; anything else is nothing. */
function words(value) {
  return typeof value === "string" ? value.slice(0, LONGEST) : "";
}

self.addEventListener("install", () => {
  // Nothing to prepare: the new worker takes over at once.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let sent = {};
  try {
    sent = (event.data && event.data.json()) || {};
  } catch {
    sent = {};
  }
  const tag = NAME.test(sent.tag) ? sent.tag : null;
  // A browser allows no silent message: whatever arrived, something is shown.
  event.waitUntil(
    self.registration.showNotification(words(sent.title) || "Your order is ready", {
      body: words(sent.body),
      tag: tag || "dan-order",
      renotify: true,
      vibrate: [200, 100, 200],
      data: { tag },
    }),
  );
});

/** The order's page for this notification: only ever a page of this site. */
async function pageFor(tag) {
  const home = self.registration.scope;
  if (typeof tag !== "string" || !NAME.test(tag)) return home;
  try {
    const kept = await caches.open(KEPT);
    const found = await kept.match(`/__notify/${tag}`);
    if (!found) return home;
    const address = await found.text();
    // Read once: the address is forgotten as it is used.
    await kept.delete(`/__notify/${tag}`);
    const page = new URL(address);
    return page.origin === self.location.origin ? page.href : home;
  } catch {
    return home;
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const tag = event.notification.data && event.notification.data.tag;
  event.waitUntil(
    (async () => {
      const page = await pageFor(tag);
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const there = open.find((client) => client.url === page);
      if (there && "focus" in there) return there.focus();
      return self.clients.openWindow(page);
    })(),
  );
});
