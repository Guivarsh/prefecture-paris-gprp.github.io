// Logique d'envoi Discord, sans dépendance Deno (testée sous Node/Vitest).

export interface OutboxItem {
  id: string;
  event_type: string;
  company_id: string | null;
  message: string;
  link: string | null;
  attempts: number;
  recipient_discord_id: string | null;
  company_name: string | null;
}

export interface DiscordConfig { guild_id: string; channel_id: string; enabled?: boolean; site_url?: string }

export interface DiscordPayload {
  content: string;
  allowed_mentions: { parse: never[]; users: string[] };
}

const SNOWFLAKE = /^[0-9]{5,25}$/;

/** Construit le message : mention ciblée du dirigeant ACTUEL, aucune mention
 *  globale possible (allowed_mentions.parse vide, @everyone/@here neutralisés). */
export function buildPayload(item: OutboxItem, cfg: DiscordConfig): DiscordPayload {
  const users = item.recipient_discord_id && SNOWFLAKE.test(item.recipient_discord_id) ? [item.recipient_discord_id] : [];
  const mention = users.length ? `<@${users[0]}> ` : '';
  const safe = item.message.replace(/@(everyone|here)/gi, '@​$1').replace(/<@[!&]?\d+>/g, '');
  const link = item.link && cfg.site_url ? `\n${cfg.site_url.replace(/\/$/, '')}${item.link}` : '';
  const header = item.company_name ? `**${item.company_name.replace(/[*_`~|]/g, '')}** — ` : '';
  return { content: `${mention}${header}${safe}${link}`.slice(0, 1900), allowed_mentions: { parse: [], users } };
}

export type SendResult =
  | { ok: true; messageId: string }
  | { ok: false; error: string; retryAfterSeconds?: number; permanent?: boolean };

/** Envoie au salon configuré. `fetchImpl` est injecté pour les tests. */
export async function sendToDiscord(
  payload: DiscordPayload, cfg: DiscordConfig, botToken: string, fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  if (!SNOWFLAKE.test(cfg.channel_id)) return { ok: false, error: 'Salon Discord non configuré', permanent: true };
  let res: Response;
  try {
    res = await fetchImpl(`https://discord.com/api/v10/channels/${cfg.channel_id}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${botToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    return { ok: false, error: `Réseau : ${(e as Error).message}` };
  }
  if (res.ok) {
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    return { ok: true, messageId: body.id ?? '' };
  }
  // Ne jamais journaliser le token ni l'en-tête d'autorisation.
  const text = (await res.text().catch(() => '')).slice(0, 300);
  if (res.status === 429) {
    const retry = Number(res.headers.get('retry-after') ?? '5');
    return { ok: false, error: 'HTTP 429 (limite de débit)', retryAfterSeconds: Math.ceil(Number.isFinite(retry) ? retry : 5) };
  }
  return { ok: false, error: `HTTP ${res.status} ${text}`, permanent: res.status === 400 || res.status === 403 || res.status === 404 };
}

/** Compare deux chaînes en temps constant (secret d'appel planifié). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
