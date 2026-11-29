import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { formatDate } from '@/lib/format';
import type { Agent, Grade, Service } from '@/types/db';
import { AgentForm } from './AgentForm';

export const fullName = (a: Pick<Agent, 'first_name' | 'last_name'>) => `${a.first_name} ${a.last_name.toUpperCase()}`;

export async function loadHrRefs() {
  const [g, s] = await Promise.all([
    supabase.from('grades').select('*').order('rank', { ascending: false }),
    supabase.from('services').select('*').order('sort_order'),
  ]);
  return { grades: unwrap(g) as Grade[], services: unwrap(s) as Service[] };
}

export function AgentsPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<'actifs' | 'partis' | 'tous'>('actifs');
  const [service, setService] = useState('');
  const q = useQuery(async () => {
    const [a, refs] = await Promise.all([supabase.from('agents').select('*').order('last_name'), loadHrRefs()]);
    return { agents: unwrap(a) as Agent[], ...refs };
  }, []);

  return (
    <>
      <PageHeader title="Personnel" subtitle="Fiches agents de la Préfecture"
        actions={can({ all: ['rh.write'] }) && <Button onClick={() => setCreating(true)}>Nouvel agent</Button>} />
      <Card>
        <AsyncView state={q}>{({ agents, grades, services }) => {
          const gradeName = (id: string | null) => grades.find((g) => g.id === id)?.name ?? '—';
          const gradeRank = (id: string | null) => grades.find((g) => g.id === id)?.rank ?? -1;
          const serviceName = (id: string | null) => services.find((s) => s.id === id)?.name ?? '—';
          const rows = agents.filter((a) => (view === 'tous' || (view === 'actifs') === !a.departure_date) && (!service || a.service_id === service));
          const columns: Column<Agent>[] = [
            { key: 'm', header: 'Matricule', value: (a) => a.matricule, render: (a) => <span className="font-mono text-xs">{a.matricule}</span> },
            { key: 'n', header: 'Nom', value: (a) => `${a.last_name} ${a.first_name}`, render: (a) => <span className="font-medium">{fullName(a)}</span> },
            { key: 'g', header: 'Grade', value: (a) => gradeRank(a.grade_id), render: (a) => gradeName(a.grade_id) },
            { key: 's', header: 'Service', value: (a) => serviceName(a.service_id), render: (a) => serviceName(a.service_id) },
            { key: 'p', header: 'Poste', value: (a) => a.position, render: (a) => a.position ?? '—' },
            { key: 'd', header: 'Arrivée', value: (a) => a.arrival_date, render: (a) => formatDate(a.arrival_date) },
            { key: 'c', header: 'Compte', value: (a) => (a.profile_id ? 1 : 0), render: (a) => a.departure_date
              ? <Badge>Parti le {formatDate(a.departure_date)}</Badge>
              : a.profile_id ? <Badge tone="success">Lié</Badge> : <Badge tone={a.access_granted ? 'info' : 'warning'}>{a.access_granted ? 'Accès autorisé, jamais connecté' : 'Non connecté'}</Badge> },
          ];
          return (
            <DataTable rows={rows} columns={columns} rowKey={(a) => a.id} onRowClick={(a) => navigate(`/rh/agents/${a.id}`)}
              empty="Aucun agent" searchPlaceholder="Nom, matricule, grade…"
              toolbar={<>
                <select aria-label="Statut" className="field-input w-auto" value={view} onChange={(e) => setView(e.target.value as typeof view)}>
                  <option value="actifs">En poste</option><option value="partis">Anciens agents</option><option value="tous">Tous</option>
                </select>
                <select aria-label="Service" className="field-input w-auto" value={service} onChange={(e) => setService(e.target.value)}>
                  <option value="">Tous les services</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </>} />
          );
        }}</AsyncView>
      </Card>
      {creating && q.data && <AgentForm grades={q.data.grades} services={q.data.services}
        agents={q.data.agents.filter((a) => !a.departure_date).map((a) => ({ id: a.id, full_name: fullName(a) }))}
        onClose={() => setCreating(false)} onSaved={(id) => navigate(`/rh/agents/${id}`)} />}
    </>
  );
}
