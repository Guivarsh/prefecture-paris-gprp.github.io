import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Archive, ClipboardList, Inbox, Plus, Siren, Users } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Card, PageHeader, StatCard } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { DataTable } from '@/components/ui/DataTable';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { LEVELS, repName, vehiclesOf, type CrisisLevel, type CrisisService, type Dispositif, type FicheOverview } from './api';
import { FicheSummary, LevelBadge, StatusBadge, Tabs, TypeBadge, isoToLocal, localToIso } from './components';

type Tab = 'dispositifs' | 'fiches';

/** Gestion des crises ORSEC / NOVI — tableau de bord de la Préfecture. */
export function CrisisPage() {
  const { can } = useAuth();
  const manage = can({ all: ['crise.manage'] });
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('onglet') === 'fiches' ? 'fiches' : 'dispositifs';
  const [create, setCreate] = useState(false);
  const q = useQuery(async () => {
    const [d, s, dem, f] = await Promise.all([
      supabase.from('crise_dispositifs').select('*').order('created_at', { ascending: false }),
      supabase.from('crise_services').select('*').is('removed_at', null),
      supabase.from('crise_messages').select('id, dispositif_id').eq('kind', 'demande').eq('status', 'attente'),
      supabase.rpc('crise_fiches_overview'),
    ]);
    return { list: unwrap(d) as Dispositif[], services: unwrap(s) as CrisisService[], pending: unwrap(dem) as { id: string; dispositif_id: string }[],
      fiches: unwrap(f) as FicheOverview[] };
  }, []);
  useEffect(() => {
    const ch = supabase.channel(`crise-all-${crypto.randomUUID()}`);
    for (const table of ['crise_dispositifs', 'crise_services', 'crise_messages']) ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => void q.reload());
    ch.subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [q.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader eyebrow="Préfecture" title="Gestion des crises – ORSEC / NOVI"
        subtitle="Préparer, activer, superviser et clôturer les dispositifs ; fiches de préparation des services."
        actions={manage && <Button onClick={() => setCreate(true)}><Plus /> Nouveau dispositif</Button>} />
      <Tabs<Tab> tabs={[{ id: 'dispositifs', label: 'Dispositifs' }, { id: 'fiches', label: 'Fiches des services' }]} value={tab} onChange={(t) => setParams({ onglet: t })} />
      <AsyncView state={q}>{(d) => tab === 'fiches' ? <FichesTab fiches={d.fiches} /> : <DispositifsTab {...d} />}</AsyncView>
      {create && <DispositifModal onClose={() => setCreate(false)} onSaved={(id) => navigate(`/crise/${id}`)} />}
    </>
  );
}

function DispositifsTab({ list, services, pending }: { list: Dispositif[]; services: CrisisService[]; pending: { id: string; dispositif_id: string }[] }) {
  const navigate = useNavigate();
  const active = list.filter((d) => d.status === 'actif');
  const prep = list.filter((d) => d.status === 'preparation');
  const closed = list.filter((d) => d.status === 'cloture');
  const engaged = (id: string) => services.filter((s) => s.dispositif_id === id);
  const mobilised = (id: string) => engaged(id).filter((s) => s.mob_status === 'mobilise' || s.mob_status === 'partiel').length;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard label="Dispositifs actifs" value={active.length} icon={<Siren />} />
        <StatCard label="En préparation" value={prep.length} icon={<ClipboardList />} />
        <StatCard label="Clôturés" value={closed.length} icon={<Archive />} />
        <StatCard label="Services engagés" value={new Set(active.flatMap((d) => engaged(d.id).map((s) => s.account_id))).size} icon={<Users />} hint="dans les dispositifs actifs" />
        <StatCard label="Demandes en attente" value={pending.filter((p) => active.some((d) => d.id === p.dispositif_id)).length} icon={<Inbox />} />
      </div>
      {active.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          {active.map((d) => {
            const s = engaged(d.id);
            const noAck = s.filter((x) => !x.ack_at).length;
            const dem = pending.filter((p) => p.dispositif_id === d.id).length;
            return (
              <Link key={d.id} to={`/crise/${d.id}`} className="fx-lift block overflow-hidden rounded-xl border-2 border-red-600 bg-surface shadow-card">
                <div className="flex items-center gap-2 bg-red-600 px-4 py-2 text-white"><Siren className="h-4 w-4 animate-pulse motion-reduce:animate-none" aria-hidden />
                  <span className="text-xs font-bold uppercase tracking-wider">{d.type} actif</span><span className="ml-auto text-xs">{d.ref}</span></div>
                <div className="space-y-3 p-4">
                  <div><p className="text-lg font-semibold">{d.name}</p><p className="text-sm text-muted">Activé le {formatDateTime(d.activated_at)}{d.zone ? ` · ${d.zone}` : ''}</p></div>
                  <div className="flex flex-wrap gap-2">
                    <LevelBadge level={d.level} />
                    <Badge tone="info">{mobilised(d.id)}/{s.length} service(s) mobilisé(s)</Badge>
                    {noAck > 0 && <Badge tone="warning">{noAck} sans accusé de réception</Badge>}
                    {dem > 0 && <Badge tone="danger">{dem} demande(s) en attente</Badge>}
                  </div>
                </div>
              </Link>);
          })}
        </div>)}
      <Card title="Tous les dispositifs" icon={<Archive />} padded={false}>
        <DataTable rows={list} rowKey={(d) => d.id} onRowClick={(d) => navigate(`/crise/${d.id}`)} empty="Aucun dispositif. Créez-en un avec « Nouveau dispositif »."
          rowClassName={(d) => (d.status === 'actif' ? 'border-l-4 border-l-red-600' : '')}
          columns={[
            { key: 'ref', header: 'Référence', value: (d) => d.ref, sortable: true, render: (d) => <span className="font-mono text-xs">{d.ref}</span> },
            { key: 'name', header: 'Dispositif', value: (d) => d.name, sortable: true, render: (d) => <span className="flex items-center gap-2"><TypeBadge type={d.type} /> <span className="font-medium">{d.name}</span></span> },
            { key: 'status', header: 'État', value: (d) => d.status, sortable: true, render: (d) => <StatusBadge status={d.status} /> },
            { key: 'level', header: 'Niveau', value: (d) => d.level, render: (d) => <LevelBadge level={d.level} /> },
            { key: 'services', header: 'Services', value: (d) => engaged(d.id).length, render: (d) => engaged(d.id).map((s) => s.account_name).join(', ') || '—' },
            { key: 'date', header: 'Date', value: (d) => d.activated_at ?? d.created_at, sortable: true,
              render: (d) => d.status === 'cloture' ? `Clôturé le ${formatDateTime(d.closed_at)}` : d.activated_at ? `Activé le ${formatDateTime(d.activated_at)}` : `Créé le ${formatDateTime(d.created_at)}` },
          ]} />
      </Card>
    </div>
  );
}

function FichesTab({ fiches }: { fiches: FicheOverview[] }) {
  const [open, setOpen] = useState<FicheOverview | null>(null);
  const missing = fiches.filter((f) => !f.fiche).length;
  return (
    <Card title="Fiches de préparation des services" icon={<ClipboardList />} padded={false}
      description={missing > 0 ? `${missing} service(s) n’ont pas encore renseigné leur fiche.` : 'Tous les services ont renseigné leur fiche.'}>
      <DataTable rows={fiches} rowKey={(f) => f.account_id} onRowClick={setOpen}
        columns={[
          { key: 'name', header: 'Service', value: (f) => f.name, sortable: true, render: (f) => <span className="font-medium">{f.name}</span> },
          { key: 'rep', header: 'Représentant', value: (f) => repName(f.fiche), render: (f) => repName(f.fiche) ?? <Badge tone="warning">Non renseigné</Badge> },
          { key: 'phone', header: 'Contact', value: (f) => f.fiche?.rep_phone, render: (f) => f.fiche?.rep_phone ?? '—' },
          { key: 'staff', header: 'Effectif', value: (f) => f.fiche?.staff_total ?? -1, sortable: true, render: (f) => f.fiche?.staff_total ?? '—' },
          { key: 'veh', header: 'Véhicules', value: (f) => vehiclesOf(f.fiche), sortable: true, render: (f) => (f.fiche ? vehiclesOf(f.fiche) : '—') },
          { key: 'maj', header: 'Mise à jour', value: (f) => f.fiche?.updated_at, sortable: true, render: (f) => formatDateTime(f.fiche?.updated_at) },
        ]} />
      {open && (
        <Modal open size="lg" title={`Fiche de préparation — ${open.name}`} onClose={() => setOpen(null)}
          footer={<Link to={`/crise/fiche/${open.account_id}`} className="inline-flex h-10 items-center rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-2">Ouvrir la fiche</Link>}>
          <FicheSummary fiche={open.fiche} />
        </Modal>)}
    </Card>
  );
}

/** Création ou modification des informations générales d'un dispositif. */
export function DispositifModal({ d, onClose, onSaved }: { d?: Dispositif; onClose: () => void; onSaved: (id: string) => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: d?.name ?? '', type: d?.type ?? 'ORSEC', ref: d?.ref ?? '', level: d?.level ?? 'veille', authority: d?.authority ?? '', reason: d?.reason ?? '',
    situation: d?.situation ?? '', zone: d?.zone ?? '', observations: d?.observations ?? '', consignes: d?.consignes ?? '', planned_at: isoToLocal(d?.planned_at),
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Modal open size="lg" title={d ? 'Modifier le dispositif' : 'Nouveau dispositif'} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={f.name.trim().length < 3} onClick={async () => {
        setBusy(true);
        const { data, error } = await supabase.rpc('crise_dispositif_save', { p_id: d?.id ?? null, p: { ...f, planned_at: localToIso(f.planned_at) } });
        setBusy(false);
        if (error) toast('danger', errorMessage(error)); else { toast('success', d ? 'Dispositif modifié' : 'Dispositif créé en préparation'); onSaved(data as string); onClose(); }
      }}>{d ? 'Enregistrer' : 'Créer le dispositif'}</Button>
    </>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><TextField label="Nom du dispositif" required value={f.name} onChange={set('name')} maxLength={120} /></div>
        <SelectField label="Type de dispositif" required value={f.type} onChange={set('type')}>
          <option value="ORSEC">ORSEC</option><option value="NOVI">NOVI</option>
        </SelectField>
        <TextField label="Numéro de référence" value={f.ref} onChange={set('ref')} maxLength={40} hint={d ? undefined : 'Laissez vide pour une référence automatique.'} />
        <SelectField label="Niveau de mobilisation" value={f.level} onChange={set('level')} hint="État de gestion interne au site.">
          {(Object.keys(LEVELS) as CrisisLevel[]).map((k) => <option key={k} value={k}>{LEVELS[k].label}</option>)}
        </SelectField>
        <TextField label="Activation prévue (date et heure)" type="datetime-local" value={f.planned_at} onChange={set('planned_at')} />
        <TextField label="Autorité responsable" value={f.authority} onChange={set('authority')} maxLength={160} />
        <TextField label="Zone géographique concernée" value={f.zone} onChange={set('zone')} maxLength={500} />
        <div className="sm:col-span-2"><TextArea label="Motif du déclenchement" value={f.reason} onChange={set('reason')} maxLength={2000} /></div>
        <div className="sm:col-span-2"><TextArea label="Description de la situation" rows={4} value={f.situation} onChange={set('situation')} maxLength={8000} /></div>
        <div className="sm:col-span-2"><TextArea label="Consignes générales (tous les services engagés)" rows={8} value={f.consignes} onChange={set('consignes')} maxLength={20000}
          hint="Objet de la mobilisation, contexte, organisation générale, communication, consignes administratives, instructions…" /></div>
        <div className="sm:col-span-2"><TextArea label="Observations générales" value={f.observations} onChange={set('observations')} maxLength={4000} /></div>
      </div>
      {!d && <p className="text-xs text-muted">Le dispositif est créé « en préparation » : les services ne le voient qu’après l’activation.</p>}
    </Modal>
  );
}

