import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { supabaseConfigured } from '@/lib/supabase';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/Feedback';

export function LoginPage() {
  const { session, signIn, error, loading } = useAuth();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/';
  if (session) return <Navigate to={from} replace />;
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md space-y-5 rounded-lg border border-border bg-surface p-8">
        <div className="space-y-1 text-center">
          <div className="mx-auto mb-3 h-10 w-10 rounded bg-primary" aria-hidden />
          <h1 className="text-xl font-bold">Préfecture de Police de Paris</h1>
          <p className="text-sm text-muted">Espace de gestion — serveur de jeu de rôle</p>
        </div>
        {!supabaseConfigured && (
          <Alert tone="danger" title="Configuration manquante">
            Les variables VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY ne sont pas définies. Voir docs/DEPLOIEMENT.md.
          </Alert>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" onClick={() => void signIn()} disabled={!supabaseConfigured} loading={loading && supabaseConfigured}>
          Se connecter avec Discord
        </Button>
        <p className="text-xs text-muted">
          La connexion crée une demande d’accès. L’accès à l’application n’est ouvert qu’après approbation par la Direction
          ou un administrateur habilité.
        </p>
      </div>
    </div>
  );
}
