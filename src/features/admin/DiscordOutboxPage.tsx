import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { DataTable } from '@/components/ui/DataTable';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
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
  const q = useQuery(async () => {
    let r = supabase.from('discord_outbox').select('*').order('created_at', { ascending: false }).limit(500);
    if (status) r = r.eq('status', status);
    return unwrap(await r) as OutboxRow[];
  }, [status]);
  return (
    <>
      <PageHeader title="File d’envoi Discord" subtitle="Notifications aux dirigeants : tentatives, erreurs et relances. Le dirigeant est résolu au moment de l’envoi." />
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
    </>
  );
}
