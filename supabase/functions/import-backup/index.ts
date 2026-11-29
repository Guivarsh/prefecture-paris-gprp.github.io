// Edge Function : import de la sauvegarde JSON depuis le site (sans ordinateur).
// Appelée par un administrateur connecté (jeton Supabase), permission
// admin.settings ou admin.legacy. Même logique que scripts/import-backup.mjs :
// transaction unique (tout ou rien), idempotente ; dryRun = simulation annulée.
// Base : variable SUPABASE_DB_URL fournie par Supabase à toutes les fonctions.
import { createClient } from 'npm:@supabase/supabase-js@2.46.1';
import pg from 'npm:pg@8.13.1';
import { importBackup } from '../_shared/importBackup.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST attendu' }, 405);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who } = token ? await admin.auth.getUser(token) : { data: { user: null } };
  if (!who.user) return json({ error: 'Non autorisé' }, 401);

  const dbUrl = Deno.env.get('SUPABASE_DB_URL');
  if (!dbUrl) return json({ error: 'SUPABASE_DB_URL indisponible' }, 500);
  const client = new pg.Client({ connectionString: dbUrl });
  try { await client.connect(); } catch (e) { return json({ error: `Connexion à la base impossible : ${(e as Error).message}` }, 500); }
  const q = (text: string, params?: unknown[]) => client.query(text, params);
  try {
    const allowed = await q(`select exists (select 1 from private.effective_permissions($1) where permission_code = any(array['admin.settings', 'admin.legacy'])) as ok`, [who.user.id]);
    if (!allowed.rows[0]?.ok) return json({ error: 'Permission refusée : admin.settings requise' }, 403);

    // Le site envoie le fichier compressé (gzip) ; options dans l'adresse.
    const url = new URL(req.url);
    let body: { content?: string; fileName?: string; dryRun?: boolean } | null;
    if ((req.headers.get('content-type') ?? '').includes('application/octet-stream')) {
      const raw = req.body ? await new Response(req.body.pipeThrough(new DecompressionStream('gzip'))).text().catch(() => null) : null;
      body = raw ? { content: raw, fileName: url.searchParams.get('name') ?? undefined, dryRun: url.searchParams.get('dry') === '1' } : null;
    } else {
      body = await req.json().catch(() => null);
    }
    if (!body?.content) return json({ error: 'Fichier manquant ou illisible' }, 400);
    let backup: unknown;
    try { backup = JSON.parse(body.content); } catch { return json({ error: 'Fichier JSON illisible' }, 400); }
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.content));
    const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const fileName = (body.fileName ?? 'sauvegarde.json').replace(/[^\w.\-]/g, '_').slice(0, 120);

    await q('begin');
    await q("set local app.import = 'on'");
    await q("set local app.audit_reason = 'Import de la sauvegarde (depuis le site)'");
    try {
      const t0 = Date.now();
      const report = await importBackup(backup, { fileName, sha256, q });
      if (body.dryRun) await q('rollback'); else await q('commit');
      return json({ dryRun: !!body.dryRun, report, ms: Date.now() - t0 });
    } catch (e) {
      await q('rollback').catch(() => undefined);
      return json({ error: `Import annulé, rien n'a été modifié : ${(e as Error).message}` }, 422);
    }
  } finally {
    await client.end().catch(() => undefined);
  }
});
