import { Link, useNavigate } from 'react-router-dom';
import { Settings2, Trash2 } from 'lucide-react';
import { CATEGORIES } from './NotificationPreferencesPage';
import { useNotifications } from './useNotifications';
import { PageHeader, Card } from '@/components/ui/Card';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Spinner } from '@/components/ui/Spinner';
import { ConfirmDialog } from '@/components/ui/Modal';
import { formatDateTime } from '@/lib/format';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { useState } from 'react';

const PRIORITY: Record<string, { label: string; tone: 'neutral' | 'info' | 'warning' | 'danger' }> = {
  low: { label: 'Faible', tone: 'neutral' }, normal: { label: 'Normale', tone: 'info' },
  high: { label: 'Haute', tone: 'warning' }, urgent: { label: 'Urgente', tone: 'danger' },
};

export function NotificationsPage() {
  const { items, unread, loading, error, mark, clear } = useNotifications(200);
  const [confirm, setConfirm] = useState<'read' | 'all' | null>(null);
  const toast = useToast();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [category, setCategory] = useState('');
  const categories = [...new Set(items.map((n) => n.category))].sort();
  const shown = items.filter((n) => (filter === 'all' || !n.read_at) && (!category || n.category === category));
  const run = (p: Promise<void>) => p.catch((e) => toast('danger', errorMessage(e)));

  return (
    <>
      <PageHeader title="Notifications" subtitle={`${unread} non lue${unread > 1 ? 's' : ''}`}
        actions={<>
          <Button variant="secondary" onClick={() => navigate('/notifications/reglages')}><Settings2 /> Réglages et téléphone</Button>
          <Button variant="secondary" disabled={unread === 0} onClick={() => run(mark(null, true))}>Tout marquer comme lu</Button>
          <Button variant="secondary" disabled={items.length === unread} onClick={() => setConfirm('read')}><Trash2 /> Effacer les lues</Button>
          <Button variant="ghost" disabled={items.length === 0} onClick={() => setConfirm('all')}><Trash2 /> Tout effacer</Button></>} />
      <ConfirmDialog open={!!confirm} tone="danger" confirmLabel="Effacer"
        title={confirm === 'all' ? 'Effacer toutes les notifications' : 'Effacer les notifications lues'}
        message={confirm === 'all' ? 'Toutes vos notifications, lues ou non, seront supprimées définitivement.' : 'Les notifications déjà lues seront supprimées définitivement.'}
        onClose={() => setConfirm(null)} onConfirm={async () => { await clear(confirm === 'read'); toast('success', 'Notifications effacées'); setConfirm(null); }} />
      <Card>
        <div className="mb-4 flex flex-wrap gap-2">
          <select className="field-input w-auto" aria-label="Filtre lecture" value={filter} onChange={(e) => setFilter(e.target.value as 'all' | 'unread')}>
            <option value="all">Toutes</option><option value="unread">Non lues</option>
          </select>
          <select className="field-input w-auto" aria-label="Catégorie" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Toutes catégories</option>
            {categories.map((c) => <option key={c} value={c}>{CATEGORIES.find((x) => x.code === c)?.label ?? c}</option>)}
          </select>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        {loading ? <Spinner /> : shown.length === 0 ? <EmptyState title="Aucune notification" /> : (
          <ul className="divide-y divide-border">
            {shown.map((n) => (
              <li key={n.id} className={`flex flex-wrap items-start gap-3 py-3 ${n.read_at ? 'opacity-70' : ''}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {!n.read_at && <span className="h-2 w-2 rounded-full bg-primary" aria-label="Non lue" />}
                    <span className="font-medium">{n.title}</span>
                    <Badge>{CATEGORIES.find((c) => c.code === n.category)?.label ?? (n.category === 'test' ? 'Test' : n.category)}</Badge>
                    <Badge tone={PRIORITY[n.priority]?.tone}>{PRIORITY[n.priority]?.label}</Badge>
                  </div>
                  {n.body && <p className="mt-1 text-sm text-muted">{n.body}</p>}
                  <p className="mt-1 text-xs text-muted">{formatDateTime(n.created_at)}</p>
                </div>
                <div className="flex gap-2">
                  {n.link && <Link className="text-sm text-primary underline" to={n.link} onClick={() => !n.read_at && run(mark([n.id], true))}>Ouvrir</Link>}
                  <Button size="sm" variant="secondary" onClick={() => run(mark([n.id], !n.read_at))}>
                    {n.read_at ? 'Marquer non lue' : 'Marquer lue'}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
