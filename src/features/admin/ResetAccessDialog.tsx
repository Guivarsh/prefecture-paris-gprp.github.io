import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';

/** Retrait des effectifs sans révocation : le compte repart à zéro et doit refaire une demande d'accès. */
export function ResetAccessDialog({ userId, name, onClose, onDone }: { userId: string; name: string; onClose: () => void; onDone: () => void | Promise<void> }) {
  const toast = useToast();
  return (
    <ConfirmDialog open title="Retirer des effectifs" tone="danger" reason="required" confirmLabel="Retirer des effectifs"
      message={<>
        <strong>{name}</strong> perd tout accès, comme s’il n’en avait jamais eu : grade, service, permissions et demande d’accès sont effacés.
        Le compte n’est <strong>pas révoqué</strong> : à sa prochaine connexion, la personne devra refaire une demande d’accès.
        <span className="mt-2 block text-xs text-muted">La fiche RH est retirée des effectifs (supprimée si elle n’a aucun historique, sinon conservée hors des listes) et rétablie si la nouvelle demande est approuvée.</span>
      </>}
      onClose={onClose}
      onConfirm={async (reason) => {
        const r = unwrap(await supabase.rpc('admin_reset_access', { p_user: userId, p_reason: reason })) as string;
        toast('success', r === 'aucune' ? 'Accès remis à zéro : nouvelle demande requise' : 'Retiré des effectifs : nouvelle demande d’accès requise');
        await onDone();
      }} />
  );
}
