import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { CompanyLinks, type CompanyLink } from '@/features/companies/CompaniesPage';
import { formatDateTime } from '@/lib/format';
import type { AccountStatus, Profile } from '@/types/db';
import { useReferentials } from './useReferentials';

export const STATUS_LABEL: Record<AccountStatus, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }> = {
  pending: { label: 'En attente', tone: 'warning' },
  approved: { label: 'Approuvé', tone: 'success' },
  suspended: { label: 'Suspendu', tone: 'danger' },
  refused: { label: 'Refusé', tone: 'neutral' },
  revoked: { label: 'Révoqué', tone: 'neutral' },
};

export function AccountsPage() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<AccountStatus | ''>('pending');
  const refs = useReferentials();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery(async () => {
    let req = supabase.from('profiles').select('*').order('created_at', { ascending: false });
    if (status) req = req.eq('status', status);
    // En attente : seules les demandes d'accès Préfecture. Les demandes entreprise et service public se traitent
    // dans Entreprises et Budget ; les comptes « citoyen » n'ont pas de demande d'accès.
    if (status === 'pending') req = req.or('access_kind.is.null,access_kind.eq.prefecture');
    const [p, l] = await Promise.all([req, supabase.rpc('pending_company_links')]);
    const links = new Map((unwrap(l) as { profile_id: string; companies: CompanyLink[] }[]).map((x) => [x.profile_id, x.companies]));
    return (unwrap(p) as Profile[]).map((x) => ({ ...x, links: links.get(x.id) ?? [] }));
  }, [status]);
  type Row = Profile & { links: CompanyLink[] };
  const accept = async (p: Row) => {
    setBusy(p.id);
    try {
      unwrap(await supabase.rpc('company_access_approve', { p_user: p.id, p_reason: null }));
      toast('success', `${p.rp_name ?? p.discord_username ?? 'Le compte'} est accepté(e) en PDG`); await q.reload();
    } catch (e) { toast('danger', errorMessage(e)); } finally { setBusy(null); }
  };

  const gradeName = (id: string | null) => refs.data?.grades.find((g) => g.id === id)?.name ?? '—';
  const serviceName = (id: string | null) => refs.data?.services.find((s) => s.id === id)?.name ?? '—';
  const columns: Column<Row>[] = [
    { key: 'name', header: 'Nom RP / Discord', value: (p) => `${p.rp_name ?? ''} ${p.discord_username ?? ''}`,
      render: (p) => <div><div className="font-medium">{p.rp_name ?? <span className="text-muted">Non renseigné</span>}</div><div className="text-xs text-muted">{p.discord_username}</div></div> },
    { key: 'kind', header: 'Demande', value: (p) => `${p.access_kind ?? ''} ${p.links.map((l) => l.name).join(' ')}`, render: (p) => <div>
      {p.access_kind === 'entreprise'
        ? <><Badge tone="info">Entreprise</Badge><div className="text-xs text-muted">{p.company_name}</div></>
        : p.access_kind === 'prefecture' ? <Badge>Préfecture</Badge> : p.access_kind === 'service' ? <Badge>Service</Badge> : <span className="text-xs text-muted">Formulaire non rempli</span>}
      <CompanyLinks links={p.links} />
      {p.links.length > 0 && p.status === 'pending' && <Button size="sm" className="mt-2" loading={busy === p.id}
        onClick={(e) => { e.stopPropagation(); void accept(p); }}>Accepter en PDG</Button>}
    </div> },
    { key: 'discord', header: 'Identifiant Discord', value: (p) => p.discord_id, render: (p) => <span className="font-mono text-xs">{p.discord_id ?? '—'}</span> },
    { key: 'status', header: 'Statut', value: (p) => p.status, render: (p) => <Badge tone={STATUS_LABEL[p.status].tone}>{STATUS_LABEL[p.status].label}</Badge> },
    { key: 'grade', header: 'Grade', value: (p) => gradeName(p.grade_id), render: (p) => gradeName(p.grade_id) },
    { key: 'service', header: 'Service', value: (p) => serviceName(p.service_id), render: (p) => serviceName(p.service_id) },
    { key: 'created', header: 'Demande', value: (p) => p.created_at, render: (p) => formatDateTime(p.created_at) },
  ];
  return (
    <>
      <PageHeader title="Comptes" subtitle="Approbation, affectation et suspension des accès" />
      {status === 'pending' && <p className="mb-3 text-sm text-muted">Demandes d’accès Préfecture uniquement. Les demandes des entreprises se traitent dans{' '}
        <Link className="underline" to="/entreprises?demandes=1">Entreprises</Link>, celles des services publics dans{' '}
        <Link className="underline" to="/budget?onglet=acces">Budget → Accès</Link>.</p>}
      <Card>
        <AsyncView state={q}>{(rows) => (
          <DataTable rows={rows} columns={columns} rowKey={(p) => p.id} onRowClick={(p) => navigate(`/admin/comptes/${p.id}`)}
            empty="Aucun compte pour ce filtre"
            toolbar={<select aria-label="Statut" className="field-input w-auto" value={status} onChange={(e) => setStatus(e.target.value as AccountStatus | '')}>
              <option value="">Tous les statuts</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>} />
        )}</AsyncView>
      </Card>
    </>
  );
}
