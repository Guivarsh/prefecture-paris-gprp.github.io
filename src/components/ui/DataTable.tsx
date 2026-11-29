import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react';
import { EmptyState } from './Feedback';
import { Button } from './Button';

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  /** Valeur utilisée pour le tri et la recherche textuelle. */
  value?: (row: T) => string | number | null | undefined;
  sortable?: boolean;
  className?: string;
}

/** Tableau filtrable (recherche), triable et paginé côté client. */
export function DataTable<T>({ rows, columns, rowKey, pageSize = 20, searchPlaceholder = 'Rechercher…', empty = 'Aucun élément', toolbar, onRowClick, rowClassName }: {
  rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string; pageSize?: number; searchPlaceholder?: string;
  empty?: string; toolbar?: ReactNode; onRowClick?: (row: T) => void; rowClassName?: (row: T) => string;
}) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);

  const filtered = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase('fr');
    let out = rows;
    if (needle) {
      out = rows.filter((r) => columns.some((c) => {
        const v = c.value?.(r);
        return v != null && String(v).toLocaleLowerCase('fr').includes(needle);
      }));
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col?.value) {
        out = [...out].sort((a, b) => {
          const va = col.value!(a); const vb = col.value!(b);
          if (va == null) return 1; if (vb == null) return -1;
          return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'fr')) * sort.dir;
        });
      }
    }
    return out;
  }, [rows, columns, q, sort]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages - 1);
  const visible = filtered.slice(current * pageSize, current * pageSize + pageSize);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input type="search" aria-label="Rechercher" placeholder={searchPlaceholder} value={q}
            onChange={(e) => { setQ(e.target.value); setPage(0); }} className="field-input pl-9" />
        </div>
        {toolbar}
        <span className="ml-auto text-xs text-muted">{filtered.length} résultat{filtered.length > 1 ? 's' : ''}</span>
      </div>
      {filtered.length === 0 ? <EmptyState title={empty} /> : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-border bg-surface-2 text-xs font-medium text-muted">
              <tr>{columns.map((c) => (
                <th key={c.key} scope="col" className={`px-4 py-2.5 font-medium ${c.className ?? ''}`}
                  aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
                  {c.sortable !== false && c.value ? (
                    <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() =>
                      setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 1 ? -1 : 1 } : { key: c.key, dir: 1 }))}>
                      {c.header}
                      {sort?.key === c.key ? (sort.dir === 1 ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />)
                        : <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden />}
                    </button>
                  ) : c.header}
                </th>))}
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined}
                  className={`border-t border-border bg-surface transition-colors first:border-t-0 ${onRowClick ? 'cursor-pointer hover:bg-primary-soft/40' : ''} ${rowClassName?.(r) ?? ''}`}>
                  {columns.map((c) => <td key={c.key} className={`px-4 py-3 align-middle ${c.className ?? ''}`}>{c.render(r)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav aria-label="Pagination" className="flex items-center justify-end gap-2 text-sm">
          <Button size="sm" variant="secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>Précédent</Button>
          <span className="tabular text-muted">Page {current + 1} / {pages}</span>
          <Button size="sm" variant="secondary" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Suivant</Button>
        </nav>
      )}
    </div>
  );
}
