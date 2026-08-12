'use client';

import { useEffect, useState } from 'react';
import { Bell, BellOff, Share } from 'lucide-react';

// Return type is pinned to Uint8Array<ArrayBuffer> rather than the default
// Uint8Array<ArrayBufferLike>: since TS 5.7 the typed-array types are generic
// over their backing buffer, and `BufferSource` (which pushManager.subscribe's
// applicationServerKey expects) admits only ArrayBuffer, not SharedArrayBuffer.
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function bytesToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return window.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Was this subscription created with the VAPID key the server signs with today?
 *
 * If the keypair is ever rotated, existing subscriptions keep the OLD
 * applicationServerKey baked in. The server then signs with the new private
 * key, the push service checks it against the key the subscription was created
 * with, they disagree, and it answers 403 — for every push, to that device,
 * forever. The browser reports the subscription as perfectly healthy throughout.
 *
 * Returns true when it cannot tell (a browser that does not expose `options`),
 * so an unknown never triggers a pointless re-subscribe.
 */
function matchesCurrentVapidKey(subscription: PushSubscription, publicKey: string): boolean {
  const key = subscription.options?.applicationServerKey;
  if (!key) return true;
  try {
    return bytesToBase64Url(key as ArrayBuffer) === publicKey;
  } catch {
    return true;
  }
}

/**
 * Push the browser's current subscription at the server again.
 *
 * The server row can be lost while the browser's subscription stays perfectly
 * valid — pruned after a transient 410, cascaded away with a `people` row, or
 * never written because the original POST failed. Nothing detected that: the
 * button reads only the BROWSER's state, so it kept saying "Disable
 * notifications" over a server that had no device on file, and the person
 * received nothing indefinitely.
 *
 * The endpoint upserts on `endpoint`, so repeating this on every page load is
 * idempotent and costs one small request.
 */
async function syncSubscriptionToServer(subscription: PushSubscription): Promise<void> {
  const json = subscription.toJSON();
  try {
    await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
    });
  } catch {
    // Best-effort. It runs again on the next load.
  }
}

function isIOS(): boolean {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

function isStandalone(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

type Status = 'checking' | 'unsupported' | 'ios-install-required' | 'subscribed' | 'unsubscribed' | 'busy';

export function PushSubscribeButton() {
  const [status, setStatus] = useState<Status>('checking');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function checkState() {
      if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        setStatus('unsupported');
        return;
      }
      if (isIOS() && !isStandalone()) {
        setStatus('ios-install-required');
        return;
      }
      try {
        const registration = await navigator.serviceWorker.ready;
        const existing = await registration.pushManager.getSubscription();
        if (!existing) {
          setStatus('unsubscribed');
          return;
        }

        // Signed with a key we no longer hold: the push service will 403 every
        // send. Nothing about the subscription looks wrong, so this has to be
        // checked rather than waited on. Replace it in place — the person stays
        // subscribed and is never asked to do anything.
        const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
        if (publicKey && !matchesCurrentVapidKey(existing, publicKey)) {
          try {
            await existing.unsubscribe();
            const replacement = await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(publicKey),
            });
            await syncSubscriptionToServer(replacement);
            setStatus('subscribed');
            return;
          } catch {
            // Permission may since have been revoked, in which case there is
            // nothing to repair silently — fall through and let them re-enable.
            setStatus('unsubscribed');
            return;
          }
        }

        // Healthy subscription: make sure the server still knows about it.
        // Deliberately not awaited before painting — this is a repair, not a
        // gate, and the button's state is already known.
        void syncSubscriptionToServer(existing);
        setStatus('subscribed');
      } catch {
        setStatus('unsubscribed');
      }
    }
    checkState();
  }, []);

  const handleEnable = async () => {
    setError(null);
    setStatus('busy');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setStatus('unsubscribed');
        setError('Notification permission was not granted.');
        return;
      }

      const registration = await navigator.serviceWorker.ready;
      const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!publicKey) {
        setStatus('unsubscribed');
        setError('Push is not configured.');
        return;
      }

      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });

      const json = subscription.toJSON();
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });

      if (!res.ok) {
        await subscription.unsubscribe();
        setStatus('unsubscribed');
        setError('Failed to save subscription. Please try again.');
        return;
      }

      setStatus('subscribed');
    } catch {
      setStatus('unsubscribed');
      setError('Failed to enable notifications. Please try again.');
    }
  };

  const handleDisable = async () => {
    setError(null);
    setStatus('busy');
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        const endpoint = subscription.endpoint;
        await subscription.unsubscribe();
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint }),
        });
      }
      setStatus('unsubscribed');
    } catch {
      setStatus('subscribed');
      setError('Failed to disable notifications. Please try again.');
    }
  };

  if (status === 'checking' || status === 'unsupported') return null;

  if (status === 'ios-install-required') {
    return (
      <div style={{ fontSize: 11, color: '#9ca3af', padding: '6px 8px', lineHeight: 1.4 }}>
        <div className="flex items-center gap-1.5 mb-1">
          <Share className="w-3 h-3" />
          <span>Add to Home Screen to enable notifications</span>
        </div>
        <span>Share → Add to Home Screen, then open the app from your Home Screen.</span>
      </div>
    );
  }

  return (
    <div>
      <button
        onClick={status === 'subscribed' ? handleDisable : handleEnable}
        disabled={status === 'busy'}
        className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-[#efefef] transition-colors disabled:opacity-50"
        style={{ fontSize: 13, color: '#111827' }}
      >
        {status === 'subscribed' ? (
          <>
            <BellOff className="w-3.5 h-3.5" style={{ color: '#6b7280' }} />
            <span>Disable notifications</span>
          </>
        ) : (
          <>
            <Bell className="w-3.5 h-3.5" style={{ color: '#6b7280' }} />
            <span>Enable notifications</span>
          </>
        )}
      </button>
      {error && (
        <p style={{ fontSize: 11, color: '#ef4444', padding: '0 8px' }}>{error}</p>
      )}
    </div>
  );
}
