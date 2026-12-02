import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Truck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Card, PageHeader } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/DataTable';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDate, formatDateTime, formatEuro } from '@/lib/format';
import { Tabs, useTab } from '@/features/mgmt/ui';
import { listDeposits, listOrders, ORDER_STATUS, type ConvoyDeposit, type ConvoyOrder, type OrderStatus } from './api';
import { DirectionBadge, OrderDetail, OrderStatusBadge } from './components';
import { DepositsList } from './ConvoyPage';

interface Overview {
  convoyeurs: { id: string; code: string; name: string; since: string | null; en_cours: number; a_deposer: number; entreprises: number }[];
  entreprises: { id: string; code: string; name: string; convoyeur: boolean; convoyeur_id: string | null }[];
  parDefaut: string | null;
}

const TABS = ['suivi', 'depots', 'convoyeurs'] as const;

/** Préfecture : convoyeurs, suivi des collectes, réception des dépôts. */
export function ConvoyAdminPage() {
  const { can } = useAuth();
  const manage = can({ any: ['convoy.manage'] });
  const toast = useToast();
  const [tab, setTab] = useTab(TABS, 'suivi');
  const [status, setStatus] = useState<OrderStatus | 'encours' | 'tout'>('encours');
  const [open, setOpen] = useState<ConvoyOrder | null>(null);
  const [cancel, setCancel] = useState<ConvoyOrder | null>(null);
  const [reassign, setReassign] = useState<ConvoyOrder | null>(null);
  const [create, setCreate] = useState(false);
  const [receive, setReceive] = useState<ConvoyDeposit | null>(null);
  const [designate, setDesignate] = useState(false);
  const [undesignate, setUndesignate] = useState<{ id: string; name: string } | null>(null);
  const q = useQuery(async () => {
    const [orders, deposits, ov] = await Promise.all([listOrders(), listDeposits(), supabase.rpc('convoy_overview')]);
    return { orders, deposits, ov: unwrap(ov) as Overview };
  }, []);
  return (
    <>
      <PageHeader eyebrow="Finances publiques" title="Convoyage de fonds"
        subtitle="Collectes des impôts par les convoyeurs de fonds, rendez-vous, passages et dépôts à la Préfecture."
        actions={manage && <Button onClick={() => setCreate(true)}><Plus /> Nouvelle collecte</Button>} />
      <AsyncView state={q}>{(d) => {
        const pending = d.deposits.filter((x) => x.status === 'prevu');
        const rows = d.orders.filter((o) => (status === 'tout' ? true : status === 'encours' ? o.status === 'a_planifier' || o.status === 'planifie' : o.status === status));
        const name = (id: string | null) => d.ov.convoyeurs.find((c) => c.id === id)?.name;
        return (
          <>
            {d.ov.convoyeurs.length === 0 && <Alert tone="warning" title="Aucun convoyeur de fonds">Désignez une entreprise convoyeur (onglet « Convoyeurs ») : les bulletins d’imposition émis ensuite donneront lieu à une collecte.</Alert>}
            <Tabs tabs={TABS} value={tab} onChange={setTab} labels={{ suivi: 'Suivi des collectes', depots: 'Dépôts à la Préfecture', convoyeurs: 'Convoyeurs' }}
              counts={{ suivi: d.orders.filter((o) => o.status === 'a_planifier' || o.status === 'planifie').length, depots: pending.length }} />
            {tab === 'suivi' && (
              <Card title="Collectes" actions={<select aria-label="Statut" className="field-input w-auto" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="encours">En cours</option>{Object.entries(ORDER_STATUS).map(([k, s]) => <option key={k} value={k}>{s.l}</option>)}<option value="tout">Toutes</option></select>}>
                <DataTable rows={rows} rowKey={(o) => o.id} onRowClick={setOpen} empty="Aucune collecte" columns={[
                  { key: 'co', header: 'Entreprise', value: (o) => o.company_name, render: (o) => <span><Link className="font-medium text-primary hover:underline" to={`/entreprise/${o.company_id}`} onClick={(e) => e.stopPropagation()}>{o.company_name}</Link><span className="block font-mono text-xs text-muted">{o.ref}</span></span> },
                  { key: 'cv', header: 'Convoyeur', value: (o) => o.convoy_name, render: (o) => o.convoy_name },
                  { key: 'dir', header: 'Sens', value: (o) => o.direction, render: (o) => <DirectionBadge d={o.direction} /> },
                  { key: 'amt', header: 'Montant', value: (o) => o.amount, className: 'text-right', render: (o) => formatEuro(o.passage_amount ?? o.amount) },
                  { key: 'st', header: 'Statut', value: (o) => o.status, render: (o) => <OrderStatusBadge o={o} /> },
                  { key: 'rdv', header: 'Rendez-vous', value: (o) => o.appointment_at ?? '', render: (o) => (o.appointment_at ? formatDateTime(o.appointment_at) : '—') },
                  { key: 'cr', header: 'Créée', value: (o) => o.created_at, render: (o) => formatDate(o.created_at) },
                ]} />
              </Card>)}
            {tab === 'depots' && <DepositsList deposits={d.deposits} onReceive={manage ? setReceive : undefined} reload={q.reload} />}
            {tab === 'convoyeurs' && (
              <div className="space-y-4">
                <Card title="Entreprises désignées convoyeurs de fonds" icon={<Truck />} actions={manage && <Button size="sm" onClick={() => setDesignate(true)}><Plus /> Désigner une entreprise</Button>}
                  description="Leurs dirigeants et déclarants accèdent à l’espace « Convoyage de fonds ». Sans convoyeur attitré, une entreprise est servie par le premier désigné.">
                  {d.ov.convoyeurs.length === 0 ? <EmptyState title="Aucun convoyeur" /> : (
                    <ul className="divide-y divide-border text-sm">{d.ov.convoyeurs.map((c) => (
                      <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span><Link className="font-medium text-primary hover:underline" to={`/convoyage/${c.id}`}>{c.name}</Link> <span className="font-mono text-xs text-muted">{c.code}</span>
                          {d.ov.parDefaut === c.id && <> <Badge tone="info">Par défaut</Badge></>}
                          <span className="block text-xs text-muted">Depuis le {formatDate(c.since)} · {c.en_cours} collecte(s) en cours · {c.a_deposer} à déposer · {c.entreprises} entreprise(s) attitrée(s)</span></span>
                        {manage && <Button size="sm" variant="ghost" onClick={() => setUndesignate({ id: c.id, name: c.name })}>Retirer</Button>}
                      </li>))}</ul>)}
                </Card>
                {d.ov.convoyeurs.length > 1 && (
                  <Card title="Convoyeur attitré de chaque entreprise">
                    <DataTable rows={d.ov.entreprises} rowKey={(c) => c.id} pageSize={15} columns={[
                      { key: 'n', header: 'Entreprise', value: (c) => c.name, render: (c) => <span>{c.name} <span className="font-mono text-xs text-muted">{c.code}</span></span> },
                      { key: 'c', header: 'Convoyeur', value: (c) => name(c.convoyeur_id) ?? '', render: (c) => manage ? (
                        <select aria-label={`Convoyeur de ${c.name}`} className="field-input w-auto" value={c.convoyeur_id ?? ''} onChange={async (e) => {
                          try { unwrap(await supabase.rpc('convoy_assign', { p_company: c.id, p_convoy: e.target.value || null })); toast('success', 'Affectation enregistrée'); await q.reload(); }
                          catch (er) { toast('danger', errorMessage(er)); }
                        }}><option value="">Par défaut ({name(d.ov.parDefaut)})</option>{d.ov.convoyeurs.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>)
                        : name(c.convoyeur_id) ?? 'Par défaut' },
                    ]} />
                  </Card>)}
              </div>)}
            {open && <OrderDetail o={open} onClose={() => setOpen(null)} footer={manage && (open.status === 'a_planifier' || open.status === 'planifie') && <>
              {d.ov.convoyeurs.length > 1 && <Button variant="secondary" onClick={() => { setReassign(open); setOpen(null); }}>Changer de convoyeur</Button>}
              <Button variant="danger" onClick={() => { setCancel(open); setOpen(null); }}>Annuler la collecte</Button></>} />}
            {cancel && <ConfirmDialog open title={`Annuler la collecte ${cancel.ref}`} tone="danger" reason="required" confirmLabel="Annuler la collecte"
              message="Le convoyeur et l’entreprise sont prévenus." onClose={() => setCancel(null)}
              onConfirm={async (r) => { unwrap(await supabase.rpc('convoy_order_cancel', { p_order: cancel.id, p_reason: r })); toast('success', 'Collecte annulée'); await q.reload(); }} />}
            {reassign && <ReassignModal o={reassign} convoyeurs={d.ov.convoyeurs} onClose={() => setReassign(null)} onDone={q.reload} />}
            {create && <CreateModal ov={d.ov} onClose={() => setCreate(false)} onDone={q.reload} />}
            {receive && <ReceiveModal dep={receive} onClose={() => setReceive(null)} onDone={q.reload} />}
            {designate && <DesignateModal ov={d.ov} onClose={() => setDesignate(false)} onDone={q.reload} />}
            {undesignate && <ConfirmDialog open title={`Retirer ${undesignate.name}`} tone="danger" reason="required" confirmLabel="Retirer"
              message="L’entreprise n’est plus convoyeur de fonds. Impossible tant qu’elle a des collectes en cours ou à déposer." onClose={() => setUndesignate(null)}
              onConfirm={async (r) => { unwrap(await supabase.rpc('convoy_designate', { p_company: undesignate.id, p_on: false, p_reason: r })); toast('success', 'Convoyeur retiré'); await q.reload(); }} />}
          </>
        );
      }}</AsyncView>
    </>
  );
}

function ReceiveModal({ dep, onClose, onDone }: { dep: ConvoyDeposit; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [amount, setAmount] = useState(String(dep.net));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const n = Number(amount);
  const gap = Number.isInteger(n) && n !== dep.net;
  return (
    <Modal open title={`Réceptionner le dépôt ${dep.ref}`} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!Number.isInteger(n) || n < 0 || (gap && !note.trim())} onClick={async () => {
        setBusy(true);
        try { unwrap(await supabase.rpc('convoy_deposit_receive', { p_deposit: dep.id, p_amount: n, p_note: note.trim() || null })); toast('success', 'Dépôt réceptionné : paiements enregistrés sur les bulletins'); await onDone(); onClose(); }
        catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Réceptionner</Button></>}>
      <p className="text-sm">{dep.convoy_name} · {dep.orders_count} collecte(s) · prévu le {formatDateTime(dep.scheduled_at)}</p>
      <p className="text-sm">Montant attendu : <strong>{formatEuro(dep.net)}</strong>{dep.given > 0 && <span className="text-muted"> ({formatEuro(dep.collected)} récupérés − {formatEuro(dep.given)} remis)</span>}</p>
      <TextField label="Montant reçu (€)" required inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} error={gap ? 'Écart avec le montant attendu : expliquez-le' : null} />
      <TextArea label={gap ? 'Explication de l’écart (obligatoire)' : 'Note (facultatif)'} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      <Alert tone="info">Chaque somme collectée est enregistrée comme paiement de l’entreprise (à la date du passage) ; les bulletins soldés passent à « Payé ».</Alert>
    </Modal>
  );
}

function CreateModal({ ov, onClose, onDone }: { ov: Overview; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ company: '', direction: 'recuperer', amount: '', label: '', convoy: '' });
  const [busy, setBusy] = useState(false);
  const n = Number(v.amount);
  return (
    <Modal open title="Nouvelle collecte" onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!v.company || !Number.isInteger(n) || n <= 0 || !v.label.trim()} onClick={async () => {
        setBusy(true);
        try {
          unwrap(await supabase.rpc('convoy_order_create', { p_company: v.company, p_direction: v.direction, p_amount: n, p_label: v.label.trim(), p_convoy: v.convoy || null }));
          toast('success', 'Collecte créée : le convoyeur et l’entreprise sont prévenus'); await onDone(); onClose();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Créer</Button></>}>
      <Alert tone="info">Les bulletins d’imposition créent leur collecte automatiquement. Utilisez ce formulaire pour une autre somme (remboursement, aide, amende…).</Alert>
      <SelectField label="Entreprise" required value={v.company} onChange={(e) => setV({ ...v, company: e.target.value })}>
        <option value="">— Choisir —</option>{ov.entreprises.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
      </SelectField>
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="Sens" value={v.direction} onChange={(e) => setV({ ...v, direction: e.target.value })}>
          <option value="recuperer">À récupérer auprès de l’entreprise</option><option value="remettre">À remettre à l’entreprise</option>
        </SelectField>
        <TextField label="Montant (€)" required inputMode="numeric" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
      </div>
      <TextField label="Motif" required value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} maxLength={300} placeholder="Remboursement de trop-perçu, aide au démarrage…" />
      {ov.convoyeurs.length > 1 && <SelectField label="Convoyeur" value={v.convoy} onChange={(e) => setV({ ...v, convoy: e.target.value })}>
        <option value="">Celui de l’entreprise</option>{ov.convoyeurs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>}
    </Modal>
  );
}

function ReassignModal({ o, convoyeurs, onClose, onDone }: { o: ConvoyOrder; convoyeurs: Overview['convoyeurs']; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [to, setTo] = useState(convoyeurs.find((c) => c.id !== o.convoy_id)?.id ?? '');
  return (
    <Modal open title={`Changer de convoyeur — ${o.ref}`} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button disabled={!to || to === o.convoy_id} onClick={async () => {
        try { unwrap(await supabase.rpc('convoy_order_reassign', { p_order: o.id, p_convoy: to })); toast('success', 'Collecte confiée au nouveau convoyeur'); await onDone(); onClose(); }
        catch (e) { toast('danger', errorMessage(e)); }
      }}>Confier</Button></>}>
      <p className="text-sm">Le rendez-vous éventuel est annulé : l’entreprise devra en reprendre un avec le nouveau convoyeur.</p>
      <SelectField label="Nouveau convoyeur" value={to} onChange={(e) => setTo(e.target.value)}>{convoyeurs.map((c) => <option key={c.id} value={c.id} disabled={c.id === o.convoy_id}>{c.name}</option>)}</SelectField>
    </Modal>
  );
}

function DesignateModal({ ov, onClose, onDone }: { ov: Overview; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [company, setCompany] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Modal open title="Désigner un convoyeur de fonds" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button disabled={!company} onClick={async () => {
        try { unwrap(await supabase.rpc('convoy_designate', { p_company: company, p_on: true, p_reason: reason.trim() || null })); toast('success', 'Entreprise désignée : ses dirigeants sont prévenus'); await onDone(); onClose(); }
        catch (e) { toast('danger', errorMessage(e)); }
      }}>Désigner</Button></>}>
      <SelectField label="Entreprise" required value={company} onChange={(e) => setCompany(e.target.value)}>
        <option value="">— Choisir —</option>{ov.entreprises.filter((c) => !c.convoyeur).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
      </SelectField>
      <TextField label="Motif (facultatif)" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contrat de convoyage n°…" />
    </Modal>
  );
}
