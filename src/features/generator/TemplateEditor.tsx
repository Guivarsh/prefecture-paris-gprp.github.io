import { useCallback, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, Link2, Plus, Trash2, Upload } from 'lucide-react';
import { detectTags, FILE_MIME, formatOf, sha256Hex, type FileFormat } from '@shared/contractFile.ts';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { loadPdfText } from '@/lib/pdfjs';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { Alert, Badge } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import {
  AUTO_SOURCES, FIELD_TYPES, fieldKey, labelFromTag, sampleValues, suggestLink, templateErrors,
  type DocField, type DocMappingEntry, type DocTemplateVersion, type FieldType,
} from './engine';
import { FileView, loadTemplateBytes, renderDocument, type TemplateRow } from './api';

type EditField = DocField & { _new?: boolean };
interface Picked { name: string; bytes: Uint8Array; format: FileFormat; sha: string; tags: string[] }

/** Sélecteur de correspondance d'une balise (valeur encodée « source:clé »). */
const encode = (m: DocMappingEntry) => (m.source === 'champ' ? `champ:${m.key}` : m.source === 'auto' ? `auto:${m.key}` : m.source);

export function TemplateEditor({ row, onClose, onSaved }: { row: TemplateRow | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const last = row?.last;
  const [name, setName] = useState(row?.name ?? '');
  const [description, setDescription] = useState(row?.description ?? '');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [fields, setFields] = useState<EditField[]>(() => (last?.fields ?? []).map((f) => ({ ...f })));
  const [mapping, setMapping] = useState<Record<string, DocMappingEntry>>(() => ({ ...(last?.mapping ?? {}) }));
  const [reason, setReason] = useState(row ? '' : 'Création du modèle');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState(false);

  const tags = useMemo(() => picked?.tags ?? last?.tags ?? [], [picked, last]);
  const format = picked?.format ?? last?.format ?? null;
  const errors = useMemo(() => [
    ...(!name.trim() ? ['Nom du modèle obligatoire'] : []),
    ...(!format ? ['Choisissez le fichier du modèle'] : templateErrors(fields, mapping, tags)),
    ...(row && !reason.trim() ? ['Motif de la modification obligatoire'] : []),
  ], [name, format, fields, mapping, tags, row, reason]);

  async function pickFile(file: File) {
    const fmt = formatOf(file.name);
    if (!fmt) { toast('danger', 'Formats acceptés : Word (.docx), OpenDocument (.odt), PDF'); return; }
    setReading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const found = await detectTags(bytes, fmt, { pdfText: fmt === 'pdf' ? await loadPdfText() : null });
      if (!found.length) { toast('danger', 'Aucune balise trouvée dans ce document. Écrivez par exemple {{nom}} à l’endroit à remplir.'); return; }
      setPicked({ name: file.name, bytes, format: fmt, sha: await sha256Hex(bytes), tags: found });
      // Balises déjà liées conservées ; nouvelles balises : rapprochement automatique.
      setMapping((cur) => Object.fromEntries(found.map((t) => [t, cur[t] ?? suggestLink(t, fields)])));
    } catch (e) { toast('danger', errorMessage(e)); } finally { setReading(false); }
  }

  const setField = (i: number, patch: Partial<EditField>) => setFields((cur) => cur.map((f, j) => {
    if (j !== i) return f;
    const next = { ...f, ...patch };
    // Nouvelle case : l'identifiant suit le libellé tant qu'elle n'est pas enregistrée.
    if (f._new && patch.label != null) {
      const k = fieldKey(patch.label, cur.filter((_, x) => x !== i).map((x) => x.key));
      if (k !== f.key) setMapping((m) => Object.fromEntries(Object.entries(m).map(([t, e]) => [t, e.source === 'champ' && e.key === f.key ? { source: 'champ', key: k } : e])));
      next.key = k;
    }
    return next;
  }));
  const addField = (label = 'Nouvelle case', linkTag?: string) => {
    const key = fieldKey(label, fields.map((f) => f.key));
    setFields((cur) => [...cur, { key, label, type: 'texte', required: false, _new: true }]);
    if (linkTag) setMapping((m) => ({ ...m, [linkTag]: { source: 'champ', key } }));
  };
  const removeField = (i: number) => {
    const key = fields[i]!.key;
    setFields((cur) => cur.filter((_, j) => j !== i));
    setMapping((m) => Object.fromEntries(Object.entries(m).map(([t, e]) => [t, e.source === 'champ' && e.key === key ? { source: 'ignorer' } : e])));
  };
  const move = (i: number, d: -1 | 1) => setFields((cur) => { const n = [...cur]; const j = i + d; if (j < 0 || j >= n.length) return cur; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  const linkedTags = (key: string) => Object.entries(mapping).filter(([, e]) => e.source === 'champ' && e.key === key).map(([t]) => t);

  const cleanFields = (): DocField[] => fields.map(({ _new: _n, ...f }) => ({
    key: f.key, label: f.label.trim(), type: f.type, required: !!f.required,
    ...(f.type === 'liste' ? { options: [...new Set((f.options ?? []).map((o) => o.trim()).filter(Boolean))] } : {}),
    ...(f.default?.trim() ? { default: f.default.trim() } : {}), ...(f.hint?.trim() ? { hint: f.hint.trim() } : {}),
  }));
  const cleanMapping = () => Object.fromEntries(tags.map((t) => [t, mapping[t] ?? { source: 'ignorer' }]));

  const previewJob = useCallback(async () => {
    const version = { id: '', template_id: '', version: 0, format: format!, path: last?.path ?? '', file_name: '', sha256: picked?.sha ?? last!.sha256, tags, fields: cleanFields(), mapping: cleanMapping(), reason: '', created_at: '' } as DocTemplateVersion;
    const bytes = picked?.bytes ?? await loadTemplateBytes(last!.path);
    return renderDocument(version, { ref: 'DOC-EXEMPLE', title: name || 'Exemple', values: sampleValues(version.fields), created_by_name: 'Camille Exemple', created_at: new Date().toISOString() }, bytes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);

  async function save() {
    setBusy(true);
    try {
      let path: string | null = null;
      if (picked) {
        path = `modeles/${crypto.randomUUID()}.${picked.format}`;
        const up = await supabase.storage.from('doc-templates').upload(path, picked.bytes, { contentType: FILE_MIME[picked.format], upsert: false });
        if (up.error) throw up.error;
      }
      unwrap(await supabase.rpc('doc_template_save', {
        p_template: row?.id ?? null, p_name: name.trim(), p_description: description.trim(), p_path: path, p_file_name: picked?.name ?? null,
        p_sha256: picked?.sha ?? null, p_tags: picked?.tags ?? null, p_fields: cleanFields(), p_mapping: cleanMapping(), p_reason: reason.trim(),
      }));
      toast('success', row ? `Version ${(last?.version ?? 0) + 1} du modèle publiée` : 'Modèle créé');
      await onSaved();
    } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
  }

  return (
    <Modal open size="lg" title={row ? `Modifier « ${row.name} »` : 'Nouveau modèle de document'} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Annuler</Button>
      <Button variant="secondary" disabled={!format || errors.some((e) => e.includes('liste'))} onClick={() => setPreview(true)}><Eye /> Aperçu</Button>
      <Button loading={busy} disabled={errors.length > 0} onClick={save}>{row ? 'Publier la nouvelle version' : 'Créer le modèle'}</Button>
    </>}>
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Nom du modèle" required value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          <TextField label="Description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} hint="Affichée dans la liste des modèles" />
        </div>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">1. Document à balises</h3>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-border p-3 text-sm hover:bg-surface-2">
            <Upload className="h-5 w-5 text-muted" />
            <span className="min-w-0 flex-1">{picked ? picked.name : last ? `${last.file_name} (version ${last.version}) — choisir un autre fichier pour le remplacer` : 'Choisir un fichier Word (.docx), OpenDocument (.odt) ou PDF'}</span>
            {reading && <span className="text-xs text-muted">Lecture…</span>}
            <input type="file" className="sr-only" accept=".docx,.odt,.pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pickFile(f); e.target.value = ''; }} />
          </label>
          <p className="text-xs text-muted">Écrivez dans le document des balises comme <code>{'{{nom}}'}</code>, <code>{'{nom}'}</code>, <code>«Nom»</code>, <code>[[nom]]</code> ou <code>[NOM]</code> là où une valeur doit apparaître. Dans un PDF, laissez un peu d’espace après chaque balise.</p>
        </section>

        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">2. Cases du formulaire de création</h3>
            <Button size="sm" variant="secondary" onClick={() => addField()}><Plus /> Ajouter une case</Button>
          </div>
          {fields.length === 0 && <p className="text-sm text-muted">Aucune case pour l’instant. Ajoutez-en une, ou créez-la depuis une balise ci-dessous.</p>}
          <ul className="space-y-2">
            {fields.map((f, i) => {
              const linked = linkedTags(f.key);
              return (
                <li key={i} className="space-y-2 rounded-lg border border-border p-3">
                  <div className="grid gap-2 sm:grid-cols-[1fr_170px]">
                    <TextField label="Libellé de la case" value={f.label} maxLength={80} onChange={(e) => setField(i, { label: e.target.value })} />
                    <SelectField label="Type" value={f.type} onChange={(e) => setField(i, { type: e.target.value as FieldType })}>
                      {FIELD_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </SelectField>
                  </div>
                  {f.type === 'liste' && (
                    <TextArea label="Choix proposés (un par ligne)" rows={3} value={(f.options ?? []).join('\n')} onChange={(e) => setField(i, { options: e.target.value.split('\n') })} />)}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <TextField label="Valeur par défaut" value={f.default ?? ''} maxLength={500} type={f.type === 'date' ? 'date' : 'text'}
                      onChange={(e) => setField(i, { default: e.target.value })} hint={f.type === 'case' ? 'oui ou non' : f.type === 'liste' ? 'Un des choix' : undefined} />
                    <TextField label="Aide affichée sous la case" value={f.hint ?? ''} maxLength={200} onChange={(e) => setField(i, { hint: e.target.value })} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!f.required} onChange={(e) => setField(i, { required: e.target.checked })} /> Obligatoire</label>
                    <span className="text-muted">·</span>
                    {linked.length ? <span className="flex flex-wrap items-center gap-1"><Link2 className="h-3.5 w-3.5 text-success" /> Liée à {linked.map((t) => <code key={t}>{t}</code>)}</span>
                      : <Badge tone="danger">À lier à une balise du document</Badge>}
                    <span className="ml-auto flex gap-1">
                      <Button size="sm" variant="ghost" aria-label="Monter" onClick={() => move(i, -1)} disabled={i === 0}><ArrowUp /></Button>
                      <Button size="sm" variant="ghost" aria-label="Descendre" onClick={() => move(i, 1)} disabled={i === fields.length - 1}><ArrowDown /></Button>
                      <Button size="sm" variant="ghost" onClick={() => removeField(i)}><Trash2 /> Supprimer</Button>
                    </span>
                  </div>
                </li>);
            })}
          </ul>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">3. Balises du document</h3>
          {tags.length === 0 ? <p className="text-sm text-muted">Choisissez d’abord le document.</p> : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {tags.map((t) => {
                const m = mapping[t] ?? { source: 'ignorer' };
                return (
                  <li key={t} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <code className="min-w-[140px] break-all text-sm">{t}</code>
                    <div className="min-w-[200px] flex-1">
                      <SelectField label={`Valeur de ${t}`} value={encode(m)} onChange={(e) => {
                        const v = e.target.value;
                        setMapping((cur) => ({ ...cur, [t]: v.startsWith('champ:') ? { source: 'champ', key: v.slice(6) } : v.startsWith('auto:') ? { source: 'auto', key: v.slice(5) as never }
                          : v === 'fixe' ? { source: 'fixe', value: '' } : { source: 'ignorer' } }));
                      }}>
                        <option value="ignorer">— Laisser la balise telle quelle —</option>
                        {fields.length > 0 && <optgroup label="Case du formulaire">{fields.map((f) => <option key={f.key} value={`champ:${f.key}`}>{f.label || f.key}</option>)}</optgroup>}
                        <optgroup label="Automatique">{AUTO_SOURCES.map((a) => <option key={a.key} value={`auto:${a.key}`}>{a.label}</option>)}</optgroup>
                        <option value="fixe">Texte fixe…</option>
                      </SelectField>
                    </div>
                    {m.source === 'fixe' && <div className="w-full"><TextField label="Texte écrit à la place" value={m.value} maxLength={2000} onChange={(e) => setMapping((cur) => ({ ...cur, [t]: { source: 'fixe', value: e.target.value } }))} /></div>}
                    {m.source === 'ignorer' && <Button size="sm" variant="secondary" onClick={() => addField(labelFromTag(t), t)}><Plus /> Créer une case</Button>}
                  </li>);
              })}
            </ul>)}
        </section>

        {row && <TextArea label="Motif de la modification" required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />}
        {errors.length > 0 && <Alert tone="warning"><ul className="list-disc pl-4">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Alert>}
        {row && <p className="text-xs text-muted">Les documents déjà générés gardent leur version du modèle.</p>}
      </div>
      {preview && (
        <Modal open size="lg" title="Aperçu avec des valeurs d’exemple" onClose={() => setPreview(false)}>
          <FileView job={previewJob} />
        </Modal>)}
    </Modal>
  );
}
