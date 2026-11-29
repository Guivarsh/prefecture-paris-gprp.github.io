import { useState } from 'react';
import { Plus, ShieldAlert, TriangleAlert } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { DataTable } from '@/components/ui/DataTable';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDate, formatDateTime } from '@/lib/format';
import type { WatchEntry } from '@/types/db';

interface Level { code: string; label: string; severity: number }
interface Check { id: number; visit_id: string; entry_id: string; match: string; criteria: string[]; decision: string | null; created_at: string }
const STATUS: Record<WatchEntry['status'], { label: string; tone: 'warning' | 'danger' | 'neutral' | 'info' }> = {
  a_valider: { label: 'À valider', tone: 'warning' }, actif: { label: 'Actif', tone: 'danger' }, leve: { label: 'Levé', tone: 'neutral' },
  expire: { label: 'Expiré', tone: 'neutral' }, rejete: { label: 'Rejeté', tone: 'neutral' },
};

export function WatchlistPage() {
  const { can, session } = useAuth();
  const toast = useToast();
  const write = can({ all: ['security.watchlist_write'] });
  const [edit, setEdit] = useState<Partial<WatchEntry> | null>(null);
  const [act, setAct] = useState<{ e: WatchEntry; action: 'valider' | 'lever' | 'rejeter' } | null>(null);
  const [decide, setDecide] = useState<{ c: Check; decision: 'confirmee' | 'ecartee' } | null>(null);
  const q = useQuery(async () => {
    const [e, l, c] = await Promise.all([
      supabase.from('watchlist_entries').select('*').order('created_at', { ascending: false }),
      supabase.from('watchlist_levels').select('*').order('severity'),
      can({ all: ['security.watchlist'] }) ? supabase.from('watchlist_checks').select('*').is('decision', null).eq('match', 'a_verifier').order('created_at', { ascending: false }) : Promise.resolve({ data: [], error: null }),
    ]);
    return { entries: unwrap(e) as WatchEntry[], levels: unwrap(l) as Level[], checks: unwrap(c) as Check[] };
  }, []);
  return (
    <>
      <PageHeader eyebrow="Sécurité" title="Signalements" subtitle="Accès restreint. Un signalement n’est actif qu’après validation par une seconde personne habilitée."
        actions={write && <Button onClick={() => setEdit({ level: 'vigilance' })}><Plus /> Nouveau signalement</Button>} />
      <AsyncView state={q}>{({ entries, levels, checks }) => (<div className="space-y-6">
        {checks.length > 0 && (
          <Card title="Correspondances à vérifier" icon={<TriangleAlert />}>
            <ul className="divide-y divide-border text-sm">{checks.map((c) => {
              const e = entries.find((x) => x.id === c.entry_id);
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-3 py-2.5">
                  <span className="flex-1">{formatDateTime(c.created_at)} — ressemblance avec <strong>{e?.ref}</strong> ({e?.first_name} {e?.last_name}) sur : {c.criteria.join(', ')}</span>
                  <Button size="sm" variant="danger" onClick={() => setDecide({ c, decision: 'confirmee' })}>Confirmer</Button>
                  <Button size="sm" variant="secondary" onClick={() => setDecide({ c, decision: 'ecartee' })}>Écarter</Button>
                </li>);
            })}</ul>
          </Card>)}
        <Card padded>
          {entries.length === 0 ? <EmptyState icon={<ShieldAlert />} title="Aucun signalement" /> : (
            <DataTable rows={entries} rowKey={(e) => e.id} searchPlaceholder="Nom, référence, motif…" columns={[
              { key: 'r', header: 'Réf.', value: (e) => e.ref, render: (e) => <span className="font-mono text-xs">{e.ref}</span> },
              { key: 'n', header: 'Personne', value: (e) => `${e.last_name} ${e.first_name ?? ''} ${e.aliases.join(' ')}`, render: (e) => <span><strong>{e.first_name} {e.last_name}</strong>{e.birth_date && <span className="text-xs text-muted"> · {formatDate(e.birth_date)}</span>}</span> },
              { key: 'l', header: 'Niveau', value: (e) => levels.find((l) => l.code === e.level)?.severity, render: (e) => levels.find((l) => l.code === e.level)?.label },
              { key: 'm', header: 'Motif', value: (e) => e.reason, render: (e) => <span className="line-clamp-2">{e.reason}</span> },
              { key: 's', header: 'Statut', value: (e) => e.status, render: (e) => <Badge tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge> },
              { key: 'u', header: 'Jusqu’au', value: (e) => e.valid_until, render: (e) => formatDate(e.valid_until) },
              ...(write ? [{ key: 'a', header: '', render: (e: WatchEntry) => <span className="flex gap-1">
                {(e.status === 'a_valider' || e.status === 'actif') && <Button size="sm" variant="ghost" onClick={() => setEdit(e)}>Modifier</Button>}
                {e.status === 'a_valider' && e.created_by !== session?.user.id && <Button size="sm" onClick={() => setAct({ e, action: 'valider' })}>Valider</Button>}
                {e.status === 'a_valider' && <Button size="sm" variant="secondary" onClick={() => setAct({ e, action: 'rejeter' })}>Rejeter</Button>}
                {e.status === 'actif' && <Button size="sm" variant="secondary" onClick={() => setAct({ e, action: 'lever' })}>Lever</Button>}
              </span> }] : []),
            ]} />)}
        </Card>
        {edit && <EntryForm value={edit} levels={levels} onClose={() => setEdit(null)} onDone={q.reload} />}
        {act && <ConfirmDialog open title={act.action === 'valider' ? 'Valider le signalement' : act.action === 'lever' ? 'Lever le signalement' : 'Rejeter le signalement'}
          reason={act.action === 'valider' ? undefined : 'required'} tone={act.action === 'valider' ? 'primary' : 'danger'}
          message={<>{act.e.ref} — {act.e.first_name} {act.e.last_name}</>} onClose={() => setAct(null)}
          onConfirm={async (r) => { unwrap(await supabase.rpc('watchlist_transition', { p_id: act.e.id, p_action: act.action, p_reason: r || null })); toast('success', 'Signalement mis à jour'); await q.reload(); }} />}
        {decide && <ConfirmDialog open title={decide.decision === 'confirmee' ? 'Confirmer la correspondance' : 'Écarter la correspondance'} reason="required"
          tone={decide.decision === 'confirmee' ? 'danger' : 'primary'} message="Décision humaine journalisée. Une confirmation déclenche l’alerte rouge sur le passage."
          onClose={() => setDecide(null)} onConfirm={async (r) => { unwrap(await supabase.rpc('security_resolve_match', { p_check: decide.c.id, p_decision: decide.decision, p_reason: r })); toast('success', 'Décision enregistrée'); await q.reload(); }} />}
      </div>)}</AsyncView>
    </>
  );
}

function EntryForm({ value, levels, onClose, onDone }: { value: Partial<WatchEntry>; levels: Level[]; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ last_name: value.last_name ?? '', first_name: value.first_name ?? '', birth_date: value.birth_date ?? '', discord_id: value.discord_id ?? '',
    aliases: (value.aliases ?? []).join(', '), level: value.level ?? 'vigilance', reason: value.reason ?? '', instructions: value.instructions ?? '', valid_until: value.valid_until ?? '' });
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const invalid = !v.last_name.trim() || !v.reason.trim() || (!!value.id && !why.trim()) || (!!v.discord_id && !/^[0-9]{5,25}$/.test(v.discord_id));
  return (
    <Modal open size="lg" title={value.id ? `Modifier ${value.ref}` : 'Nouveau signalement'} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={invalid} onClick={async () => {
        setBusy(true);
        try {
          unwrap(await supabase.rpc('watchlist_save', { p_id: value.id ?? null, p_data: { ...v, aliases: v.aliases.split(',').map((x) => x.trim()).filter(Boolean) }, p_reason: why || null }));
          toast('success', value.id ? 'Signalement modifié' : 'Signalement créé — en attente de validation'); await onDone(); onClose();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Enregistrer</Button></>}>
      <Alert tone="info">Pour limiter les erreurs d’identification, renseignez au moins le prénom et la date de naissance : le nom seul ne produit qu’une « correspondance à vérifier ».</Alert>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Nom" required value={v.last_name} onChange={set('last_name')} />
        <TextField label="Prénom" value={v.first_name} onChange={set('first_name')} />
        <TextField label="Date de naissance" type="date" value={v.birth_date} onChange={set('birth_date')} />
        <TextField label="Identifiant Discord" inputMode="numeric" value={v.discord_id} onChange={set('discord_id')} />
        <div className="sm:col-span-2"><TextField label="Alias (séparés par des virgules)" value={v.aliases} onChange={set('aliases')} /></div>
        <SelectField label="Niveau" value={v.level} onChange={set('level')}>{levels.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</SelectField>
        <TextField label="Valable jusqu’au" type="date" value={v.valid_until} onChange={set('valid_until')} />
        <div className="sm:col-span-2"><TextArea label="Motif" required value={v.reason} onChange={set('reason')} /></div>
        <div className="sm:col-span-2"><TextArea label="Consigne pour l’accueil" value={v.instructions} onChange={set('instructions')} /></div>
      </div>
      {value.id && <TextArea label="Motif de la modification" required value={why} onChange={(e) => setWhy(e.target.value)} />}
    </Modal>
  );
}
