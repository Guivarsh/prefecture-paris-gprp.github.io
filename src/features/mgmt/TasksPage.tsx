import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ClipboardList, ListTodo, Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { Pill, Tabs, useTab } from './ui';

interface Task { id: string; title: string; description: string | null; assignee_profile: string | null; assignee_service: string | null; due_on: string | null; priority: 'normale' | 'haute' | 'urgente';
  status: 'a_faire' | 'en_cours' | 'faite' | 'annulee'; link: string | null; created_by: string | null; created_by_name: string | null; created_at: string; done_at: string | null; done_by_name: string | null }
export interface TodoItem { cle: string; libelle: string; nombre: number; lien: string; priorite: 'normale' | 'haute' }
const PRIO = { normale: { l: 'Normale', t: 'neutral' }, haute: { l: 'Haute', t: 'warning' }, urgente: { l: 'Urgente', t: 'danger' } } as const;
const STATUS = { a_faire: 'À faire', en_cours: 'En cours', faite: 'Faite', annulee: 'Annulée' } as const;

/** Carte « À faire » du tableau de bord : éléments calculés + tâches. */
export function TodoCard({ tasksLink = true }: { tasksLink?: boolean }) {
  const [items, setItems] = useState<TodoItem[] | null>(null);
  useEffect(() => { supabase.rpc('my_todo').then(({ data }) => setItems((data ?? []) as TodoItem[])); }, []);
  if (!items) return null;
  return (
    <Card title="À faire" icon={<ListTodo />} actions={tasksLink && <Link to="/taches" className="text-sm font-medium text-primary hover:underline">Mes tâches</Link>}>
      {items.length === 0 ? <p className="flex items-center gap-2 text-sm text-muted"><CheckCircle2 className="h-4 w-4 text-success" /> Rien en attente.</p> : (
        <ul className="-my-1 divide-y divide-border">{items.map((i) => (
          <li key={i.cle}><Link to={i.lien} className="flex items-center gap-3 py-2.5 text-sm hover:underline">
            <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold text-white ${i.priorite === 'haute' ? 'bg-red-600' : 'bg-primary'}`}>{i.nombre}</span>
            <span className="flex-1">{i.libelle}</span></Link></li>))}</ul>)}
    </Card>
  );
}

const TABS = ['moi', 'service', 'donnees', 'toutes'] as const;

export function TasksPage() {
  const { profile, can } = useAuth();
  const manage = can({ all: ['tasks.manage'] });
  const toast = useToast();
  const [tab, setTab] = useTab(TABS, 'moi');
  const [edit, setEdit] = useState<Task | 'new' | null>(null);
  const [showDone, setShowDone] = useState(false);
  const q = useQuery(async () => {
    const [t, s, p] = await Promise.all([supabase.from('tasks').select('*').order('due_on', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false }).limit(500),
      supabase.from('services').select('id, name').order('sort_order'), supabase.rpc('task_people')]);
    return { tasks: unwrap(t) as Task[], services: (s.data ?? []) as { id: string; name: string }[], people: ((p.data ?? []) as { profile_id?: string | null; full_name: string }[]).filter((x) => x.profile_id) };
  }, []);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <PageHeader eyebrow="Général" title="Tâches et rappels" subtitle="Vos tâches, celles de votre service et celles que vous avez confiées." actions={<Button onClick={() => setEdit('new')}><Plus /> Nouvelle tâche</Button>} />
      <AsyncView state={q}>{(d) => {
        const tabs = TABS.filter((t) => t !== 'toutes' || manage);
        const list = d.tasks.filter((t) => (showDone || ['a_faire', 'en_cours'].includes(t.status)) && (
          tab === 'moi' ? t.assignee_profile === profile?.id : tab === 'service' ? !!t.assignee_service : tab === 'donnees' ? t.created_by === profile?.id && t.assignee_profile !== profile?.id : true));
        const who = (t: Task) => t.assignee_service ? `Service ${d.services.find((s) => s.id === t.assignee_service)?.name ?? ''}` : d.people.find((p) => p.profile_id === t.assignee_profile)?.full_name ?? (t.assignee_profile === profile?.id ? 'Moi' : '—');
        return (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Tabs tabs={tabs} labels={{ moi: 'Mes tâches', service: 'Mon service', donnees: 'Confiées par moi', toutes: 'Toutes' }} value={tab} onChange={setTab} />
              <label className="mb-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Terminées et annulées</label>
            </div>
            {list.length === 0 ? <EmptyState title="Aucune tâche">Les tâches qui vous sont confiées apparaissent ici.</EmptyState> : (
              <ul className="space-y-2">{list.map((t) => {
                const late = t.due_on && t.due_on < today && ['a_faire', 'en_cours'].includes(t.status);
                return (
                  <li key={t.id} className={`rounded-xl border bg-surface p-3 shadow-card ${late ? 'border-red-300' : 'border-border'}`}>
                    <div className="flex flex-wrap items-start gap-3">
                      <input type="checkbox" aria-label="Terminée" className="mt-1 h-4 w-4" checked={t.status === 'faite'} disabled={t.status === 'annulee'}
                        onChange={async (e) => { try { unwrap(await supabase.rpc('task_set_status', { p_id: t.id, p_status: e.target.checked ? 'faite' : 'a_faire' })); await q.reload(); } catch (er) { toast('danger', errorMessage(er)); } }} />
                      <div className="min-w-0 flex-1">
                        <p className={`font-medium ${t.status === 'faite' ? 'text-muted line-through' : ''}`}>{t.title}</p>
                        {t.description && <p className="mt-0.5 whitespace-pre-wrap text-sm text-muted">{t.description}</p>}
                        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                          <span>Pour : {who(t)}</span><span>De : {t.created_by_name ?? '—'}</span>
                          {t.due_on && <span className={late ? 'font-semibold text-red-700' : ''}>Échéance : {formatDate(t.due_on)}{late ? ' (en retard)' : ''}</span>}
                          {t.done_at && <span>Faite le {formatDate(t.done_at)} par {t.done_by_name}</span>}
                          {t.link && <Link className="text-primary underline" to={t.link}>Ouvrir</Link>}
                        </p>
                      </div>
                      <Pill tone={PRIO[t.priority].t}>{PRIO[t.priority].l}</Pill>
                      <Pill tone={t.status === 'faite' ? 'success' : t.status === 'en_cours' ? 'info' : 'neutral'}>{STATUS[t.status]}</Pill>
                      {t.status === 'a_faire' && <Button size="sm" variant="ghost" onClick={async () => { await supabase.rpc('task_set_status', { p_id: t.id, p_status: 'en_cours' }); await q.reload(); }}>Commencer</Button>}
                      {(t.created_by === profile?.id || manage) && t.status !== 'annulee' && <>
                        <Button size="sm" variant="ghost" onClick={() => setEdit(t)}>Modifier</Button>
                        <Button size="sm" variant="ghost" onClick={async () => { try { unwrap(await supabase.rpc('task_set_status', { p_id: t.id, p_status: 'annulee' })); await q.reload(); } catch (er) { toast('danger', errorMessage(er)); } }}>Annuler</Button>
                      </>}
                    </div>
                  </li>);
              })}</ul>)}
            {edit && <TaskForm task={edit === 'new' ? null : edit} manage={manage} services={d.services} people={d.people} onClose={() => setEdit(null)} onDone={async () => { setEdit(null); await q.reload(); }} />}
          </>);
      }}</AsyncView>
    </>
  );
}

function TaskForm({ task, manage, services, people, onClose, onDone }: { task: Task | null; manage: boolean; services: { id: string; name: string }[]; people: { profile_id?: string | null; full_name: string }[]; onClose: () => void; onDone: () => Promise<void> }) {
  const { profile } = useAuth();
  const toast = useToast();
  const [v, setV] = useState({ title: task?.title ?? '', description: task?.description ?? '', target: task?.assignee_service ? `s:${task.assignee_service}` : `p:${task?.assignee_profile ?? profile?.id ?? ''}`,
    due: task?.due_on ?? '', priority: task?.priority ?? 'normale', link: task?.link ?? '' });
  const [busy, setBusy] = useState(false);
  const options = useMemo(() => [{ v: `p:${profile?.id}`, l: 'Moi-même' }, ...(manage ? [...people.filter((p) => p.profile_id !== profile?.id).map((p) => ({ v: `p:${p.profile_id}`, l: p.full_name })),
    ...services.map((s) => ({ v: `s:${s.id}`, l: `Service : ${s.name}` }))] : [])], [manage, people, services, profile?.id]);
  return (
    <Modal open title={task ? 'Modifier la tâche' : 'Nouvelle tâche'} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!v.title.trim()} onClick={async () => {
        setBusy(true);
        try {
          unwrap(await supabase.rpc('task_save', { p_id: task?.id ?? null, p_title: v.title, p_description: v.description, p_assignee_profile: v.target.startsWith('p:') ? v.target.slice(2) : null,
            p_assignee_service: v.target.startsWith('s:') ? v.target.slice(2) : null, p_due: v.due || null, p_priority: v.priority, p_link: v.link || null }));
          toast('success', 'Tâche enregistrée'); await onDone();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Enregistrer</Button></>}>
      <div className="space-y-3">
        <TextField label="Intitulé" required maxLength={160} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
        <TextArea label="Détails" rows={3} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Pour" value={v.target} onChange={(e) => setV({ ...v, target: e.target.value })} hint={manage ? undefined : 'Seules les personnes autorisées confient des tâches à d’autres.'}>
            {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
          </SelectField>
          <SelectField label="Priorité" value={v.priority} onChange={(e) => setV({ ...v, priority: e.target.value as Task['priority'] })}>
            <option value="normale">Normale</option><option value="haute">Haute</option><option value="urgente">Urgente</option>
          </SelectField>
          <TextField label="Échéance" type="date" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} />
          <TextField label="Lien vers une page du site (facultatif)" placeholder="/rh/agents" value={v.link} onChange={(e) => setV({ ...v, link: e.target.value })} />
        </div>
      </div>
    </Modal>
  );
}

export const TasksIcon = ClipboardList;
