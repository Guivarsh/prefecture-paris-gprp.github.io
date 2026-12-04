import { useMemo, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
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
  const groups = useMemo(() => groupPermissions(q.data?.perms ?? []), [q.data]);
  const [lineId, setLineId] = useState('');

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
              <button key={m} role="tab" aria-selected={mode === m} type="button" onClick={() => { setMode(m); setLineId(''); }}
                className={`rounded-md px-3 py-1.5 text-sm ${mode === m ? 'bg-primary text-primary-ink' : 'text-muted hover:text-ink'}`}>
                {m === 'comptes' ? 'Comptes' : m === 'grades' ? 'Grades' : 'Services'}
              </button>))}
          </div>
          <select aria-label="Catégorie" className="field-input w-full sm:w-auto" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Toutes les catégories</option>{groups.map((g) => <option key={g.name} value={g.name}>{g.name} — {TIER[g.tier].label}</option>)}
          </select>
          <input type="search" aria-label="Filtrer les lignes" placeholder="Filtrer…" className="field-input w-full sm:max-w-xs" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <Legend />
        <AsyncView state={q}>{(d) => {
          const shownGroups = groups.filter((g) => !category || g.name === category);
          const cols = shownGroups.flatMap((g) => g.perms.map((p) => ({ p, g })));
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
          const current = rows.find((l) => l.id === lineId) ?? rows[0];
          return (
            <>
              {mode === 'comptes' && <p className="mb-2 text-xs text-muted">Case cochée : permission individuelle. Fond bleu : permission déjà donnée par le grade ou le service.</p>}

              {/* Téléphone : une ligne à la fois, permissions par catégorie. */}
              <div className="md:hidden">
                {rows.length === 0 ? <p className="py-4 text-sm text-muted">Aucune ligne</p> : (<>
                  <select aria-label={mode === 'comptes' ? 'Compte' : mode === 'grades' ? 'Grade' : 'Service'} className="field-input mb-3 w-full"
                    value={current?.id ?? ''} onChange={(e) => setLineId(e.target.value)}>
                    {rows.map((l) => <option key={l.id} value={l.id}>{l.label}{l.sub ? ` — ${l.sub}` : ''}</option>)}
                  </select>
                  {current && <div className="space-y-3">{shownGroups.map((g) => (
                    <section key={g.name} className="overflow-hidden rounded-lg border border-border" style={{ borderLeft: `4px solid ${g.color}` }}>
                      <header className="flex items-center justify-between gap-2 px-3 py-2" style={{ background: `${g.color}1a` }}>
                        <span className="text-sm font-semibold">{g.name}</span><TierBadge tier={g.tier} />
                      </header>
                      <ul className="divide-y divide-border">{g.perms.map((p) => {
                        const via = current.inherited.get(p.code);
                        return (
                          <li key={p.code} className={via ? 'bg-primary-soft' : ''}>
                            <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
                              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={current.grants.has(p.code)} disabled={busy !== null}
                                onChange={(e) => void toggle(current, p.code, e.target.checked)} />
                              <span className="min-w-0 text-sm">
                                <span className="block">{p.sensitive && <ShieldAlert className="-mt-0.5 mr-1 inline h-3.5 w-3.5 text-danger" aria-label="Sensible" />}{p.label}</span>
                                <span className="block break-all font-mono text-[11px] text-muted">{p.code}</span>
                                {via && <span className="block text-[11px] text-primary">Déjà donnée via {via}</span>}
                              </span>
                            </label>
                          </li>);
                      })}</ul>
                    </section>))}</div>}
                </>)}
              </div>

              {/* Ordinateur : matrice complète, colonnes groupées par catégorie. */}
              <div className="hidden max-h-[calc(100dvh-17rem)] overflow-auto rounded-md border border-border md:block">
                <table className="border-separate border-spacing-0 text-xs">
                  <thead className="sticky top-0 z-10">
                    <tr>
                      <th rowSpan={2} className="sticky left-0 z-20 border-b border-border bg-surface-2 px-2 py-2 text-left align-bottom">{mode === 'comptes' ? 'Compte' : mode === 'grades' ? 'Grade' : 'Service'}</th>
                      {shownGroups.map((g) => (
                        <th key={g.name} colSpan={g.perms.length} className="border-l-2 border-surface px-1 py-1.5 text-left text-[11px] font-semibold text-white"
                          style={{ background: g.color }} title={`${g.name} — ${TIER[g.tier].label}`}>
                          <span className="block max-w-full truncate">{g.name}</span>
                        </th>))}
                    </tr>
                    <tr>
                      {cols.map(({ p, g }, i) => (
                        <th key={p.code} className={`border-b border-border px-1 py-2 align-bottom ${i === 0 || cols[i - 1]!.g !== g ? 'border-l-2' : ''}`}
                          style={{ background: `color-mix(in srgb, ${g.color} 14%, var(--color-surface-2, #f1f5f9))`, borderLeftColor: g.color }} title={`${p.label}\n${p.code}${p.sensitive ? '\nPermission sensible' : ''}`}>
                          <span className="block max-h-56 overflow-hidden whitespace-nowrap [writing-mode:vertical-rl] rotate-180">
                            {p.sensitive && <span className="text-danger">● </span>}{p.label}
                          </span>
                        </th>))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 && <tr><td className="px-2 py-4 text-muted" colSpan={cols.length + 1}>Aucune ligne</td></tr>}
                    {rows.map((l) => (
                      <tr key={l.id} className="hover:[&>td]:brightness-95">
                        <th scope="row" className="sticky left-0 z-[5] max-w-[14rem] border-t border-border bg-surface px-2 py-1 text-left font-medium">
                          <span className="block truncate">{l.label}</span>{l.sub && <span className="block truncate text-[11px] font-normal text-muted">{l.sub}</span>}
                        </th>
                        {cols.map(({ p, g }, i) => {
                          const via = l.inherited.get(p.code);
                          return (
                            <td key={p.code} className={`border-t border-border px-1 text-center ${i === 0 || cols[i - 1]!.g !== g ? 'border-l-2' : ''} ${via ? 'bg-primary-soft' : ''}`}
                              style={{ borderLeftColor: g.color, ...(via ? {} : { background: `${g.color}0d` }) }} title={via ? `Déjà donnée via ${via}` : p.label}>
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

type Tier = 'critique' | 'sensible' | 'courant';
const TIER: Record<Tier, { label: string; cls: string }> = {
  critique: { label: 'Très sensible', cls: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200' },
  sensible: { label: 'Sensible', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200' },
  courant: { label: 'Courant', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' },
};
// Une couleur par catégorie (ordre d'affichage), pour se repérer d'un coup d'œil.
const PALETTE = ['#b91c1c', '#c2410c', '#b45309', '#a16207', '#4d7c0f', '#15803d', '#0f766e', '#0e7490', '#0369a1', '#1d4ed8', '#4338ca', '#6d28d9', '#7e22ce', '#a21caf', '#be185d', '#9f1239', '#475569', '#57534e', '#3f6212', '#155e75'];

/** Catégories triées de la plus sensible à la moins sensible ; permissions sensibles en tête. */
export function groupPermissions(perms: PermissionRow[]) {
  const by = new Map<string, PermissionRow[]>();
  for (const p of perms) { if (!by.has(p.category)) by.set(p.category, []); by.get(p.category)!.push(p); }
  return [...by.entries()]
    .map(([name, list]) => {
      const sens = list.filter((p) => p.sensitive).length;
      const ratio = sens / list.length;
      return { name, ratio, sens, tier: (ratio >= 0.75 ? 'critique' : sens > 0 ? 'sensible' : 'courant') as Tier,
        perms: [...list].sort((a, b) => Number(b.sensitive) - Number(a.sensitive) || a.label.localeCompare(b.label, 'fr')) };
    })
    .sort((a, b) => b.ratio - a.ratio || b.sens - a.sens || a.name.localeCompare(b.name, 'fr'))
    .map((g, i) => ({ ...g, color: PALETTE[i % PALETTE.length]! }));
}

function TierBadge({ tier }: { tier: Tier }) {
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${TIER[tier].cls}`}>{TIER[tier].label}</span>;
}

function Legend() {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted">
      <span>Catégories de la plus sensible à la moins sensible :</span>
      {(Object.keys(TIER) as Tier[]).map((t) => <TierBadge key={t} tier={t} />)}
      <span className="inline-flex items-center gap-1"><ShieldAlert className="h-3.5 w-3.5 text-danger" aria-hidden /><span className="text-danger">●</span> permission sensible</span>
    </div>
  );
}
