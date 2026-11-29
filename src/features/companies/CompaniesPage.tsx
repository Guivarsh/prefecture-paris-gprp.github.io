import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge, Alert } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import type { Company, CompanyLeader } from '@/types/db';

interface Row extends Company { leader: CompanyLeader | null }

export function CompaniesPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const q = useQuery(async () => {
    const [c, l] = await Promise.all([
      supabase.from('companies').select('*').order('name'),
      supabase.from('company_leaders').select('*').is('ended_at', null),
    ]);
    const leaders = unwrap(l) as CompanyLeader[];
    return (unwrap(c) as Company[]).map((x) => ({ ...x, leader: leaders.find((y) => y.company_id === x.id) ?? null }));
  }, []);
  const columns: Column<Row>[] = [
    { key: 'code', header: 'Identifiant', value: (r) => r.code, render: (r) => <span className="font-mono text-xs">{r.code}</span> },
    { key: 'name', header: 'Dénomination', value: (r) => `${r.name} ${r.aliases.join(' ')}`, render: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'activity', header: 'Activité', value: (r) => r.activity, render: (r) => r.activity ?? '—' },
    { key: 'leader', header: 'Dirigeant actuel', value: (r) => r.leader?.rp_name, render: (r) => r.leader?.rp_name ?? <span className="text-muted">Aucun</span> },
    { key: 'active', header: 'Statut', value: (r) => (r.active ? 'active' : 'inactive'), render: (r) => <Badge tone={r.active ? 'success' : 'neutral'}>{r.active ? 'Active' : 'Inactive'}</Badge> },
  ];
  return (
    <>
      <PageHeader title="Entreprises" subtitle="Chaque entreprise est indépendante du compte Discord de son dirigeant."
        actions={can({ all: ['companies.manage'] }) && <Button onClick={() => setCreating(true)}>Nouvelle entreprise</Button>} />
      <Card>
        <AsyncView state={q}>{(rows) => (
          <DataTable rows={rows.filter((r) => showInactive || r.active)} columns={columns} rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/entreprise/${r.id}`)} empty="Aucune entreprise"
            toolbar={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Afficher les inactives</label>} />
        )}</AsyncView>
      </Card>
      {creating && <CreateCompany onClose={() => setCreating(false)} onCreated={(id) => navigate(`/entreprise/${id}`)} />}
    </>
  );
}

function CreateCompany({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const [v, setV] = useState({ name: '', activity: '', discord: '', leader: '', mode: 'auto', start: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const discordOk = v.discord === '' || /^[0-9]{5,25}$/.test(v.discord);
  const leaderOk = v.discord === '' || v.leader.trim().length >= 2;
  return (
    <Modal open title="Nouvelle entreprise" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!v.name.trim() || !discordOk || !leaderOk || (v.start !== '' && !/^\d{4}-S\d{2}$/.test(v.start))} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          const id = unwrap(await supabase.rpc('company_create', { p_name: v.name, p_activity: v.activity || null,
            p_leader_discord: v.discord || null, p_leader_name: v.leader || null, p_exemption_mode: v.mode,
            p_activity_start: v.start || null, p_reason: 'Création' })) as string;
          toast('success', 'Entreprise créée'); onCreated(id);
        } catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}>Créer</Button></>}>
      <TextField label="Dénomination" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
      <TextField label="Activité / secteur" value={v.activity} onChange={(e) => setV({ ...v, activity: e.target.value })} />
      <TextField label="Identifiant Discord du dirigeant" inputMode="numeric" value={v.discord} onChange={(e) => setV({ ...v, discord: e.target.value.trim() })}
        error={discordOk ? null : 'Identifiant numérique Discord attendu (pas un pseudonyme)'} hint="Clic droit sur le profil Discord → Copier l’identifiant" />
      <TextField label="Nom RP du dirigeant" value={v.leader} onChange={(e) => setV({ ...v, leader: e.target.value })} error={leaderOk ? null : 'Nom RP obligatoire'} />
      <SelectField label="Exonération de démarrage" value={v.mode} onChange={(e) => setV({ ...v, mode: e.target.value })}>
        <option value="auto">Automatique</option><option value="accordee">Sur décision uniquement</option><option value="aucune">Aucune</option>
      </SelectField>
      <TextField label="Début d’activité (AAAA-Snn)" placeholder="2026-S48" value={v.start} onChange={(e) => setV({ ...v, start: e.target.value.trim() })} />
      {err && <Alert tone="danger">{err}</Alert>}
    </Modal>
  );
}
