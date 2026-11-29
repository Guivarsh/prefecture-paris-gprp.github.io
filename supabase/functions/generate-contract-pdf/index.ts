// Edge Function : génère et archive les PDF des contrats présentés et signés
// (stockage privé hr-files/<agent_id>/contrats/…). Jamais d'écrasement : un
// fichier par version, et un fichier « -signe » pour la version finalisée.
// En cas d'erreur, la version reste « failed » et sera retentée.
import { createClient } from 'npm:@supabase/supabase-js@2.46.1';
import { buildContractPdf, contractPath, type ContractDoc } from '../_shared/contract.ts';
import { safeEqual } from '../_shared/discord.ts';

interface Pending extends Omit<ContractDoc, 'version'> { version_id: string; contract_id: string; agent_id: string; version: number }

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET') ?? '';
  if (!secret || !safeEqual(req.headers.get('authorization') ?? '', `Bearer ${secret}`)) return new Response('Non autorisé', { status: 401 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data, error } = await db.rpc('contract_pdf_pending', { p_limit: 10 });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  let generated = 0, failed = 0;
  for (const item of (data ?? []) as Pending[]) {
    try {
      const final = item.status === 'signe' && item.signatures.length > 0;
      const bytes = await buildContractPdf(item);
      const path = contractPath(item.agent_id, item.ref, item.version, final);
      const up = await db.storage.from('hr-files').upload(path, bytes, { contentType: 'application/pdf', upsert: false });
      if (up.error && !/exists/i.test(up.error.message)) throw up.error;
      await db.rpc('contract_pdf_result', { p_version: item.version_id, p_path: path, p_error: null });
      generated++;
    } catch (e) {
      await db.rpc('contract_pdf_result', { p_version: item.version_id, p_path: null, p_error: String((e as Error).message ?? e) });
      failed++;
    }
  }
  return Response.json({ generated, failed });
});
