import { useMemo, useState } from 'react';
import { Archive, Eye, FileUp, RotateCcw, Settings2, Sparkles, Upload } from 'lucide-react';
import type { ContractDoc, MappingEntry } from '@shared/contract.ts';
import { buildContractFile, detectTags, FILE_MIME, formatOf, saisieKey, sha256Hex, SOURCE_FIELDS, suggestMapping, type FileFormat, type FilledFile } from '@shared/contractFile.ts';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { TextField } from '@/components/ui/Field';
import { PdfViewer } from '@/components/ui/PdfViewer';
import { OfficeViewer } from '@/components/ui/OfficeViewer';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import type { ContractFileTemplate, ContractFileTemplateVersion, ContractTemplateVersion } from '@/types/db';
import { loadHandFont, loadTemplateFile } from './ContractDocument';
import { loadPdfText } from '@/lib/pdfjs';
import { installOfficialTemplate, OFFICIAL_NAME } from './officialTemplate';

type Row = ContractFileTemplate & { last: ContractFileTemplateVersion | undefined; versions: ContractFileTemplateVersion[] };

/** Informations du formulaire de création qui peuvent recevoir une valeur par défaut. */
const DEFAULTABLE: { key: string; label: string; type?: string }[] = [
  { key: 'type', label: 'Type de contrat' }, { key: 'poste', label: 'Poste' }, { key: 'service', label: 'Service' },
  { key: 'superieur', label: 'Supérieur hiérarchique' }, { key: 'taux', label: 'Taux horaire (€)', type: 'number' },
  { key: 'heures', label: 'Heures hebdomadaires', type: 'number' }, { key: 'essai', label: 'Période d’essai' }, { key: 'horaires', label: 'Horaires' },
  { key: 'priseFonctions', label: 'Prise de fonctions', type: 'date' }, { key: 'fin', label: 'Date de fin', type: 'date' },
];
const SAMPLE = { nom: 'Prénom NOM', naissance: '1995-01-01', adresse: 'Adresse de l’agent', discordId: '000000000000000000', email: 'agent@exemple.fr',
  telephone: '555-0100', type: 'CDI', poste: 'Poste', service: 'Service', superieur: 'Supérieur', taux: 3300, heures: 20, priseFonctions: '2026-12-01',
  horaires: '21H – 23H', essai: 'Une semaine' };

export function ContractFileTemplatesPage() {
  const { can } = useAuth();
  const editable = can({ all: ['rh.contracts'] });
  const toast = useToast();
  const [archived, setArchived] = useState(false);
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const [preview, setPreview] = useState<Row | null>(null);
  const [installing, setInstalling] = useState(false);
  const q = useQuery(async () => {
    const [t, v] = await Promise.all([supabase.from('contract_file_templates').select('*').order('name'),
      supabase.from('contract_file_template_versions').select('*').order('version', { ascending: false })]);
    const versions = unwrap(v) as ContractFileTemplateVersion[];
    return (unwrap(t) as ContractFileTemplate[]).map((x) => ({ ...x, versions: versions.filter((y) => y.template_id === x.id), last: versions.find((y) => y.template_id === x.id) }));
  }, []);

  return (
    <>
      <PageHeader eyebrow="Ressources humaines" title="Modèles de contrat (fichiers)"
        subtitle="Déposez votre modèle Word (.docx), OpenDocument (.odt) ou PDF à champs, choisissez quelle information remplace chaque balise et pré-remplissez le formulaire de création."
        actions={editable && <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={installing} onClick={async () => {
            setInstalling(true);
            try {
              const existing = (q.data ?? []).find((r) => r.name === OFFICIAL_NAME);
              await installOfficialTemplate(existing?.id ?? null);
              toast('success', existing ? 'Contrat de travail officiel mis à jour (nouvelle version)' : 'Contrat de travail officiel installé');
              await q.reload();
            } catch (e) { toast('danger', errorMessage(e)); } finally { setInstalling(false); }
          }}><Sparkles /> Contrat de travail officiel</Button>
          <Button onClick={() => setEdit('new')}><FileUp /> Nouveau modèle</Button></div>} />
      <div className="mb-4"><Alert tone="info" title="Balises reconnues">
        Dans un document Word ou odt, écrivez les balises sous la forme <code>{'{{nom}}'}</code>, <code>{'{nom}'}</code>, <code>«Nom»</code>, <code>{'<<Nom>>'}</code>, <code>[[nom]]</code>, <code>[NOM]</code> ou <code>[insérer …]</code>.
        Pour un PDF : les balises écrites dans le texte (mêmes formes, la valeur est écrite à leur place — laissez un peu d’espace après) ou les champs de formulaire (texte ou case à cocher). Une page ou un paragraphe d’attestation de signature (signataires, dates, empreinte) est toujours ajouté au document.
      </Alert></div>
      <AsyncView state={q}>{(rows) => {
        const list = rows.filter((r) => !!r.archived_at === archived);
        return (
          <Card actions={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Modèles archivés</label>}>
            {list.length === 0 ? <EmptyState title={archived ? 'Aucun modèle archivé' : 'Aucun modèle fichier'}>{!archived && 'Les contrats utilisent le modèle intégré tant qu’aucun fichier n’est déposé.'}</EmptyState> : (
              <ul className="divide-y divide-border">{list.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-[220px] flex-1">
                    <p className="font-medium">{r.name}</p>
                    {r.last && <p className="text-xs text-muted">v{r.last.version} — {r.last.file_name} — {r.last.tags.length} balise{r.last.tags.length > 1 ? 's' : ''} — {r.last.reason} ({formatDateTime(r.last.created_at)})</p>}
                  </div>
                  {r.last && <Badge tone="info">{r.last.format.toUpperCase()}</Badge>}
                  <Button size="sm" variant="secondary" onClick={() => setPreview(r)}><Eye /> Aperçu</Button>
                  {editable && !r.archived_at && <Button size="sm" variant="secondary" onClick={() => setEdit(r)}><Settings2 /> Configurer</Button>}
                  {editable && <Button size="sm" variant="ghost" onClick={async () => {
                    try { unwrap(await supabase.rpc('contract_file_template_archive', { p_template: r.id, p_archived: !r.archived_at })); toast('success', r.archived_at ? 'Modèle restauré' : 'Modèle archivé (les contrats existants le conservent)'); await q.reload(); }
                    catch (e) { toast('danger', errorMessage(e)); }
                  }}>{r.archived_at ? <><RotateCcw /> Restaurer</> : <><Archive /> Archiver</>}</Button>}
                </li>))}
              </ul>)}
          </Card>
        );
      }}</AsyncView>
      {edit && <TemplateEditor row={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); await q.reload(); }} />}
      {preview?.last && <PreviewModal version={preview.last} name={preview.name} onClose={() => setPreview(null)} />}
    </>
  );
}

async function currentFields(): Promise<Record<string, string>> {
  const r = unwrap(await supabase.from('contract_template_versions').select('*').order('version', { ascending: false }).limit(1)) as ContractTemplateVersion[];
  return r[0]?.fields ?? {};
}

async function sampleFile(bytes: Uint8Array, format: FileFormat, mapping: Record<string, MappingEntry>, defaults: Record<string, string | number>): Promise<FilledFile> {
  const sha = await sha256Hex(bytes);
  const doc: ContractDoc = { ref: 'CT-EXEMPLE', kind: 'contrat', version: 1, status: 'a_signer', content_hash: '0'.repeat(64), signatures: [],
    data: { ...SAMPLE, ...defaults }, template: { fields: await currentFields(), articles: [], file: { version_id: '', name: '', format, path: '', sha256: sha, mapping } } };
  return buildContractFile(doc, bytes, { handFont: await loadHandFont(), pdfText: format === 'pdf' ? await loadPdfText() : null });
}

function FileView({ out }: { out: FilledFile }) {
  return out.format === 'pdf' ? <PdfViewer bytes={out.bytes} fileName={out.fileName} /> : <OfficeViewer bytes={out.bytes} format={out.format} mime={out.mime} fileName={out.fileName} />;
}

function PreviewModal({ version, name, onClose }: { version: ContractFileTemplateVersion; name: string; onClose: () => void }) {
  const q = useQuery(async () => sampleFile(await loadTemplateFile(version.path), version.format, version.mapping, version.defaults), [version.id]);
  return <Modal open size="lg" title={`Aperçu — ${name} (données d’exemple)`} onClose={onClose}><AsyncView state={q}>{(out) => <FileView out={out} />}</AsyncView></Modal>;
}

type Picked = { bytes: Uint8Array; format: FileFormat; name: string; sha: string; tags: string[] };
const encode = (e: MappingEntry | undefined) => (!e ? 'ignorer' : e.source === 'champ' ? `champ:${e.key}` : e.source);

function TemplateEditor({ row, onClose, onSaved }: { row: Row | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const last = row?.last;
  const [name, setName] = useState(row?.name ?? '');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [mapping, setMapping] = useState<Record<string, MappingEntry>>(last?.mapping ?? {});
  const [defaults, setDefaults] = useState<Record<string, string>>(Object.fromEntries(Object.entries(last?.defaults ?? {}).map(([k, v]) => [k, String(v)])));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<FilledFile | null>(null);
  const tags = picked?.tags ?? last?.tags ?? [];
  const format = picked?.format ?? last?.format;
  const saisies = Object.values(mapping).filter((e): e is Extract<MappingEntry, { source: 'saisie' }> => e.source === 'saisie');

  async function pick(file: File) {
    setPickError(null); setPreview(null);
    const fmt = formatOf(file.name);
    if (!fmt) { setPickError('Formats acceptés : .docx (Word), .odt (OpenDocument), .pdf'); return; }
    if (file.size > 10 * 1024 * 1024) { setPickError('Fichier trop volumineux (10 Mo maximum)'); return; }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const found = await detectTags(bytes, fmt, { pdfText: fmt === 'pdf' ? await loadPdfText() : null });
      if (found.length === 0) {
        setPickError(fmt === 'pdf' ? 'Ce PDF ne contient aucun champ de formulaire : ajoutez des champs (Acrobat, LibreOffice…) ou utilisez un modèle Word / odt.'
          : 'Aucune balise trouvée dans le document (ex. {{nom}}, «Poste», [TAUX]).');
        return;
      }
      setPicked({ bytes, format: fmt, name: file.name, sha: await sha256Hex(bytes), tags: found });
      setMapping((cur) => Object.fromEntries(found.map((t) => [t, cur[t] ?? suggestMapping(t)])));
      if (!name.trim()) setName(file.name.replace(/\.[^.]+$/, ''));
    } catch (e) { setPickError(`Lecture du fichier impossible : ${(e as Error).message}`); }
  }

  function setEntry(tag: string, code: string) {
    let e: MappingEntry;
    if (code.startsWith('champ:')) e = { source: 'champ', key: code.slice(6) };
    else if (code === 'fixe') e = { source: 'fixe', value: '' };
    else if (code === 'saisie') { const label = tag.replace(/^[{[«<]+|[}\]»>]+$/g, '').trim(); e = { source: 'saisie', label, key: saisieKey(label) }; }
    else e = { source: 'ignorer' };
    setMapping({ ...mapping, [tag]: e });
  }

  const errors = useMemo(() => {
    const e: string[] = [];
    if (!name.trim()) e.push('Nom du modèle obligatoire');
    if (!row && !picked) e.push('Fichier modèle obligatoire');
    for (const [t, m] of Object.entries(mapping)) {
      if (m.source === 'saisie' && (!m.label.trim() || m.key.length < 3)) e.push(`Libellé de saisie manquant pour ${t}`);
    }
    if (!reason.trim()) e.push('Motif obligatoire (historique des versions)');
    return e;
  }, [name, row, picked, mapping, reason]);

  const cleanDefaults = () => Object.fromEntries(Object.entries(defaults).filter(([k, v]) => v.trim() !== '' && (DEFAULTABLE.some((d) => d.key === k) || saisies.some((s) => s.key === k)))
    .map(([k, v]) => [k, k === 'taux' || k === 'heures' ? Number(v) : v]));
  const effectiveMapping = () => Object.fromEntries(Object.entries(mapping).filter(([t]) => tags.includes(t)));

  async function runPreview() {
    try {
      const bytes = picked?.bytes ?? (last ? await loadTemplateFile(last.path) : null);
      if (!bytes || !format) return;
      setPreview(await sampleFile(bytes, format, effectiveMapping(), cleanDefaults()));
    } catch (e) { toast('danger', errorMessage(e)); }
  }

  async function save() {
    setBusy(true);
    try {
      let path: string | null = null;
      if (picked) {
        path = `modeles/${crypto.randomUUID()}.${picked.format}`;
        const up = await supabase.storage.from('contract-templates').upload(path, picked.bytes, { contentType: FILE_MIME[picked.format], upsert: false });
        if (up.error) throw up.error;
      }
      unwrap(await supabase.rpc('contract_file_template_save', {
        p_template: row?.id ?? null, p_name: name.trim(), p_path: path, p_file_name: picked?.name ?? null, p_sha256: picked?.sha ?? null,
        p_tags: picked?.tags ?? null, p_mapping: effectiveMapping(), p_defaults: cleanDefaults(), p_reason: reason.trim(),
      }));
      toast('success', row ? `Version ${(last?.version ?? 0) + 1} du modèle publiée` : 'Modèle créé');
      await onSaved();
    } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
  }

  const groups = [...new Set(SOURCE_FIELDS.map((f) => f.group))];
  return (
    <Modal open size="lg" title={row ? `Configurer « ${row.name} »` : 'Nouveau modèle de contrat'} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Annuler</Button>
      <Button variant="secondary" onClick={runPreview} disabled={!format}><Eye /> Aperçu</Button>
      <Button loading={busy} disabled={errors.length > 0} onClick={save}>{row ? 'Publier la nouvelle version' : 'Créer le modèle'}</Button>
    </>}>
      <div className="space-y-5">
        <TextField label="Nom du modèle" required value={name} onChange={(e) => setName(e.target.value)} placeholder="CDI agent de sécurité" />
        <div>
          <p className="field-label">{row ? 'Remplacer le fichier (facultatif)' : 'Fichier modèle'}{!row && <span className="text-danger"> *</span>}</p>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-border p-4 text-sm hover:bg-surface-2">
            <Upload className="size-5 text-muted" />
            <span>{picked ? `${picked.name} — ${picked.tags.length} balise(s) détectée(s)` : last ? `Fichier actuel : ${last.file_name}` : 'Choisir un fichier .docx, .odt ou .pdf'}</span>
            <input type="file" className="sr-only" accept=".docx,.odt,.pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} />
          </label>
          {pickError && <div className="mt-2"><Alert tone="danger">{pickError}</Alert></div>}
        </div>

        {tags.length > 0 && (
          <section>
            <h3 className="mb-2 font-semibold">Correspondance des balises</h3>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-muted"><th className="py-1 pr-2">Balise du document</th><th className="py-1 pr-2">Remplacée par</th><th className="py-1">Détail</th></tr></thead>
              <tbody className="divide-y divide-border">{tags.map((t) => {
                const m = mapping[t];
                return (
                  <tr key={t}>
                    <td className="py-2 pr-2"><code className="rounded bg-surface-2 px-1">{t}</code></td>
                    <td className="py-2 pr-2">
                      <select aria-label={`Information pour ${t}`} className="field-input" value={encode(m)} onChange={(e) => setEntry(t, e.target.value)}>
                        {groups.map((g) => <optgroup key={g} label={g}>{SOURCE_FIELDS.filter((f) => f.group === g).map((f) => <option key={f.key} value={`champ:${f.key}`}>{f.label}</option>)}</optgroup>)}
                        <optgroup label="Autre">
                          <option value="saisie">Saisie libre à la création</option>
                          <option value="fixe">Texte fixe</option>
                          <option value="ignorer">Laisser la balise telle quelle</option>
                        </optgroup>
                      </select>
                    </td>
                    <td className="py-2">
                      {m?.source === 'fixe' && <input aria-label={`Texte fixe pour ${t}`} className="field-input" value={m.value} onChange={(e) => setMapping({ ...mapping, [t]: { source: 'fixe', value: e.target.value } })} />}
                      {m?.source === 'saisie' && <input aria-label={`Libellé du champ pour ${t}`} className="field-input" value={m.label}
                        onChange={(e) => setMapping({ ...mapping, [t]: { source: 'saisie', label: e.target.value, key: saisieKey(e.target.value) } })} />}
                    </td>
                  </tr>);
              })}</tbody>
            </table></div>
          </section>
        )}

        <section>
          <h3 className="mb-1 font-semibold">Valeurs pré-remplies du formulaire de création</h3>
          <p className="mb-2 text-xs text-muted">Appliquées automatiquement quand ce modèle est choisi ; elles restent modifiables contrat par contrat. Laisser vide pour garder la valeur de la fiche agent (poste, taux du grade, horaires 21H – 23H…). L’identité de l’agent n’est jamais remplacée.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {[...DEFAULTABLE, ...saisies.map((s) => ({ key: s.key, label: s.label, type: undefined }))].map((f) => (
              <TextField key={f.key} label={f.label} type={f.type ?? 'text'} value={defaults[f.key] ?? ''} onChange={(e) => setDefaults({ ...defaults, [f.key]: e.target.value })} />))}
          </div>
        </section>

        <TextField label="Motif de cette version" required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Import du modèle officiel" />
        {errors.length > 0 && <Alert tone="warning"><ul className="list-disc pl-4">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Alert>}
        {preview && <section><h3 className="mb-2 font-semibold">Aperçu avec des données d’exemple</h3><FileView out={preview} /></section>}
      </div>
    </Modal>
  );
}
