import { useState } from 'react';
import { Database, FileJson, Upload } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { PageHeader, Card } from '@/components/ui/Card';
import { Alert, Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { formatDateTime } from '@/lib/format';
import type { Report } from '@shared/importBackup.ts';

const LABELS: Record<string, string> = {
  companies: 'Entreprises', company_leaders: 'Dirigeants', tax_declarations: 'Déclarations', tax_assessments: 'Bulletins d’imposition',
  company_payments: 'Paiements', company_penalties: 'Pénalités', company_sanctions: 'Sanctions d’entreprise', company_exemption_windows: 'Exonérations',
  agents: 'Fiches du personnel', contracts: 'Contrats', hr_absences: 'Absences', hr_sanctions: 'Sanctions RH', pay_hours: 'Heures', payslips: 'Bulletins de paie',
  availability_settings: 'Disponibilités', expected_visitors: 'Visiteurs attendus', visitors: 'Visiteurs', visits: 'Passages', visit_items: 'Objets déposés',
  watchlist_entries: 'Signalements', security_incidents: 'Incidents', documents: 'Documents', grades: 'Grades', services: 'Services',
  tax_rule_versions: 'Règles fiscales', settings_versions: 'Paramètres', legacy_records: 'Documents bruts conservés',
};

interface Picked { name: string; content: string; exportedAt: string; totaux: Record<string, number>; collections: number }

/** Import de la sauvegarde de l'ancienne application, directement depuis le
 *  navigateur. Le traitement a lieu sur le serveur (fonction import-backup),
 *  en une seule transaction ; une relance n'ajoute aucun doublon. */
export function ImportBackupPage() {
  const toast = useToast();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [pickErr, setPickErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<'dry' | 'real' | null>(null);
  const [result, setResult] = useState<{ dryRun: boolean; report: Report } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  async function pick(file: File) {
    setPickErr(null); setResult(null); setError(null); setPicked(null);
    if (file.size > 20 * 1024 * 1024) { setPickErr('Fichier trop volumineux (20 Mo maximum).'); return; }
    try {
      const content = await file.text();
      const b = JSON.parse(content) as { format?: string; version?: number; exportedAt?: string; totaux?: Record<string, number>; collections?: Record<string, unknown> };
      if (b.format !== 'guichet-fiscal-sauvegarde' || b.version !== 1) { setPickErr('Ce fichier n’est pas une sauvegarde « guichet-fiscal-sauvegarde » (version 1).'); return; }
      setPicked({ name: file.name, content, exportedAt: b.exportedAt ?? '', totaux: b.totaux ?? {}, collections: Object.keys(b.collections ?? {}).length });
    } catch { setPickErr('Fichier JSON illisible.'); }
  }

  async function run(dryRun: boolean) {
    if (!picked) return;
    setBusy(dryRun ? 'dry' : 'real'); setError(null); setResult(null);
    try {
      // Envoi compressé (gzip) : ~10 fois plus léger qu'en clair.
      const gz = await new Response(new Blob([picked.content]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
      const qs = `?dry=${dryRun ? 1 : 0}&name=${encodeURIComponent(picked.name)}`;
      const { data, error: err } = await supabase.functions.invoke(`import-backup${qs}`, { body: gz, headers: { 'Content-Type': 'application/octet-stream' } });
      if (err) {
        const ctx = (err as { context?: Response }).context;
        let msg = err.message;
        if (ctx && typeof ctx.status === 'number') {
          const detail = await ctx.clone().json().then((j: { error?: string; message?: string }) => j.error ?? j.message).catch(() => null);
          msg = ctx.status === 404 ? 'La fonction import-backup est introuvable sur Supabase : relancez « Déploiement des Edge Functions » dans l’onglet Actions de GitHub.'
            : `Erreur ${ctx.status}${detail ? ` : ${detail}` : ''}`;
        } else if (/Failed to send|fetch/i.test(msg)) {
          msg = 'Le serveur n’a pas répondu (fonction en cours de démarrage, délai dépassé ou connexion coupée). Réessayez ; si cela recommence, envoyez ce message à l’administrateur technique.';
        }
        throw new Error(msg);
      }
      setResult(data as { dryRun: boolean; report: Report });
      if (!dryRun) toast('success', 'Import terminé');
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }

  const counts = result ? Object.entries(result.report.counts).filter(([k]) => k !== 'legacy_records') : [];
  return (
    <>
      <PageHeader title="Import de la sauvegarde" subtitle="Reprend les entreprises, déclarations, bulletins, personnel, contrats, paie et sécurité de l’ancienne application." />
      <div className="space-y-6">
        <Alert tone="info" title="Sans risque de doublon">
          L’import se fait en une seule fois (tout ou rien). Chaque élément garde son identifiant d’origine : relancer l’import n’ajoute rien de ce qui existe déjà
          et ne modifie aucune donnée saisie depuis. Commencez par une <strong>simulation</strong> : elle montre ce qui serait ajouté, sans rien enregistrer.
        </Alert>
        <Card title="1. Choisir le fichier" icon={<FileJson />}>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-border p-4 text-sm hover:bg-surface-2">
            <Upload className="h-5 w-5 text-muted" />
            <span>{picked ? picked.name : 'Choisir la sauvegarde .json (ex. guichet-fiscal-sauvegarde-2026-11-25-17h14.json)'}</span>
            <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} />
          </label>
          {pickErr && <div className="mt-3"><Alert tone="danger">{pickErr}</Alert></div>}
          {picked && <p className="mt-3 text-sm">Sauvegarde du <strong>{picked.exportedAt ? formatDateTime(picked.exportedAt) : '—'}</strong> · {picked.collections} collections
            {Object.entries(picked.totaux).map(([k, v]) => <Badge key={k}>{v} {k}</Badge>)}</p>}
        </Card>
        <Card title="2. Simuler puis importer" icon={<Database />}>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={!picked || busy !== null} loading={busy === 'dry'} onClick={() => void run(true)}>Simuler (rien n’est enregistré)</Button>
            <Button disabled={!picked || busy !== null} loading={busy === 'real'} onClick={() => setConfirm(true)}>Importer</Button>
          </div>
          {busy && <p className="mt-3 text-sm text-muted">Traitement en cours sur le serveur, cela peut prendre jusqu’à une minute…</p>}
          {error && <div className="mt-3"><Alert tone="danger">{error}</Alert></div>}
        </Card>
        {result && (
          <Card title={result.dryRun ? 'Résultat de la simulation (rien n’a été enregistré)' : 'Import terminé'}>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-muted"><th className="py-1 pr-3">Élément</th><th className="px-3 py-1 text-right">{result.dryRun ? 'Serait ajouté' : 'Ajouté'}</th><th className="px-3 py-1 text-right">Déjà présent</th></tr></thead>
              <tbody className="divide-y divide-border">{counts.map(([k, c]) => (
                <tr key={k}><td className="py-1.5 pr-3">{LABELS[k] ?? k}</td><td className="px-3 text-right font-medium">{c.inserted}</td><td className="px-3 text-right text-muted">{c.alreadyPresent}</td></tr>))}
              </tbody>
            </table></div>
            {result.report.warnings.length > 0 && (
              <details className="mt-4 text-sm"><summary className="cursor-pointer font-medium">{result.report.warnings.length} remarque(s) d’import</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">{result.report.warnings.map((w, i) => <li key={i}><code>{String(w.code)}</code> {JSON.stringify(Object.fromEntries(Object.entries(w).filter(([k]) => k !== 'code')))}</li>)}</ul>
              </details>)}
            {result.report.unmapped.length > 0 && (
              <details className="mt-2 text-sm"><summary className="cursor-pointer font-medium">{result.report.unmapped.length} catégorie(s) conservée(s) telles quelles</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">{result.report.unmapped.map((u, i) => <li key={i}>{String(u.collection)} ({String(u.nombre)}) : {String(u.raison)}</li>)}</ul>
              </details>)}
            {typeof (result as { ms?: number }).ms === 'number' && <p className="mt-2 text-xs text-muted">Traitement serveur : {Math.round((result as { ms?: number }).ms! / 100) / 10} s</p>}
            {result.dryRun && <div className="mt-4"><Button onClick={() => setConfirm(true)}>Importer pour de bon</Button></div>}
          </Card>)}
      </div>
      {confirm && <ConfirmDialog open title="Importer la sauvegarde" confirmLabel="Importer" reason="optional"
        message="Les éléments de la sauvegarde absents du site vont être ajoutés. Rien d’existant n’est modifié ni supprimé."
        onClose={() => setConfirm(false)} onConfirm={async () => { setConfirm(false); await run(false); }} />}
    </>
  );
}
