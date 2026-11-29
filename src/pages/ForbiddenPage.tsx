import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/Feedback';

export function ForbiddenPage() {
  return (
    <div className="space-y-3">
      <Alert tone="danger" title="Accès refusé">Vous ne disposez pas des permissions nécessaires pour consulter cette page.</Alert>
      <Link to="/" className="text-sm text-primary underline">Retour au tableau de bord</Link>
    </div>
  );
}
export function NotFoundPage() {
  return (
    <div className="space-y-3">
      <Alert tone="warning" title="Page introuvable">Cette adresse ne correspond à aucune page.</Alert>
      <Link to="/" className="text-sm text-primary underline">Retour au tableau de bord</Link>
    </div>
  );
}
