import { useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import type { PermissionRow, Profile } from '@/types/db';

/** Matrice comptes approuvés × permissions, modifiable cellule par cellule.
 *  Chaque modification passe par la fonction serveur admin_set_permission
 *  (contrôle des droits, garde-fou du dernier administrateur, audit). */
export function PermissionMatrixPage() {
  const toast = useToast();
  const [category, setCategory] = useState('');
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery(async () => {
    const [u, p, g] = await Promise.all([
      supabase.from('profiles').select('*').eq('status', 'approved').order('rp_name'),
      supabase.from('permissions').select('*').order('category').order('code'),
      supabase.from('user_permissions').select('user_id, permission_code'),
    ]);
    const grants = new Set((unwrap(g) as { user_id: string; permission_code: string }[]).map((x) => `${x.user_id}|${x.permission_code}`));
    return { users: unwrap(u) as Profile[], perms: unwrap(p) as PermissionRow[], grants };
  }, []);
  const categories = useMemo(() => [...new Set(q.data?.perms.map((p) => p.category) ?? [])], [q.data]);

  return (
    <>
      <PageHeader title="Matrice des permissions" subtitle="Principe du moindre privilège : les permissions sont indépendantes des grades et des services." />
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <select aria-label="Catégorie" className="field-input w-auto" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Toutes les catégories</option>{categories.map((c) => <option key={c}>{c}</option>)}
          </select>
          <input type="search" aria-label="Filtrer les comptes" placeholder="Filtrer les comptes…" className="field-input max-w-xs" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <AsyncView state={q}>{({ users, perms, grants }) => {
          const cols = perms.filter((p) => !category || p.category === category);
          const rows = users.filter((u) => `${u.rp_name ?? ''} ${u.discord_username ?? ''}`.toLocaleLowerCase('fr').includes(filter.toLocaleLowerCase('fr')));
          return (
            <div className="max-h-[70vh] overflow-auto rounded-md border border-border">
              <table className="text-xs">
                <thead className="sticky top-0 bg-surface-2">
                  <tr>
                    <th className="sticky left-0 bg-surface-2 px-2 py-2 text-left">Compte</th>
                    {cols.map((p) => (
                      <th key={p.code} className="px-1 py-2 align-bottom" title={p.label}>
                        <span className="block whitespace-nowrap [writing-mode:vertical-rl] rotate-180">{p.code}</span>
                      </th>))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((u) => (
                    <tr key={u.id} className="border-t border-border">
                      <th scope="row" className="sticky left-0 bg-surface px-2 py-1 text-left font-medium">{u.rp_name ?? u.discord_username}</th>
                      {cols.map((p) => {
                        const key = `${u.id}|${p.code}`;
                        return (
                          <td key={p.code} className="px-1 text-center">
                            <input type="checkbox" aria-label={`${p.code} pour ${u.rp_name ?? u.discord_username}`} checked={grants.has(key)}
                              disabled={busy !== null}
                              onChange={async (e) => {
                                setBusy(key);
                                try {
                                  unwrap(await supabase.rpc('admin_set_permission', { p_user: u.id, p_permission: p.code, p_granted: e.target.checked, p_reason: null }));
                                  await q.reload();
                                } catch (err) { toast('danger', errorMessage(err)); } finally { setBusy(null); }
                              }} />
                          </td>);
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }}</AsyncView>
      </Card>
    </>
  );
}
