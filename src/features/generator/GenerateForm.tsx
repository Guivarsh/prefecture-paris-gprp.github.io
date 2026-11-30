import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FilePlus2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import type { DocField, DocTemplateVersion } from './engine';
import type { TemplateRow } from './api';

/** Une case du formulaire, selon son type. */
export function FieldInput({ f, value, onChange }: { f: DocField; value: string; onChange: (v: string) => void }) {
  const common = { label: f.label, required: !!f.required, hint: f.hint ?? undefined, value };
  switch (f.type) {
    case 'long': return <div className="sm:col-span-2"><TextArea {...common} rows={3} onChange={(e) => onChange(e.target.value)} /></div>;
    case 'date': return <TextField {...common} type="date" onChange={(e) => onChange(e.target.value)} />;
    case 'nombre': return <TextField {...common} inputMode="decimal" onChange={(e) => onChange(e.target.value.replace(/[^\d,.-]/g, ''))} />;
    case 'liste': return (
      <SelectField {...common} onChange={(e) => onChange(e.target.value)}>
        <option value="">— Choisir —</option>
        {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
      </SelectField>);
    case 'case': return (
      <SelectField {...common} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option><option value="oui">Oui</option><option value="non">Non</option>
      </SelectField>);
    default: return <TextField {...common} onChange={(e) => onChange(e.target.value)} />;
  }
}

export const initialValues = (v: DocTemplateVersion) => Object.fromEntries(v.fields.map((f) => [f.key, f.default ?? '']));
export const missingFields = (v: DocTemplateVersion, values: Record<string, string>) => v.fields.filter((f) => f.required && !String(values[f.key] ?? '').trim()).map((f) => f.label);

export function GenerateForm({ template, onClose }: { template: TemplateRow; onClose: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const v = template.last!;
  const [title, setTitle] = useState(template.name);
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(v));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const missing = missingFields(v, values);
  return (
    <Modal open size="lg" title={`Générer : ${template.name}`} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Annuler</Button>
      <Button loading={busy} disabled={missing.length > 0 || !title.trim()} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          const id = unwrap(await supabase.rpc('doc_generate', { p_version: v.id, p_title: title.trim(), p_values: Object.fromEntries(Object.entries(values).filter(([, x]) => String(x).trim())) })) as string;
          toast('success', 'Document généré');
          navigate(`/generateur/document/${id}`);
        } catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}><FilePlus2 /> Générer le document</Button></>}>
      <div className="space-y-4">
        {template.description && <p className="text-sm text-muted">{template.description}</p>}
        <TextField label="Titre du document" required value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} hint="Pour le retrouver dans l’historique" />
        <div className="grid gap-3 sm:grid-cols-2">
          {v.fields.map((f) => <FieldInput key={f.key} f={f} value={values[f.key] ?? ''} onChange={(x) => setValues((cur) => ({ ...cur, [f.key]: x }))} />)}
        </div>
        {v.fields.length === 0 && <Alert tone="info">Ce modèle n’a aucune case à remplir : le document est produit directement.</Alert>}
        {missing.length > 0 && <Alert tone="warning">À remplir : {missing.join(', ')}</Alert>}
        {err && <Alert tone="danger">{err}</Alert>}
      </div>
    </Modal>
  );
}
