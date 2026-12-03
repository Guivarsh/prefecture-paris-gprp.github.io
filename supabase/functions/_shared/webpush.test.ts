// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createECDH, randomBytes } from 'node:crypto';
// Implémentation de référence indépendante (RFC 8188) pour vérifier le chiffrement.
import ece from 'http_ece';
import { b64url, encryptPayload, fromB64url, generateVapidKeys, sendPush, vapidAuthorization } from './webpush';

function subscriber() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, target: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: b64url(ecdh.getPublicKey()), auth: b64url(auth) } };
}

describe('Web Push', () => {
  it('le message chiffré est déchiffrable par l’abonné (aes128gcm)', async () => {
    const s = subscriber();
    const body = await encryptPayload(new TextEncoder().encode('{"title":"Préfecture ✔"}'), s.target);
    const clear = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: s.ecdh, authSecret: s.auth });
    expect(clear.toString('utf8')).toBe('{"title":"Préfecture ✔"}');
  });

  it('jeton VAPID ES256 valide, audience = origine du service push', async () => {
    const keys = await generateVapidKeys();
    expect(fromB64url(keys.publicKey)).toHaveLength(65);
    const h = await vapidAuthorization('https://web.push.apple.com/QGuQyavXutnMH', keys, 'https://exemple.github.io', 1_800_000_000_000);
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(h)!;
    expect(k).toBe(keys.publicKey);
    const [head, claims, sig] = jwt!.split('.');
    expect(JSON.parse(new TextDecoder().decode(fromB64url(claims!)))).toEqual({ aud: 'https://web.push.apple.com', exp: 1_800_043_200, sub: 'https://exemple.github.io' });
    const pub = await crypto.subtle.importKey('raw', fromB64url(keys.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64url(sig!), new TextEncoder().encode(`${head}.${claims}`))).toBe(true);
  });

  it('envoi : en-têtes conformes, abonnement expiré détecté, panne retentée', async () => {
    const keys = await generateVapidKeys();
    const s = subscriber();
    const f = vi.fn().mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(new Response('gone', { status: 410 })).mockResolvedValueOnce(new Response('busy', { status: 503 }));
    expect(await sendPush(s.target, { title: 'Test', urgent: true }, keys, 'https://x.io', f)).toEqual({ ok: true });
    const init = f.mock.calls[0]![1] as RequestInit & { headers: Record<string, string> };
    expect(init.headers['Content-Encoding']).toBe('aes128gcm');
    expect(init.headers.Urgency).toBe('high');
    expect(init.headers.Authorization).toMatch(/^vapid t=.+, k=/);
    expect(await sendPush(s.target, { title: 'Test' }, keys, 'https://x.io', f)).toMatchObject({ ok: false, gone: true });
    expect((f.mock.calls[1]![1] as RequestInit & { headers: Record<string, string> }).headers.Urgency).toBe('high'); // même non urgente
    expect(await sendPush(s.target, { title: 'Test' }, keys, 'https://x.io', f)).toMatchObject({ ok: false, retry: true });
    expect(await sendPush({ ...s.target, endpoint: 'http://insecure' }, { title: 'x' }, keys, 'https://x.io', f)).toMatchObject({ ok: false, gone: true });
  });
});
