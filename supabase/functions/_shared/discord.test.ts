import { describe, expect, it, vi } from 'vitest';
import { buildPayload, safeEqual, sendToDiscord, type OutboxItem } from './discord';

const item: OutboxItem = { id: '1', event_type: 'bulletin_emis', company_id: 'c', message: 'Bulletin disponible. @everyone <@&123456789>',
  link: '/entreprise/c', attempts: 1, recipient_discord_id: '500000000000000001', company_name: 'Garage *Test*' };
const cfg = { guild_id: '111111', channel_id: '222222', site_url: 'https://exemple.github.io/' };

describe('buildPayload', () => {
  it('mentionne uniquement le dirigeant actuel et interdit les mentions globales', () => {
    const p = buildPayload(item, cfg);
    expect(p.content.startsWith('<@500000000000000001> ')).toBe(true);
    expect(p.allowed_mentions).toEqual({ parse: [], users: ['500000000000000001'] });
    expect(p.content).not.toMatch(/@everyone/);
    expect(p.content).not.toMatch(/<@&/);
    expect(p.content).toContain('https://exemple.github.io/entreprise/c');
  });
  it('sans dirigeant actuel : aucune mention', () => {
    const p = buildPayload({ ...item, recipient_discord_id: null }, cfg);
    expect(p.allowed_mentions.users).toEqual([]);
    expect(p.content.startsWith('<@')).toBe(false);
  });
});

describe('sendToDiscord', () => {
  const payload = buildPayload(item, cfg);
  it('succès', async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: '999' }), { status: 200 }));
    expect(await sendToDiscord(payload, cfg, 'TOKEN', f)).toEqual({ ok: true, messageId: '999' });
    expect(f.mock.calls[0]![0]).toBe('https://discord.com/api/v10/channels/222222/messages');
  });
  it('panne Discord (503) : échec retentable, sans fuite du token', async () => {
    const f = vi.fn().mockResolvedValue(new Response('Service Unavailable', { status: 503 }));
    const r = await sendToDiscord(payload, cfg, 'SECRET-TOKEN', f);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.permanent).toBe(false); expect(r.error).not.toContain('SECRET-TOKEN'); }
  });
  it('limite de débit (429) : respecte retry-after', async () => {
    const f = vi.fn().mockResolvedValue(new Response('{}', { status: 429, headers: { 'retry-after': '2.5' } }));
    const r = await sendToDiscord(payload, cfg, 'T', f);
    expect(r).toMatchObject({ ok: false, retryAfterSeconds: 3 });
  });
  it('erreur réseau : échec retentable', async () => {
    const f = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    expect(await sendToDiscord(payload, cfg, 'T', f)).toMatchObject({ ok: false });
  });
});

it('safeEqual', () => { expect(safeEqual('Bearer a', 'Bearer a')).toBe(true); expect(safeEqual('Bearer a', 'Bearer b')).toBe(false); });
