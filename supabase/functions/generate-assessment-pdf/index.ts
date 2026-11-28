// Edge Function : génère les PDF des bulletins en attente ou en échec et les
// archive dans le stockage privé (jamais d'écrasement : un fichier par version).
// Une erreur ne fait jamais perdre le bulletin : il reste « failed » et sera retenté.
import { createClient } from 'npm:@supabase/supabase-js@2.46.1';
import { assessmentPath, buildAssessmentPdf, type AssessmentForPdf } from '../_shared/assessmentPdf.ts';
import { safeEqual } from '../_shared/discord.ts';

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET') ?? '';
  if (!secret || !safeEqual(req.headers.get('authorization') ?? '', `Bearer ${secret}`)) return new Response('Non autorisé', { status: 401 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data, error } = await db.rpc('assessment_pdf_pending', { p_limit: 10 });
  if (error) return Response.json({ error: error.message }, { status: 500 });
  let generated = 0, failed = 0;
  for (const a of (data ?? []) as AssessmentForPdf[] & { id: string }[]) {
    const item = a as AssessmentForPdf & { id: string };
    try {
      const bytes = await buildAssessmentPdf(item);
      const path = assessmentPath(item);
      const up = await db.storage.from('company-files').upload(path, bytes, { contentType: 'application/pdf', upsert: false });
      if (up.error && !/exists/i.test(up.error.message)) throw up.error;
      await db.rpc('assessment_pdf_result', { p_id: item.id, p_path: path, p_error: null });
      generated++;
    } catch (e) {
      await db.rpc('assessment_pdf_result', { p_id: item.id, p_path: null, p_error: String((e as Error).message ?? e) });
      failed++;
    }
  }
  return Response.json({ generated, failed });
});
