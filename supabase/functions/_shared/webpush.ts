// Envoi Web Push standard (RFC 8030), chiffrement aes128gcm (RFC 8291) et
// identification VAPID (RFC 8292), uniquement avec Web Crypto : fonctionne
// dans Deno (Edge Function), dans le navigateur et sous Node (tests).

export interface VapidKeys { publicKey: string; privateJwk: JsonWebKey }
export interface PushTarget { endpoint: string; p256dh: string; auth: string }
export type PushResult = { ok: true } | { ok: false; gone?: boolean; retry?: boolean; error: string };

const enc = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64url(s: string): Uint8Array {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const buf = (u: Uint8Array) => u as unknown as BufferSource;

/** Génère une paire de clés VAPID (P-256). */
export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { publicKey: b64url(raw), privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}

/** En-tête Authorization VAPID pour un point de terminaison donné. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, now = Date.now()): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`)));
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${keys.publicKey}`;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) }, key, length * 8));
}

/** Chiffre le message pour un abonné (un seul enregistrement, RFC 8291). */
export async function encryptPayload(payload: Uint8Array, target: Pick<PushTarget, 'p256dh' | 'auth'>, salt = crypto.getRandomValues(new Uint8Array(16))): Promise<Uint8Array> {
  const uaPublic = fromB64url(target.p256dh);
  const authSecret = fromB64url(target.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('Clés d’abonnement invalides');
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', buf(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, aes, buf(concat(payload, new Uint8Array([2])))));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // taille d'enregistrement 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

export interface PushMessage { title: string; body?: string | null; url?: string | null; tag?: string; urgent?: boolean }

/** Envoie une notification. 404/410 : abonnement expiré (à supprimer). */
export async function sendPush(target: PushTarget, message: PushMessage, keys: VapidKeys, subject: string,
  fetchImpl: typeof fetch = fetch): Promise<PushResult> {
  let url: URL;
  try { url = new URL(target.endpoint); } catch { return { ok: false, gone: true, error: 'Adresse d’abonnement invalide' }; }
  if (url.protocol !== 'https:') return { ok: false, gone: true, error: 'Adresse d’abonnement non https' };
  const body = await encryptPayload(enc.encode(JSON.stringify(message)), target);
  let res: Response;
  try {
    res = await fetchImpl(target.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidAuthorization(target.endpoint, keys, subject),
        'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
        // Toujours « high » : en priorité normale, Android (mode Doze) retient la notification
        // jusqu'au réveil du téléphone ou à l'ouverture de l'application.
        TTL: '86400', Urgency: 'high',
      },
      body: buf(body) as BodyInit,
    });
  } catch (e) { return { ok: false, retry: true, error: `Réseau : ${(e as Error).message}` }; }
  if (res.status >= 200 && res.status < 300) return { ok: true };
  const text = (await res.text().catch(() => '')).slice(0, 200);
  if (res.status === 404 || res.status === 410) return { ok: false, gone: true, error: `HTTP ${res.status} (abonnement expiré)` };
  return { ok: false, retry: res.status === 429 || res.status >= 500, error: `HTTP ${res.status} ${text}` };
}
