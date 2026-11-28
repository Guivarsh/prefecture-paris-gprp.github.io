import { Navigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Feedback';
import { FullPageSpinner } from '@/components/ui/Spinner';

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  const { signOut, profile, refresh } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-lg space-y-4 rounded-lg border border-border bg-surface p-8">
        <h1 className="text-xl font-bold">{title}</h1>
        {children}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted">Compte Discord</dt><dd>{profile?.discord_username ?? '—'}</dd>
          <dt className="text-muted">Identifiant</dt><dd className="font-mono">{profile?.discord_id ?? 'non transmis par Discord'}</dd>
        </dl>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => void refresh()}>Actualiser</Button>
          <Button variant="ghost" onClick={() => void signOut()}>Se déconnecter</Button>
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
    <Shell title="Demande d’accès en attente">
      <Alert tone="info">
        Votre compte a bien été enregistré. Un membre de la Direction ou un administrateur habilité doit l’approuver
        et vous attribuer un grade, un service et des permissions. Cette page se met à jour automatiquement.
      </Alert>
      {!profile?.discord_id && (
        <Alert tone="warning">Discord n’a pas transmis votre identifiant : votre compte ne pourra pas être approuvé.
          Reconnectez-vous en autorisant le partage de l’identité.</Alert>
      )}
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
  return <Shell title={info.title}><Alert tone="danger">{info.text}</Alert></Shell>;
}
