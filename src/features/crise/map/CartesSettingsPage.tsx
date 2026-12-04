import { useEffect, useState } from 'react';
import { Archive, ImagePlus, Map as MapIcon, Pencil, RotateCcw, Star } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { Card, PageHeader } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { IMAGE_TYPES, signedUrl, uploadMapImage, type CarteFond } from './mapApi';

function readSize(file: File) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const u = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { resolve({ width: img.naturalWidth, height: img.naturalHeight }); URL.revokeObjectURL(u); };
    img.onerror = () => { reject(new Error('Image illisible')); URL.revokeObjectURL(u); };
    img.src = u;
  });
}

function Thumb({ path }: { path: string }) {
  const [u, setU] = useState<string | null>(null);
  useEffect(() => { let ok = true; signedUrl(path).then((x) => { if (ok) setU(x); }, () => undefined); return () => { ok = false; }; }, [path]);
  return u ? <img src={u} alt="" className="h-40 w-full rounded-lg border border-border bg-slate-900 object-contain" /> : <div className="h-40 animate-pulse rounded-lg bg-surface-2" />;
}

/** Paramètres : fonds de carte de la carte opérationnelle. */
export function CartesSettingsPage() {
  const toast = useToast();
  const q = useQuery(async () => unwrap(await supabase.from('crise_cartes').select('*').order('active', { ascending: false }).order('name')) as CarteFond[], []);
  const [add, setAdd] = useState(false);
  const [rename, setRename] = useState<CarteFond | null>(null);
  async function call(fn: string, args: Record<string, unknown>, ok: string) {
    const { error } = await supabase.rpc(fn, args);
    if (error) toast('danger', errorMessage(error)); else { toast('success', ok); void q.reload(); }
  }
  return (
    <>
      <PageHeader eyebrow="Administration" title="Cartes opérationnelles" subtitle="Fonds de carte utilisés par la carte interactive des dispositifs ORSEC / NOVI."
        actions={<Button onClick={() => setAdd(true)}><ImagePlus /> Ajouter une carte</Button>} />
      <div className="mb-5"><Alert tone="info">Importez une image de la carte du serveur (PNG, JPEG ou WebP, 25 Mo au plus ; une grande image reste nette en zoomant).
        La carte « par défaut » est proposée pour chaque nouveau dispositif ; la Préfecture peut en choisir une autre dans l’onglet Carte du dispositif.
        Changer de carte n’efface pas les éléments dessinés, mais ils gardent leurs coordonnées : utilisez des images de même cadrage.</Alert></div>
      <AsyncView state={q}>{(list) => list.length === 0 ? <EmptyState title="Aucune carte" icon={<MapIcon />}>Ajoutez une première image de carte.</EmptyState> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{list.map((c) => (
          <Card key={c.id} title={c.name} icon={<MapIcon />} description={`${c.width} × ${c.height} px · ajoutée le ${formatDateTime(c.created_at)}`}>
            <div className="space-y-3">
              <Thumb path={c.path} />
              <div className="flex flex-wrap gap-1.5">{c.is_default && <Badge tone="success">Par défaut</Badge>}{!c.active && <Badge tone="neutral">Archivée</Badge>}</div>
              <div className="flex flex-wrap gap-2">
                {c.active && !c.is_default && <Button size="sm" variant="secondary" onClick={() => void call('crise_carte_fond_save', { p_id: c.id, p: { name: c.name, is_default: true } }, 'Carte par défaut modifiée')}><Star /> Par défaut</Button>}
                <Button size="sm" variant="ghost" onClick={() => setRename(c)}><Pencil /> Renommer</Button>
                <Button size="sm" variant="ghost" onClick={() => void call('crise_carte_fond_set_active', { p_id: c.id, p_active: !c.active }, c.active ? 'Carte archivée' : 'Carte réactivée')}>
                  {c.active ? <><Archive /> Archiver</> : <><RotateCcw /> Réactiver</>}</Button>
              </div>
            </div>
          </Card>))}</div>)}</AsyncView>
      {add && <AddModal onClose={() => setAdd(false)} onDone={() => void q.reload()} />}
      {rename && <RenameModal c={rename} onClose={() => setRename(null)} onDone={() => void q.reload()} />}
    </>
  );
}

function AddModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [isDefault, setDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  return (
    <Modal open title="Ajouter une carte" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!file || name.trim().length < 2} onClick={async () => {
        if (!file) return;
        setBusy(true);
        try {
          const size = await readSize(file);
          const path = await uploadMapImage('fonds', file);
          const { error } = await supabase.rpc('crise_carte_fond_save', { p_id: null, p: { name, path, width: String(size.width), height: String(size.height), is_default: isDefault } });
          if (error) throw error;
          toast('success', 'Carte ajoutée'); onDone(); onClose();
        } catch (x) { toast('danger', errorMessage(x)); }
        setBusy(false);
      }}>Ajouter</Button>
    </>}>
      <div className="space-y-4">
        <TextField label="Nom de la carte" required value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Carte du serveur, Paris centre…" />
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-border p-4 text-sm hover:bg-surface-2">
          {preview ? <img src={preview} alt="" className="max-h-48 rounded object-contain" /> : <ImagePlus className="h-6 w-6 text-muted" aria-hidden />}
          <span>{file ? file.name : 'Choisir l’image de la carte'}</span>
          <input type="file" className="sr-only" accept={IMAGE_TYPES.join(',')} onChange={(e) => {
            const f = e.target.files?.[0] ?? null; setFile(f); setPreview(f ? URL.createObjectURL(f) : null);
            if (f && !name) setName(f.name.replace(/\.[^.]+$/, '').slice(0, 120));
          }} />
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} /> Carte par défaut</label>
      </div>
    </Modal>
  );
}

function RenameModal({ c, onClose, onDone }: { c: CarteFond; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(c.name);
  return (
    <Modal open title="Renommer la carte" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button disabled={name.trim().length < 2} onClick={async () => {
        const { error } = await supabase.rpc('crise_carte_fond_save', { p_id: c.id, p: { name, is_default: c.is_default } });
        if (error) toast('danger', errorMessage(error)); else { toast('success', 'Carte renommée'); onDone(); onClose(); }
      }}>Enregistrer</Button>
    </>}>
      <TextField label="Nom de la carte" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
    </Modal>
  );
}
