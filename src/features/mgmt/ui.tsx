import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge } from '@/components/ui/Feedback';

/** Onglets mémorisés dans l'adresse (?onglet=…). */
export function useTab<T extends string>(tabs: readonly T[], fallback: T): [T, (t: T) => void] {
  const [params, setParams] = useSearchParams();
  const cur = params.get('onglet') as T | null;
  return [cur && tabs.includes(cur) ? cur : fallback, (t) => setParams({ onglet: t })];
}

export function Tabs<T extends string>({ tabs, labels, value, onChange, counts }: { tabs: readonly T[]; labels: Record<T, string>; value: T; onChange: (t: T) => void; counts?: Partial<Record<T, number>> }) {
  return (
    <div role="tablist" aria-label="Rubriques" className="mb-4 flex flex-wrap gap-1 border-b border-border">
      {tabs.map((t) => (
        <button key={t} role="tab" type="button" aria-selected={value === t} onClick={() => onChange(t)}
          className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm ${value === t ? 'border-primary font-semibold text-primary' : 'border-transparent text-muted hover:text-ink'}`}>
          {labels[t]}{counts?.[t] ? <span className="rounded-full bg-primary px-1.5 text-[11px] font-bold text-white">{counts[t]}</span> : null}
        </button>))}
    </div>
  );
}

export function Kpi({ label, value, hint, tone = 'default', icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'default' | 'warning' | 'danger' | 'success'; icon?: ReactNode }) {
  const color = { default: 'text-ink', warning: 'text-amber-700', danger: 'text-red-700', success: 'text-green-700' }[tone];
  return (
    <div className="rounded-xl border border-border bg-surface p-4 shadow-card">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted"><span>{label}</span>{icon && <span className="text-primary [&>svg]:h-4 [&>svg]:w-4">{icon}</span>}</div>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${color}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** Histogramme simple (SVG), valeurs positives. */
export function Bars({ data, format = (n) => String(n), color = '#1f3a8a', height = 160 }: { data: { label: string; value: number }[]; format?: (n: number) => string; color?: string; height?: number }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const w = 100 / Math.max(1, data.length);
  return (
    <div>
      <svg viewBox={`0 0 100 ${height / 4}`} preserveAspectRatio="none" className="w-full" style={{ height }} role="img" aria-label="Graphique">
        {data.map((d, i) => {
          const h = (d.value / max) * (height / 4 - 2);
          return <rect key={i} x={i * w + w * 0.15} y={height / 4 - h} width={w * 0.7} height={Math.max(h, d.value > 0 ? 0.4 : 0)} rx={0.6} fill={color}><title>{`${d.label} : ${format(d.value)}`}</title></rect>;
        })}
      </svg>
      <div className="mt-1 grid text-center text-[10px] text-muted" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}>
        {data.map((d, i) => <span key={i} className="truncate">{d.label}</span>)}
      </div>
    </div>
  );
}

/** Barres horizontales (répartition). */
export function HBars({ data, format = (n) => String(n), color = '#1f3a8a' }: { data: { label: string; value: number }[]; format?: (n: number) => string; color?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ul className="space-y-2">{data.map((d) => (
      <li key={d.label} className="text-sm">
        <div className="flex justify-between gap-2"><span className="truncate">{d.label}</span><span className="tabular-nums font-medium">{format(d.value)}</span></div>
        <div className="mt-1 h-2 rounded-full bg-surface-2"><div className="h-2 rounded-full" style={{ width: `${(d.value / max) * 100}%`, background: color }} /></div>
      </li>))}</ul>
  );
}

export function Pill({ tone, children }: { tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger'; children: ReactNode }) {
  return <Badge tone={tone}>{children}</Badge>;
}
