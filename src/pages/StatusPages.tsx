import { Navigate } from 'react-router-dom';
import { Clock3, LogOut, RefreshCw, ShieldOff } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Feedback';
import { FullPageSpinner } from '@/components/ui/Spinner';
import { Avatar } from '@/components/ui/Avatar';
import { Brand } from '@/components/layout/AppShell';

function Shell({ title, icon, tone, children }: { title: string; icon: React.ReactNode; tone: 'info' | 'danger'; children: React.ReactNode }) {
  const { signOut, profile, refresh } = useAuth();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 bg-canvas p-4">
      <Brand />
      <div className="w-full max-w-lg rounded-xl border border-border bg-surface p-8 shadow-card">
        <span className={`mb-4 flex h-12 w-12 items-center justify-center rounded-full ${tone === 'danger' ? 'bg-danger/10 text-danger' : 'bg-primary-soft text-primary'} [&_svg]:h-6 [&_svg]:w-6`}>{icon}</span>
        <h1 className="text-xl font-semibold">{title}</h1>
        <div className="mt-4 space-y-3">{children}</div>
        <div className="mt-6 flex items-center gap-3 rounded-lg bg-surface-2 p-3">
          <Avatar name={profile?.discord_username} fallbackUrl={profile?.avatar_url} size="md" />
          <div className="min-w-0 text-sm leading-tight">
            <p className="truncate font-medium">{profile?.discord_username ?? 'Compte Discord'}</p>
            <p className="truncate font-mono text-xs text-muted">{profile?.discord_id ?? 'identifiant non transmis par Discord'}</p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => void refresh()}><RefreshCw /> Actualiser</Button>
          <Button variant="ghost" onClick={() => void signOut()}><LogOut /> Se déconnecter</Button>
        </div>
      </div>
    </div>
  );
}

export function PendingPage() {
  const { loading, session, profile, companies } = useAuth();
  if (loading) return <FullPageSpinner />;
  if (!session) return <Navigate to="/connexion" replace />;
  if (profile && (profile.status !== 'pending' || companies.length > 0)) return <Navigate to="/" replace />;
  return (
    <Shell title="Demande d’accès en attente" icon={<Clock3 />} tone="info">
      <p className="text-sm text-muted">
        Votre compte a bien été enregistré. Un membre de la Direction ou un administrateur habilité doit l’approuver et vous
        attribuer un grade, un service et des permissions. Cette page se met à jour automatiquement dès l’approbation.
      </p>
      {!profile?.discord_id && (
        <Alert tone="warning">Discord n’a pas transmis votre identifiant : votre compte ne pourra pas être approuvé.
          Reconnectez-vous en autorisant le partage de l’identité.</Alert>)}
    </Shell>
  );
}

const LABELS: Record<string, { title: string; text: string }> = {
  suspended: { title: 'Compte suspendu', text: 'Votre accès a été suspendu par l’administration. Rapprochez-vous de la Direction.' },
  refused: { title: 'Demande refusée', text: 'Votre demande d’accès a été refusée.' },
  revoked: { title: 'Accès révoqué', text: 'Votre accès a été révoqué. Les données vous concernant sont conservées.' },
};

export function BlockedPage() {
  const { loading, session, profile } = useAuth();
  if (loading) return <FullPageSpinner />;
  if (!session) return <Navigate to="/connexion" replace />;
  const info = profile ? LABELS[profile.status] : undefined;
  if (!info) return <Navigate to="/" replace />;
  return <Shell title={info.title} icon={<ShieldOff />} tone="danger"><p className="text-sm text-muted">{info.text}</p></Shell>;
}
