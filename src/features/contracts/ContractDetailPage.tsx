import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, FilePlus2, FileSignature, History, PenLine, Send, ShieldCheck, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { formatDateTime } from '@/lib/format';
import { CONTRACT_STATUS, KIND_LABEL, loadContract } from './api';
import { ContractDocument } from './ContractDocument';
import { ContractForm } from './ContractForm';

export function ContractDetailPage({ mine = false }: { mine?: boolean }) {
  const { id = '' } = useParams();
  const { can, profile } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const q = useQuery(() => loadContract(id), [id]);
  const [shown, setShown] = useState<string | null>(null);
  const [read, setRead] = useState(false);
  const [dialog, setDialog] = useState<null | 'send' | 'sign' | 'countersign' | 'cancel'>(null);
  const [form, setForm] = useState<null | 'draft' | 'revise' | 'avenant' | 'renouvellement'>(null);
  const [quality, setQuality] = useState('Pour la Préfecture de Police');
  const canManage = !mine && can({ all: ['rh.contracts'] });
  const canCounter = !mine && can({ all: ['rh.countersign'] });

  return (
    <AsyncView state={q}>{({ contract, versions, signatures, agent }) => {
      if (!contract) return <Alert tone="danger" title="Document inaccessible">Ce contrat n’existe pas ou vous n’y avez pas accès.</Alert>;
      const current = versions.find((v) => v.version === contract.current_version) ?? versions[0]!;
      const version = versions.find((v) => v.id === shown) ?? current;
      const isAgent = !!agent && agent.discord_id === profile?.discord_id;
      const canSign = isAgent && contract.status === 'a_signer' && version.id === current.id;
      const name = agent ? `${agent.first_name} ${agent.last_name.toUpperCase()}` : '';
      return (
        <>
          <PageHeader eyebrow={mine ? 'Mes contrats' : 'Ressources humaines'} title={`${KIND_LABEL[contract.kind]} ${contract.ref}`}
            subtitle={<span className="flex flex-wrap items-center gap-2">
              <Badge tone={CONTRACT_STATUS[contract.status].tone}>{CONTRACT_STATUS[contract.status].label}</Badge>
              {!mine && agent && <Link to={`/rh/agents/${agent.id}`} className="underline">{name}</Link>}
              <span>· version {contract.current_version}</span>
              {contract.parent_id && <Link to={`${mine ? '/mes-contrats' : '/rh/contrats'}/${contract.parent_id}`} className="underline">· contrat d’origine</Link>}
            </span>}
            actions={canManage && <>
              {contract.status === 'brouillon' && <><Button variant="secondary" onClick={() => setForm('draft')}><PenLine /> Modifier</Button>
                <Button onClick={() => setDialog('send')}><Send /> Présenter à la signature</Button></>}
              {contract.status === 'a_signer' && <Button variant="secondary" onClick={() => setForm('revise')}><PenLine /> Corriger (nouvelle version)</Button>}
              {contract.status === 'signe' && contract.kind === 'contrat' && <>
                <Button variant="secondary" onClick={() => setForm('avenant')}><FilePlus2 /> Avenant</Button>
                <Button variant="secondary" onClick={() => setForm('renouvellement')}><FilePlus2 /> Renouvellement</Button></>}
              {['brouillon', 'a_signer', 'signe_agent'].includes(contract.status) && <Button variant="danger" onClick={() => setDialog('cancel')}><XCircle /> Annuler</Button>}
            </>} />

          {contract.status === 'annule' && <div className="mb-4"><Alert tone="danger" title="Document annulé">{contract.cancel_reason}</Alert></div>}
          {canSign && (
            <div className="mb-4"><Alert tone="warning" title="Document à lire et à signer">Lisez l’intégralité de la version {current.version} ci-dessous, puis signez. La signature ne vaut que pour cette version exacte.</Alert></div>)}

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
            <Card title={`Lire le document — version ${version.version}`} icon={<FileSignature />} padded>
              {version.id !== current.id && <div className="mb-3"><Alert tone="info">Version archivée : la version en vigueur est la v{current.version}.</Alert></div>}
              <ContractDocument contract={contract} version={version} signatures={signatures} />
              {canSign && (
                <div className="mt-4 space-y-3 rounded-lg border border-primary/30 bg-primary-soft/40 p-4">
                  <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={read} onChange={(e) => setRead(e.target.checked)} />
                    J’ai lu l’intégralité de ce document (version {current.version}) et je l’accepte.</label>
                  <Button disabled={!read} onClick={() => setDialog('sign')}><FileSignature /> Signer le document</Button>
                </div>)}
              {canCounter && contract.status === 'signe_agent' && !isAgent && (
                <div className="mt-4 space-y-3 rounded-lg border border-primary/30 bg-primary-soft/40 p-4">
                  <TextField label="Qualité du signataire" value={quality} onChange={(e) => setQuality(e.target.value)} />
                  <Button onClick={() => setDialog('countersign')}><ShieldCheck /> Contre-signer au nom de la Préfecture</Button>
                </div>)}
            </Card>
            <div className="space-y-6">
              <Card title="Signatures" icon={<CheckCircle2 />}>
                {signatures.length === 0 ? <p className="text-sm text-muted">Aucune signature.</p> : (
                  <ul className="space-y-3 text-sm">{signatures.map((s) => (
                    <li key={s.id} className="rounded-lg bg-surface-2 p-3">
                      <p className="font-medium">{s.rp_name} <Badge tone="success">{s.role === 'agent' ? 'Agent' : 'Préfecture'}</Badge></p>
                      <p className="text-xs text-muted">{s.signer_quality} · {formatDateTime(s.signed_at)} · v{versions.find((v) => v.id === s.version_id)?.version}</p>
                      <p className="font-mono text-[10px] text-muted">Discord {s.discord_id}{s.legacy && ' · importée'}</p>
                    </li>))}</ul>)}
                <p className="mt-3 text-xs text-muted">Signatures internes au jeu de rôle, sans valeur juridique réelle.</p>
              </Card>
              <Card title="Versions" icon={<History />}>
                <ul className="space-y-1">{versions.map((v) => (
                  <li key={v.id}>
                    <button type="button" onClick={() => setShown(v.id)}
                      className={`w-full rounded-lg px-3 py-2 text-left text-sm ${v.id === version.id ? 'bg-primary-soft text-primary' : 'hover:bg-surface-2'}`}>
                      <span className="font-medium">Version {v.version}</span> {v.id === current.id && <Badge tone="info">en vigueur</Badge>}
                      <span className="block text-xs text-muted">{v.sent_at ? `Présentée le ${formatDateTime(v.sent_at)}` : 'Brouillon'}{v.revision_reason && ` — ${v.revision_reason}`}</span>
                      <span className="block font-mono text-[10px] text-muted">{v.content_hash.slice(0, 16)}…</span>
                    </button>
                  </li>))}</ul>
              </Card>
            </div>
          </div>

          {dialog === 'send' && <ConfirmDialog open title="Présenter le contrat à la signature" confirmLabel="Présenter"
            message={<>{name} sera notifié dans son espace. La version 1 sera figée : toute correction ultérieure créera une nouvelle version.</>}
            onClose={() => setDialog(null)} onConfirm={async () => { unwrap(await supabase.rpc('contract_send', { p_contract: contract.id })); toast('success', 'Contrat présenté à l’agent'); await q.reload(); }} />}
          {dialog === 'sign' && <ConfirmDialog open title="Signer le document" confirmLabel="Je signe"
            message={<>Vous signez la <strong>version {current.version}</strong> de {contract.ref} en tant que <strong>{profile?.rp_name}</strong>. Votre identifiant Discord, la date et l’empreinte du document sont enregistrés.</>}
            onClose={() => setDialog(null)} onConfirm={async () => {
              unwrap(await supabase.rpc('contract_sign', { p_contract: contract.id, p_version: current.id, p_hash: current.content_hash }));
              toast('success', 'Document signé'); setRead(false); await q.reload();
            }} />}
          {dialog === 'countersign' && <ConfirmDialog open title="Contre-signer" confirmLabel="Contre-signer"
            message={<>Contre-signature de la version {current.version} au nom de la Préfecture ({quality}). Le contrat sera finalisé et archivé ; l’agent et les RH seront notifiés.</>}
            onClose={() => setDialog(null)} onConfirm={async () => {
              unwrap(await supabase.rpc('contract_countersign', { p_contract: contract.id, p_version: current.id, p_hash: current.content_hash, p_quality: quality }));
              toast('success', 'Contrat finalisé'); await q.reload();
            }} />}
          {dialog === 'cancel' && <ConfirmDialog open title="Annuler le document" tone="danger" reason="required" confirmLabel="Annuler le document"
            message="Le document et ses versions sont conservés avec le statut « annulé »." onClose={() => setDialog(null)}
            onConfirm={async (reason) => { unwrap(await supabase.rpc('contract_cancel', { p_contract: contract.id, p_reason: reason })); toast('success', 'Document annulé'); await q.reload(); }} />}
          {form && agent && <ContractForm fileMapping={current.template.file?.mapping}
            mode={form === 'draft' ? { kind: 'draft', contractId: contract.id } : form === 'revise' ? { kind: 'revise', contractId: contract.id }
              : { kind: 'create', agentId: agent.id, contractKind: form, parentId: contract.id }}
            initial={form === 'avenant' || form === 'renouvellement' ? { ...current.data, objet: '' } : current.data}
            onClose={() => setForm(null)}
            onSaved={async (newId) => { if (newId !== contract.id) navigate(`/rh/contrats/${newId}`); else await q.reload(); }} />}
        </>
      );
    }}</AsyncView>
  );
}
