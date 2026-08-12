import 'server-only';

// Web Push (RFC 8030 / 8291 / 8292) using only Web Crypto — no Node-only
// `web-push` lib, so it runs on the Cloudflare Workers runtime (and on Node).
// Payloads are encrypted with the aes128gcm content encoding and each request is
// authorized with a VAPID (ES256) JWT, so it reaches FCM, Mozilla autopush and
// Apple's push service.
//
// The crypto core is EmPortal's original implementation (previously vendored under
// marketing/); it replaces `web-push` as the last Node-only dependency, which is
// what unblocks the Cloudflare move.

const vapidPublic = () => reqEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY');
const vapidPrivate = () => reqEnv('VAPID_PRIVATE_KEY');
const vapidSubject = () => reqEnv('VAPID_SUBJECT');

function reqEnv(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`[webpush] ${name} is not set`);
  return v;
}

// ── base64url + byte helpers ───────────────────────────────────────────────
// All byte producers return ArrayBuffer-backed views so they satisfy the DOM
// `BufferSource` typing Web Crypto and fetch expect (TS 5.7+).
type Bytes = Uint8Array<ArrayBuffer>;

function b64urlToBytes(s: string): Bytes {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  s += '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64url(b: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function concat(...arrs: Uint8Array[]): Bytes {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
function utf8(s: string): Bytes {
  const e = new TextEncoder().encode(s);
  const out = new Uint8Array(e.length);
  out.set(e);
  return out;
}

// HKDF (extract + expand) via Web Crypto. `info` is passed WITHOUT the trailing
// 0x01 counter — Web Crypto's HKDF-Expand appends it internally.
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

// ── VAPID JWT (RFC 8292) ───────────────────────────────────────────────────
async function vapidAuthHeader(endpoint: string): Promise<string> {
  const url = new URL(endpoint);
  const publicKey = vapidPublic();
  const pub = b64urlToBytes(publicKey); // 0x04 || X(32) || Y(32)
  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: bytesToB64url(pub.slice(1, 33)),
    y: bytesToB64url(pub.slice(33, 65)),
    d: vapidPrivate(),
    ext: true,
  };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);

  const header = bytesToB64url(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = bytesToB64url(utf8(JSON.stringify({
    aud: `${url.protocol}//${url.host}`,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: vapidSubject(),
  })));
  const signingInput = `${header}.${payload}`;
  // Web Crypto ECDSA produces the IEEE-P1363 (r||s) signature JWT expects.
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(signingInput)));
  return `vapid t=${signingInput}.${bytesToB64url(sig)}, k=${publicKey}`;
}

// ── aes128gcm payload encryption (RFC 8291 + 8188) ─────────────────────────
async function encryptPayload(p256dh: string, authSecretB64: string, payload: string): Promise<Bytes> {
  const uaPublic = b64urlToBytes(p256dh);          // receiver public key (65)
  const authSecret = b64urlToBytes(authSecretB64); // receiver auth secret (16)

  // Ephemeral application-server ECDH keypair for this message.
  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey)); // 65

  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256));

  // RFC 8291: IKM from the ECDH secret keyed by the auth secret.
  const keyInfo = concat(utf8('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdh, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16)) as Bytes;
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);

  // Single record: plaintext followed by the 0x02 last-record delimiter.
  const record = concat(utf8(payload), new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, record)
  );

  // aes128gcm header: salt(16) | rs(4, BE) | idlen(1) | keyid(=asPublic, 65)
  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);

  return concat(header, ciphertext);
}

export interface WebPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Encrypt `payloadJson` for one subscription and POST it to the push service.
 * Returns the HTTP status so the caller can prune on 404/410. Throws only on a
 * network/crypto failure (caller should try/catch per subscription).
 */
export async function sendWebPush(sub: WebPushSubscription, payloadJson: string): Promise<number> {
  const body = await encryptPayload(sub.p256dh, sub.auth, payloadJson);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthHeader(sub.endpoint),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: 'normal',
    },
    body,
  });
  return res.status;
}
