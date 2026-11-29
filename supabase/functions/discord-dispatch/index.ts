// Edge Function : vide la file discord_outbox. Appelée périodiquement
// (Supabase Cron) avec l'en-tête Authorization: Bearer <CRON_SECRET>.
// Secrets (supabase secrets set) : CRON_SECRET ; DISCORD_BOT_TOKEN seulement si des
// événements sans webhook doivent partir dans le salon du bot.
import { createClient } from 'npm:@supabase/supabase-js@2.46.1';
import { buildPayload, safeEqual, sendToDiscord, type DiscordConfig, type OutboxItem } from '../_shared/discord.ts';

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET') ?? '';
  const auth = req.headers.get('authorization') ?? '';
  if (!secret || !safeEqual(auth, `Bearer ${secret}`)) return new Response('Non autorisé', { status: 401 });

  const token = Deno.env.get('DISCORD_BOT_TOKEN');
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: cfg } = await db.rpc('discord_config');
  const config = (cfg ?? {}) as DiscordConfig;
  if (config.enabled === false) {
    // Rien n'est perdu : les messages restent en file jusqu'à la réactivation.
    return Response.json({ skipped: true, reason: 'Discord désactivé' });
  }

  const { data, error } = await db.rpc('discord_outbox_claim', { p_limit: 20 });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const items = (data ?? []) as OutboxItem[];
  let sent = 0, failed = 0;
  for (const item of items) {
    // Bulletin joint (image archivée dans le stockage).
    let attachment: { name: string; bytes: Uint8Array; type: string } | null = null;
    const att = (item.payload as { attachment?: { bucket: string; path: string; name: string } } | null)?.attachment;
    if (att?.bucket && att.path) {
      const dl = await db.storage.from(att.bucket).download(att.path);
      if (dl.data) attachment = { name: att.name ?? 'bulletin.png', bytes: new Uint8Array(await dl.data.arrayBuffer()), type: dl.data.type || 'image/png' };
    }
    const result = await sendToDiscord(buildPayload(item, config), config, token, fetch, item.webhook_url, attachment);
    if (result.ok) {
      await db.rpc('discord_outbox_complete', { p_id: item.id, p_message_id: result.messageId });
      sent++;
    } else {
      await db.rpc('discord_outbox_fail', { p_id: item.id, p_error: result.error, p_retry_after_seconds: result.retryAfterSeconds ?? null });
      console.warn(`discord-dispatch: échec ${item.id} (${item.event_type}) : ${result.error}`);
      failed++;
    }
  }
  return Response.json({ claimed: items.length, sent, failed });
});
