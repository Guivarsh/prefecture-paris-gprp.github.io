import { useState } from 'react';
import { Award, ClipboardCheck, GraduationCap, Plus, Star, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/DataTable';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { Pill, Tabs, useTab } from './ui';

export interface Training { id: string; name: string; kind: 'formation' | 'habilitation'; description: string | null; validity_months: number | null; active: boolean }
export interface AgentTraining { id: string; agent_id: string; training_id: string; obtained_on: string; expires_on: string | null; trainer_name: string | null; note: string | null; revoked_at: string | null; revoked_reason: string | null }
export interface Evaluation { id: string; agent_id: string; kind: 'annuelle' | 'fin_essai' | 'autre'; title: string; held_on: string; evaluator_name: string | null; scores: Record<string, number>;
  strengths: string | null; improvements: string | null; objectives: { texte: string }[]; opinion: string | null; status: 'brouillon' | 'partagee' | 'signee'; agent_comment: string | null; acknowledged_at: string | null }
interface AgentLite { id: string; first_name: string; last_name: string; matricule: string; departure_date: string | null }

const EVAL_KIND = { annuelle: 'Entretien annuel', fin_essai: 'Fin de période d’essai', autre: 'Autre entretien' } as const;
const EVAL_STATUS = { brouillon: { l: 'Brouillon', t: 'neutral' }, partagee: { l: 'À signer par l’agent', t: 'warning' }, signee: { l: 'Signé', t: 'success' } } as const;
const today = () => new Date().toISOString().slice(0, 10);
const soon = (d: string | null) => !!d && d <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);

export function trainingState(a: AgentTraining): { l: string; t: 'success' | 'warning' | 'danger' | 'neutral' } {
  if (a.revoked_at) return { l: 'Retirée', t: 'neutral' };
  if (a.expires_on && a.expires_on < today()) return { l: 'Expirée', t: 'danger' };
  if (soon(a.expires_on)) return { l: `Expire le ${formatDate(a.expires_on)}`, t: 'warning' };
  return { l: a.expires_on ? `Valide jusqu’au ${formatDate(a.expires_on)}` : 'Valide', t: 'success' };
}
const agentName = (a?: AgentLite) => (a ? `${a.first_name} ${a.last_name.toUpperCase()}` : '—');

async function loadAgents() {
  return unwrap(await supabase.from('agents').select('id, first_name, last_name, matricule, departure_date').order('last_name')) as AgentLite[];
}

// -----------------------------------------------------------------------------
// Formations et habilitations (rh.trainings)
// -----------------------------------------------------------------------------
const TTABS = ['agents', 'echeances', 'catalogue'] as const;

export function TrainingsPage() {
  const toast = useToast();
  const [tab, setTab] = useTab(TTABS, 'agents');
  const [edit, setEdit] = useState<Training | 'new' | null>(null);
  const [assign, setAssign] = useState(false);
  const q = useQuery(async () => {
    const [t, a, ag] = await Promise.all([supabase.from('trainings').select('*').order('name'), supabase.from('agent_trainings').select('*').order('obtained_on', { ascending: false }), loadAgents()]);
    return { trainings: unwrap(t) as Training[], list: unwrap(a) as AgentTraining[], agents: ag };
  }, []);
  return (
    <>
      <PageHeader eyebrow="Ressources humaines" title="Formations et habilitations" subtitle="Catalogue, formations suivies par les agents et habilitations à renouveler."
        actions={<><Button variant="secondary" onClick={() => setEdit('new')}><Plus /> Nouvelle formation</Button><Button onClick={() => setAssign(true)}><Award /> Enregistrer une formation suivie</Button></>} />
      <AsyncView state={q}>{(d) => {
        const tr = (id: string) => d.trainings.find((t) => t.id === id);
        const ag = (id: string) => d.agents.find((a) => a.id === id);
        const live = d.list.filter((a) => !a.revoked_at);
        const due = live.filter((a) => a.expires_on && soon(a.expires_on)).sort((x, y) => (x.expires_on! < y.expires_on! ? -1 : 1));
        return (
          <>
            <Tabs tabs={TTABS} labels={{ agents: 'Par agent', echeances: 'Échéances', catalogue: 'Catalogue' }} value={tab} onChange={setTab} counts={{ echeances: due.length }} />
            {tab === 'catalogue' && (d.trainings.length === 0 ? <EmptyState title="Catalogue vide">Ajoutez les formations et habilitations de la Préfecture.</EmptyState> :
              <DataTable rows={d.trainings} rowKey={(t) => t.id} onRowClick={setEdit} columns={[
                { key: 'n', header: 'Intitulé', value: (t) => t.name, render: (t) => <span className="font-medium">{t.name}</span> },
                { key: 'k', header: 'Type', value: (t) => t.kind, render: (t) => (t.kind === 'habilitation' ? 'Habilitation' : 'Formation') },
                { key: 'v', header: 'Validité', value: (t) => t.validity_months ?? 0, render: (t) => (t.validity_months ? `${t.validity_months} mois` : 'Permanente') },
                { key: 'c', header: 'Agents', value: (t) => live.filter((a) => a.training_id === t.id).length, render: (t) => live.filter((a) => a.training_id === t.id).length },
                { key: 'a', header: 'État', value: (t) => String(t.active), render: (t) => <Pill tone={t.active ? 'success' : 'neutral'}>{t.active ? 'Active' : 'Archivée'}</Pill> },
              ]} />)}
            {tab !== 'catalogue' && <DataTable rows={tab === 'echeances' ? due : d.list} rowKey={(a) => a.id} empty={tab === 'echeances' ? 'Rien n’expire dans les 30 jours' : 'Aucune formation enregistrée'} columns={[
              { key: 'ag', header: 'Agent', value: (a) => agentName(ag(a.agent_id)), render: (a) => <span className="font-medium">{agentName(ag(a.agent_id))}</span> },
              { key: 'f', header: 'Formation', value: (a) => tr(a.training_id)?.name ?? '', render: (a) => tr(a.training_id)?.name ?? '—' },
              { key: 'o', header: 'Obtenue le', value: (a) => a.obtained_on, render: (a) => formatDate(a.obtained_on) },
              { key: 'fo', header: 'Formateur', value: (a) => a.trainer_name ?? '', render: (a) => a.trainer_name ?? '—' },
              { key: 's', header: 'État', value: (a) => a.expires_on ?? '9', render: (a) => <Pill tone={trainingState(a).t}>{trainingState(a).l}</Pill> },
              { key: 'x', header: '', render: (a) => !a.revoked_at && <Button size="sm" variant="ghost" aria-label="Retirer" onClick={async () => {
                const reason = window.prompt('Motif du retrait :'); if (!reason) return;
                try { unwrap(await supabase.rpc('agent_training_revoke', { p_id: a.id, p_reason: reason })); await q.reload(); } catch (e) { toast('danger', errorMessage(e)); }
              }}><Trash2 /></Button> },
            ]} />}
            {edit && <TrainingForm t={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={async () => { setEdit(null); await q.reload(); }} />}
            {assign && <AssignForm trainings={d.trainings.filter((t) => t.active)} agents={d.agents.filter((a) => !a.departure_date)} onClose={() => setAssign(false)} onDone={async () => { setAssign(false); await q.reload(); }} />}
          </>);
      }}</AsyncView>
    </>
  );
}

function TrainingForm({ t, onClose, onDone }: { t: Training | null; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ name: t?.name ?? '', kind: t?.kind ?? 'formation', description: t?.description ?? '', validity: t?.validity_months ? String(t.validity_months) : '', active: t?.active ?? true });
  return (
    <Modal open title={t ? 'Modifier la formation' : 'Nouvelle formation'} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button disabled={!v.name.trim()} onClick={async () => {
        try { unwrap(await supabase.rpc('training_save', { p_id: t?.id ?? null, p_name: v.name, p_kind: v.kind, p_description: v.description, p_validity: v.validity ? Number(v.validity) : null, p_active: v.active })); await onDone(); }
        catch (e) { toast('danger', errorMessage(e)); }
      }}>Enregistrer</Button></>}>
      <div className="space-y-3">
        <TextField label="Intitulé" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <SelectField label="Type" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as Training['kind'] })}><option value="formation">Formation</option><option value="habilitation">Habilitation</option></SelectField>
        <TextField label="Validité (mois)" type="number" min={1} max={120} value={v.validity} onChange={(e) => setV({ ...v, validity: e.target.value })} hint="Vide : permanente. Sinon, une alerte est donnée 30 jours avant l’expiration." />
        <TextArea label="Description" rows={3} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Active</label>
      </div>
    </Modal>
  );
}

function AssignForm({ trainings, agents, onClose, onDone, agentId }: { trainings: Training[]; agents: AgentLite[]; onClose: () => void; onDone: () => Promise<void>; agentId?: string }) {
  const toast = useToast();
  const [v, setV] = useState({ agent: agentId ?? '', training: '', obtained: today(), trainer: '', note: '' });
  return (
    <Modal open title="Formation suivie" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button disabled={!v.agent || !v.training || !v.obtained} onClick={async () => {
        try { unwrap(await supabase.rpc('agent_training_add', { p_agent: v.agent, p_training: v.training, p_obtained: v.obtained, p_trainer: v.trainer, p_note: v.note })); toast('success', 'Formation enregistrée'); await onDone(); }
        catch (e) { toast('danger', errorMessage(e)); }
      }}>Enregistrer</Button></>}>
      <div className="space-y-3">
        {!agentId && <SelectField label="Agent" value={v.agent} onChange={(e) => setV({ ...v, agent: e.target.value })}><option value="">—</option>{agents.map((a) => <option key={a.id} value={a.id}>{agentName(a)} ({a.matricule})</option>)}</SelectField>}
        <SelectField label="Formation ou habilitation" value={v.training} onChange={(e) => setV({ ...v, training: e.target.value })}><option value="">—</option>{trainings.map((t) => <option key={t.id} value={t.id}>{t.name}{t.validity_months ? ` (${t.validity_months} mois)` : ''}</option>)}</SelectField>
        <TextField label="Obtenue le" type="date" value={v.obtained} onChange={(e) => setV({ ...v, obtained: e.target.value })} />
        <TextField label="Formateur" value={v.trainer} onChange={(e) => setV({ ...v, trainer: e.target.value })} />
        <TextArea label="Remarque" rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
      </div>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// Entretiens (rh.evaluations)
// -----------------------------------------------------------------------------
export function EvaluationsPage() {
  const toast = useToast();
  const [edit, setEdit] = useState<Evaluation | 'new' | null>(null);
  const [criteria, setCriteria] = useState<string[] | null>(null);
  const q = useQuery(async () => {
    const [e, ag, s] = await Promise.all([supabase.from('evaluations').select('*').order('held_on', { ascending: false }), loadAgents(), supabase.rpc('evaluation_settings')]);
    return { evals: unwrap(e) as Evaluation[], agents: ag, criteria: ((s.data as { criteres?: string[] } | null)?.criteres ?? []) };
  }, []);
  return (
    <>
      <PageHeader eyebrow="Ressources humaines" title="Entretiens" subtitle="Entretiens annuels et de fin d’essai : grille notée, objectifs, avis. L’agent lit et signe le compte rendu dans Mon espace."
        actions={<><Button variant="secondary" onClick={() => setCriteria(q.data?.criteria ?? [])}>Critères</Button><Button onClick={() => setEdit('new')}><Plus /> Nouvel entretien</Button></>} />
      <AsyncView state={q}>{(d) => (
        <>
          <DataTable rows={d.evals} rowKey={(e) => e.id} onRowClick={setEdit} empty="Aucun entretien" columns={[
            { key: 'ag', header: 'Agent', value: (e) => agentName(d.agents.find((a) => a.id === e.agent_id)), render: (e) => <span className="font-medium">{agentName(d.agents.find((a) => a.id === e.agent_id))}</span> },
            { key: 't', header: 'Entretien', value: (e) => e.title, render: (e) => <>{e.title}<span className="block text-xs text-muted">{EVAL_KIND[e.kind]}</span></> },
            { key: 'd', header: 'Date', value: (e) => e.held_on, render: (e) => formatDate(e.held_on) },
            { key: 'm', header: 'Moyenne', value: (e) => average(e.scores) ?? 0, render: (e) => (average(e.scores) != null ? `${average(e.scores)!.toFixed(1)} / 5` : '—') },
            { key: 'ev', header: 'Évaluateur', value: (e) => e.evaluator_name ?? '', render: (e) => e.evaluator_name ?? '—' },
            { key: 's', header: 'Statut', value: (e) => e.status, render: (e) => <Pill tone={EVAL_STATUS[e.status].t}>{EVAL_STATUS[e.status].l}</Pill> },
          ]} />
          {edit && <EvaluationForm ev={edit === 'new' ? null : edit} agents={d.agents.filter((a) => !a.departure_date)} criteria={d.criteria} onClose={() => setEdit(null)} onDone={async () => { setEdit(null); await q.reload(); }} />}
          {criteria && <Modal open title="Critères de la grille" onClose={() => setCriteria(null)} footer={<>
            <Button variant="secondary" onClick={() => setCriteria(null)}>Annuler</Button>
            <Button onClick={async () => { try { unwrap(await supabase.rpc('evaluation_settings_save', { p_criteria: criteria.filter((c) => c.trim()) })); setCriteria(null); await q.reload(); toast('success', 'Critères enregistrés'); } catch (e) { toast('danger', errorMessage(e)); } }}>Enregistrer</Button></>}>
            <div className="space-y-2">{criteria.map((c, i) => (
              <div key={i} className="flex gap-2"><div className="flex-1"><TextField label={`Critère ${i + 1}`} value={c} onChange={(e) => setCriteria(criteria.map((x, j) => (j === i ? e.target.value : x)))} /></div>
                <Button variant="ghost" className="self-end" aria-label="Supprimer le critère" onClick={() => setCriteria(criteria.filter((_, j) => j !== i))}><Trash2 /></Button></div>))}
              {criteria.length < 15 && <Button size="sm" variant="secondary" onClick={() => setCriteria([...criteria, ''])}><Plus /> Ajouter un critère</Button>}
              <p className="text-xs text-muted">Chaque critère est noté de 1 à 5. Les entretiens déjà faits gardent leurs notes.</p></div>
          </Modal>}
        </>)}</AsyncView>
    </>
  );
}

export const average = (s: Record<string, number>) => { const v = Object.values(s ?? {}); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

function EvaluationForm({ ev, agents, criteria, onClose, onDone }: { ev: Evaluation | null; agents: AgentLite[]; criteria: string[]; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const ro = !!ev && ev.status !== 'brouillon';
  const crit = Array.from(new Set([...criteria, ...Object.keys(ev?.scores ?? {})]));
  const [v, setV] = useState({ agent: ev?.agent_id ?? '', kind: ev?.kind ?? 'annuelle', title: ev?.title ?? `Entretien annuel ${new Date().getFullYear()}`, held: ev?.held_on ?? today(),
    scores: { ...(ev?.scores ?? {}) } as Record<string, number>, strengths: ev?.strengths ?? '', improvements: ev?.improvements ?? '', objectives: (ev?.objectives ?? []).map((o) => o.texte), opinion: ev?.opinion ?? '' });
  const [busy, setBusy] = useState(false);
  async function save(share: boolean) {
    setBusy(true);
    try {
      const id = unwrap(await supabase.rpc('evaluation_save', { p_id: ev?.id ?? null, p_agent: v.agent, p_kind: v.kind, p_title: v.title, p_held_on: v.held, p_scores: v.scores,
        p_strengths: v.strengths, p_improvements: v.improvements, p_objectives: v.objectives.filter((o) => o.trim()).map((texte) => ({ texte })), p_opinion: v.opinion })) as string;
      if (share) unwrap(await supabase.rpc('evaluation_share', { p_id: id }));
      toast('success', share ? 'Compte rendu transmis à l’agent' : 'Brouillon enregistré'); await onDone();
    } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
  }
  return (
    <Modal open size="lg" title={ev ? ev.title : 'Nouvel entretien'} onClose={() => !busy && onClose()} footer={ro ? <Button onClick={onClose}>Fermer</Button> : <>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button variant="secondary" loading={busy} disabled={!v.agent || !v.title.trim()} onClick={() => save(false)}>Enregistrer le brouillon</Button>
      <Button loading={busy} disabled={!v.agent || !v.title.trim()} onClick={() => { if (window.confirm('Transmettre le compte rendu à l’agent ? Il ne sera plus modifiable.')) void save(true); }}>Transmettre à l’agent</Button></>}>
      <fieldset disabled={ro} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Agent" value={v.agent} onChange={(e) => setV({ ...v, agent: e.target.value })}><option value="">—</option>{agents.map((a) => <option key={a.id} value={a.id}>{agentName(a)}</option>)}</SelectField>
          <SelectField label="Type" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as Evaluation['kind'] })}>{Object.entries(EVAL_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
          <TextField label="Intitulé" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
          <TextField label="Date de l’entretien" type="date" value={v.held} onChange={(e) => setV({ ...v, held: e.target.value })} />
        </div>
        <div>
          <p className="field-label">Grille d’évaluation (1 = insuffisant, 5 = excellent)</p>
          <ul className="divide-y divide-border rounded-lg border border-border">{crit.map((c) => (
            <li key={c} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm"><span>{c}</span>
              <span className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" aria-label={`${c} : ${n}`} aria-pressed={v.scores[c] === n} onClick={() => setV({ ...v, scores: { ...v.scores, [c]: n } })}
                  className={`h-8 w-8 rounded-md border text-sm font-semibold ${v.scores[c] === n ? 'border-primary bg-primary text-white' : 'border-border hover:bg-surface-2'}`}>{n}</button>))}</span>
            </li>))}</ul>
        </div>
        <TextArea label="Points forts" rows={2} value={v.strengths} onChange={(e) => setV({ ...v, strengths: e.target.value })} />
        <TextArea label="Axes d’amélioration" rows={2} value={v.improvements} onChange={(e) => setV({ ...v, improvements: e.target.value })} />
        <div>
          <p className="field-label">Objectifs</p>
          <div className="space-y-2">{v.objectives.map((o, i) => (
            <div key={i} className="flex gap-2"><input className="field-input flex-1" aria-label={`Objectif ${i + 1}`} value={o} onChange={(e) => setV({ ...v, objectives: v.objectives.map((x, j) => (j === i ? e.target.value : x)) })} />
              {!ro && <Button variant="ghost" aria-label="Supprimer l’objectif" onClick={() => setV({ ...v, objectives: v.objectives.filter((_, j) => j !== i) })}><Trash2 /></Button>}</div>))}
            {!ro && <Button size="sm" variant="secondary" onClick={() => setV({ ...v, objectives: [...v.objectives, ''] })}><Plus /> Ajouter un objectif</Button>}</div>
        </div>
        <TextArea label="Avis du supérieur" rows={3} value={v.opinion} onChange={(e) => setV({ ...v, opinion: e.target.value })} />
      </fieldset>
      {ev?.status === 'signee' && <p className="mt-3 rounded-lg bg-surface-2 p-3 text-sm">Signé par l’agent le {formatDate(ev.acknowledged_at)}{ev.agent_comment ? <> — « {ev.agent_comment} »</> : ''}</p>}
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// Côté agent (Mon espace) et fiche agent
// -----------------------------------------------------------------------------
export function DevelopmentCards({ agentId, self }: { agentId: string; self?: boolean }) {
  const toast = useToast();
  const { can } = useAuth();
  const [assign, setAssign] = useState(false);
  const [sign, setSign] = useState<Evaluation | null>(null);
  const [view, setView] = useState<Evaluation | null>(null);
  const [comment, setComment] = useState('');
  const q = useQuery(async () => {
    const [a, t, e] = await Promise.all([supabase.from('agent_trainings').select('*').eq('agent_id', agentId).order('obtained_on', { ascending: false }),
      supabase.from('trainings').select('*').order('name'), supabase.from('evaluations').select('*').eq('agent_id', agentId).order('held_on', { ascending: false })]);
    return { list: unwrap(a) as AgentTraining[], trainings: unwrap(t) as Training[], evals: (e.data ?? []) as Evaluation[] };
  }, [agentId]);
  return (
    <AsyncView state={q}>{(d) => (
      <>
        <Card title={self ? 'Mes formations et habilitations' : 'Formations et habilitations'} icon={<GraduationCap />}
          actions={!self && can({ any: ['rh.trainings'] }) && <Button size="sm" variant="secondary" onClick={() => setAssign(true)}><Plus /> Ajouter</Button>}>
          {d.list.length === 0 ? <p className="text-sm text-muted">Aucune formation enregistrée.</p> : (
            <ul className="divide-y divide-border text-sm">{d.list.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 py-2"><span className="flex-1 font-medium">{d.trainings.find((t) => t.id === a.training_id)?.name}</span>
                <span className="text-xs text-muted">{formatDate(a.obtained_on)}</span><Pill tone={trainingState(a).t}>{trainingState(a).l}</Pill></li>))}</ul>)}
        </Card>
        {(self || can({ any: ['rh.evaluations'] })) && <Card title={self ? 'Mes entretiens' : 'Entretiens'} icon={<ClipboardCheck />}>
          {d.evals.length === 0 ? <p className="text-sm text-muted">Aucun entretien.</p> : (
            <ul className="divide-y divide-border text-sm">{d.evals.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 py-2">
                <button type="button" className="flex-1 text-left font-medium text-primary hover:underline" onClick={() => setView(e)}>{e.title}</button>
                <span className="text-xs text-muted">{formatDate(e.held_on)}</span><Pill tone={EVAL_STATUS[e.status].t}>{EVAL_STATUS[e.status].l}</Pill>
                {self && e.status === 'partagee' && <Button size="sm" onClick={() => { setComment(''); setSign(e); }}>Lire et signer</Button>}
              </li>))}</ul>)}
        </Card>}
        {assign && <AssignForm agentId={agentId} trainings={d.trainings.filter((t) => t.active)} agents={[]} onClose={() => setAssign(false)} onDone={async () => { setAssign(false); await q.reload(); }} />}
        {(view || sign) && <Modal open size="lg" title={(view ?? sign)!.title} onClose={() => { setView(null); setSign(null); }} footer={sign ? <>
          <Button variant="secondary" onClick={() => setSign(null)}>Plus tard</Button>
          <Button onClick={async () => { try { unwrap(await supabase.rpc('evaluation_acknowledge', { p_id: sign.id, p_comment: comment })); setSign(null); toast('success', 'Compte rendu signé'); await q.reload(); } catch (e) { toast('danger', errorMessage(e)); } }}>Je signe le compte rendu</Button></> : undefined}>
          <EvaluationView ev={(view ?? sign)!} />
          {sign && <div className="mt-4"><TextArea label="Votre commentaire (facultatif)" rows={3} value={comment} onChange={(e) => setComment(e.target.value)} /></div>}
        </Modal>}
      </>)}</AsyncView>
  );
}

function EvaluationView({ ev }: { ev: Evaluation }) {
  const avg = average(ev.scores);
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">{EVAL_KIND[ev.kind]} du {formatDate(ev.held_on)} · par {ev.evaluator_name ?? '—'}{avg != null ? ` · moyenne ${avg.toFixed(1)} / 5` : ''}</p>
      <ul className="divide-y divide-border rounded-lg border border-border">{Object.entries(ev.scores).map(([k, n]) => (
        <li key={k} className="flex justify-between px-3 py-1.5"><span>{k}</span><span className="flex text-amber-500">{[1, 2, 3, 4, 5].map((i) => <Star key={i} className={`h-4 w-4 ${i <= n ? 'fill-current' : 'opacity-30'}`} />)}</span></li>))}</ul>
      {ev.strengths && <p><b>Points forts :</b> {ev.strengths}</p>}
      {ev.improvements && <p><b>Axes d’amélioration :</b> {ev.improvements}</p>}
      {ev.objectives.length > 0 && <div><b>Objectifs :</b><ul className="ml-5 list-disc">{ev.objectives.map((o, i) => <li key={i}>{o.texte}</li>)}</ul></div>}
      {ev.opinion && <p><b>Avis du supérieur :</b> {ev.opinion}</p>}
      {ev.status === 'signee' && <p className="rounded-lg bg-surface-2 p-2">Signé le {formatDate(ev.acknowledged_at)}{ev.agent_comment ? ` — « ${ev.agent_comment} »` : ''}</p>}
    </div>
  );
}
