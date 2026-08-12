self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  const title = data.title || "UTMSU PM";
  const options = {
    body: data.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    data: { url: data.url || "/" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const existing = list.find((c) => c.url.includes(url));
      if (existing) return existing.focus();
      return clients.openWindow(url);
    })
  );
});

// ── Subscription rotation ────────────────────────────────────────────────────
//
// A push subscription is NOT permanent. The browser replaces it on its own --
// after a browser update, under storage pressure, when the push service rotates
// its own keys, or when a PWA is reinstalled -- and tells the service worker by
// firing `pushsubscriptionchange`. Nothing was listening.
//
// The failure that causes is completely silent, and it is exactly the shape of
// "notifications worked and then stopped":
//
//   1. The browser swaps the subscription for a new endpoint.
//   2. The server still holds the OLD endpoint, and keeps pushing to it.
//   3. The push service answers 410 Gone, so deliverPushToPerson prunes the row
//      (lib/push.ts) -- correct behaviour, but it leaves the person with zero
//      devices on record.
//   4. Their browser still HAS a working subscription, so the sidebar keeps
//      offering "Disable notifications". Nothing anywhere reports a problem.
//
// From then on that person receives nothing, forever, and there is no path back
// except noticing and toggling the button off and on again.
//
// Re-subscribing here closes it at the moment of rotation. PushSubscribeButton
// re-registers on every page load as well, which covers the browsers that drop
// this event (Safari has historically not fired it) and any run where the POST
// below fails.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(resubscribe(event));
});

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function resubscribe(event) {
  try {
    // The spec hands the old subscription's options back with the event, which
    // already carry the applicationServerKey in the exact form subscribe()
    // wants. Chrome populates it; others may not, hence the fetch fallback --
    // a service worker cannot read NEXT_PUBLIC_* env, so the key has to come
    // over the wire.
    let options = event.oldSubscription && event.oldSubscription.options;
    if (!options || !options.applicationServerKey) {
      const res = await fetch("/api/push/vapid-public-key");
      if (!res.ok) throw new Error("could not fetch VAPID public key: " + res.status);
      const { key } = await res.json();
      if (!key) throw new Error("no VAPID public key configured");
      options = { userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) };
    }

    // The browser may have already established the replacement, in which case
    // subscribe() would throw for a duplicate.
    const existing = await self.registration.pushManager.getSubscription();
    const subscription = existing || (await self.registration.pushManager.subscribe(options));

    const json = subscription.toJSON();
    // credentials are needed: /api/push/subscribe resolves the person from the
    // Supabase session cookie, and a service-worker fetch omits cookies by
    // default on cross-origin — same-origin here, but stated explicitly so the
    // requirement is not lost if this ever moves.
    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: json.keys,
        // So the dead row goes immediately, rather than lingering until some
        // later push happens to 410 against it.
        oldEndpoint: event.oldSubscription ? event.oldSubscription.endpoint : undefined,
      }),
    });
    if (!res.ok) throw new Error("subscribe POST returned " + res.status);
  } catch (err) {
    // Nothing else can be done from here -- there is no UI to report into and
    // no session to re-establish. The page-load re-sync in PushSubscribeButton
    // is the backstop, and it runs next time the app is opened.
    console.error("[sw] pushsubscriptionchange re-subscribe failed:", err);
  }
}
