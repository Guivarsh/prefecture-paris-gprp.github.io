import { useState } from 'react';
import { Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { DataTable } from '@/components/ui/DataTable';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import type { SecurityIncident } from '@/types/db';

const KINDS: Record<string, string> = { objet_non_restitue: 'Objet non restitué', restitution_partielle: 'Restitution partielle', contestation: 'Contestation',
  perte: 'Perte', comportement: 'Comportement', autre: 'Autre' };

export function IncidentsPage() {
  const toast = useToast();
  const [create, setCreate] = useState(false);
  const [close, setClose] = useState<SecurityIncident | null>(null);
  const [v, setV] = useState({ kind: 'comportement', title: '', description: '' });
  const q = useQuery(async () => unwrap(await supabase.from('security_incidents').select('*').order('created_at', { ascending: false })) as SecurityIncident[], []);
  return (
    <>
      <PageHeader eyebrow="Sécurité" title="Incidents" actions={<Button onClick={() => setCreate(true)}><Plus /> Déclarer un incident</Button>} />
      <Card padded><AsyncView state={q}>{(rows) => (
        <DataTable rows={rows} rowKey={(i) => i.id} empty="Aucun incident" columns={[
          { key: 'r', header: 'Réf.', value: (i) => i.ref, render: (i) => <span className="font-mono text-xs">{i.ref}</span> },
          { key: 'd', header: 'Date', value: (i) => i.created_at, render: (i) => formatDateTime(i.created_at) },
          { key: 'k', header: 'Nature', value: (i) => KINDS[i.kind], render: (i) => KINDS[i.kind] },
          { key: 't', header: 'Intitulé', value: (i) => `${i.title} ${i.description}`, render: (i) => <span><strong>{i.title}</strong><br /><span className="text-xs text-muted">{i.description}</span></span> },
          { key: 's', header: 'Statut', value: (i) => i.status, render: (i) => <Badge tone={i.status === 'ouvert' ? 'warning' : 'neutral'}>{i.status === 'ouvert' ? 'Ouvert' : 'Clos'}</Badge> },
          { key: 'a', header: '', render: (i) => i.status === 'ouvert' ? <Button size="sm" variant="secondary" onClick={() => setClose(i)}>Clore</Button> : <span className="text-xs text-muted">{i.resolution}</span> },
        ]} />)}</AsyncView></Card>
      {create && <Modal open title="Déclarer un incident" onClose={() => setCreate(false)} footer={<>
        <Button variant="secondary" onClick={() => setCreate(false)}>Annuler</Button>
        <Button disabled={!v.title.trim() || !v.description.trim()} onClick={async () => {
          try { unwrap(await supabase.rpc('security_incident_create', { p_kind: v.kind, p_title: v.title, p_description: v.description, p_visit: null })); toast('success', 'Incident déclaré'); setCreate(false); await q.reload(); }
          catch (e) { toast('danger', errorMessage(e)); }
        }}>Déclarer</Button></>}>
        <SelectField label="Nature" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
        <TextField label="Intitulé" required value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} />
        <TextArea label="Description" required value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
      </Modal>}
      {close && <ConfirmDialog open title="Clore l’incident" reason="required" message={close.title} onClose={() => setClose(null)}
        onConfirm={async (r) => { unwrap(await supabase.rpc('security_incident_close', { p_id: close.id, p_resolution: r })); toast('success', 'Incident clos'); await q.reload(); }} />}
    </>
  );
}
