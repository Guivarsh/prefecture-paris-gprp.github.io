import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Building2, CalendarDays, CalendarCheck, CornerDownLeft, FileCheck2, FileSignature, FileText, IdCard, Landmark, Library, ListChecks, Loader2,
  Megaphone, Receipt, ScrollText, Search, ShieldAlert, UserRound, Users, X, type LucideProps,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';

export interface SearchPage { to: string; label: string; group: string; icon: ComponentType<LucideProps> }
interface Hit { kind: string; id: string; title: string; subtitle: string | null; link: string }
interface Item { key: string; kind: string; title: string; subtitle?: string | null; link: string; icon: ComponentType<LucideProps> }

/** Minuscules sans accents (même règle que la recherche en base). */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/œ/g, 'o');

/** Pages dont le libellé (ou le groupe) contient tous les mots tapés. */
export function matchPages(pages: SearchPage[], q: string, max = 6): SearchPage[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return pages.filter((p) => { const t = fold(`${p.label} ${p.group}`); return words.every((w) => t.includes(w)); }).slice(0, max);
}

export const KIND: Record<string, { label: string; icon: ComponentType<LucideProps> }> = {
  page: { label: 'Pages', icon: FileText },
  agent: { label: 'Agents', icon: Users },
  entreprise: { label: 'Entreprises', icon: Building2 },
  service: { label: 'Services publics', icon: Landmark },
  contrat: { label: 'Contrats', icon: FileSignature },
  declaration: { label: 'Déclarations fiscales', icon: Receipt },
  licence: { label: 'Licences et autorisations', icon: FileCheck2 },
  rendez_vous: { label: 'Rendez-vous', icon: CalendarDays },
  demande_citoyen: { label: 'Demandes des citoyens', icon: CalendarCheck },
  identite: { label: 'Identités des citoyens', icon: IdCard },
  visiteur: { label: 'Visiteurs', icon: UserRound },
  signalement: { label: 'Signalements', icon: ShieldAlert },
  document: { label: 'Documents', icon: Library },
  information: { label: 'Informations', icon: Megaphone },
  tache: { label: 'Tâches', icon: ListChecks },
  compte: { label: 'Comptes', icon: UserRound },
  citoyen: { label: 'Espace citoyen', icon: ScrollText },
};

/** Barre de recherche globale : bouton dans l'en-tête, fenêtre de recherche (Ctrl+K ou « / »). */
export function GlobalSearch({ pages, placeholder = 'Rechercher…', compact = false }: { pages: SearchPage[]; placeholder?: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) { e.preventDefault(); setOpen(true); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Rechercher" title="Rechercher (Ctrl+K)"
        className={compact ? 'rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-ink'
          : 'flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-2 text-sm text-muted hover:border-primary/40 hover:text-ink sm:w-64 sm:px-3'}>
        <Search className="h-5 w-5 sm:h-4 sm:w-4" />
        {!compact && <><span className="hidden flex-1 text-left sm:inline">{placeholder}</span><kbd className="hidden rounded border border-border px-1.5 text-[10px] sm:inline">Ctrl K</kbd></>}
      </button>
      {open && createPortal(<SearchDialog pages={pages} placeholder={placeholder} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function SearchDialog({ pages, placeholder, onClose }: { pages: SearchPage[]; placeholder: string; onClose: () => void }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useEffect(() => { input.current?.focus(); const o = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = o; }; }, []);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits([]); setLoading(false); return; }
    const id = ++seq.current;
    setLoading(true);
    const t = window.setTimeout(async () => {
      const { data } = await supabase.rpc('global_search', { p_q: term });
      if (id !== seq.current) return;
      setHits((data as Hit[] | null) ?? []); setLoading(false);
    }, 220);
    return () => window.clearTimeout(t);
  }, [q]);

  const items = useMemo<Item[]>(() => [
    ...matchPages(pages, q).map((p) => ({ key: `page-${p.to}`, kind: 'page', title: p.label, subtitle: p.group, link: p.to, icon: p.icon })),
    ...hits.map((h) => ({ key: `${h.kind}-${h.id}`, kind: h.kind, title: h.title, subtitle: h.subtitle, link: h.link, icon: KIND[h.kind]?.icon ?? FileText })),
  ], [pages, q, hits]);
  useEffect(() => setActive(0), [items.length, q]);
  useEffect(() => { list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const go = (it: Item | undefined) => { if (!it) return; onClose(); navigate(it.link); };
  const groups: { kind: string; items: (Item & { i: number })[] }[] = [];
  items.forEach((it, i) => {
    const g = groups.find((x) => x.kind === it.kind);
    if (g) g.items.push({ ...it, i }); else groups.push({ kind: it.kind, items: [{ ...it, i }] });
  });
  const term = q.trim();

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 sm:p-4 sm:pt-[10vh]" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Recherche" className="flex h-full w-full flex-col bg-surface shadow-pop sm:h-auto sm:max-h-[75vh] sm:max-w-xl sm:rounded-xl sm:border sm:border-border">
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="h-5 w-5 shrink-0 text-muted" />
          <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label="Rechercher"
            aria-controls="search-results" aria-activedescendant={items[active] ? `sr-${active}` : undefined}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(items.length - 1, a + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); go(items[active]); }
              else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
            }}
            style={{ boxShadow: 'none', outline: 'none' }}
            className="h-14 min-w-0 flex-1 border-0 bg-transparent text-base [&::-webkit-search-cancel-button]:hidden" />
          {loading && <Loader2 className="h-4 w-4 animate-spin text-muted" />}
          <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-md p-1.5 text-muted hover:bg-surface-2"><X className="h-5 w-5" /></button>
        </div>
        <div ref={list} id="search-results" role="listbox" className="min-h-0 flex-1 overflow-y-auto p-2">
          {term.length < 2 ? <p className="px-3 py-6 text-center text-sm text-muted">Tapez au moins 2 caractères : nom, numéro, référence, page…</p>
            : items.length === 0 ? <p className="px-3 py-6 text-center text-sm text-muted">{loading ? 'Recherche…' : `Aucun résultat pour « ${term} »`}</p>
            : groups.map((g) => (
              <div key={g.kind} className="mb-2">
                <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted">{KIND[g.kind]?.label ?? g.kind}</p>
                {g.items.map((it) => (
                  <button key={it.key} id={`sr-${it.i}`} data-i={it.i} type="button" role="option" aria-selected={it.i === active}
                    onMouseMove={() => setActive(it.i)} onClick={() => go(it)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left ${it.i === active ? 'bg-primary-soft' : ''}`}>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted"><it.icon className="h-4 w-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{it.title}</span>
                      {it.subtitle && <span className="block truncate text-xs text-muted">{it.subtitle}</span>}
                    </span>
                    {it.i === active && <CornerDownLeft className="hidden h-4 w-4 text-muted sm:block" />}
                  </button>))}
              </div>))}
        </div>
        <p className="hidden border-t border-border px-4 py-2 text-[11px] text-muted sm:block">↑ ↓ pour choisir · Entrée pour ouvrir · Échap pour fermer — seuls les éléments auxquels vous avez accès apparaissent.</p>
      </div>
    </div>
  );
}
