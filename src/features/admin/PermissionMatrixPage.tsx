import { useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import type { Grade, PermissionRow, Profile, Service } from '@/types/db';

type Mode = 'comptes' | 'grades' | 'services';
interface Line { id: string; label: string; sub?: string; grants: Set<string>; inherited: Map<string, string> }

/** Matrice des permissions, modifiable cellule par cellule, pour les comptes
 *  (individuelles), les grades ou les services. Un compte reçoit l'union de ses
 *  permissions individuelles, de celles de son grade et de celles de son service.
 *  Chaque modification passe par une fonction serveur (droits, garde-fou du
 *  dernier administrateur, audit). */
export function PermissionMatrixPage() {
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('comptes');
  const [category, setCategory] = useState('');
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery(async () => {
    const [u, p, g, gr, sv, gp, sp] = await Promise.all([
      supabase.from('profiles').select('*').eq('status', 'approved').order('rp_name'),
      supabase.from('permissions').select('*').order('category').order('code'),
      supabase.from('user_permissions').select('user_id, permission_code'),
      supabase.from('grades').select('*').is('removed_at', null).order('rank', { ascending: false }),
      supabase.from('services').select('*').is('removed_at', null).order('sort_order'),
      supabase.from('grade_permissions').select('grade_id, permission_code'),
      supabase.from('service_permissions').select('service_id, permission_code'),
    ]);
    const group = <K extends string>(rows: ({ permission_code: string } & Record<K, string>)[], key: K) => {
      const m = new Map<string, Set<string>>();
      for (const r of rows) { if (!m.has(r[key])) m.set(r[key], new Set()); m.get(r[key])!.add(r.permission_code); }
      return m;
    };
    return {
      users: unwrap(u) as Profile[], perms: unwrap(p) as PermissionRow[], grades: unwrap(gr) as Grade[], services: unwrap(sv) as Service[],
      byUser: group(unwrap(g) as { user_id: string; permission_code: string }[], 'user_id'),
      byGrade: group(unwrap(gp) as { grade_id: string; permission_code: string }[], 'grade_id'),
      byService: group(unwrap(sp) as { service_id: string; permission_code: string }[], 'service_id'),
    };
  }, []);
  const categories = useMemo(() => [...new Set(q.data?.perms.map((p) => p.category) ?? [])], [q.data]);

  async function toggle(line: Line, code: string, granted: boolean) {
    const key = `${line.id}|${code}`;
    setBusy(key);
    try {
      if (mode === 'comptes') unwrap(await supabase.rpc('admin_set_permission', { p_user: line.id, p_permission: code, p_granted: granted, p_reason: null }));
      else unwrap(await supabase.rpc('admin_set_role_permission', { p_kind: mode === 'grades' ? 'grade' : 'service', p_id: line.id, p_permission: code, p_granted: granted, p_reason: null }));
      await q.reload();
    } catch (err) { toast('danger', errorMessage(err)); } finally { setBusy(null); }
  }

  return (
    <>
      <PageHeader title="Matrice des permissions" subtitle="Attribuez les permissions à un grade, à un service ou à une personne : un compte cumule les trois." />
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <div role="tablist" aria-label="Attribuer à" className="inline-flex rounded-lg border border-border p-0.5">
            {(['comptes', 'grades', 'services'] as const).map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} type="button" onClick={() => setMode(m)}
                className={`rounded-md px-3 py-1.5 text-sm ${mode === m ? 'bg-primary text-primary-ink' : 'text-muted hover:text-ink'}`}>
                {m === 'comptes' ? 'Comptes' : m === 'grades' ? 'Grades' : 'Services'}
              </button>))}
          </div>
          <select aria-label="Catégorie" className="field-input w-auto" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Toutes les catégories</option>{categories.map((c) => <option key={c}>{c}</option>)}
          </select>
          <input type="search" aria-label="Filtrer les lignes" placeholder="Filtrer…" className="field-input max-w-xs" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <AsyncView state={q}>{(d) => {
          const cols = d.perms.filter((p) => !category || p.category === category);
          const gName = (id: string | null) => d.grades.find((g) => g.id === id)?.name;
          const sName = (id: string | null) => d.services.find((s) => s.id === id)?.name;
          const lines: Line[] = mode === 'comptes'
            ? d.users.map((u) => {
              const inherited = new Map<string, string>();
              for (const c of d.byGrade.get(u.grade_id ?? '') ?? []) inherited.set(c, `grade ${gName(u.grade_id)}`);
              for (const c of d.byService.get(u.service_id ?? '') ?? []) inherited.set(c, inherited.has(c) ? `${inherited.get(c)} et service ${sName(u.service_id)}` : `service ${sName(u.service_id)}`);
              return { id: u.id, label: u.rp_name ?? u.discord_username ?? '—', sub: [gName(u.grade_id), sName(u.service_id)].filter(Boolean).join(' · '), grants: d.byUser.get(u.id) ?? new Set(), inherited };
            })
            : mode === 'grades'
              ? d.grades.map((g) => ({ id: g.id, label: g.name, grants: d.byGrade.get(g.id) ?? new Set<string>(), inherited: new Map<string, string>() }))
              : d.services.map((s) => ({ id: s.id, label: s.name, grants: d.byService.get(s.id) ?? new Set<string>(), inherited: new Map<string, string>() }));
          const rows = lines.filter((l) => `${l.label} ${l.sub ?? ''}`.toLocaleLowerCase('fr').includes(filter.toLocaleLowerCase('fr')));
          return (
            <>
              {mode === 'comptes' && <p className="mb-2 text-xs text-muted">Case pleine : permission individuelle. Pastille bleue : permission déjà donnée par le grade ou le service (survoler pour le détail).</p>}
              <div className="max-h-[70vh] overflow-auto rounded-md border border-border">
                <table className="text-xs">
                  <thead className="sticky top-0 z-10 bg-surface-2">
                    <tr>
                      <th className="sticky left-0 bg-surface-2 px-2 py-2 text-left">{mode === 'comptes' ? 'Compte' : mode === 'grades' ? 'Grade' : 'Service'}</th>
                      {cols.map((p) => (
                        <th key={p.code} className="px-1 py-2 align-bottom" title={p.label}>
                          <span className="block whitespace-nowrap [writing-mode:vertical-rl] rotate-180">{p.code}</span>
                        </th>))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 && <tr><td className="px-2 py-4 text-muted" colSpan={cols.length + 1}>Aucune ligne</td></tr>}
                    {rows.map((l) => (
                      <tr key={l.id} className="border-t border-border">
                        <th scope="row" className="sticky left-0 bg-surface px-2 py-1 text-left font-medium">
                          {l.label}{l.sub && <span className="block text-[11px] font-normal text-muted">{l.sub}</span>}
                        </th>
                        {cols.map((p) => {
                          const via = l.inherited.get(p.code);
                          return (
                            <td key={p.code} className={`px-1 text-center ${via ? 'bg-primary-soft' : ''}`} title={via ? `Déjà donnée via ${via}` : undefined}>
                              <input type="checkbox" aria-label={`${p.code} pour ${l.label}`} checked={l.grants.has(p.code)} disabled={busy !== null}
                                onChange={(e) => void toggle(l, p.code, e.target.checked)} />
                              {via && <span className="sr-only"> (déjà donnée via {via})</span>}
                            </td>);
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          );
        }}</AsyncView>
      </Card>
    </>
  );
}
