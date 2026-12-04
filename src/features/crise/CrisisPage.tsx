import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Archive, ClipboardList, Inbox, MapPin, Plus, ScrollText, Siren, Users } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Card, PageHeader, StatCard } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/DataTable';
import { formatDateTime } from '@/lib/format';
import {
  CATEGORIES, MISSION, SITUATION, repName, vehiclesOf, type CrisisService, type Dispositif, type FicheOverview, type Mission, type MissionStatus, type Modele, type Rapport,
} from './api';
import { FicheSummary, GravityBadge, LevelBadge, PriorityBadge, StatusBadge, Tabs, TypeBadge } from './components';
import { DispositifModal } from './DispositifForm';
import { ModelePicker, ModelesTab } from './ModelesTab';

type Tab = 'dispositifs' | 'modeles' | 'fiches';
type MissionLite = Pick<Mission, 'id' | 'dispositif_id' | 'account_id' | 'title' | 'status' | 'status_note' | 'due_at' | 'priority'>;
type Pending = { id: string; dispositif_id: string; account_id: string; subject: string | null; category: string | null; created_at: string };

/** Gestion des crises ORSEC / NOVI — tableau de bord de la Préfecture. */
export function CrisisPage() {
  const { can } = useAuth();
  const manage = can({ all: ['crise.manage'] });
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const t = params.get('onglet');
  const tab: Tab = t === 'fiches' || t === 'modeles' ? t : 'dispositifs';
  const [picker, setPicker] = useState(false);
  const [create, setCreate] = useState<{ modele?: Modele } | null>(null);
  const q = useQuery(async () => {
    const [d, s, dem, f, m, r, mod] = await Promise.all([
      supabase.from('crise_dispositifs').select('*').order('created_at', { ascending: false }),
      supabase.from('crise_services').select('*').is('removed_at', null),
      supabase.from('crise_messages').select('id, dispositif_id, account_id, subject, category, created_at').eq('kind', 'demande').eq('status', 'attente'),
      supabase.rpc('crise_fiches_overview'),
      supabase.from('crise_missions').select('id, dispositif_id, account_id, title, status, status_note, due_at, priority').is('removed_at', null),
      supabase.from('crise_rapports').select('*').order('created_at', { ascending: false }).limit(40),
      supabase.from('crise_modeles').select('*').order('name'),
    ]);
    return { list: unwrap(d) as Dispositif[], services: unwrap(s) as CrisisService[], pending: unwrap(dem) as Pending[],
      fiches: unwrap(f) as FicheOverview[], missions: unwrap(m) as MissionLite[], rapports: unwrap(r) as Rapport[], modeles: unwrap(mod) as Modele[] };
  }, []);
  useEffect(() => {
    const ch = supabase.channel(`crise-all-${crypto.randomUUID()}`);
    for (const table of ['crise_dispositifs', 'crise_services', 'crise_messages', 'crise_missions', 'crise_rapports']) ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => void q.reload());
    ch.subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [q.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <PageHeader eyebrow="Préfecture" title="Gestion des crises – ORSEC / NOVI"
        subtitle="Préparer, activer, superviser et clôturer les dispositifs ; fiches de préparation des services."
        actions={manage && <Button onClick={() => setPicker(true)}><Plus /> Nouveau dispositif</Button>} />
      <Tabs<Tab> tabs={[{ id: 'dispositifs', label: 'Tableau de bord' }, { id: 'modeles', label: 'Bibliothèque de modèles' }, { id: 'fiches', label: 'Fiches des services' }]}
        value={tab} onChange={(x) => setParams({ onglet: x })} />
      <AsyncView state={q}>{(d) => tab === 'fiches' ? <FichesTab fiches={d.fiches} />
        : tab === 'modeles' ? <ModelesTab modeles={d.modeles} manage={manage} onUse={(modele) => setCreate({ modele })} reload={() => void q.reload()} />
          : <DispositifsTab {...d} />}</AsyncView>
      {picker && q.data && <ModelePicker modeles={q.data.modeles} onClose={() => setPicker(false)} onPick={(m) => { setPicker(false); setCreate({ modele: m ?? undefined }); }} />}
      {create && <DispositifModal modele={create.modele} accounts={(q.data?.fiches ?? []).filter((f) => f.kind === 'service')}
        onClose={() => setCreate(null)} onSaved={(id) => navigate(`/crise/${id}`)} />}
    </>
  );
}

const MISSION_ORDER: MissionStatus[] = ['non_prise', 'prise', 'en_cours', 'intervention', 'bloquee', 'terminee'];
const locationOf = (d: Dispositif) => d.zone || (d.zones ?? []).map((z) => z.lieu || z.adresse).filter(Boolean).join(' · ') || null;

function DispositifsTab({ list, services, pending, missions, rapports }: {
  list: Dispositif[]; services: CrisisService[]; pending: Pending[]; missions: MissionLite[]; rapports: Rapport[];
}) {
  const navigate = useNavigate();
  const active = list.filter((d) => d.status === 'actif');
  const prep = list.filter((d) => d.status === 'preparation');
  const closed = list.filter((d) => d.status === 'cloture');
  const activeIds = new Set(active.map((d) => d.id));
  const byId = new Map(list.map((d) => [d.id, d]));
  const engaged = (id: string) => services.filter((s) => s.dispositif_id === id);
  const mobilised = (id: string) => engaged(id).filter((s) => s.mob_status === 'mobilise' || s.mob_status === 'partiel').length;
  const svcName = (aid: string) => services.find((s) => s.account_id === aid)?.account_name ?? '—';
  // Besoins non satisfaits : demandes en attente, missions bloquées, besoins exprimés dans le dernier compte rendu de chaque service.
  const lastByService = new Map<string, Rapport>();
  for (const r of rapports) if (activeIds.has(r.dispositif_id) && !lastByService.has(`${r.dispositif_id}/${r.account_id}`)) lastByService.set(`${r.dispositif_id}/${r.account_id}`, r);
  const needs = [
    ...pending.filter((p) => activeIds.has(p.dispositif_id)).map((p) => ({ id: p.id, d: p.dispositif_id, when: p.created_at, tone: 'danger' as const,
      label: `Demande de ${svcName(p.account_id)}`, text: p.subject ?? '' })),
    ...missions.filter((m) => activeIds.has(m.dispositif_id) && (m.status === 'bloquee' || m.status === 'intervention')).map((m) => ({ id: m.id, d: m.dispositif_id,
      when: '', tone: 'danger' as const, label: `${MISSION[m.status].label} — ${svcName(m.account_id)}`, text: `${m.title}${m.status_note ? ` : ${m.status_note}` : ''}` })),
    ...[...lastByService.values()].filter((r) => r.needs).map((r) => ({ id: r.id, d: r.dispositif_id, when: r.created_at, tone: 'warning' as const,
      label: `Besoin exprimé par ${r.account_name}`, text: r.needs ?? '' })),
  ];
  const recent = rapports.filter((r) => activeIds.has(r.dispositif_id)).slice(0, 8);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Dispositifs actifs" value={active.length} icon={<Siren />} />
        <StatCard label="En préparation" value={prep.length} icon={<ClipboardList />} />
        <StatCard label="Clôturés" value={closed.length} icon={<Archive />} />
        <StatCard label="Services engagés" value={new Set(active.flatMap((d) => engaged(d.id).map((s) => s.account_id))).size} icon={<Users />} hint="dans les dispositifs actifs" />
        <StatCard label="Demandes en attente" value={pending.filter((p) => activeIds.has(p.dispositif_id)).length} icon={<Inbox />} />
        <StatCard label="Besoins non satisfaits" value={needs.length} icon={<AlertTriangle />} />
      </div>
      {active.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          {active.map((d) => {
            const s = engaged(d.id);
            const noAck = s.filter((x) => !x.ack_at).length;
            const dem = pending.filter((p) => p.dispositif_id === d.id).length;
            const ms = missions.filter((m) => m.dispositif_id === d.id);
            const done = ms.filter((m) => m.status === 'terminee').length;
            const last = rapports.find((r) => r.dispositif_id === d.id);
            return (
              <Link key={d.id} to={`/crise/${d.id}`} className="fx-lift block overflow-hidden rounded-xl border-2 border-red-600 bg-surface shadow-card">
                <div className="flex items-center gap-2 bg-red-600 px-4 py-2 text-white"><Siren className="h-4 w-4 animate-pulse motion-reduce:animate-none" aria-hidden />
                  <span className="text-xs font-bold uppercase tracking-wider">{d.type} actif</span><span className="ml-auto text-xs">{d.ref}</span></div>
                <div className="space-y-3 p-4">
                  <div><p className="text-lg font-semibold">{d.name}</p>
                    <p className="text-sm text-muted">Activé le {formatDateTime(d.activated_at)}{d.category ? ` · ${CATEGORIES[d.category]}` : ''}</p>
                    {locationOf(d) && <p className="mt-0.5 flex items-center gap-1 text-sm"><MapPin className="h-3.5 w-3.5 text-muted" aria-hidden />{locationOf(d)}</p>}</div>
                  <div className="flex flex-wrap gap-2">
                    <GravityBadge g={d.gravity} /><LevelBadge level={d.level} />
                    <Badge tone="info">{mobilised(d.id)}/{s.length} service(s) mobilisé(s)</Badge>
                    {noAck > 0 && <Badge tone="warning">{noAck} sans accusé de réception</Badge>}
                    {dem > 0 && <Badge tone="danger">{dem} demande(s) en attente</Badge>}
                  </div>
                  <p className="text-xs text-muted">{s.map((x) => x.account_name).join(' · ') || 'Aucun service'}</p>
                  {ms.length > 0 && <div>
                    <div className="flex h-2 overflow-hidden rounded-full bg-surface-2">
                      {MISSION_ORDER.map((st) => { const n = ms.filter((m) => m.status === st).length; return n ? (
                        <div key={st} title={`${MISSION[st].label} : ${n}`} style={{ width: `${(n / ms.length) * 100}%` }}
                          className={st === 'terminee' ? 'bg-success' : st === 'bloquee' || st === 'intervention' ? 'bg-danger' : st === 'non_prise' ? 'bg-slate-400' : 'bg-primary'} />) : null; })}
                    </div>
                    <p className="mt-1 text-xs text-muted">Missions : {done}/{ms.length} terminée(s){ms.some((m) => m.status === 'bloquee' || m.status === 'intervention') ? ' · difficultés signalées' : ''}</p>
                  </div>}
                  {last && <p className="text-xs"><span className="text-muted">Dernier compte rendu ({last.account_name}, {formatDateTime(last.created_at)}) : </span>{last.subject}
                    {' '}<Badge tone={SITUATION[last.situation].tone}>{SITUATION[last.situation].label}</Badge></p>}
                </div>
              </Link>);
          })}
        </div>)}
      {active.length > 0 && <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Besoins non satisfaits" icon={<AlertTriangle />} padded={false}>
          {needs.length === 0 ? <p className="p-4 text-sm text-muted">Aucun besoin en attente.</p> : (
            <ul className="divide-y divide-border">{needs.slice(0, 15).map((n) => (
              <li key={n.id}><Link to={`/crise/${n.d}?onglet=${n.label.startsWith('Demande') ? 'communication' : 'services'}`} className="block px-4 py-2.5 hover:bg-surface-2">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium"><Badge tone={n.tone}>{n.label}</Badge><span className="text-xs text-muted">{byId.get(n.d)?.name}</span></p>
                <p className="mt-0.5 line-clamp-2 text-sm">{n.text}</p></Link></li>))}</ul>)}
        </Card>
        <Card title="Derniers comptes rendus" icon={<ScrollText />} padded={false}>
          {recent.length === 0 ? <p className="p-4 text-sm text-muted">Aucun compte rendu reçu.</p> : (
            <ul className="divide-y divide-border">{recent.map((r) => (
              <li key={r.id}><Link to={`/crise/${r.dispositif_id}?onglet=rapports`} className="block px-4 py-2.5 hover:bg-surface-2">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">{r.subject} <Badge tone={SITUATION[r.situation].tone}>{SITUATION[r.situation].label}</Badge></p>
                <p className="text-xs text-muted">{r.account_name} · {byId.get(r.dispositif_id)?.name} · {formatDateTime(r.created_at)}</p></Link></li>))}</ul>)}
        </Card>
      </div>}
      <Card title="Tous les dispositifs" icon={<Archive />} padded={false} description="Actifs, en préparation et clôturés (archives).">
        <DataTable rows={list} rowKey={(d) => d.id} onRowClick={(d) => navigate(`/crise/${d.id}`)} empty="Aucun dispositif. Créez-en un avec « Nouveau dispositif »."
          rowClassName={(d) => (d.status === 'actif' ? 'border-l-4 border-l-red-600' : '')}
          columns={[
            { key: 'ref', header: 'Référence', value: (d) => d.ref, sortable: true, render: (d) => <span className="font-mono text-xs">{d.ref}</span> },
            { key: 'name', header: 'Dispositif', value: (d) => d.name, sortable: true, render: (d) => <span className="flex items-center gap-2"><TypeBadge type={d.type} /> <span className="font-medium">{d.name}</span></span> },
            { key: 'cat', header: 'Catégorie', value: (d) => d.category ?? '', sortable: true, render: (d) => (d.category ? CATEGORIES[d.category] : '—') },
            { key: 'status', header: 'État', value: (d) => d.status, sortable: true, render: (d) => <StatusBadge status={d.status} /> },
            { key: 'grav', header: 'Gravité', value: (d) => ['mineure', 'moderee', 'grave', 'majeure'].indexOf(d.gravity ?? ''), sortable: true,
              render: (d) => <span className="flex flex-wrap gap-1"><GravityBadge g={d.gravity} /><PriorityBadge p={d.priority} />{!d.gravity && !d.priority && '—'}</span> },
            { key: 'loc', header: 'Localisation', value: (d) => locationOf(d) ?? '', render: (d) => locationOf(d) ?? '—' },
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
