import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Database, Download, Dices, FileSpreadsheet, Plus, Trophy } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/DataTable';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDate, formatDateTime, formatEuro, formatPeriod } from '@/lib/format';
import { periodOf } from '@/lib/period';
import { sanctionLabel, type ControleSanction } from '@shared/controleDoc.ts';
import { HBars, Pill, Tabs, useTab } from './ui';

// -----------------------------------------------------------------------------
// Contrôles fiscaux
// -----------------------------------------------------------------------------
type CStatus = 'ouvert' | 'convoque' | 'en_cours' | 'clos';
interface Control { id: string; ref: string; company_id: string; origin: 'ciblage' | 'tirage'; reason: string | null; periods: string | null; status: CStatus; convocation_at: string | null;
  convocation_place: string | null; findings: string | null; conclusion: 'conforme' | 'redressement' | 'sanction' | null; adjustment: number | null; controller_name: string | null; opened_at: string; closed_at: string | null; sanctions?: ControleSanction[] }
export const CTRL_STATUS: Record<CStatus, { l: string; t: 'info' | 'warning' | 'neutral' | 'success' }> = {
  ouvert: { l: 'Ouvert', t: 'info' }, convoque: { l: 'Convoqué', t: 'warning' }, en_cours: { l: 'En cours', t: 'warning' }, clos: { l: 'Clos', t: 'neutral' },
};
export const CONCLUSION = { conforme: 'Conforme', redressement: 'Redressement', sanction: 'Sanction' } as const;

const CTABS = ['encours', 'clos'] as const;

export function ControlsPage() {
  const toast = useToast();
  const [tab, setTab] = useTab(CTABS, 'encours');
  const [open, setOpen] = useState<Control | null>(null);
  const [newCtrl, setNewCtrl] = useState(false);
  const [draw, setDraw] = useState(false);
  const [n, setN] = useState('3');
  const [weeks, setWeeks] = useState('8');
  const [drawNotify, setDrawNotify] = useState(true);
  const q = useQuery(async () => {
    const [c, co] = await Promise.all([supabase.from('tax_controls').select('*').order('opened_at', { ascending: false }), supabase.from('companies').select('id, name, code, active').order('name')]);
    return { list: unwrap(c) as Control[], companies: unwrap(co) as { id: string; name: string; code: string; active: boolean }[] };
  }, []);
  return (
    <>
      <PageHeader eyebrow="Finances publiques" title="Contrôles fiscaux" subtitle="Ciblage ou tirage au sort, convocation, rapport et redressement (ajouté aux sanctions de l’entreprise)."
        actions={<><Button variant="secondary" onClick={() => setDraw(true)}><Dices /> Tirage au sort</Button><Button onClick={() => setNewCtrl(true)}><Plus /> Ouvrir un contrôle</Button></>} />
      <AsyncView state={q}>{(d) => {
        const co = (id: string) => d.companies.find((c) => c.id === id);
        const rows = d.list.filter((c) => (tab === 'clos' ? c.status === 'clos' : c.status !== 'clos'));
        return (
          <>
            <Tabs tabs={CTABS} labels={{ encours: 'En cours', clos: 'Clos' }} value={tab} onChange={setTab} counts={{ encours: d.list.filter((c) => c.status !== 'clos').length }} />
            <DataTable rows={rows} rowKey={(c) => c.id} onRowClick={setOpen} empty="Aucun contrôle" columns={[
              { key: 'ref', header: 'Réf.', value: (c) => c.ref, render: (c) => <span className="font-mono text-xs">{c.ref}</span> },
              { key: 'co', header: 'Entreprise', value: (c) => co(c.company_id)?.name ?? '', render: (c) => <Link className="font-medium text-primary hover:underline" to={`/entreprise/${c.company_id}`} onClick={(e) => e.stopPropagation()}>{co(c.company_id)?.name}</Link> },
              { key: 'o', header: 'Origine', value: (c) => c.origin, render: (c) => (c.origin === 'tirage' ? 'Tirage au sort' : 'Ciblage') },
              { key: 's', header: 'Statut', value: (c) => c.status, render: (c) => <Pill tone={CTRL_STATUS[c.status].t}>{CTRL_STATUS[c.status].l}</Pill> },
              { key: 'cv', header: 'Convocation', value: (c) => c.convocation_at ?? '', render: (c) => (c.convocation_at ? formatDateTime(c.convocation_at) : '—') },
              { key: 'r', header: 'Conclusion', value: (c) => c.conclusion ?? '', render: (c) => (c.conclusion ? <>{CONCLUSION[c.conclusion]}{c.adjustment ? ` · ${formatEuro(c.adjustment)}` : ''}</> : '—') },
              { key: 'd', header: 'Ouvert le', value: (c) => c.opened_at, render: (c) => formatDate(c.opened_at) },
            ]} />
            {open && <ControlModal c={open} company={co(open.company_id)?.name ?? ''} onClose={() => setOpen(null)} onDone={async () => { setOpen(null); await q.reload(); }} />}
            {newCtrl && <NewControl companies={d.companies.filter((c) => c.active)} onClose={() => setNewCtrl(false)} onDone={async () => { setNewCtrl(false); await q.reload(); }} />}
            {draw && <Modal open title="Tirage au sort" onClose={() => setDraw(false)} footer={<>
              <Button variant="secondary" onClick={() => setDraw(false)}>Annuler</Button>
              <Button onClick={async () => {
                try { const k = unwrap(await supabase.rpc('tax_control_draw', { p_count: Number(n), p_weeks: Number(weeks), p_notify: drawNotify })) as number; toast('success', `${k} contrôle(s) ouvert(s)`); setDraw(false); await q.reload(); }
                catch (e) { toast('danger', errorMessage(e)); }
              }}><Dices /> Tirer au sort</Button></>}>
              <div className="space-y-3">
                <TextField label="Nombre d’entreprises" type="number" min={1} max={20} value={n} onChange={(e) => setN(e.target.value)} />
                <TextField label="Exclure les entreprises contrôlées depuis (semaines)" type="number" min={0} max={104} value={weeks} onChange={(e) => setWeeks(e.target.value)} />
                <NotifyBox checked={drawNotify} onChange={setDrawNotify} />
                <p className="text-xs text-muted">Seules les entreprises actives sans contrôle en cours peuvent être tirées.</p>
              </div>
            </Modal>}
          </>);
      }}</AsyncView>
    </>
  );
}

/** Choix d'avertir ou non l'entreprise à l'ouverture (avis de contrôle en image sur Discord et notification sur le site). */
function NotifyBox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>Notifier l’entreprise<span className="block text-xs text-muted">{checked
        ? 'Avis de contrôle envoyé sur Discord (en image) et sur le site.'
        : 'Aucun message à l’ouverture (le contrôle reste visible dans l’onglet « Contrôles » de l’entreprise). Les messages reprennent à la convocation et à la clôture.'}</span></span>
    </label>
  );
}

function NewControl({ companies, onClose, onDone }: { companies: { id: string; name: string; code: string }[]; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ company: '', reason: '', periods: '', notify: true });
  return (
    <Modal open title="Ouvrir un contrôle" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button disabled={!v.company} onClick={async () => {
        try { unwrap(await supabase.rpc('tax_control_open', { p_company: v.company, p_origin: 'ciblage', p_reason: v.reason, p_periods: v.periods, p_notify: v.notify })); toast('success', 'Contrôle ouvert'); await onDone(); }
        catch (e) { toast('danger', errorMessage(e)); }
      }}>Ouvrir</Button></>}>
      <div className="space-y-3">
        <SelectField label="Entreprise" value={v.company} onChange={(e) => setV({ ...v, company: e.target.value })}><option value="">—</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}</SelectField>
        <TextArea label="Motif du ciblage" rows={2} value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
        <TextField label="Périodes contrôlées" value={v.periods} onChange={(e) => setV({ ...v, periods: e.target.value })} placeholder="Ex. semaines 40 à 46" />
        <NotifyBox checked={v.notify} onChange={(notify) => setV({ ...v, notify })} />
      </div>
    </Modal>
  );
}

function ControlModal({ c, company, onClose, onDone }: { c: Control; company: string; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ date: '', time: '21:00', place: '', findings: c.findings ?? '', conclusion: 'conforme' as NonNullable<Control['conclusion']>, adjustment: '' });
  const [sx, setSx] = useState<SanctionDraft>(EMPTY_SANCTIONS);
  const [step, setStep] = useState<'convoquer' | 'clore' | null>(null);
  const run = async (p: PromiseLike<{ error: unknown }>, msg: string) => { try { unwrap(await p as never); toast('success', msg); await onDone(); } catch (e) { toast('danger', errorMessage(e)); } };
  const closed = c.status === 'clos';
  return (
    <Modal open size="lg" title={`${c.ref} — ${company}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-2"><Pill tone={CTRL_STATUS[c.status].t}>{CTRL_STATUS[c.status].l}</Pill>
          <span className="text-muted">{c.origin === 'tirage' ? 'Tirage au sort' : 'Ciblage'} · ouvert le {formatDate(c.opened_at)} par {c.controller_name}</span></div>
        {c.reason && <p><b>Motif :</b> {c.reason}</p>}
        {c.periods && <p><b>Périodes :</b> {c.periods}</p>}
        {c.convocation_at && <p><b>Convocation :</b> {formatDateTime(c.convocation_at)}{c.convocation_place ? ` — ${c.convocation_place}` : ''}</p>}
        {closed ? <>
          <p><b>Conclusion :</b> {c.conclusion && CONCLUSION[c.conclusion]}{c.adjustment ? ` — redressement de ${formatEuro(c.adjustment)}` : ''} (clos le {formatDate(c.closed_at)})</p>
          <SanctionList list={c.sanctions} />
          <p className="whitespace-pre-wrap rounded-lg bg-surface-2 p-3">{c.findings}</p></> : <>
          <TextArea label="Constatations (notes de travail, puis rapport)" rows={4} value={v.findings} onChange={(e) => setV({ ...v, findings: e.target.value })} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => run(supabase.rpc('tax_control_update', { p_id: c.id, p_status: c.status === 'ouvert' ? 'en_cours' : c.status, p_findings: v.findings }), 'Notes enregistrées')}>Enregistrer les notes</Button>
            <Button size="sm" variant="secondary" onClick={() => setStep('convoquer')}>Convoquer</Button>
            <Button size="sm" onClick={() => setStep('clore')}>Clore le contrôle</Button>
          </div>
          {step === 'convoquer' && <div className="grid gap-2 rounded-lg bg-surface-2 p-3 sm:grid-cols-3">
            <TextField label="Date" type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
            <TextField label="Heure" type="time" value={v.time} onChange={(e) => setV({ ...v, time: e.target.value })} />
            <TextField label="Lieu" value={v.place} onChange={(e) => setV({ ...v, place: e.target.value })} />
            <p className="text-xs text-muted sm:col-span-3">Les dirigeants sont prévenus (notification et Discord si configuré).</p>
            <Button className="sm:col-span-3" disabled={!v.date} onClick={() => run(supabase.rpc('tax_control_convoke', { p_id: c.id, p_at: new Date(`${v.date}T${v.time}:00`).toISOString(), p_place: v.place, p_note: null }), 'Convocation envoyée')}>Envoyer la convocation</Button>
          </div>}
          {step === 'clore' && <div className="grid gap-2 rounded-lg bg-surface-2 p-3 sm:grid-cols-2">
            <SelectField label="Conclusion" value={v.conclusion} onChange={(e) => setV({ ...v, conclusion: e.target.value as typeof v.conclusion })}>{Object.entries(CONCLUSION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
            {v.conclusion !== 'conforme' && <TextField label={v.conclusion === 'sanction' ? 'Redressement en plus (€, facultatif)' : 'Montant du redressement (€)'} type="number" min={0}
              value={v.adjustment} onChange={(e) => setV({ ...v, adjustment: e.target.value })} />}
            {v.conclusion === 'sanction' && <SanctionPicker value={sx} onChange={setSx} />}
            <p className="text-xs text-muted sm:col-span-2">{v.conclusion === 'conforme' ? 'Aucune somme n’est due. ' : 'Le redressement et les amendes sont ajoutés aux sanctions de l’entreprise, à payer comme les autres. '}
              Le rapport (constatations ci-dessus) devient visible par l’entreprise.</p>
            <Button className="sm:col-span-2" disabled={!v.findings.trim() || (v.conclusion === 'redressement' && !(Number(v.adjustment) > 0)) || (v.conclusion === 'sanction' && !sanctionsValid(sx))}
              onClick={() => run(supabase.rpc('tax_control_close', { p_id: c.id, p_conclusion: v.conclusion, p_findings: v.findings,
                p_adjustment: v.conclusion === 'conforme' || !v.adjustment ? null : Math.round(Number(v.adjustment)),
                p_sanctions: v.conclusion === 'sanction' ? sanctionsPayload(sx) : [] }), 'Contrôle clos')}>Clore le contrôle</Button>
          </div>}</>}
      </div>
    </Modal>
  );
}

// Sanctions décidées à la clôture d'un contrôle (une ou plusieurs).
type SanctionDraft = { amende: boolean; amount: string; avertissement: boolean; fermeture: boolean; until: string; autre: boolean; label: string };
const EMPTY_SANCTIONS: SanctionDraft = { amende: false, amount: '', avertissement: false, fermeture: false, until: '', autre: false, label: '' };
const sanctionsValid = (s: SanctionDraft) => (s.amende || s.avertissement || s.fermeture || s.autre)
  && (!s.amende || Number(s.amount) > 0) && (!s.autre || s.label.trim() !== '');
function sanctionsPayload(s: SanctionDraft): ControleSanction[] {
  const out: ControleSanction[] = [];
  if (s.amende) out.push({ kind: 'amende', amount: Math.round(Number(s.amount)) });
  if (s.avertissement) out.push({ kind: 'avertissement' });
  if (s.fermeture) out.push({ kind: 'fermeture', ends_at: s.until ? new Date(`${s.until}T23:59:00`).toISOString() : null });
  if (s.autre) out.push({ kind: 'autre', label: s.label.trim() });
  return out;
}

function SanctionPicker({ value: s, onChange }: { value: SanctionDraft; onChange: (s: SanctionDraft) => void }) {
  const box = (k: 'amende' | 'avertissement' | 'fermeture' | 'autre', label: string) => (
    <label className="flex items-center gap-2"><input type="checkbox" checked={s[k]} onChange={(e) => onChange({ ...s, [k]: e.target.checked })} /> {label}</label>);
  return (
    <fieldset className="space-y-2 rounded-lg border border-border p-3 sm:col-span-2">
      <legend className="px-1 text-xs font-semibold text-muted">Sanctions (une ou plusieurs)</legend>
      {box('amende', 'Amende')}
      {s.amende && <div className="pl-6"><TextField label="Montant de l’amende (€)" type="number" min={1} value={s.amount} onChange={(e) => onChange({ ...s, amount: e.target.value })} /></div>}
      {box('avertissement', 'Avertissement')}
      {box('fermeture', 'Fermeture administrative')}
      {s.fermeture && <div className="pl-6"><TextField label="Jusqu’au (facultatif)" type="date" value={s.until} onChange={(e) => onChange({ ...s, until: e.target.value })}
        hint="Sans date, la fermeture reste active jusqu’à sa levée dans l’onglet Sanctions." /></div>}
      {box('autre', 'Autre')}
      {s.autre && <div className="pl-6"><TextField label="Laquelle ?" value={s.label} onChange={(e) => onChange({ ...s, label: e.target.value })} placeholder="Ex. retrait de licence" /></div>}
    </fieldset>
  );
}

function SanctionList({ list }: { list?: ControleSanction[] }) {
  if (!list?.length) return null;
  return <ul className="mt-1 list-disc pl-5">{list.map((x, i) => <li key={i}>{sanctionLabel(x)}</li>)}</ul>;
}

/** Onglet « Contrôles » de la fiche entreprise (dirigeants et agents). */
export function CompanyControlsTab({ companyId }: { companyId: string }) {
  const q = useQuery(async () => unwrap(await supabase.rpc('company_controls', { p_company: companyId })) as Control[], [companyId]);
  return (
    <AsyncView state={q}>{(list) => list.length === 0 ? <p className="text-sm text-muted">Aucun contrôle fiscal.</p> : (
      <ul className="space-y-3">{list.map((c) => (
        <li key={c.id} className="rounded-xl border border-border bg-surface p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs">{c.ref}</span><Pill tone={CTRL_STATUS[c.status].t}>{CTRL_STATUS[c.status].l}</Pill>
            <span className="text-muted">ouvert le {formatDate(c.opened_at)}</span></div>
          {c.convocation_at && c.status !== 'clos' && <Alert tone="warning">Convocation le <b>{formatDateTime(c.convocation_at)}</b>{c.convocation_place ? ` — ${c.convocation_place}` : ''}. Munissez-vous de vos justificatifs.</Alert>}
          {c.status === 'clos' && <><p className="mt-2"><b>Conclusion :</b> {c.conclusion && CONCLUSION[c.conclusion]}{c.adjustment ? ` — redressement de ${formatEuro(c.adjustment)} (voir Sanctions)` : ''}</p>
            <SanctionList list={c.sanctions} />
            {c.findings && <p className="mt-1 whitespace-pre-wrap text-muted">{c.findings}</p>}</>}
        </li>))}</ul>)}</AsyncView>
  );
}

// -----------------------------------------------------------------------------
// Classement des entreprises
// -----------------------------------------------------------------------------
interface Ranking { period: string; montants: boolean; actif: boolean; top: { rang: number; name: string; activite: string; ca: number | null }[]; secteurs: { activite: string; entreprises: number; ca: number | null; total?: number }[] }

function lastPeriods(n: number): string[] {
  return Array.from({ length: n }, (_, i) => periodOf(new Date(Date.now() - (i + 1) * 7 * 864e5)));
}

export function RankingPage() {
  const { can } = useAuth();
  const toast = useToast();
  const periods = lastPeriods(12);
  const [period, setPeriod] = useState(periods[0]);
  const q = useQuery(async () => {
    const [r, s] = await Promise.all([supabase.rpc('companies_ranking', { p_period: period }), supabase.rpc('ranking_settings')]);
    return { r: unwrap(r) as Ranking, s: unwrap(s) as { actif: boolean; montants: boolean; nombre: number } };
  }, [period]);
  const [s, setS] = useState<{ actif: boolean; montants: boolean; nombre: number } | null>(null);
  const admin = can({ any: ['finance.rules'] });
  return (
    <>
      <PageHeader eyebrow="Finances publiques" title="Classement des entreprises" subtitle="Chiffre d’affaires déclaré et validé, par semaine et par secteur d’activité."
        actions={<SelectField label="Semaine" value={period} onChange={(e) => setPeriod(e.target.value)}>{periods.map((p) => <option key={p} value={p}>{formatPeriod(p)}</option>)}</SelectField>} />
      <AsyncView state={q}>{({ r, s: saved }) => {
        const cur = s ?? saved;
        return (
          <div className="grid gap-6 lg:grid-cols-2">
            {admin && !saved.actif && <div className="lg:col-span-2"><Alert tone="info">Le classement n’est visible que par les Finances publiques. Publiez-le ci-dessous pour le montrer aux entreprises et aux agents.</Alert></div>}
            <Card title={`Top ${r.top.length}`} icon={<Trophy />}>
              {r.top.length === 0 ? <p className="text-sm text-muted">Aucune déclaration validée pour cette semaine.</p> : (
                <ol className="divide-y divide-border">{r.top.map((t) => (
                  <li key={t.rang} className="flex items-center gap-3 py-2 text-sm">
                    <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${t.rang === 1 ? 'bg-amber-400 text-white' : t.rang === 2 ? 'bg-slate-400 text-white' : t.rang === 3 ? 'bg-orange-700 text-white' : 'bg-surface-2'}`}>{t.rang}</span>
                    <span className="min-w-0 flex-1"><span className="font-medium">{t.name}</span><span className="block text-xs text-muted">{t.activite}</span></span>
                    {r.montants && t.ca != null && <span className="tabular-nums font-semibold">{formatEuro(t.ca)}</span>}
                  </li>))}</ol>)}
            </Card>
            <Card title="Par secteur">
              {r.secteurs.length === 0 ? <p className="text-sm text-muted">—</p> : r.montants
                ? <HBars data={r.secteurs.map((x) => ({ label: `${x.activite} (${x.entreprises})`, value: x.ca ?? 0 }))} format={formatEuro} />
                : <HBars data={r.secteurs.map((x) => ({ label: x.activite, value: x.entreprises }))} format={(n) => `${n} entreprise(s)`} />}
            </Card>
            {admin && <Card title="Publication" className="lg:col-span-2">
              <div className="flex flex-wrap items-end gap-4 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" checked={cur.actif} onChange={(e) => setS({ ...cur, actif: e.target.checked })} /> Classement visible par les entreprises et les agents</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={cur.montants} onChange={(e) => setS({ ...cur, montants: e.target.checked })} /> Afficher les montants</label>
                <div className="w-40"><TextField label="Nombre d’entreprises" type="number" min={3} max={50} value={String(cur.nombre)} onChange={(e) => setS({ ...cur, nombre: Number(e.target.value) })} /></div>
                <Button disabled={!s} onClick={async () => {
                  try { unwrap(await supabase.rpc('ranking_settings_save', { p_actif: cur.actif, p_montants: cur.montants, p_nombre: cur.nombre })); setS(null); toast('success', 'Réglages enregistrés'); await q.reload(); }
                  catch (e) { toast('danger', errorMessage(e)); }
                }}>Enregistrer</Button>
              </div>
            </Card>}
          </div>);
      }}</AsyncView>
    </>
  );
}

// -----------------------------------------------------------------------------
// Sauvegarde et exports (admin.backup)
// -----------------------------------------------------------------------------
export const DATASETS: { key: string; label: string }[] = [
  { key: 'agents', label: 'Personnel' }, { key: 'entreprises', label: 'Entreprises' }, { key: 'declarations', label: 'Déclarations' }, { key: 'impositions', label: 'Impositions' },
  { key: 'paiements', label: 'Paiements' }, { key: 'penalites', label: 'Sanctions et pénalités' }, { key: 'paie', label: 'Bulletins de paie' }, { key: 'budget', label: 'Budget (mouvements)' },
  { key: 'demandes', label: 'Demandes de moyens' }, { key: 'visiteurs', label: 'Visites' }, { key: 'candidatures', label: 'Candidatures' }, { key: 'formations', label: 'Formations' },
  { key: 'licences', label: 'Licences et autorisations' }, { key: 'controles', label: 'Contrôles fiscaux' }, { key: 'audit', label: 'Journal d’audit' },
];

/** CSV compatible Excel (séparateur ;, BOM UTF-8, guillemets échappés). */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '﻿';
  const cols = Array.from(rows.reduce((s, r) => { Object.keys(r).forEach((k) => s.add(k)); return s; }, new Set<string>()));
  const cell = (v: unknown) => {
    if (v == null) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 'oui' : 'non') : String(v);
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [cols.map(cell).join(';'), ...rows.map((r) => cols.map((c) => cell(r[c])).join(';'))].join('\r\n');
}

function download(name: string, content: string, type: string) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const stamp = () => new Date().toISOString().slice(0, 10);

export function BackupPage() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  async function exportOne(key: string) {
    setBusy(key);
    try { const rows = unwrap(await supabase.rpc('admin_export', { p_dataset: key })) as Record<string, unknown>[]; download(`${key}-${stamp()}.csv`, toCsv(rows), 'text/csv;charset=utf-8'); toast('success', `${rows.length} ligne(s) exportée(s)`); }
    catch (e) { toast('danger', errorMessage(e)); } finally { setBusy(null); }
  }
  return (
    <>
      <PageHeader eyebrow="Administration" title="Sauvegarde et exports" subtitle="Exports Excel (CSV) par sujet et sauvegarde complète de la base. Chaque export est inscrit au journal d’audit." />
      <Alert tone="warning">Ces fichiers contiennent des données personnelles : conservez-les en lieu sûr et ne les partagez pas.</Alert>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <Card title="Exports Excel (CSV)" icon={<FileSpreadsheet />}>
          <div className="mb-3 max-w-xs"><TextField label="Filtrer" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
          <ul className="grid gap-2 sm:grid-cols-2">{DATASETS.filter((d) => d.label.toLowerCase().includes(filter.toLowerCase())).map((d) => (
            <li key={d.key}><Button variant="secondary" className="w-full justify-between" loading={busy === d.key} disabled={!!busy} onClick={() => void exportOne(d.key)}>{d.label}<Download /></Button></li>))}</ul>
          <p className="mt-3 text-xs text-muted">S’ouvre directement dans Excel, LibreOffice ou Google Sheets.</p>
        </Card>
        <Card title="Sauvegarde complète" icon={<Database />}>
          <p className="text-sm text-muted">Toutes les tables métier dans un fichier JSON (lecture seule). Les fichiers (PDF, photos) restent dans le stockage.</p>
          <Button className="mt-3" loading={busy === 'all'} disabled={!!busy} onClick={async () => {
            setBusy('all');
            try { const b = unwrap(await supabase.rpc('admin_full_backup')); download(`sauvegarde-prefecture-${stamp()}.json`, JSON.stringify(b, null, 1), 'application/json'); toast('success', 'Sauvegarde téléchargée'); }
            catch (e) { toast('danger', errorMessage(e)); } finally { setBusy(null); }
          }}><Download /> Télécharger la sauvegarde</Button>
        </Card>
      </div>
    </>
  );
}


