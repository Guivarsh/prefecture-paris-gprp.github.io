import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { DataTable } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { formatDateTime, formatEuro, formatPeriod } from '@/lib/format';
import type { Company, Declaration } from '@/types/db';
import { DECL_STATUS } from '@/features/companies/api';
import { DeclarationSummary } from './DeclarationDetail';

/** File de traitement des déclarations (validation → bulletin, ou rejet motivé). */
export function DeclarationsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const [status, setStatus] = useState<Declaration['status'] | ''>('submitted');
  const [period, setPeriod] = useState('');
  const [open, setOpen] = useState<Declaration | null>(null);
  const [review, setReview] = useState<{ d: Declaration; accept: boolean } | null>(null);
  const q = useQuery(async () => {
    let r = supabase.from('tax_declarations').select('*').order('submitted_at', { ascending: false }).limit(500);
    if (status) r = r.eq('status', status);
    if (period) r = r.eq('period', period);
    const [d, c] = await Promise.all([r, supabase.from('companies').select('id, name, code')]);
    const companies = new Map((unwrap(c) as Pick<Company, 'id' | 'name' | 'code'>[]).map((x) => [x.id, x]));
    return (unwrap(d) as Declaration[]).map((x) => ({ ...x, company: companies.get(x.company_id) }));
  }, [status, period]);
  const canReview = can({ all: ['finance.declarations'] });
  type Row = Declaration & { company?: Pick<Company, 'id' | 'name' | 'code'> };

  return (
    <>
      <PageHeader title="Déclarations fiscales" subtitle="Déclarations hebdomadaires des entreprises" />
      <Card>
        <AsyncView state={q}>{(rows) => (
          <DataTable<Row> rows={rows} rowKey={(d) => d.id} onRowClick={setOpen} empty="Aucune déclaration"
            toolbar={<>
              <select aria-label="Statut" className="field-input w-auto" value={status} onChange={(e) => setStatus(e.target.value as Declaration['status'] | '')}>
                <option value="">Tous statuts</option>{Object.entries(DECL_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
              <input aria-label="Période" placeholder="Période (AAAA-Snn)" className="field-input w-40" value={period} onChange={(e) => setPeriod(/^\d{4}-S\d{2}$/.test(e.target.value) ? e.target.value : '')} />
            </>}
            columns={[
              { key: 'c', header: 'Entreprise', value: (d) => d.company?.name, render: (d) => <Link className="text-primary underline" onClick={(e) => e.stopPropagation()} to={`/entreprise/${d.company_id}`}>{d.company?.name}</Link> },
              { key: 'p', header: 'Période', value: (d) => d.period, render: (d) => formatPeriod(d.period) },
              { key: 's', header: 'Statut', value: (d) => d.status, render: (d) => <span className="flex flex-wrap gap-1"><Badge tone={DECL_STATUS[d.status].tone}>{DECL_STATUS[d.status].label}</Badge>{d.late && <Badge tone="danger">Retard</Badge>}{d.rectificative && <Badge tone="warning">Rectif.</Badge>}</span> },
              { key: 't', header: 'Total', value: (d) => d.total, render: (d) => formatEuro(d.total), className: 'text-right' },
              { key: 'at', header: 'Déposée', value: (d) => d.submitted_at, render: (d) => formatDateTime(d.submitted_at) },
            ]} />
        )}</AsyncView>
      </Card>
      {open && (
        <Modal open title={`${open.ref} — ${formatPeriod(open.period)}`} onClose={() => setOpen(null)} footer={<>
          {canReview && open.status === 'submitted' && <>
            <Button variant="danger" onClick={() => setReview({ d: open, accept: false })}>Rejeter</Button>
            <Button onClick={() => setReview({ d: open, accept: true })}>Valider et émettre le bulletin</Button></>}
          <Button variant="secondary" onClick={() => setOpen(null)}>Fermer</Button></>}>
          <DeclarationSummary d={open} />
        </Modal>)}
      {review && <ConfirmDialog open title={review.accept ? 'Valider la déclaration' : 'Rejeter la déclaration'} tone={review.accept ? 'primary' : 'danger'}
        reason={review.accept ? 'optional' : 'required'} confirmLabel={review.accept ? 'Valider' : 'Rejeter'}
        message={review.accept ? <>Un bulletin d’imposition de <strong>{formatEuro(review.d.total)}</strong> sera émis et notifié au dirigeant actuel.</> : 'Le dirigeant sera invité à déposer une nouvelle déclaration.'}
        onClose={() => setReview(null)} onConfirm={async (note) => {
          unwrap(await supabase.rpc('declaration_review', { p_declaration: review.d.id, p_accept: review.accept, p_note: note || null }));
          toast('success', review.accept ? 'Bulletin émis' : 'Déclaration rejetée'); setOpen(null); await q.reload();
        }} />}
    </>
  );
}
