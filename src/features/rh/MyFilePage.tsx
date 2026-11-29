import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert } from '@/components/ui/Feedback';
import { formatDate } from '@/lib/format';
import type { Agent } from '@/types/db';
import { fullName, loadHrRefs } from './AgentsPage';

/** Espace personnel : l'agent consulte sa propre fiche (la RLS ne lui renvoie que la sienne). */
export function MyFilePage() {
  const q = useQuery(async () => {
    const [a, refs] = await Promise.all([supabase.from('agents').select('*').maybeSingle(), loadHrRefs()]);
    return { agent: unwrap(a) as Agent | null, ...refs };
  }, []);
  return (
    <>
      <PageHeader title="Ma fiche" subtitle="Informations administratives vous concernant" />
      <AsyncView state={q}>{({ agent, grades, services }) => !agent ? (
        <Alert tone="info">Aucune fiche agent n’est encore associée à votre compte Discord. Rapprochez-vous des Ressources humaines.</Alert>
      ) : (
        <Card title={`${fullName(agent)} — ${agent.matricule}`}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Grade</dt><dd>{grades.find((g) => g.id === agent.grade_id)?.name ?? '—'}</dd>
            <dt className="text-muted">Service</dt><dd>{services.find((s) => s.id === agent.service_id)?.name ?? '—'}</dd>
            <dt className="text-muted">Poste</dt><dd>{agent.position ?? '—'}</dd>
            <dt className="text-muted">Arrivée</dt><dd>{formatDate(agent.arrival_date)}</dd>
            <dt className="text-muted">Prise de fonctions</dt><dd>{formatDate(agent.start_date)}</dd>
            <dt className="text-muted">Date de naissance</dt><dd>{formatDate(agent.birth_date)}</dd>
            <dt className="text-muted">Téléphone</dt><dd>{agent.phone ?? '—'}</dd>
            <dt className="text-muted">E-mail</dt><dd>{agent.email ?? '—'}</dd>
            <dt className="text-muted">Adresse</dt><dd>{agent.address ?? '—'}</dd>
          </dl>
          <p className="mt-4 text-xs text-muted">Une information est inexacte ? Les modifications sont effectuées par les Ressources humaines.</p>
        </Card>
      )}</AsyncView>
    </>
  );
}
