import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { DataTable } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField, TextField } from '@/components/ui/Field';
import { Trash2 } from 'lucide-react';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';

interface OutboxRow { id: string; event_type: string; message: string; status: string; attempts: number; max_attempts: number;
  next_attempt_at: string; last_error: string | null; recipient_discord_id: string | null; created_at: string; sent_at: string | null }
const TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = { sent: 'success', pending: 'info', sending: 'info', failed: 'warning', dead: 'danger' };
const LABEL: Record<string, string> = { sent: 'Envoyé', pending: 'En attente', sending: 'Envoi', failed: 'Échec (retentative)', dead: 'Abandonné' };

export function DiscordOutboxPage() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [purge, setPurge] = useState(false);
  const q = useQuery(async () => {
    let r = supabase.from('discord_outbox').select('*').order('created_at', { ascending: false }).limit(500);
    if (status) r = r.eq('status', status);
    return unwrap(await r) as OutboxRow[];
  }, [status]);
  return (
    <>
      <PageHeader title="File d’envoi Discord" subtitle="Notifications aux dirigeants : tentatives, erreurs et relances. Le dirigeant est résolu au moment de l’envoi."
        actions={<Button variant="danger" onClick={() => setPurge(true)}><Trash2 /> Vider la file</Button>} />
      <Card>
        <AsyncView state={q}>{(rows) => (
          <DataTable rows={rows} rowKey={(r) => r.id} empty="File vide"
            toolbar={<select aria-label="Statut" className="field-input w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Tous</option>{Object.entries(LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
            columns={[
              { key: 'c', header: 'Créé', value: (r) => r.created_at, render: (r) => formatDateTime(r.created_at) },
              { key: 'e', header: 'Événement', value: (r) => r.event_type, render: (r) => <code className="text-xs">{r.event_type}</code> },
              { key: 'm', header: 'Message', value: (r) => r.message, render: (r) => <span className="text-xs">{r.message}</span> },
              { key: 's', header: 'Statut', value: (r) => r.status, render: (r) => <Badge tone={TONE[r.status]}>{LABEL[r.status] ?? r.status}</Badge> },
              { key: 'a', header: 'Tentatives', value: (r) => r.attempts, render: (r) => `${r.attempts}/${r.max_attempts}` },
              { key: 'err', header: 'Dernière erreur', value: (r) => r.last_error, render: (r) => <span className="text-xs text-danger">{r.last_error ?? ''}</span> },
              { key: 'x', header: '', render: (r) => (r.status === 'dead' || r.status === 'failed') && <Button size="sm" variant="secondary" onClick={async () => {
                try { unwrap(await supabase.rpc('discord_outbox_retry', { p_id: r.id })); toast('success', 'Relance programmée'); await q.reload(); } catch (e) { toast('danger', errorMessage(e)); }
              }}>Relancer</Button> },
            ]} />
        )}</AsyncView>
      </Card>
      {purge && <PurgeModal types={[...new Set((q.data ?? []).filter((r) => r.status !== 'sent').map((r) => r.event_type))].sort()}
        waiting={(q.data ?? []).filter((r) => r.status !== 'sent').length} onClose={() => setPurge(false)} onDone={async (n) => { toast('success', `${n} message(s) supprimé(s) de la file`); setPurge(false); await q.reload(); }} />}
    </>
  );
}

function PurgeModal({ types, waiting, onClose, onDone }: { types: string[]; waiting: number; onClose: () => void; onDone: (n: number) => Promise<void> }) {
  const [type, setType] = useState('');
  const [dead, setDead] = useState(true);
  const [reason, setReason] = useState('Remise à zéro pour les tests');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal open title="Vider la file d’envoi Discord" onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button variant="danger" loading={busy} disabled={reason.trim().length < 2} onClick={async () => {
        setBusy(true); setErr(null);
        try { await onDone(unwrap(await supabase.rpc('discord_outbox_purge', { p_event_type: type || null, p_include_dead: dead, p_reason: reason.trim() })) as number); }
        catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}><Trash2 /> Supprimer</Button></>}>
      <p className="text-sm">Les messages <strong>non envoyés</strong> sont supprimés définitivement et ne partiront jamais ({waiting} affiché(s) actuellement). Les messages déjà envoyés restent dans l’historique. L’opération est tracée dans le journal.</p>
      <SelectField label="Événements" value={type} onChange={(e) => setType(e.target.value)}>
        <option value="">Tous les événements</option>{types.map((t) => <option key={t} value={t}>{t}</option>)}</SelectField>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={dead} onChange={(e) => setDead(e.target.checked)} /> Inclure les messages abandonnés</label>
      <TextField label="Motif" required value={reason} onChange={(e) => setReason(e.target.value)} />
      {err && <p className="text-sm text-danger">{err}</p>}
    </Modal>
  );
}
