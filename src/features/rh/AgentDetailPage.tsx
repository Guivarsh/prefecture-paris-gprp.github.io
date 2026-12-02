import { AgentSignatureButton, ProCardButton } from '@/features/signature/SignatureCard';
import { useState } from 'react';
import { DevelopmentCards } from '@/features/mgmt/HrDevPages';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { ResetAccessDialog } from '@/features/admin/ResetAccessDialog';
import { useToast } from '@/components/ui/Toast';
import { formatDate, formatDateTime } from '@/lib/format';
import type { Agent, AgentHistory, Contract } from '@/types/db';
import { FilePlus2 } from 'lucide-react';
import { CONTRACT_STATUS, KIND_LABEL, contractPrefill } from '@/features/contracts/api';
import { Trash2 } from 'lucide-react';
import { errorMessage } from '@/lib/errors';
import { ContractForm } from '@/features/contracts/ContractForm';
import { HrRecords } from './HrRecords';
import { useNavigate } from 'react-router-dom';
import { AgentForm } from './AgentForm';
import { fullName, loadHrRefs } from './AgentsPage';

const FIELD_LABEL: Record<string, string> = {
  last_name: 'Nom', first_name: 'Prénom', birth_date: 'Date de naissance', phone: 'Téléphone', address: 'Adresse', email: 'E-mail',
  discord_id: 'Identifiant Discord', grade_id: 'Grade', service_id: 'Service', position: 'Poste', superior_id: 'Supérieur',
  arrival_date: 'Arrivée', start_date: 'Prise de fonctions', notes: 'Notes', access_granted: 'Accès autorisé',
};
const ACTION_LABEL: Record<AgentHistory['action'], string> = {
  creation: 'Création de la fiche', modification: 'Modification', depart: 'Départ', retour: 'Retour', liaison_compte: 'Compte Discord lié',
};

export function AgentDetailPage() {
  const { id = '' } = useParams();
  const { can, session } = useAuth();
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [action, setAction] = useState<'depart' | 'retour' | null>(null);
  const [newContract, setNewContract] = useState<Record<string, string | number | null> | null>(null);
  const [removing, setRemoving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const navigate = useNavigate();
  const q = useQuery(async () => {
    const [a, h, all, refs, cts] = await Promise.all([
      supabase.from('agents').select('*').eq('id', id).maybeSingle(),
      supabase.from('agent_history').select('*').eq('agent_id', id).order('at', { ascending: false }),
      supabase.from('agents').select('id, first_name, last_name, departure_date'),
      loadHrRefs(),
      supabase.from('contracts').select('*').eq('agent_id', id).order('created_at', { ascending: false }),
    ]);
    return { agent: unwrap(a) as Agent | null, history: unwrap(h) as AgentHistory[], contracts: (cts.error ? [] : cts.data) as Contract[],
      others: (unwrap(all) as Pick<Agent, 'id' | 'first_name' | 'last_name' | 'departure_date'>[]), ...refs };
  }, [id]);
  const canWrite = can({ all: ['rh.write'] });

  return (
    <AsyncView state={q}>{({ agent, history, others, grades, services, contracts }) => {
      if (!agent) return <Alert tone="danger" title="Fiche inaccessible">Cette fiche n’existe pas ou vous n’y avez pas accès.</Alert>;
      const name = (gid: unknown): string | null => {
        const sup = others.find((o) => o.id === gid);
        return grades.find((g) => g.id === gid)?.name ?? services.find((s) => s.id === gid)?.name ?? (sup ? fullName(sup) : null);
      };
      const display = (k: string, v: unknown) => (v == null || v === '' ? '—' : ['grade_id', 'service_id', 'superior_id'].includes(k) ? (name(v) ?? String(v)) : typeof v === 'boolean' ? (v ? 'oui' : 'non') : String(v));
      const superior = others.find((o) => o.id === agent.superior_id);
      const row = (label: string, value: React.ReactNode) => <><dt className="text-muted">{label}</dt><dd>{value || '—'}</dd></>;
      return (
        <>
          <PageHeader title={fullName(agent)} subtitle={<><Link to="/rh/agents" className="underline">← Personnel</Link> · <span className="font-mono">{agent.matricule}</span></>}
            actions={<>
              <AgentSignatureButton agent={agent} gradeName={grades.find((g) => g.id === agent.grade_id)?.name ?? null} />
              <ProCardButton agent={agent} gradeName={grades.find((g) => g.id === agent.grade_id)?.name ?? null} />
              {canWrite && <>
              <Button variant="secondary" onClick={() => setEdit(true)}>Modifier</Button>
              {agent.removed_at
                ? <Button variant="secondary" onClick={async () => { try { unwrap(await supabase.rpc('rh_agent_restore', { p_id: agent.id })); await q.reload(); } catch (e) { toast('danger', errorMessage(e)); } }}>Remettre dans les listes</Button>
                : agent.departure_date
                ? <Button variant="secondary" onClick={() => setAction('retour')}>Enregistrer un retour</Button>
                : <Button variant="danger" onClick={() => setAction('depart')}>Enregistrer un départ</Button>}
              {!agent.removed_at && <Button variant="ghost" onClick={() => setRemoving(true)}><Trash2 /> Supprimer</Button>}
            </>}
            {agent.profile_id && agent.profile_id !== session?.user.id && can({ all: ['admin.users'] }) && !agent.removed_at
              && <Button variant="secondary" onClick={() => setResetting(true)}>Retirer des effectifs</Button>}
            </>} />
          {agent.removed_at && <div className="mb-4"><Alert tone="info" title="Fiche retirée des listes">{agent.removed_reason}</Alert></div>}
          {agent.departure_date && <div className="mb-4"><Alert tone="warning" title={`Agent parti le ${formatDate(agent.departure_date)}`}>{agent.departure_reason}</Alert></div>}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Identité et coordonnées">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                {row('Nom', agent.last_name.toUpperCase())}{row('Prénom', agent.first_name)}
                {row('Date de naissance', agent.birth_date && formatDate(agent.birth_date))}
                {row('Téléphone', agent.phone)}{row('E-mail', agent.email && <a className="underline" href={`mailto:${agent.email}`}>{agent.email}</a>)}
                {row('Adresse', agent.address)}
                {row('Identifiant Discord', <span className="font-mono">{agent.discord_id}</span>)}
                {row('Compte', agent.profile_id ? <Badge tone="success">Lié au compte Discord</Badge> : <Badge tone="warning">{agent.access_granted ? 'Accès autorisé, jamais connecté' : 'Jamais connecté'}</Badge>)}
              </dl>
              {agent.profile_id && can({ all: ['admin.users'] }) && <Link className="mt-3 inline-block text-sm text-primary underline" to={`/admin/comptes/${agent.profile_id}`}>Gérer le compte et les permissions</Link>}
            </Card>
            <Card title="Affectation">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                {row('Grade', grades.find((g) => g.id === agent.grade_id)?.name)}
                {row('Service', services.find((s) => s.id === agent.service_id)?.name)}
                {row('Poste', agent.position)}
                {row('Supérieur', superior && <Link className="underline" to={`/rh/agents/${superior.id}`}>{fullName(superior)}</Link>)}
                {row('Arrivée', agent.arrival_date && formatDate(agent.arrival_date))}
                {row('Prise de fonctions', agent.start_date && formatDate(agent.start_date))}
                {row('Notes', agent.notes && <span className="whitespace-pre-wrap">{agent.notes}</span>)}
              </dl>
            </Card>
            {can({ any: ['rh.read', 'rh.contracts'] }) && (
              <Card title="Contrats et avenants" className="lg:col-span-2"
                actions={can({ all: ['rh.contracts'] }) && !agent.departure_date && <Button size="sm" onClick={async () => { try { setNewContract(await contractPrefill(agent.id)); } catch (e) { toast('danger', errorMessage(e)); } }}><FilePlus2 /> Nouveau contrat</Button>}>
                {contracts.length === 0 ? <p className="text-sm text-muted">Aucun contrat.</p> : (
                  <ul className="divide-y divide-border text-sm">{contracts.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                      <Link className="font-mono text-xs text-primary underline" to={`/rh/contrats/${c.id}`}>{c.ref}</Link>
                      <span>{KIND_LABEL[c.kind]} · v{c.current_version}</span>
                      <Badge tone={CONTRACT_STATUS[c.status].tone}>{CONTRACT_STATUS[c.status].label}</Badge>
                    </li>))}</ul>)}
              </Card>)}
            <HrRecords agentId={agent.id} mode="rh" />
            <DevelopmentCards agentId={agent.id} />
            <Card title="Historique de la fiche" className="lg:col-span-2">
              <ol className="space-y-3 text-sm">{history.map((h) => (
                <li key={h.id} className="border-l-2 border-border pl-3">
                  <p><strong>{ACTION_LABEL[h.action]}</strong> — {formatDateTime(h.at)}{h.actor_name && <> par {h.actor_name}</>}</p>
                  {h.reason && <p className="text-muted">Motif : {h.reason}</p>}
                  {h.action === 'modification' && (
                    <ul className="mt-1 text-xs">{Object.entries(h.changes).map(([k, c]) => {
                      const ch = c as { avant: unknown; apres: unknown };
                      return <li key={k}>{FIELD_LABEL[k] ?? k} : <span className="line-through text-muted">{display(k, ch.avant)}</span> → {display(k, ch.apres)}</li>;
                    })}</ul>)}
                </li>))}
              </ol>
            </Card>
          </div>
          {edit && <AgentForm agent={agent} grades={grades} services={services}
            agents={others.filter((o) => !o.departure_date).map((o) => ({ id: o.id, full_name: fullName(o) }))}
            onClose={() => setEdit(false)} onSaved={() => q.reload()} />}
          {newContract && <ContractForm mode={{ kind: 'create', agentId: agent.id, contractKind: 'contrat' }} initial={newContract}
            onClose={() => setNewContract(null)} onSaved={(cid) => navigate(`/rh/contrats/${cid}`)} />}
          {resetting && agent.profile_id && <ResetAccessDialog userId={agent.profile_id} name={fullName(agent)} onClose={() => setResetting(false)} onDone={() => navigate('/rh/agents')} />}
          {removing && <ConfirmDialog open title="Supprimer la fiche" tone="danger" reason="required" confirmLabel="Supprimer"
            message={<>Si {fullName(agent)} n’a aucun historique (contrat, paie, absence, rendez-vous…), la fiche est supprimée définitivement.
              Sinon, elle est retirée des listes et de l’annuaire mais conservée avec son historique.</>}
            onClose={() => setRemoving(false)} onConfirm={async (reason) => {
              const r = unwrap(await supabase.rpc('rh_agent_remove', { p_id: agent.id, p_reason: reason })) as string;
              toast('success', r === 'supprime' ? 'Fiche supprimée' : 'Fiche retirée des listes (historique conservé)'); navigate('/rh/agents');
            }} />}
          {action && <ConfirmDialog open reason="required" tone={action === 'depart' ? 'danger' : 'primary'}
            title={action === 'depart' ? 'Enregistrer le départ' : 'Enregistrer le retour'}
            confirmLabel={action === 'depart' ? 'Enregistrer le départ' : 'Enregistrer le retour'}
            message={action === 'depart'
              ? <>La fiche de {fullName(agent)} est conservée dans les anciens agents. {can({ all: ['admin.users'] }) ? 'Son accès à l’application sera révoqué.' : 'Les administrateurs seront prévenus pour révoquer son accès.'}</>
              : <>{fullName(agent)} sera de nouveau compté parmi le personnel en poste. Pensez à réactiver son compte si nécessaire.</>}
            onClose={() => setAction(null)}
            onConfirm={async (reason) => {
              if (action === 'depart') unwrap(await supabase.rpc('rh_agent_departure', { p_id: agent.id, p_date: null, p_reason: reason, p_revoke_access: true }));
              else unwrap(await supabase.rpc('rh_agent_return', { p_id: agent.id, p_date: null, p_reason: reason }));
              toast('success', 'Fiche mise à jour'); await q.reload();
            }} />}
        </>
      );
    }}</AsyncView>
  );
}
