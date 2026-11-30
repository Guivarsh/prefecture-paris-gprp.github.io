import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowDown, ArrowUp, Crown, Download, Maximize2, Minus, Pencil, Plus, Trash2, UserPlus, Users, FolderTree } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal, ConfirmDialog } from '@/components/ui/Modal';
import { SelectField, TextField } from '@/components/ui/Field';
import { Avatar } from '@/components/ui/Avatar';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { layoutOrg, SIZE, type OrgUnit } from './layout';

export interface OrgMember {
  id: string; unit_id: string; agent_id: string | null; is_head: boolean; sort_order: number; display_name: string | null; function: string | null;
  photo_path: string | null; name: string; function_label: string; profile_photo: string | null; avatar_url: string | null; departed: boolean;
}
interface Chart { units: OrgUnit[]; members: OrgMember[] }

export const COLORS = ['#1f3a8a', '#2563eb', '#0e7490', '#047857', '#4d7c0f', '#b45309', '#b91c1c', '#be185d', '#7c3aed', '#475569'];
const orgPhotoUrl = (p: string) => supabase.storage.from('org-photos').getPublicUrl(p).data.publicUrl;

export function OrgChartPage() {
  const { can } = useAuth();
  const manage = can({ all: ['org.manage'] });
  const toast = useToast();
  const q = useQuery(async () => unwrap(await supabase.rpc('org_chart')) as Chart, []);
  const [editing, setEditing] = useState(false);
  const [unitForm, setUnitForm] = useState<{ unit: OrgUnit | null; parent: string | null } | null>(null);
  const [memberForm, setMemberForm] = useState<{ member: OrgMember | null; unit: string } | null>(null);
  const [importing, setImporting] = useState(false);

  const act = async (fn: () => PromiseLike<unknown>, ok?: string) => {
    try { await fn(); if (ok) toast('success', ok); await q.reload(); } catch (e) { toast('danger', errorMessage(e)); }
  };

  return (
    <>
      <PageHeader eyebrow="Préfecture" title="Organigramme" subtitle="Services, responsables et agents. Les flèches vont d’un service vers les services qui en dépendent."
        actions={manage && <div className="flex flex-wrap gap-2">
          {editing && <Button variant="secondary" loading={importing} onClick={async () => {
            setImporting(true);
            await act(async () => { const r = unwrap(await supabase.rpc('org_import_staff')) as { units: number; members: number }; toast('success', `${r.units} service(s) et ${r.members} personne(s) ajoutés depuis le personnel`); });
            setImporting(false);
          }}><Users /> Importer le personnel</Button>}
          {editing && <Button variant="secondary" onClick={() => setUnitForm({ unit: null, parent: null })}><Plus /> Nouveau service</Button>}
          <Button variant={editing ? 'primary' : 'secondary'} onClick={() => setEditing(!editing)}><Pencil /> {editing ? 'Terminer' : 'Modifier'}</Button>
        </div>} />
      <AsyncView state={q}>{(chart) => chart.units.length === 0
        ? <EmptyState title="Organigramme vide">{manage ? <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Button onClick={() => { setEditing(true); setUnitForm({ unit: null, parent: null }); }}><Plus /> Créer le premier service</Button>
            <Button variant="secondary" onClick={() => act(() => supabase.rpc('org_import_staff').then(unwrap), 'Organigramme créé depuis le personnel')}><Users /> Partir du personnel</Button>
          </div> : 'L’organigramme n’a pas encore été renseigné.'}</EmptyState>
        : <OrgChartView chart={chart} editing={editing}
            onEditUnit={(u) => setUnitForm({ unit: u, parent: u.parent_id })} onAddUnit={(parent) => setUnitForm({ unit: null, parent })}
            onMoveUnit={(u, d) => act(() => supabase.rpc('org_move', { p_kind: 'unit', p_id: u.id, p_dir: d }).then(unwrap))}
            onAddMember={(unit) => setMemberForm({ member: null, unit })} onEditMember={(m) => setMemberForm({ member: m, unit: m.unit_id })} />}
      </AsyncView>
      {unitForm && q.data && <UnitForm {...unitForm} units={q.data.units} onClose={() => setUnitForm(null)} onDone={async () => { setUnitForm(null); await q.reload(); }} />}
      {memberForm && q.data && <MemberForm {...memberForm} chart={q.data} onClose={() => setMemberForm(null)} onDone={async () => { setMemberForm(null); await q.reload(); }} />}
    </>
  );
}

// -----------------------------------------------------------------------------
// Affichage : boîtes de services, étiquettes de personnes, flèches, zoom.
// -----------------------------------------------------------------------------
function OrgChartView({ chart, editing, onEditUnit, onAddUnit, onMoveUnit, onAddMember, onEditMember }: {
  chart: Chart; editing: boolean; onEditUnit: (u: OrgUnit) => void; onAddUnit: (parent: string) => void; onMoveUnit: (u: OrgUnit, d: -1 | 1) => void;
  onAddMember: (unit: string) => void; onEditMember: (m: OrgMember) => void;
}) {
  const byUnit = useMemo(() => {
    const m = new Map<string, OrgMember[]>();
    for (const x of chart.members) (m.get(x.unit_id) ?? m.set(x.unit_id, []).get(x.unit_id)!).push(x);
    return m;
  }, [chart.members]);
  // En modification, une ligne de boutons est ajoutée en bas de chaque service.
  const L = useMemo(() => layoutOrg(chart.units, (id) => byUnit.get(id)?.length ?? 0, editing ? 38 : 0), [chart.units, byUnit, editing]);
  const [view, setView] = useState<'schema' | 'liste'>(() => (typeof window !== 'undefined' && window.innerWidth < 640 ? 'liste' : 'schema'));
  const host = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const fit = () => { const w = host.current?.clientWidth ?? 0; if (w > 0) setZoom(Math.max(0.3, Math.min(1, (w - 8) / L.width))); };
  useEffect(() => { if (zoom == null) fit(); });
  const z = zoom ?? 1;
  const unitById = new Map(chart.units.map((u) => [u.id, u]));

  function exportSvg() {
    // Image vectorielle de l'organigramme (sans photos), pour l'impression ou un partage.
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const parts: string[] = [];
    for (const e of L.edges) parts.push(`<path d="${e.d}" fill="none" stroke="#64748b" stroke-width="2" marker-end="url(#a)"/>`);
    for (const b of L.boxes.values()) {
      const u = unitById.get(b.id)!; const ms = byUnit.get(b.id) ?? [];
      parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="12" fill="#fff" stroke="${u.color}" stroke-width="2"/>`,
        `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${SIZE.header}" rx="12" fill="${u.color}"/><rect x="${b.x}" y="${b.y + SIZE.header - 12}" width="${b.w}" height="12" fill="${u.color}"/>`,
        `<text x="${b.x + b.w / 2}" y="${b.y + 30}" text-anchor="middle" font-family="Inter, Arial" font-size="16" font-weight="700" fill="#fff">${esc(u.name)}</text>`);
      ms.forEach((m, i) => {
        const y = b.y + SIZE.header + 8 + i * SIZE.row;
        parts.push(`<text x="${b.x + 16}" y="${y + 24}" font-family="Inter, Arial" font-size="14" font-weight="700" fill="#111827">${m.is_head ? '★ ' : ''}${esc(m.name)}</text>`,
          `<text x="${b.x + 16}" y="${y + 44}" font-family="Inter, Arial" font-size="12" fill="#64748b">${esc(m.function_label)}</text>`);
      });
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${L.width}" height="${L.height}" viewBox="0 0 ${L.width} ${L.height}"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#64748b"/></marker></defs><rect width="100%" height="100%" fill="#f8fafc"/>${parts.join('')}</svg>`;
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const a = document.createElement('a'); a.href = url; a.download = 'organigramme.svg'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <div role="tablist" aria-label="Affichage" className="flex rounded-lg border border-border p-0.5">
          {(['schema', 'liste'] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => { setView(v); if (v === 'schema') setZoom(null); }}
              className={`rounded-md px-3 py-1 text-sm ${view === v ? 'bg-primary text-primary-ink' : 'text-muted'}`}>{v === 'schema' ? 'Schéma' : 'Liste'}</button>))}
        </div>
        {view === 'schema' && <>
        <Button size="sm" variant="secondary" aria-label="Dézoomer" onClick={() => setZoom(Math.max(0.3, z - 0.1))}><Minus /></Button>
        <span className="w-12 text-center text-xs tabular-nums text-muted">{Math.round(z * 100)} %</span>
        <Button size="sm" variant="secondary" aria-label="Zoomer" onClick={() => setZoom(Math.min(1.6, z + 0.1))}><Plus /></Button>
        <Button size="sm" variant="ghost" onClick={fit}><Maximize2 /> Ajuster</Button>
        <Button size="sm" variant="ghost" onClick={() => setZoom(1)}>100 %</Button>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={exportSvg}><Download /> Image</Button>
        </>}
      </div>
      {view === 'liste' && <OrgList units={chart.units} byUnit={byUnit} editing={editing} onEditUnit={onEditUnit} onAddUnit={onAddUnit} onAddMember={onAddMember} onEditMember={onEditMember} />}
      <div ref={host} hidden={view !== 'schema'} className="max-h-[78vh] overflow-auto bg-canvas p-1" data-testid="org-canvas">
        <div style={{ width: L.width * z, height: L.height * z }} className="relative">
          <div style={{ width: L.width, height: L.height, transform: `scale(${z})`, transformOrigin: '0 0' }} className="absolute left-0 top-0">
            <svg width={L.width} height={L.height} className="absolute left-0 top-0" aria-hidden>
              <defs><marker id="org-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className="fill-muted" /></marker></defs>
              {L.edges.map((e) => <path key={`${e.from}-${e.to}`} d={e.d} fill="none" strokeWidth={2} className="stroke-muted" markerEnd="url(#org-arrow)" />)}
            </svg>
            {[...L.boxes.values()].map((b) => {
              const u = unitById.get(b.id)!;
              const ms = byUnit.get(b.id) ?? [];
              return (
                <section key={b.id} aria-label={u.name} className="absolute overflow-hidden rounded-xl border-2 bg-surface shadow-sm" style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderColor: u.color }}>
                  <header className="flex items-center gap-1 px-3 text-white" style={{ background: u.color, height: SIZE.header }}>
                    <h3 className="min-w-0 flex-1 truncate text-center text-[15px] font-bold" title={u.name}>{u.name}</h3>
                    {editing && <span className="flex shrink-0">
                      <IconBtn label="Déplacer à gauche" onClick={() => onMoveUnit(u, -1)}><ArrowLeft /></IconBtn>
                      <IconBtn label="Déplacer à droite" onClick={() => onMoveUnit(u, 1)}><ArrowRight /></IconBtn>
                      <IconBtn label="Modifier le service" onClick={() => onEditUnit(u)}><Pencil /></IconBtn>
                    </span>}
                  </header>
                  <ul className="px-2 pt-2">
                    {ms.length === 0 && <li className="flex items-center justify-center text-xs text-muted" style={{ height: SIZE.row }}>Aucune personne</li>}
                    {ms.map((m) => (
                      <li key={m.id} style={{ height: SIZE.row }}>
                        <button type="button" disabled={!editing} onClick={() => onEditMember(m)}
                          className={`flex h-[56px] w-full items-center gap-3 rounded-lg px-2 text-left ${m.is_head ? 'bg-primary-soft' : ''} ${editing ? 'hover:ring-2 hover:ring-primary/40' : 'cursor-default'} ${m.departed ? 'opacity-60' : ''}`}>
                          <Avatar name={m.name} size="md" photoPath={m.photo_path ? null : m.profile_photo} fallbackUrl={m.photo_path ? orgPhotoUrl(m.photo_path) : m.avatar_url} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1 truncate text-[14px] font-semibold leading-tight text-ink" title={m.name}>
                              {m.is_head && <Crown className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-label="Responsable" />}<span className="truncate">{m.name}</span>
                            </span>
                            <span className="line-clamp-2 text-[12px] leading-[14px] text-muted" title={m.function_label}>{m.function_label || '—'}</span>
                          </span>
                        </button>
                      </li>))}
                  </ul>
                  {editing && <div className="absolute inset-x-2 bottom-2 flex gap-1 border-t border-border pt-1.5">
                    <Button size="sm" variant="ghost" className="flex-1" onClick={() => onAddMember(u.id)}><UserPlus /> Personne</Button>
                    <Button size="sm" variant="ghost" className="flex-1" onClick={() => onAddUnit(u.id)}><FolderTree /> Sous-service</Button>
                  </div>}
                </section>);
            })}
          </div>
        </div>
      </div>
      {editing && <p className="border-t border-border px-3 py-2 text-xs text-muted">Mode modification : touchez une personne pour la modifier ; boutons en bas de chaque service pour ajouter une personne ou un sous-service.</p>}
    </div>
  );
}

/** Vue liste (téléphone) : services imbriqués, chaque niveau décalé et relié par un trait de couleur. */
function OrgList({ units, byUnit, editing, onEditUnit, onAddUnit, onAddMember, onEditMember }: {
  units: OrgUnit[]; byUnit: Map<string, OrgMember[]>; editing: boolean; onEditUnit: (u: OrgUnit) => void; onAddUnit: (p: string) => void;
  onAddMember: (u: string) => void; onEditMember: (m: OrgMember) => void;
}) {
  const ids = new Set(units.map((u) => u.id));
  const kids = (p: string | null) => units.filter((u) => (u.parent_id && ids.has(u.parent_id) ? u.parent_id : null) === p).sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'fr'));
  const render = (u: OrgUnit, parent: string | null): React.ReactNode => (
    <li key={u.id} className="mt-3">
      <div className="overflow-hidden rounded-xl border-2 bg-surface" style={{ borderColor: u.color }}>
        <div className="flex items-center gap-2 px-3 py-2 text-white" style={{ background: u.color }}>
          {parent && <ArrowRight className="h-4 w-4 shrink-0 opacity-80" aria-hidden />}
          <h3 className="min-w-0 flex-1 font-bold">{u.name}</h3>
          {editing && <IconBtn label="Modifier le service" onClick={() => onEditUnit(u)}><Pencil /></IconBtn>}
        </div>
        <ul className="space-y-1 p-2">
          {(byUnit.get(u.id) ?? []).map((m) => (
            <li key={m.id}><button type="button" disabled={!editing} onClick={() => onEditMember(m)}
              className={`flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left ${m.is_head ? 'bg-primary-soft' : ''} ${m.departed ? 'opacity-60' : ''}`}>
              <Avatar name={m.name} size="md" photoPath={m.photo_path ? null : m.profile_photo} fallbackUrl={m.photo_path ? orgPhotoUrl(m.photo_path) : m.avatar_url} />
              <span className="min-w-0">
                <span className="flex items-center gap-1 font-semibold">{m.is_head && <Crown className="h-3.5 w-3.5 text-amber-600" aria-label="Responsable" />}{m.name}</span>
                <span className="block text-xs text-muted">{m.function_label || '—'}</span>
              </span>
            </button></li>))}
          {(byUnit.get(u.id) ?? []).length === 0 && <li className="px-2 py-1 text-xs text-muted">Aucune personne</li>}
        </ul>
        {editing && <div className="flex gap-1 border-t border-border p-1.5">
          <Button size="sm" variant="ghost" className="flex-1" onClick={() => onAddMember(u.id)}><UserPlus /> Personne</Button>
          <Button size="sm" variant="ghost" className="flex-1" onClick={() => onAddUnit(u.id)}><FolderTree /> Sous-service</Button>
        </div>}
      </div>
      {kids(u.id).length > 0 && <ul className="ml-3 border-l-2 pl-3" style={{ borderColor: u.color }}>{kids(u.id).map((k) => render(k, u.id))}</ul>}
    </li>);
  return <ul className="p-3 pt-0">{kids(null).map((r) => render(r, null))}</ul>;
}

function IconBtn({ label, onClick, children, dark }: { label: string; onClick: () => void; children: React.ReactNode; dark?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-md [&>svg]:h-4 [&>svg]:w-4 ${dark ? 'bg-surface-2 text-ink ring-1 ring-border hover:bg-primary-soft' : 'text-white/90 hover:bg-white/20'}`}>{children}</button>
  );
}

// -----------------------------------------------------------------------------
// Formulaires
// -----------------------------------------------------------------------------
function descendants(units: OrgUnit[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) { grew = false; for (const u of units) if (u.parent_id && out.has(u.parent_id) && !out.has(u.id)) { out.add(u.id); grew = true; } }
  return out;
}

function UnitForm({ unit, parent, units, onClose, onDone }: { unit: OrgUnit | null; parent: string | null; units: OrgUnit[]; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [name, setName] = useState(unit?.name ?? '');
  const [par, setPar] = useState(parent ?? '');
  const [color, setColor] = useState(unit?.color ?? COLORS[1]!);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const forbidden = unit ? descendants(units, unit.id) : new Set<string>();
  return (
    <Modal open title={unit ? 'Modifier le service' : 'Nouveau service'} onClose={() => !busy && onClose()} footer={<>
      {unit && <Button variant="danger" className="mr-auto" onClick={() => setDel(true)}><Trash2 /> Supprimer</Button>}
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!name.trim()} onClick={async () => {
        setBusy(true);
        try { unwrap(await supabase.rpc('org_unit_save', { p_id: unit?.id ?? null, p_name: name.trim(), p_parent: par || null, p_color: color })); toast('success', 'Service enregistré'); await onDone(); }
        catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <TextField label="Nom du service" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        <SelectField label="Dépend de" value={par} onChange={(e) => setPar(e.target.value)} hint="La flèche part du service choisi vers celui-ci">
          <option value="">— Aucun (en haut de l’organigramme) —</option>
          {units.filter((u) => !forbidden.has(u.id)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </SelectField>
        <div>
          <p className="field-label">Couleur</p>
          <div className="flex flex-wrap gap-2">{COLORS.map((c) => (
            <button key={c} type="button" aria-label={`Couleur ${c}`} aria-pressed={color === c} onClick={() => setColor(c)}
              className={`h-9 w-9 rounded-full ring-offset-2 ${color === c ? 'ring-2 ring-ink' : ''}`} style={{ background: c }} />))}</div>
        </div>
      </div>
      <ConfirmDialog open={del} tone="danger" title="Supprimer le service" confirmLabel="Supprimer"
        message="Les personnes de ce service sont retirées de l’organigramme ; ses sous-services remontent d’un niveau."
        onClose={() => setDel(false)} onConfirm={async () => {
          try { unwrap(await supabase.rpc('org_unit_delete', { p_id: unit!.id })); toast('success', 'Service supprimé'); await onDone(); } catch (e) { toast('danger', errorMessage(e)); }
        }} />
    </Modal>
  );
}

interface AgentChoice { id: string; name: string; function_label: string; service: string | null }

function MemberForm({ member, unit, chart, onClose, onDone }: { member: OrgMember | null; unit: string; chart: Chart; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [agents, setAgents] = useState<AgentChoice[] | null>(null);
  const [mode, setMode] = useState<'agent' | 'libre'>(member && !member.agent_id ? 'libre' : 'agent');
  const [agent, setAgent] = useState(member?.agent_id ?? '');
  const [name, setName] = useState(member?.display_name ?? '');
  const [fn, setFn] = useState(member?.function ?? '');
  const [head, setHead] = useState(member?.is_head ?? false);
  const [unitId, setUnitId] = useState(unit);
  const [photo, setPhoto] = useState<string | null>(member?.photo_path ?? null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  useEffect(() => { supabase.rpc('org_agents').then(({ data }) => setAgents((data ?? []) as AgentChoice[])); }, []);
  const placed = new Set(chart.members.filter((m) => m.id !== member?.id).map((m) => m.agent_id));
  const chosen = agents?.find((a) => a.id === agent);

  async function upload(file: File) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 2 * 1024 * 1024) { toast('danger', 'Image PNG, JPEG ou WebP de 2 Mo au plus'); return; }
    const path = `${crypto.randomUUID()}.${file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'}`;
    const up = await supabase.storage.from('org-photos').upload(path, file, { contentType: file.type, upsert: false });
    if (up.error) toast('danger', errorMessage(up.error)); else setPhoto(path);
  }
  const previewName = mode === 'agent' ? (name.trim() || chosen?.name || '') : name;
  const valid = mode === 'agent' ? !!agent : !!name.trim();

  return (
    <Modal open title={member ? 'Modifier la personne' : 'Ajouter une personne'} onClose={() => !busy && onClose()} footer={<>
      {member && <>
        <Button variant="ghost" aria-label="Monter" onClick={async () => { await supabase.rpc('org_move', { p_kind: 'member', p_id: member.id, p_dir: -1 }); await onDone(); }}><ArrowUp /></Button>
        <Button variant="ghost" aria-label="Descendre" onClick={async () => { await supabase.rpc('org_move', { p_kind: 'member', p_id: member.id, p_dir: 1 }); await onDone(); }}><ArrowDown /></Button>
        <Button variant="danger" className="mr-auto" onClick={() => setDel(true)}><Trash2 /> Retirer</Button>
      </>}
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!valid} onClick={async () => {
        setBusy(true);
        try {
          unwrap(await supabase.rpc('org_member_save', { p_id: member?.id ?? null, p_unit: unitId, p_agent: mode === 'agent' ? agent : null,
            p_name: mode === 'agent' ? (name.trim() || null) : name.trim(), p_function: fn.trim() || null, p_is_head: head, p_photo: photo }));
          toast('success', 'Organigramme mis à jour'); await onDone();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <div className="flex gap-2" role="radiogroup" aria-label="Personne">
          {(['agent', 'libre'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
              className={`flex-1 rounded-lg border px-3 py-2 text-sm ${mode === m ? 'border-primary bg-primary-soft font-semibold text-primary' : 'border-border'}`}>
              {m === 'agent' ? 'Agent du personnel' : 'Autre personne'}</button>))}
        </div>
        {mode === 'agent' ? <>
          {agents === null ? <p className="text-sm text-muted">Chargement du personnel…</p> : (
            <SelectField label="Agent" required value={agent} onChange={(e) => setAgent(e.target.value)}>
              <option value="">— Choisir —</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.function_label ? ` — ${a.function_label}` : ''}{placed.has(a.id) ? ' (déjà placé)' : ''}</option>)}
            </SelectField>)}
          <TextField label="Nom affiché (facultatif)" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} hint="Laisser vide pour le nom de la fiche agent" />
        </> : <TextField label="Nom et prénom" required value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />}
        <TextField label="Fonction" value={fn} maxLength={120} onChange={(e) => setFn(e.target.value)}
          placeholder={mode === 'agent' ? chosen?.function_label || 'Poste ou grade de la fiche agent' : 'Ex. Chef de service'} hint={mode === 'agent' ? 'Laisser vide pour le poste (ou le grade) de la fiche agent' : undefined} />
        <SelectField label="Service" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
          {chart.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </SelectField>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={head} onChange={(e) => setHead(e.target.checked)} /> Responsable du service (affiché en premier, avec une couronne)</label>
        <div className="flex items-center gap-3">
          <Avatar name={previewName} size="lg" photoPath={null} fallbackUrl={photo ? orgPhotoUrl(photo) : null} />
          <div className="space-y-1 text-sm">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-1.5 hover:bg-surface-2">
              Photo dédiée<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
            </label>
            {photo && <button type="button" className="block text-xs text-primary underline" onClick={() => setPhoto(null)}>Retirer la photo dédiée</button>}
            <p className="text-xs text-muted">{mode === 'agent' ? 'Sans photo dédiée : photo du profil de l’agent, sinon son avatar Discord.' : 'Sans photo : initiales.'}</p>
          </div>
        </div>
        {mode === 'agent' && agents?.length === 0 && <Alert tone="info">Aucun agent en poste dans le personnel.</Alert>}
      </div>
      <ConfirmDialog open={del} tone="danger" title="Retirer de l’organigramme" confirmLabel="Retirer" message="La personne n’apparaîtra plus dans l’organigramme (sa fiche agent n’est pas modifiée)."
        onClose={() => setDel(false)} onConfirm={async () => {
          try { unwrap(await supabase.rpc('org_member_delete', { p_id: member!.id })); toast('success', 'Personne retirée'); await onDone(); } catch (e) { toast('danger', errorMessage(e)); }
        }} />
    </Modal>
  );
}
