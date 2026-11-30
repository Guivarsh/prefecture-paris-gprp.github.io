import { useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import { ArrowDown, ArrowUp, BookOpen, History, Pencil, Plus, Printer, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDate, formatDateTime } from '@/lib/format';
import { RichEditor, RichView } from '@/components/rich/RichEditor';
import { EMPTY_DOC, isEmptyDoc } from '@/components/rich/extensions';

interface Section { id: string; title: string; color: string; content: JSONContent; sort_order: number; updated_by_name: string | null; updated_at: string }
interface HistoryRow { id: string; section_id: string; action: 'creation' | 'modification' | 'suppression'; title: string; content: JSONContent; author_name: string | null; created_at: string }

const COLORS = ['#1f3a8a', '#2563eb', '#0e7490', '#047857', '#4d7c0f', '#b45309', '#b91c1c', '#be185d', '#7c3aed', '#475569'];

export function RulesPage() {
  const { can } = useAuth();
  const manage = can({ all: ['reglement.manage'] });
  const toast = useToast();
  const q = useQuery(async () => unwrap(await supabase.from('rules_sections').select('*').order('sort_order').order('created_at')) as Section[], []);
  const [edit, setEdit] = useState<Section | 'new' | null>(null);
  const [del, setDel] = useState<Section | null>(null);
  const [history, setHistory] = useState(false);
  const act = async (fn: () => PromiseLike<unknown>, ok?: string) => { try { unwrap(await fn() as { data: unknown; error: null }); if (ok) toast('success', ok); await q.reload(); } catch (e) { toast('danger', errorMessage(e)); } };

  return (
    <>
      <PageHeader eyebrow="Préfecture" title="Règlement intérieur"
        subtitle={q.data?.length ? `Dernière mise à jour le ${formatDate(q.data.reduce((m, s) => (s.updated_at > m ? s.updated_at : m), q.data[0]!.updated_at))}` : 'Règles applicables à tous les agents de la Préfecture.'}
        actions={<div className="flex flex-wrap gap-2 print:hidden">
          <Button variant="secondary" onClick={() => window.print()}><Printer /> Imprimer</Button>
          {manage && <Button variant="secondary" onClick={() => setHistory(true)}><History /> Historique</Button>}
          {manage && <Button onClick={() => setEdit('new')}><Plus /> Nouvelle catégorie</Button>}
        </div>} />
      <AsyncView state={q}>{(sections) => sections.length === 0
        ? <EmptyState title="Le règlement intérieur n’a pas encore été rédigé">{manage ? <Button className="mt-3" onClick={() => setEdit('new')}><Plus /> Créer la première catégorie</Button> : 'Il sera affiché ici dès sa publication.'}</EmptyState>
        : (
          <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
            {/* Sommaire */}
            <nav aria-label="Sommaire" className="print:hidden lg:sticky lg:top-4 lg:self-start">
              <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted"><BookOpen className="h-4 w-4" /> Sommaire</p>
              <ol className="space-y-1">{sections.map((s, i) => (
                <li key={s.id}><a href={`#cat-${s.id}`} className="flex items-start gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2">
                  <span className="mt-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded text-[11px] font-bold text-white" style={{ background: s.color }}>{i + 1}</span>
                  <span>{s.title}</span></a></li>))}</ol>
            </nav>
            <div className="min-w-0 space-y-6">
              {sections.map((s, i) => (
                <section key={s.id} id={`cat-${s.id}`} className="scroll-mt-4 overflow-hidden rounded-xl border bg-surface shadow-sm" style={{ borderColor: s.color }}>
                  <header className="flex flex-wrap items-center gap-2 px-4 py-3 text-white" style={{ background: s.color }}>
                    <span className="text-sm font-bold opacity-80">{i + 1}.</span>
                    <h2 className="min-w-0 flex-1 text-lg font-bold">{s.title}</h2>
                    {manage && <span className="flex gap-1 print:hidden">
                      <HeaderBtn label="Monter" disabled={i === 0} onClick={() => act(() => supabase.rpc('rules_section_move', { p_id: s.id, p_dir: -1 }))}><ArrowUp /></HeaderBtn>
                      <HeaderBtn label="Descendre" disabled={i === sections.length - 1} onClick={() => act(() => supabase.rpc('rules_section_move', { p_id: s.id, p_dir: 1 }))}><ArrowDown /></HeaderBtn>
                      <HeaderBtn label="Modifier" onClick={() => setEdit(s)}><Pencil /></HeaderBtn>
                      <HeaderBtn label="Supprimer" onClick={() => setDel(s)}><Trash2 /></HeaderBtn>
                    </span>}
                  </header>
                  <div className="px-5 py-4">
                    {isEmptyDoc(s.content) ? <p className="text-sm text-muted">Catégorie vide.</p> : <RichView value={s.content} />}
                    <p className="mt-4 text-xs text-muted">Mis à jour le {formatDateTime(s.updated_at)}{s.updated_by_name ? ` par ${s.updated_by_name}` : ''}</p>
                  </div>
                </section>))}
            </div>
          </div>)}
      </AsyncView>
      {edit && <SectionEditor section={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); await q.reload(); }} />}
      <ConfirmDialog open={!!del} tone="danger" title="Supprimer la catégorie" confirmLabel="Supprimer"
        message={<>La catégorie « {del?.title} » et son contenu seront retirés du règlement. Une copie reste dans l’historique.</>}
        onClose={() => setDel(null)} onConfirm={async () => { await act(() => supabase.rpc('rules_section_delete', { p_id: del!.id }), 'Catégorie supprimée'); setDel(null); }} />
      {history && <HistoryModal onClose={() => setHistory(false)} />}
    </>
  );
}

function HeaderBtn({ label, onClick, children, disabled }: { label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return <button type="button" title={label} aria-label={label} disabled={disabled} onClick={onClick}
    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-white/90 hover:bg-white/20 disabled:opacity-40 [&>svg]:h-4 [&>svg]:w-4">{children}</button>;
}

function SectionEditor({ section, onClose, onSaved }: { section: Section | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [title, setTitle] = useState(section?.title ?? '');
  const [color, setColor] = useState(section?.color ?? COLORS[0]!);
  const [content, setContent] = useState<JSONContent>(section?.content ?? EMPTY_DOC);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  return (
    <Modal open size="lg" title={section ? `Modifier « ${section.title} »` : 'Nouvelle catégorie'}
      onClose={() => { if (!busy && (!dirty || window.confirm('Fermer sans enregistrer les modifications ?'))) onClose(); }} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Annuler</Button>
      <Button loading={busy} disabled={!title.trim()} onClick={async () => {
        setBusy(true);
        try { unwrap(await supabase.rpc('rules_section_save', { p_id: section?.id ?? null, p_title: title.trim(), p_color: color, p_content: content })); toast('success', 'Règlement mis à jour'); await onSaved(); }
        catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <TextField label="Titre de la catégorie" required maxLength={120} value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} placeholder="Ex. Tenue et comportement" />
          <div>
            <p className="field-label">Couleur</p>
            <div className="flex flex-wrap gap-1.5">{COLORS.map((c) => (
              <button key={c} type="button" aria-label={`Couleur ${c}`} aria-pressed={color === c} onClick={() => { setColor(c); setDirty(true); }}
                className={`h-8 w-8 rounded-full ring-offset-2 ${color === c ? 'ring-2 ring-ink' : ''}`} style={{ background: c }} />))}</div>
          </div>
        </div>
        <div>
          <p className="field-label">Contenu</p>
          <RichEditor value={content} onChange={(d) => { setContent(d); setDirty(true); }} placeholder="Contenu de la catégorie" />
        </div>
      </div>
    </Modal>
  );
}

const ACTION: Record<HistoryRow['action'], string> = { creation: 'Création', modification: 'Modification', suppression: 'Suppression' };

function HistoryModal({ onClose }: { onClose: () => void }) {
  const q = useQuery(async () => unwrap(await supabase.from('rules_history').select('*').order('created_at', { ascending: false }).limit(200)) as HistoryRow[], []);
  const [open, setOpen] = useState<HistoryRow | null>(null);
  return (
    <Modal open size="lg" title="Historique du règlement" onClose={onClose}>
      <AsyncView state={q}>{(rows) => rows.length === 0 ? <p className="text-sm text-muted">Aucune modification.</p> : (
        <ul className="divide-y divide-border">{rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <span className="w-28 shrink-0 text-xs text-muted">{formatDateTime(r.created_at)}</span>
            <span className={`rounded px-1.5 text-xs font-medium ${r.action === 'suppression' ? 'bg-red-100 text-red-800' : r.action === 'creation' ? 'bg-green-100 text-green-800' : 'bg-surface-2'}`}>{ACTION[r.action]}</span>
            <span className="min-w-0 flex-1 font-medium">{r.title}</span>
            <span className="text-xs text-muted">{r.author_name}</span>
            <Button size="sm" variant="ghost" onClick={() => setOpen(r)}>Voir</Button>
          </li>))}</ul>)}</AsyncView>
      {open && <Modal open size="lg" title={`${open.title} — version du ${formatDateTime(open.created_at)}`} onClose={() => setOpen(null)}>
        {isEmptyDoc(open.content) ? <p className="text-sm text-muted">Contenu vide.</p> : <RichView value={open.content} />}
      </Modal>}
    </Modal>
  );
}
