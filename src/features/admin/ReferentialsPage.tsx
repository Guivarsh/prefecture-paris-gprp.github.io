import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField, TextField } from '@/components/ui/Field';
import { Badge, Alert } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import type { Grade, Service } from '@/types/db';
import { useReferentials } from './useReferentials';

export function ReferentialsPage() {
  const refs = useReferentials();
  const [svc, setSvc] = useState<Partial<Service> | null>(null);
  const [grade, setGrade] = useState<Partial<Grade> | null>(null);
  return (
    <>
      <PageHeader title="Grades et services" subtitle="Référentiels configurables. Les modifications sont journalisées." />
      <AsyncView state={refs}>{({ grades, services }) => (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Services" actions={<Button size="sm" onClick={() => setSvc({ active: true, sort_order: 0 })}>Nouveau service</Button>}>
            <ul className="divide-y divide-border text-sm">{services.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2">
                <span>{s.name} <code className="text-xs text-muted">{s.code}</code> {!s.active && <Badge>inactif</Badge>}</span>
                <Button size="sm" variant="secondary" onClick={() => setSvc(s)}>Modifier</Button>
              </li>))}
            </ul>
          </Card>
          <Card title="Grades" actions={<Button size="sm" onClick={() => setGrade({ active: true, rank: 0 })}>Nouveau grade</Button>}>
            <ul className="divide-y divide-border text-sm">{grades.map((g) => (
              <li key={g.id} className="flex items-center justify-between py-2">
                <span>{g.name} <span className="text-xs text-muted">rang {g.rank}</span> {!g.active && <Badge>inactif</Badge>}</span>
                <Button size="sm" variant="secondary" onClick={() => setGrade(g)}>Modifier</Button>
              </li>))}
            </ul>
          </Card>
          {svc && <ServiceForm value={svc} onClose={() => setSvc(null)} onSaved={refs.reload} />}
          {grade && <GradeForm value={grade} services={services} onClose={() => setGrade(null)} onSaved={refs.reload} />}
        </div>
      )}</AsyncView>
    </>
  );
}

function ServiceForm({ value, onClose, onSaved }: { value: Partial<Service>; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState(value);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const valid = /^[a-z0-9_-]{2,40}$/.test(v.code ?? '') && (v.name ?? '').trim().length >= 2;
  return (
    <Modal open title={v.id ? 'Modifier le service' : 'Nouveau service'} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!valid} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          unwrap(await supabase.rpc('admin_upsert_service', { p_id: v.id ?? null, p_code: v.code, p_name: v.name?.trim(),
            p_description: v.description ?? null, p_active: v.active ?? true, p_sort: v.sort_order ?? 0 }));
          toast('success', 'Service enregistré'); await onSaved(); onClose();
        } catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}>Enregistrer</Button></>}>
      <TextField label="Code" required value={v.code ?? ''} onChange={(e) => setV({ ...v, code: e.target.value })} hint="minuscules, chiffres, - et _" />
      <TextField label="Nom" required value={v.name ?? ''} onChange={(e) => setV({ ...v, name: e.target.value })} />
      <TextField label="Ordre" type="number" value={v.sort_order ?? 0} onChange={(e) => setV({ ...v, sort_order: Number(e.target.value) })} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active ?? true} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Actif</label>
      {err && <Alert tone="danger">{err}</Alert>}
    </Modal>
  );
}

function GradeForm({ value, services, onClose, onSaved }: { value: Partial<Grade>; services: Service[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState(value);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal open title={v.id ? 'Modifier le grade' : 'Nouveau grade'} onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={(v.name ?? '').trim().length < 2} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          unwrap(await supabase.rpc('admin_upsert_grade', { p_id: v.id ?? null, p_name: v.name?.trim(), p_service: v.service_id || null,
            p_rank: v.rank ?? 0, p_active: v.active ?? true }));
          toast('success', 'Grade enregistré'); await onSaved(); onClose();
        } catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}>Enregistrer</Button></>}>
      <TextField label="Intitulé" required value={v.name ?? ''} onChange={(e) => setV({ ...v, name: e.target.value })} />
      <SelectField label="Service de rattachement" value={v.service_id ?? ''} onChange={(e) => setV({ ...v, service_id: e.target.value || null })}>
        <option value="">— Aucun —</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </SelectField>
      <TextField label="Rang hiérarchique" type="number" value={v.rank ?? 0} onChange={(e) => setV({ ...v, rank: Number(e.target.value) })} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active ?? true} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Actif</label>
      {err && <Alert tone="danger">{err}</Alert>}
    </Modal>
  );
}
