import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Circle, EyeOff, Hand, ImagePlus, Map as MapIcon, MapPin, Maximize2, Minimize2, MousePointer2, Pencil, Route, Square, Trash2, Type, Hexagon, X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Card } from '@/components/ui/Card';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import type { Dispositif } from '../api';
import OpsMap, { type Tool } from './OpsMap';
import { COLORS, ICONS, IMAGE_TYPES, KIND_LABEL, signedUrl, uploadMapImage, type CarteFond, type ElementKind, type Geom, type MapElement } from './mapApi';

type Draft = { id?: string; kind: ElementKind; geom?: Geom; color: string; icon: string | null; title: string; description: string; image_path: string | null; visible_services: boolean };

/** Onglet « Carte opérationnelle » d'un dispositif (Préfecture : dessin ; services : consultation). */
export default function CarteTab({ d, editable }: { d: Dispositif; editable: boolean }) {
  const toast = useToast();
  const { can } = useAuth();
  const [fonds, setFonds] = useState<CarteFond[] | null>(null);
  const [elements, setElements] = useState<MapElement[]>([]);
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>(null);
  const [sel, setSel] = useState<MapElement | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [del, setDel] = useState<MapElement | null>(null);
  const [full, setFull] = useState(false);
  const [color, setColor] = useState(COLORS[0]!);

  const load = useCallback(async () => {
    try {
      const [f, e] = await Promise.all([
        supabase.from('crise_cartes').select('*').eq('active', true).order('name'),
        supabase.from('crise_carte_elements').select('*').eq('dispositif_id', d.id).is('removed_at', null).order('created_at'),
      ]);
      setFonds(unwrap(f) as CarteFond[]); setElements(unwrap(e) as MapElement[]);
    } catch (x) { setErr(errorMessage(x)); }
  }, [d.id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const ch = supabase.channel(`carte-${d.id}-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crise_carte_elements', filter: `dispositif_id=eq.${d.id}` }, () => void load()).subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [d.id, load]);

  const fond = useMemo(() => fonds?.find((f) => f.id === d.carte_id) ?? fonds?.find((f) => f.is_default) ?? fonds?.[0] ?? null, [fonds, d.carte_id]);
  useEffect(() => {
    if (!fond) { setUrl(null); return; }
    let ok = true;
    signedUrl(fond.path).then((u) => { if (ok) setUrl(u); }, (x) => setErr(errorMessage(x)));
    return () => { ok = false; };
  }, [fond]);
  useEffect(() => { if (sel) setSel(elements.find((e) => e.id === sel.id) ?? null); }, [elements]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);

  async function saveGeom(id: string, geom: Geom) {
    const { error } = await supabase.rpc('crise_carte_element_save', { p_id: id, p_dispositif: null, p: { geom } });
    if (error) { toast('danger', errorMessage(error)); void load(); } else void load();
  }
  async function chooseFond(id: string) {
    const { error } = await supabase.rpc('crise_dispositif_carte', { p_dispositif: d.id, p_carte: id });
    if (error) toast('danger', errorMessage(error)); else toast('success', 'Fond de carte changé');
  }

  if (err) return <Alert tone="danger">{err}</Alert>;
  if (!fonds) return <p className="text-sm text-muted">Chargement de la carte…</p>;
  if (!fond) return (
    <EmptyState title="Aucun fond de carte" icon={<MapIcon />}>
      {can({ any: ['crise.manage', 'admin.settings'] }) ? <>Ajoutez une image de carte dans <Link className="underline" to="/admin/cartes">Administration → Cartes opérationnelles</Link>.</>
        : 'La Préfecture n’a pas encore configuré de carte.'}
    </EmptyState>);

  const tools: { id: Tool; label: string; icon: JSX.Element }[] = [
    { id: null, label: 'Sélection', icon: <MousePointer2 /> }, { id: 'zone', label: 'Zone', icon: <Hexagon /> }, { id: 'rectangle', label: 'Rectangle', icon: <Square /> },
    { id: 'cercle', label: 'Périmètre', icon: <Circle /> }, { id: 'ligne', label: 'Tracé', icon: <Route /> }, { id: 'icone', label: 'Icône', icon: <MapPin /> },
    { id: 'texte', label: 'Texte', icon: <Type /> }, { id: 'edit', label: 'Modifier les formes', icon: <Pencil /> }, { id: 'drag', label: 'Déplacer', icon: <Hand /> },
    { id: 'remove', label: 'Supprimer', icon: <Trash2 /> },
  ];
  const hint: Record<string, string> = {
    zone: 'Cliquez pour poser chaque sommet, puis cliquez sur le premier point pour fermer la zone.', rectangle: 'Cliquez-glissez pour tracer le rectangle.',
    cercle: 'Cliquez au centre puis étirez jusqu’au rayon voulu.', ligne: 'Cliquez pour chaque point ; cliquez à nouveau sur le dernier point pour terminer.',
    icone: 'Cliquez sur la carte pour placer l’icône.', texte: 'Cliquez sur la carte pour placer le texte.',
    edit: 'Faites glisser les sommets ou les éléments ; les changements sont enregistrés automatiquement.', drag: 'Faites glisser un élément pour le déplacer.',
    remove: 'Cliquez sur un élément pour le supprimer.',
  };

  return (
    <div className={full ? 'fixed inset-0 z-50 flex flex-col bg-surface p-2 sm:p-3' : 'space-y-3'}>
      <div className="flex flex-wrap items-center gap-2">
        {editable && <div className="flex flex-wrap gap-1 rounded-lg border border-border bg-surface p-1" role="toolbar" aria-label="Outils de la carte">
          {tools.map((t) => (
            <button key={t.label} type="button" title={t.label} aria-label={t.label} aria-pressed={tool === t.id} onClick={() => { setTool(t.id); setSel(null); }}
              className={`flex h-9 items-center gap-1.5 rounded-md px-2 text-sm [&>svg]:h-4 [&>svg]:w-4 ${tool === t.id ? 'bg-primary text-white' : 'hover:bg-surface-2'}`}>
              {t.icon}<span className="hidden xl:inline">{t.label}</span></button>))}
        </div>}
        {editable && <div className="flex items-center gap-1" aria-label="Couleur des nouveaux éléments">
          {COLORS.slice(0, 7).map((c) => <button key={c} type="button" aria-label={`Couleur ${c}`} onClick={() => setColor(c)}
            className={`h-6 w-6 rounded-full border-2 ${color === c ? 'border-ink ring-2 ring-primary' : 'border-white'}`} style={{ background: c }} />)}</div>}
        <div className="ml-auto flex items-center gap-2">
          {editable && fonds.length > 1 && <select aria-label="Fond de carte" value={fond.id} onChange={(e) => void chooseFond(e.target.value)}
            className="h-9 rounded-lg border border-border bg-surface px-2 text-sm">{fonds.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>}
          {!editable && <span className="text-sm text-muted">{fond.name}</span>}
          <Button size="sm" variant="secondary" onClick={() => setFull((x) => !x)}>{full ? <><Minimize2 /> Réduire</> : <><Maximize2 /> Plein écran</>}</Button>
        </div>
      </div>
      {tool && hint[tool] && <p className="rounded-lg bg-primary/10 px-3 py-1.5 text-sm text-primary">{hint[tool]} <button type="button" className="underline" onClick={() => setTool(null)}>Annuler</button></p>}
      <div className={`grid gap-3 ${full ? 'min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_320px]' : 'lg:grid-cols-[minmax(0,1fr)_300px]'}`}>
        <div className={full ? 'min-h-[50vh]' : 'h-[65vh] min-h-[360px]'}>
          {url ? <OpsMap fond={fond} fondUrl={url} elements={elements} tool={tool} selectedId={sel?.id ?? null}
            onSelect={setSel} onToolDone={() => setTool(null)}
            onCreate={(kind, geom) => setDraft({ kind, geom, color, icon: kind === 'icone' ? 'point' : null, title: '', description: '', image_path: null, visible_services: true })}
            onGeomChange={(id, g) => void saveGeom(id, g)}
            onRemove={(id) => setDel(elements.find((e) => e.id === id) ?? null)} />
            : <div className="grid h-full place-items-center rounded-xl bg-surface-2 text-sm text-muted">Chargement du fond de carte…</div>}
        </div>
        <aside className={`space-y-3 ${full ? 'min-h-0 overflow-y-auto' : ''}`}>
          {sel ? <ElementPanel el={sel} editable={editable} onClose={() => setSel(null)}
            onEdit={() => setDraft({ id: sel.id, kind: sel.kind, color: sel.color, icon: sel.icon, title: sel.title ?? '', description: sel.description ?? '',
              image_path: sel.image_path, visible_services: sel.visible_services })}
            onDelete={() => setDel(sel)} /> : (
            <Card title="Éléments de la carte" icon={<MapIcon />} padded={false} description={`${elements.length} élément(s)`}>
              {elements.length === 0 ? <p className="p-4 text-sm text-muted">{editable ? 'Choisissez un outil pour dessiner une zone, poser une icône ou écrire un texte.' : 'Aucun élément pour le moment.'}</p> : (
                <ul className="max-h-[52vh] divide-y divide-border overflow-y-auto">{elements.map((e) => (
                  <li key={e.id}><button type="button" onClick={() => setSel(e)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-2">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 text-xs" style={{ borderColor: e.color }}>
                      {e.kind === 'icone' ? (ICONS[e.icon ?? 'point'] ?? ICONS.point!).e : e.kind === 'texte' ? 'T' : ''}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{e.title || KIND_LABEL[e.kind]}</span>
                      <span className="text-xs text-muted">{KIND_LABEL[e.kind]}</span></span>
                    {!e.visible_services && <EyeOff className="h-4 w-4 text-muted" aria-label="Réservé à la Préfecture" />}
                  </button></li>))}</ul>)}
            </Card>)}
        </aside>
      </div>
      {draft && <ElementModal draft={draft} dispositifId={d.id} onClose={() => setDraft(null)} onSaved={(id) => { setDraft(null); void load().then(() => setSel((s) => (s?.id === id ? s : null))); }} />}
      <ConfirmDialog open={!!del} title="Supprimer l’élément" tone="danger" confirmLabel="Supprimer"
        message={<>« {del?.title || (del ? KIND_LABEL[del.kind] : '')} » sera retiré de la carte. La suppression est tracée au journal.</>}
        onClose={() => { setDel(null); setElements((x) => [...x]); }} onConfirm={async () => {
          const { error } = await supabase.rpc('crise_carte_element_remove', { p_id: del!.id });
          if (error) throw error;
          toast('success', 'Élément supprimé'); setSel(null); void load();
        }} />
    </div>
  );
}

function ElementImage({ path }: { path: string }) {
  const [u, setU] = useState<string | null>(null);
  useEffect(() => { let ok = true; signedUrl(path).then((x) => { if (ok) setU(x); }, () => undefined); return () => { ok = false; }; }, [path]);
  return u ? <a href={u} target="_blank" rel="noopener noreferrer"><img src={u} alt="" className="max-h-64 w-full rounded-lg border border-border object-contain" /></a>
    : <div className="h-32 animate-pulse rounded-lg bg-surface-2" />;
}

function ElementPanel({ el, editable, onClose, onEdit, onDelete }: { el: MapElement; editable: boolean; onClose: () => void; onEdit: () => void; onDelete: () => void }) {
  return (
    <Card title={el.title || KIND_LABEL[el.kind]} icon={el.kind === 'icone' ? <span className="text-base">{(ICONS[el.icon ?? 'point'] ?? ICONS.point!).e}</span> : <MapIcon />}
      actions={<Button size="sm" variant="ghost" aria-label="Fermer" onClick={onClose}><X /></Button>}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5"><Badge tone="neutral">{KIND_LABEL[el.kind]}</Badge>
          {el.kind === 'icone' && <Badge tone="info">{(ICONS[el.icon ?? 'point'] ?? ICONS.point!).label}</Badge>}
          {!el.visible_services && <Badge tone="warning">Réservé à la Préfecture</Badge>}</div>
        {el.description ? <p className="whitespace-pre-wrap text-sm">{el.description}</p> : <p className="text-sm text-muted">Aucune description.</p>}
        {el.image_path && <ElementImage path={el.image_path} />}
        <p className="text-xs text-muted">Ajouté le {formatDateTime(el.created_at)}{el.created_by_name ? ` par ${el.created_by_name}` : ''}
          {el.updated_at !== el.created_at ? ` · modifié le ${formatDateTime(el.updated_at)}` : ''}</p>
        {editable && <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={onEdit}><Pencil /> Modifier</Button>
          <Button size="sm" variant="ghost" onClick={onDelete}><Trash2 /> Supprimer</Button></div>}
      </div>
    </Card>
  );
}

function ElementModal({ draft, dispositifId, onClose, onSaved }: { draft: Draft; dispositifId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const toast = useToast();
  const [f, setF] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  async function save() {
    setBusy(true);
    const { id, geom, ...rest } = f;
    const p = id ? rest : { ...rest, geom };
    const { data, error } = await supabase.rpc('crise_carte_element_save', { p_id: id ?? null, p_dispositif: id ? null : dispositifId, p });
    setBusy(false);
    if (error) toast('danger', errorMessage(error)); else { toast('success', id ? 'Élément modifié' : 'Élément ajouté à la carte'); onSaved(data as string); }
  }
  async function upload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try { const path = await uploadMapImage(`el/${dispositifId}`, file); setF((x) => ({ ...x, image_path: path })); }
    catch (x) { toast('danger', errorMessage(x)); }
    setUploading(false);
  }
  return (
    <Modal open title={`${f.id ? 'Modifier' : 'Nouvel élément'} — ${KIND_LABEL[f.kind]}`} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={uploading || (f.kind === 'texte' && !f.title.trim())} onClick={() => void save()}>Enregistrer</Button>
    </>}>
      <div className="space-y-4">
        <TextField label={f.kind === 'texte' ? 'Texte affiché sur la carte' : 'Titre'} required={f.kind === 'texte'} value={f.title} maxLength={160}
          onChange={(e) => setF((x) => ({ ...x, title: e.target.value }))} />
        {f.kind === 'icone' && <div>
          <p className="mb-1.5 text-sm font-medium">Icône</p>
          <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">{Object.entries(ICONS).map(([k, v]) => (
            <button key={k} type="button" title={v.label} aria-label={v.label} aria-pressed={f.icon === k} onClick={() => setF((x) => ({ ...x, icon: k }))}
              className={`grid h-10 place-items-center rounded-lg border text-lg ${f.icon === k ? 'border-primary bg-primary/10 ring-2 ring-primary' : 'border-border hover:bg-surface-2'}`}>{v.e}</button>))}
          </div>
          <p className="mt-1 text-xs text-muted">{ICONS[f.icon ?? 'point']?.label}</p>
        </div>}
        <div>
          <p className="mb-1.5 text-sm font-medium">Couleur</p>
          <div className="flex flex-wrap gap-2">{COLORS.map((c) => <button key={c} type="button" aria-label={`Couleur ${c}`} aria-pressed={f.color === c}
            onClick={() => setF((x) => ({ ...x, color: c }))} className={`h-8 w-8 rounded-full border-2 ${f.color === c ? 'border-ink ring-2 ring-primary' : 'border-border'}`} style={{ background: c }} />)}</div>
        </div>
        <TextArea label="Description" rows={4} value={f.description} maxLength={4000} onChange={(e) => setF((x) => ({ ...x, description: e.target.value }))}
          hint="Consignes, effectifs sur place, accès, contacts…" />
        <div>
          <p className="mb-1.5 text-sm font-medium">Image</p>
          {f.image_path ? <div className="space-y-2"><ElementImage path={f.image_path} />
            <Button size="sm" variant="ghost" onClick={() => setF((x) => ({ ...x, image_path: null }))}><Trash2 /> Retirer l’image</Button></div> : (
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-border p-3 text-sm hover:bg-surface-2">
              <ImagePlus className="h-4 w-4" aria-hidden /> {uploading ? 'Envoi…' : 'Ajouter une image (PNG, JPEG, WebP)'}
              <input type="file" className="sr-only" accept={IMAGE_TYPES.join(',')} onChange={(e) => void upload(e.target.files?.[0])} /></label>)}
        </div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={!f.visible_services}
          onChange={(e) => setF((x) => ({ ...x, visible_services: !e.target.checked }))} />
          <span>Réservé à la Préfecture <span className="block text-xs text-muted">Les services engagés ne verront pas cet élément.</span></span></label>
      </div>
    </Modal>
  );
}
