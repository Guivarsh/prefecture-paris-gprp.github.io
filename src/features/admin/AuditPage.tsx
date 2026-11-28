import { Fragment, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Button } from '@/components/ui/Button';
import { Badge, EmptyState } from '@/components/ui/Feedback';
import { formatDateTime } from '@/lib/format';
import type { AuditEntry } from '@/types/db';

const PAGE = 50;

/** Journal d'audit : lecture seule, pagination côté serveur. */
export function AuditPage() {
  const [page, setPage] = useState(0);
  const [entity, setEntity] = useState('');
  const [action, setAction] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const q = useQuery(async () => {
    let r = supabase.from('audit_log').select('*', { count: 'exact' }).order('at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (entity) r = r.eq('entity', entity);
    if (action) r = r.ilike('action', `%${action}%`);
    const res = await r;
    return { rows: unwrap(res) as AuditEntry[], count: res.count ?? 0 };
  }, [page, entity, action]);
  return (
    <>
      <PageHeader title="Journal d’audit" subtitle="Écrit côté serveur, non modifiable." />
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <input className="field-input max-w-[200px]" aria-label="Entité" placeholder="Entité (ex. companies)" value={entity} onChange={(e) => { setEntity(e.target.value.trim()); setPage(0); }} />
          <input className="field-input max-w-[200px]" aria-label="Action" placeholder="Action" value={action} onChange={(e) => { setAction(e.target.value.trim()); setPage(0); }} />
        </div>
        <AsyncView state={q}>{({ rows, count }) => rows.length === 0 ? <EmptyState title="Aucune entrée" /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-xs uppercase text-muted"><tr><th className="py-2">Date</th><th>Action</th><th>Entité</th><th>Auteur (Discord)</th><th>Module</th><th>Motif</th><th /></tr></thead>
              <tbody>{rows.map((r) => (<Fragment key={r.id}>
                <tr className="border-t border-border">
                  <td className="py-2 whitespace-nowrap">{formatDateTime(r.at)}</td>
                  <td><code>{r.action}</code> {r.result !== 'success' && <Badge tone="danger">{r.result}</Badge>}</td>
                  <td>{r.entity} <span className="font-mono text-xs text-muted">{r.entity_id?.slice(0, 13)}</span></td>
                  <td className="font-mono text-xs">{r.actor_discord_id ?? 'système'}</td>
                  <td>{r.module ?? '—'}</td>
                  <td className="max-w-[240px] truncate" title={r.reason ?? ''}>{r.reason ?? '—'}</td>
                  <td><Button size="sm" variant="ghost" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Masquer' : 'Détail'}</Button></td>
                </tr>
                {open === r.id && (
                  <tr><td colSpan={7} className="pb-3">
                    <div className="grid gap-2 md:grid-cols-2">
                      <pre className="max-h-64 overflow-auto rounded bg-surface-2 p-2 text-xs">Avant : {JSON.stringify(r.before, null, 2)}</pre>
                      <pre className="max-h-64 overflow-auto rounded bg-surface-2 p-2 text-xs">Après : {JSON.stringify(r.after, null, 2)}</pre>
                    </div>
                  </td></tr>)}
              </Fragment>))}</tbody>
            </table></div>
            <nav className="mt-3 flex items-center justify-end gap-2 text-sm" aria-label="Pagination">
              <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Précédent</Button>
              <span>Page {page + 1} / {Math.max(1, Math.ceil(count / PAGE))}</span>
              <Button size="sm" variant="secondary" disabled={(page + 1) * PAGE >= count} onClick={() => setPage(page + 1)}>Suivant</Button>
            </nav>
          </>
        )}</AsyncView>
      </Card>
    </>
  );
}
