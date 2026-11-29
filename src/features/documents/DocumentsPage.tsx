import { useState } from 'react';
import { Archive, Eye, FilePlus2, FileUp } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { DataTable } from '@/components/ui/DataTable';
import { PdfViewer } from '@/components/ui/PdfViewer';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import type { Service } from '@/types/db';

interface Category { code: string; label: string; default_permission: string | null }
interface Doc { id: string; ref: string; title: string; category: string; description: string | null; tags: string[]; visibility: string; visibility_permission: string | null;
  status: 'actif' | 'archive'; current_version: number; created_by_name: string | null; created_at: string; archive_reason: string | null }
interface Version { id: string; document_id: string; version: number; storage_path: string; file_name: string; mime_type: string; size_bytes: number; note: string | null; uploaded_by_name: string | null; uploaded_at: string }
const VIS: Record<string, string> = { tous: 'Tous les agents habilités', services: 'Services choisis', permission: 'Permission requise', personnes: 'Personnes désignées' };
const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} Mo` : `${Math.ceil(n / 1024)} Ko`);

async function uploadVersion(docId: string, file: File, version: number, note: string) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Fichier trop volumineux (20 Mo maximum)');
  const path = `${docId}/v${version}-${crypto.randomUUID().slice(0, 8)}-${file.name.replace(/[^\w.-]+/g, '_')}`;
  const up = await supabase.storage.from('documents').upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
  if (up.error) throw up.error;
  unwrap(await supabase.rpc('document_add_version', { p_doc: docId, p_path: path, p_name: file.name, p_mime: file.type || 'application/octet-stream', p_size: file.size, p_note: note || null }));
}

export function DocumentsPage() {
  const { can } = useAuth();
  const [cat, setCat] = useState('');
  const [archived, setArchived] = useState(false);
  const [create, setCreate] = useState(false);
  const [open, setOpen] = useState<Doc | null>(null);
  const q = useQuery(async () => {
    const [c, d] = await Promise.all([
      supabase.from('document_categories').select('*').order('sort_order'),
      supabase.from('documents').select('*').order('created_at', { ascending: false }),
    ]);
    return { cats: unwrap(c) as Category[], docs: unwrap(d) as Doc[] };
  }, []);
  return (
    <>
      <PageHeader eyebrow="Documents" title="Bibliothèque documentaire" subtitle="Arrêtés, notes de service et documents officiels. Stockage privé, accès selon vos droits."
        actions={can({ all: ['documents.write'] }) && <Button onClick={() => setCreate(true)}><FilePlus2 /> Nouveau document</Button>} />
      <AsyncView state={q}>{({ cats, docs }) => (<>
        <div className="mb-4 flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setCat('')} className={`rounded-full px-3 py-1 text-sm ring-1 ring-inset ${!cat ? 'bg-primary text-primary-ink ring-primary' : 'ring-border hover:bg-surface-2'}`}>Toutes</button>
          {cats.map((c) => { const n = docs.filter((d) => d.category === c.code && (archived || d.status === 'actif')).length; return n === 0 ? null : (
            <button key={c.code} type="button" onClick={() => setCat(c.code)} className={`rounded-full px-3 py-1 text-sm ring-1 ring-inset ${cat === c.code ? 'bg-primary text-primary-ink ring-primary' : 'ring-border hover:bg-surface-2'}`}>{c.label} <span className="opacity-70">{n}</span></button>); })}
        </div>
        <Card padded>
          <DataTable rows={docs.filter((d) => (!cat || d.category === cat) && (archived || d.status === 'actif'))} rowKey={(d) => d.id} onRowClick={setOpen}
            empty="Aucun document accessible" searchPlaceholder="Titre, référence, mot-clé…"
            toolbar={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Archives</label>}
            columns={[
              { key: 't', header: 'Titre', value: (d) => `${d.title} ${d.ref} ${d.tags.join(' ')} ${d.description ?? ''}`, render: (d) => <span><strong>{d.title}</strong><br /><span className="font-mono text-xs text-muted">{d.ref}</span></span> },
              { key: 'c', header: 'Catégorie', value: (d) => cats.find((c) => c.code === d.category)?.label, render: (d) => cats.find((c) => c.code === d.category)?.label },
              { key: 'v', header: 'Version', value: (d) => d.current_version, render: (d) => (d.current_version ? `v${d.current_version}` : <span className="text-warning">sans fichier</span>) },
              { key: 'a', header: 'Accès', value: (d) => d.visibility, render: (d) => <span className="text-xs">{VIS[d.visibility]}{d.visibility_permission && ` (${d.visibility_permission})`}</span> },
              { key: 'd', header: 'Créé', value: (d) => d.created_at, render: (d) => <span className="text-xs">{formatDateTime(d.created_at)}<br />{d.created_by_name}</span> },
              { key: 's', header: 'Statut', value: (d) => d.status, render: (d) => <Badge tone={d.status === 'actif' ? 'success' : 'neutral'}>{d.status === 'actif' ? 'Actif' : 'Archivé'}</Badge> },
            ]} />
        </Card>
        {create && <CreateModal cats={cats} onClose={() => setCreate(false)} onDone={q.reload} />}
        {open && <DocModal doc={open} cats={cats} onClose={() => setOpen(null)} onChanged={q.reload} />}
      </>)}</AsyncView>
    </>
  );
}

function CreateModal({ cats, onClose, onDone }: { cats: Category[]; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const services = useQuery(async () => unwrap(await supabase.from('services').select('*').eq('active', true).order('sort_order')) as Service[], []);
  const [v, setV] = useState({ title: '', category: 'note_service', description: '', tags: '', visibility: 'tous', visibility_permission: '', services: [] as string[] });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const sensitive = cats.find((c) => c.code === v.category)?.default_permission;
  return (
    <Modal open size="lg" title="Nouveau document" onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!v.title.trim() || !file || (v.visibility === 'services' && v.services.length === 0) || (v.visibility === 'permission' && !v.visibility_permission && !sensitive)} onClick={async () => {
        setBusy(true);
        try {
          const id = unwrap(await supabase.rpc('document_create', { p_data: { title: v.title, category: v.category, description: v.description,
            tags: v.tags.split(',').map((t) => t.trim()).filter(Boolean), visibility: v.visibility, visibility_permission: v.visibility_permission || null, visibility_services: v.services } })) as string;
          await uploadVersion(id, file!, 1, 'Version initiale');
          toast('success', 'Document publié'); await onDone(); onClose();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Publier</Button></>}>
      <TextField label="Titre" required value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Catégorie" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })}>{cats.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</SelectField>
        <SelectField label="Droits de consultation" value={v.visibility} onChange={(e) => setV({ ...v, visibility: e.target.value })}>
          <option value="tous">Tous les agents habilités</option><option value="services">Services choisis</option><option value="permission">Permission requise</option></SelectField>
      </div>
      {sensitive && v.visibility === 'tous' && <Alert tone="info">Catégorie sensible : l’accès sera limité aux détenteurs de « {sensitive} ».</Alert>}
      {v.visibility === 'permission' && <TextField label="Code de permission requis" placeholder={sensitive ?? 'ex. rh.read'} value={v.visibility_permission} onChange={(e) => setV({ ...v, visibility_permission: e.target.value })} />}
      {v.visibility === 'services' && <div className="grid gap-1 sm:grid-cols-2">{(services.data ?? []).map((s) => (
        <label key={s.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.services.includes(s.id)} onChange={(e) => setV({ ...v, services: e.target.checked ? [...v.services, s.id] : v.services.filter((x) => x !== s.id) })} />{s.name}</label>))}</div>}
      <TextArea label="Description" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
      <TextField label="Mots-clés (séparés par des virgules)" value={v.tags} onChange={(e) => setV({ ...v, tags: e.target.value })} />
      <label className="block"><span className="field-label">Fichier <span className="text-danger">*</span></span>
        <input type="file" className="field-input" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.docx,.xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    </Modal>
  );
}

function DocModal({ doc, cats, onClose, onChanged }: { doc: Doc; cats: Category[]; onClose: () => void; onChanged: () => Promise<void> }) {
  const { can } = useAuth();
  const toast = useToast();
  const versions = useQuery(async () => unwrap(await supabase.from('document_versions').select('*').eq('document_id', doc.id).order('version', { ascending: false })) as Version[], [doc.id]);
  const [view, setView] = useState<{ v: Version; bytes?: Uint8Array; url?: string } | null>(null);
  const [upload, setUpload] = useState(false);
  const [archive, setArchive] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const show = async (v: Version) => {
    const { data, error } = await supabase.storage.from('documents').createSignedUrl(v.storage_path, 300);
    if (error || !data) { toast('danger', errorMessage(error)); return; }
    if (v.mime_type === 'application/pdf') setView({ v, bytes: new Uint8Array(await (await fetch(data.signedUrl)).arrayBuffer()) });
    else if (v.mime_type.startsWith('image/')) setView({ v, url: data.signedUrl });
    else window.open(data.signedUrl, '_blank', 'noopener');
  };
  return (
    <Modal open size="lg" title={doc.title} onClose={onClose} footer={<>
      {doc.status === 'actif' && can({ all: ['documents.write'] }) && <Button variant="secondary" onClick={() => setUpload(true)}><FileUp /> Nouvelle version</Button>}
      {doc.status === 'actif' && can({ all: ['documents.archive'] }) && <Button variant="secondary" onClick={() => setArchive(true)}><Archive /> Archiver</Button>}
      <Button onClick={onClose}>Fermer</Button></>}>
      <p className="text-sm text-muted"><span className="font-mono">{doc.ref}</span> · {cats.find((c) => c.code === doc.category)?.label} · {VIS[doc.visibility]}</p>
      {doc.status === 'archive' && <Alert tone="info" title="Document archivé">{doc.archive_reason}</Alert>}
      {doc.description && <p className="text-sm">{doc.description}</p>}
      <AsyncView state={versions}>{(vs) => (
        <ul className="divide-y divide-border rounded-lg border border-border text-sm">{vs.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
            <Badge tone={v.version === doc.current_version ? 'info' : 'neutral'}>v{v.version}</Badge>
            <span className="min-w-0 flex-1 truncate">{v.file_name} <span className="text-xs text-muted">· {size(v.size_bytes)} · {formatDateTime(v.uploaded_at)} · {v.uploaded_by_name}{v.note && ` · ${v.note}`}</span></span>
            <Button size="sm" variant="ghost" onClick={() => void show(v)}><Eye /> Lire</Button>
          </li>))}</ul>)}</AsyncView>
      {view && (view.bytes ? <PdfViewer bytes={view.bytes} fileName={view.v.file_name} /> : view.url ? <img src={view.url} alt={view.v.file_name} className="max-h-[70vh] rounded-lg border border-border" /> : <Spinner />)}
      {upload && <Modal open title="Nouvelle version" onClose={() => setUpload(false)} footer={<>
        <Button variant="secondary" onClick={() => setUpload(false)}>Annuler</Button>
        <Button disabled={!file} onClick={async () => {
          try { await uploadVersion(doc.id, file!, doc.current_version + 1, note); toast('success', 'Version ajoutée — les précédentes sont conservées'); setUpload(false); await versions.reload(); await onChanged(); }
          catch (e) { toast('danger', errorMessage(e)); }
        }}>Ajouter</Button></>}>
        <input type="file" className="field-input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <TextField label="Note de version" value={note} onChange={(e) => setNote(e.target.value)} />
      </Modal>}
      {archive && <ConfirmDialog open title="Archiver le document" reason="required" message="Le document et toutes ses versions restent consultables dans les archives."
        onClose={() => setArchive(false)} onConfirm={async (r) => { unwrap(await supabase.rpc('document_archive', { p_doc: doc.id, p_reason: r })); toast('success', 'Document archivé'); await onChanged(); onClose(); }} />}
    </Modal>
  );
}

