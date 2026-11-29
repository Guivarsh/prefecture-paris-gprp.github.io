// Edge Function : envoie les notifications sur téléphone / ordinateur (Web Push).
// - Appel planifié (Supabase Cron) : en-tête Authorization: Bearer <CRON_SECRET>.
// - Appel depuis le site par un utilisateur connecté (jeton Supabase) :
//   { action: 'init' } prépare les clés VAPID au premier usage et renvoie la clé
//   publique ; { action: 'run' } envoie immédiatement (bouton « Tester »).
// Aucun secret supplémentaire : les clés VAPID sont générées et gardées en base.
import { createClient } from 'npm:@supabase/supabase-js@2.46.1';
import { safeEqual } from '../_shared/discord.ts';
import { generateVapidKeys, sendPush, type VapidKeys } from '../_shared/webpush.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

interface Item { id: string; title: string; body: string | null; link: string | null; priority: string; category: string;
  subscriptions: { id: string; endpoint: string; p256dh: string; auth: string }[] }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const auth = req.headers.get('authorization') ?? '';
  const secret = Deno.env.get('CRON_SECRET') ?? '';
  const isCron = secret !== '' && safeEqual(auth, `Bearer ${secret}`);
  if (!isCron) {
    const token = auth.replace(/^Bearer\s+/i, '');
    const { data, error } = token ? await db.auth.getUser(token) : { data: { user: null }, error: null };
    if (error || !data.user) return json({ error: 'Non autorisé' }, 401);
  }
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) as { action?: string } : {};

  let keys = (await db.rpc('push_keys_get')).data as VapidKeys | null;
  if (!keys) {
    const fresh = await generateVapidKeys();
    keys = (await db.rpc('push_keys_init', { p_public: fresh.publicKey, p_private: fresh.privateJwk })).data as VapidKeys;
  }
  if (body.action === 'init') return json({ publicKey: keys.publicKey });

  const cfg = (await db.rpc('discord_config')).data as { site_url?: string } | null;
  const subject = cfg?.site_url && /^https:\/\//.test(cfg.site_url) ? cfg.site_url : 'https://prefecture-paris-gprp.github.io';
  const { data, error } = await db.rpc('push_outbox_claim', { p_limit: 50 });
  if (error) return json({ error: error.message }, 500);
  let sent = 0, failed = 0;
  for (const item of (data ?? []) as Item[]) {
    const gone: string[] = [], delivered: string[] = [];
    let retry = false, lastError: string | null = null;
    for (const s of item.subscriptions) {
      const r = await sendPush(s, { title: item.title, body: item.body, url: item.link ?? '/notifications', tag: item.id,
        urgent: item.priority === 'urgent' || item.priority === 'high' }, keys, subject);
      if (r.ok) delivered.push(s.id);
      else { lastError = r.error; if (r.gone) gone.push(s.id); if (r.retry) retry = true; }
    }
    await db.rpc('push_outbox_result', { p_id: item.id, p_ok: delivered.length > 0, p_retry: retry, p_error: delivered.length ? null : lastError,
      p_gone: gone, p_delivered: delivered });
    if (delivered.length) sent++; else failed++;
  }
  return json({ claimed: (data ?? []).length, sent, failed });
});
