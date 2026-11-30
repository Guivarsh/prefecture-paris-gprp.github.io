// Edge Function : génère et archive les PDF RH (contrats et bulletins de paie)
// dans le stockage privé hr-files/<agent_id>/… Un fichier par version, jamais
// d'écrasement ; en cas d'erreur l'élément reste « failed » et sera retenté.
import { createClient } from 'npm:@supabase/supabase-js@2.46.1';
import { buildContractPdf, contractPath, type ContractDoc } from '../_shared/contract.ts';
import { buildContractFile, HAND_FONT, type PdfTextReader } from '../_shared/contractFile.ts';
// Lecture du texte des modèles PDF à balises (pdf.js, sans worker dans l'Edge Function).
import * as pdfjs from 'npm:pdfjs-dist@4.8.69/legacy/build/pdf.mjs';
import { buildPayslipPdf, payslipPath, type PayslipForPdf } from '../_shared/payslipPdf.ts';
import { safeEqual } from '../_shared/discord.ts';

interface PendingContract extends ContractDoc { version_id: string; agent_id: string }

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET') ?? '';
  if (!secret || !safeEqual(req.headers.get('authorization') ?? '', `Bearer ${secret}`)) return new Response('Non autorisé', { status: 401 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const store = async (path: string, bytes: Uint8Array, contentType = 'application/pdf') => {
    const up = await db.storage.from('hr-files').upload(path, bytes, { contentType, upsert: false });
    if (up.error && !/exists/i.test(up.error.message)) throw up.error;
  };
  const result = { contracts: 0, payslips: 0, failed: 0 };

  // Police manuscrite des signatures (servie par le site) ; sans elle, Word utilise une police de remplacement.
  let handFont: Uint8Array | null | undefined;
  const loadHandFont = async () => {
    if (handFont !== undefined) return handFont;
    const cfg = (await db.rpc('discord_config')).data as { site_url?: string } | null;
    const site = (cfg?.site_url && /^https:\/\//.test(cfg.site_url) ? cfg.site_url : 'https://prefecture-paris-gprp.github.io').replace(/\/$/, '');
    try { const r = await fetch(`${site}/fonts/${HAND_FONT.file}`); handFont = r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch { handFont = null; }
    return handFont;
  };

  const contracts = await db.rpc('contract_pdf_pending', { p_limit: 10 });
  for (const c of (contracts.data ?? []) as PendingContract[]) {
    try {
      const final = c.status === 'signe' && c.signatures.length > 0;
      let path: string;
      const file = c.template.file;
      if (file) {
        // Modèle fichier : le document rempli (Word, odt ou PDF) est archivé tel quel.
        const tpl = await db.storage.from('contract-templates').download(file.path);
        if (tpl.error || !tpl.data) throw new Error(`Modèle introuvable : ${tpl.error?.message ?? file.path}`);
        const out = await buildContractFile(c, new Uint8Array(await tpl.data.arrayBuffer()), { handFont: await loadHandFont(), pdfText: file.format === 'pdf' ? (pdfjs as unknown as PdfTextReader) : null });
        path = contractPath(c.agent_id, c.ref, c.version, final, out.format);
        await store(path, out.bytes, out.mime);
      } else {
        path = contractPath(c.agent_id, c.ref, c.version, final);
        await store(path, await buildContractPdf(c));
      }
      await db.rpc('contract_pdf_result', { p_version: c.version_id, p_path: path, p_error: null });
      result.contracts++;
    } catch (e) {
      await db.rpc('contract_pdf_result', { p_version: c.version_id, p_path: null, p_error: String((e as Error).message ?? e) });
      result.failed++;
    }
  }
  const slips = await db.rpc('payslip_pdf_pending', { p_limit: 20 });
  for (const s of (slips.data ?? []) as (PayslipForPdf & { id: string })[]) {
    try {
      const path = payslipPath(s);
      await store(path, await buildPayslipPdf(s));
      await db.rpc('payslip_pdf_result', { p_id: s.id, p_path: path, p_error: null });
      result.payslips++;
    } catch (e) {
      await db.rpc('payslip_pdf_result', { p_id: s.id, p_path: null, p_error: String((e as Error).message ?? e) });
      result.failed++;
    }
  }
  return Response.json(result);
});
