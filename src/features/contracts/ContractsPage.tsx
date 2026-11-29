import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileSignature } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { DataTable } from '@/components/ui/DataTable';
import { Badge, EmptyState } from '@/components/ui/Feedback';
import { formatDate } from '@/lib/format';
import type { Agent, Contract, ContractStatus } from '@/types/db';
import { CONTRACT_STATUS, KIND_LABEL } from './api';

type Row = Contract & { agentName: string };

/** Liste RH (mine = false) ou « Mes contrats » (mine = true, la RLS ne renvoie que les siens). */
export function ContractsPage({ mine = false }: { mine?: boolean }) {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const [status, setStatus] = useState<ContractStatus | ''>(mine ? '' : 'signe_agent');
  const q = useQuery(async () => {
    let r = supabase.from('contracts').select('*').order('created_at', { ascending: false });
    if (mine) {
      const me = unwrap(await supabase.from('agents').select('id').eq('discord_id', profile?.discord_id ?? '').maybeSingle()) as { id: string } | null;
      if (!me) return [] as Row[];
      r = r.eq('agent_id', me.id);
    }
    if (status) r = r.eq('status', status);
    const contracts = unwrap(await r) as Contract[];
    const ids = [...new Set(contracts.map((c) => c.agent_id))];
    const agents = ids.length ? unwrap(await supabase.from('agents').select('id, first_name, last_name').in('id', ids)) as Pick<Agent, 'id' | 'first_name' | 'last_name'>[] : [];
    return contracts.map((c) => { const a = agents.find((x) => x.id === c.agent_id); return { ...c, agentName: a ? `${a.first_name} ${a.last_name.toUpperCase()}` : '—' }; });
  }, [status, mine, profile?.discord_id]);
  const base = mine ? '/mes-contrats' : '/rh/contrats';
  return (
    <>
      <PageHeader eyebrow={mine ? 'Espace personnel' : 'Ressources humaines'} title={mine ? 'Mes contrats' : 'Contrats'}
        subtitle={mine ? 'Documents qui vous ont été présentés : lecture, signature et archives.' : 'Contrats, avenants et renouvellements. Création depuis la fiche d’un agent.'} />
      <Card padded>
        <AsyncView state={q}>{(rows) => rows.length === 0 && mine ? <EmptyState icon={<FileSignature />} title="Aucun document">Vos contrats apparaîtront ici lorsque les Ressources humaines vous les présenteront.</EmptyState> : (
          <DataTable<Row> rows={rows} rowKey={(c) => c.id} onRowClick={(c) => navigate(`${base}/${c.id}`)} empty="Aucun contrat pour ce filtre"
            toolbar={<select aria-label="Statut" className="field-input w-auto" value={status} onChange={(e) => setStatus(e.target.value as ContractStatus | '')}>
              <option value="">Tous les statuts</option>{Object.entries(CONTRACT_STATUS).filter(([k]) => !mine || k !== 'brouillon').map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>}
            columns={[
              { key: 'ref', header: 'Référence', value: (c) => c.ref, render: (c) => <span className="font-mono text-xs">{c.ref}</span> },
              ...(mine ? [] : [{ key: 'a', header: 'Agent', value: (c: Row) => c.agentName, render: (c: Row) => <span className="font-medium">{c.agentName}</span> }]),
              { key: 'k', header: 'Nature', value: (c) => c.kind, render: (c) => KIND_LABEL[c.kind] },
              { key: 'v', header: 'Version', value: (c) => c.current_version, render: (c) => `v${c.current_version}` },
              { key: 's', header: 'Statut', value: (c) => c.status, render: (c) => <Badge tone={CONTRACT_STATUS[c.status].tone}>{CONTRACT_STATUS[c.status].label}</Badge> },
              { key: 'd', header: 'Créé le', value: (c) => c.created_at, render: (c) => formatDate(c.created_at) },
            ]} />
        )}</AsyncView>
      </Card>
    </>
  );
}
