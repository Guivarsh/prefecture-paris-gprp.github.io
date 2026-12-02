import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { GitMerge, NotebookPen } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDate, formatDateTime } from '@/lib/format';
import type { SecurityNote, Visit, VisitItem } from '@/types/db';
import { ITEM_STATUS } from './RegistryPage';
import { VisitorPhoto } from './VisitorPhoto';

interface Visitor { id: string; ref: string; last_name: string; first_name: string | null; birth_date: string | null; discord_id: string | null; organization: string | null; quality: string | null; merged_into: string | null; created_at: string;
  sex: string | null; nationality: string | null; height_cm: number | null; id_number: string | null; photo_path: string | null }

/** Dossier visiteur centralisé (§26) : identité, passages, objets, notes, incidents. */
export function VisitorPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const [note, setNote] = useState<{ corrects?: SecurityNote } | null>(null);
  const [merge, setMerge] = useState(false);
  const q = useQuery(async () => {
    const [v, vis, n] = await Promise.all([
      supabase.from('visitors').select('*').eq('id', id).maybeSingle(),
      supabase.from('visits_registry').select('*').eq('visitor_id', id).order('arrived_at', { ascending: false }),
      supabase.from('security_notes').select('*').eq('visitor_id', id).order('created_at', { ascending: false }),
    ]);
    const visits = unwrap(vis) as Visit[];
    const items = visits.length ? unwrap(await supabase.from('visit_items').select('*').in('visit_id', visits.map((x) => x.id))) as VisitItem[] : [];
    const visitNotes = visits.length ? unwrap(await supabase.from('security_notes').select('*').in('visit_id', visits.map((x) => x.id)).order('created_at', { ascending: false })) as SecurityNote[] : [];
    return { visitor: unwrap(v) as Visitor | null, visits, items, notes: [...(unwrap(n) as SecurityNote[]), ...visitNotes] };
  }, [id]);
  return (
    <AsyncView state={q}>{({ visitor, visits, items, notes }) => !visitor ? <Alert tone="danger">Fiche introuvable ou accès refusé.</Alert> : (<>
      <PageHeader eyebrow="Sécurité · fiche visiteur" title={`${visitor.first_name ?? ''} ${visitor.last_name}`.trim()}
        subtitle={<span className="font-mono">{visitor.ref}</span>}
        actions={<>{can({ all: ['security.notes'] }) && <Button variant="secondary" onClick={() => setNote({})}><NotebookPen /> Ajouter une note</Button>}
          {can({ all: ['security.watchlist_write'] }) && !visitor.merged_into && <Button variant="secondary" onClick={() => setMerge(true)}><GitMerge /> Rapprocher une fiche</Button>}</>} />
      {visitor.merged_into && <div className="mb-4"><Alert tone="info">Fiche rapprochée de <Link className="underline" to={`/securite/visiteurs/${visitor.merged_into}`}>la fiche principale</Link>.</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <Card title="Identité enregistrée">
          {visitor.photo_path && <div className="mb-3"><VisitorPhoto path={visitor.photo_path} className="h-40 w-32" /></div>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-sm">
            <dt className="text-muted">Naissance</dt><dd>{formatDate(visitor.birth_date)}</dd>
            {visitor.id_number && <><dt className="text-muted">Pièce d’identité</dt><dd className="font-mono text-xs">{visitor.id_number}</dd></>}
            {(visitor.sex || visitor.nationality || visitor.height_cm) && <><dt className="text-muted">Signalement</dt><dd>{[visitor.sex && `Sexe ${visitor.sex}`, visitor.nationality, visitor.height_cm && `${visitor.height_cm} cm`].filter(Boolean).join(' · ')}</dd></>}
            <dt className="text-muted">Discord</dt><dd className="font-mono text-xs">{visitor.discord_id ?? '—'}</dd>
            <dt className="text-muted">Organisme</dt><dd>{visitor.organization ?? '—'}</dd>
            <dt className="text-muted">Qualité</dt><dd>{visitor.quality ?? '—'}</dd>
            <dt className="text-muted">Créée le</dt><dd>{formatDateTime(visitor.created_at)}</dd>
          </dl>
        </Card>
        <Card title={`Passages (${visits.length})`}>
          <ul className="space-y-3 text-sm">{visits.map((v) => (
            <li key={v.id} className="rounded-lg border border-border p-3">
              <p className="flex flex-wrap items-center gap-2"><strong>{formatDateTime(v.arrived_at)}</strong> <span className="text-muted">→ {v.departed_at ? formatDateTime(v.departed_at) : 'présent'}</span>
                <Badge>{v.kind === 'rendez_vous' ? 'Rendez-vous' : 'Spontané'}</Badge>{v.match_status === 'confirme' && <Badge tone="danger">Signalé</Badge>}</p>
              <p>{v.reason}</p>
              {items.filter((i) => i.visit_id === v.id).map((i) => <p key={i.id} className="text-xs">{i.receipt} · {i.item_type} — <Badge tone={ITEM_STATUS[i.status].tone}>{ITEM_STATUS[i.status].label}</Badge></p>)}
            </li>))}</ul>
        </Card>
        <Card title="Notes de sécurité" className="lg:col-span-2">
          {notes.length === 0 ? <p className="text-sm text-muted">Aucune note accessible.</p> : (
            <ul className="space-y-3">{notes.map((n) => {
              const corrected = notes.some((x) => x.corrects_id === n.id);
              return (
                <li key={n.id} className={`rounded-lg border p-3 text-sm ${corrected ? 'border-dashed border-border opacity-70' : 'border-border'}`}>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted"><strong className="text-ink">{n.author_name}</strong> · {formatDateTime(n.created_at)} · <Badge>{n.category}</Badge>
                    {n.confidentiality === 'restreint' && <Badge tone="danger">Restreint</Badge>}{corrected && <Badge tone="warning">Corrigée</Badge>}
                    {n.corrects_id && <Badge tone="info">Correction : {n.correction_reason}</Badge>}</p>
                  <p className="mt-1 whitespace-pre-wrap">{n.body}</p>
                  {!corrected && can({ all: ['security.notes'] }) && <Button size="sm" variant="ghost" className="mt-1" onClick={() => setNote({ corrects: n })}>Corriger</Button>}
                </li>);
            })}</ul>)}
        </Card>
      </div>
      {note && <NoteModal visitorId={visitor.id} corrects={note.corrects} onClose={() => setNote(null)} onDone={q.reload} canRestricted={can({ all: ['security.watchlist'] })} />}
      {merge && <MergeModal keepId={visitor.id} onClose={() => setMerge(false)} onDone={async () => { toast('success', 'Fiches rapprochées'); await q.reload(); }} />}
    </>)}</AsyncView>
  );
}

function NoteModal({ visitorId, corrects, canRestricted, onClose, onDone }: { visitorId: string; corrects?: SecurityNote; canRestricted: boolean; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ category: corrects?.category ?? 'observation', confidentiality: corrects?.confidentiality ?? 'standard', body: corrects?.body ?? '', reason: '' });
  return (
    <Modal open title={corrects ? 'Corriger la note' : 'Nouvelle note'} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button disabled={!v.body.trim() || (!!corrects && !v.reason.trim())} onClick={async () => {
        try {
          unwrap(await supabase.rpc('security_note_add', { p_target: 'visitor', p_target_id: visitorId, p_category: v.category, p_confidentiality: v.confidentiality,
            p_body: v.body, p_corrects: corrects?.id ?? null, p_correction_reason: v.reason || null }));
          toast('success', 'Note enregistrée'); await onDone(); onClose();
        } catch (e) { toast('danger', errorMessage(e)); }
      }}>Enregistrer</Button></>}>
      {corrects && <Alert tone="info">La note d’origine est conservée ; la correction lui est rattachée.</Alert>}
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Catégorie" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })}>
          {['observation', 'comportement', 'consigne', 'controle', 'autre'].map((c) => <option key={c} value={c}>{c}</option>)}</SelectField>
        <SelectField label="Confidentialité" value={v.confidentiality} onChange={(e) => setV({ ...v, confidentiality: e.target.value as 'standard' | 'restreint' })}>
          <option value="standard">Standard</option>{canRestricted && <option value="restreint">Restreinte</option>}</SelectField>
      </div>
      <TextArea label="Note" required value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} />
      {corrects && <TextField label="Motif de la correction" required value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />}
    </Modal>
  );
}

function MergeModal({ keepId, onClose, onDone }: { keepId: string; onClose: () => void; onDone: () => Promise<void> }) {
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<Visitor | null>(null);
  const q = useQuery(async () => search.trim().length < 2 ? [] : unwrap(await supabase.from('visitors').select('*').ilike('last_name', `%${search.trim()}%`).is('merged_into', null).neq('id', keepId).limit(20)) as Visitor[], [search]);
  return (
    <Modal open title="Rapprocher une autre fiche" onClose={onClose}>
      <Alert tone="warning">Aucun rapprochement n’est automatique. Vérifiez qu’il s’agit bien de la même personne : l’opération est motivée et journalisée.</Alert>
      <TextField label="Rechercher par nom" value={search} onChange={(e) => setSearch(e.target.value)} />
      <ul className="divide-y divide-border text-sm">{(q.data ?? []).map((v) => (
        <li key={v.id} className="flex items-center justify-between py-2"><span>{v.first_name} {v.last_name} · {formatDate(v.birth_date)} · <span className="font-mono text-xs">{v.ref}</span></span>
          <Button size="sm" variant="secondary" onClick={() => setTarget(v)}>Rapprocher</Button></li>))}</ul>
      {target && <ConfirmDialog open title="Confirmer le rapprochement" reason="required" tone="danger"
        message={<>Les passages de <strong>{target.first_name} {target.last_name}</strong> ({target.ref}) seront regroupés sur cette fiche. La fiche rapprochée est conservée.</>}
        onClose={() => setTarget(null)} onConfirm={async (r) => { unwrap(await supabase.rpc('visitor_merge', { p_keep: keepId, p_merge: target.id, p_reason: r })); await onDone(); onClose(); }} />}
    </Modal>
  );
}
