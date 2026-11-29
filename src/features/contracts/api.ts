import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import type { Agent, Contract, ContractSignatureRow, ContractStatus, ContractVersion } from '@/types/db';

export const CONTRACT_STATUS: Record<ContractStatus, { label: string; tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger' }> = {
  brouillon: { label: 'Brouillon', tone: 'neutral' },
  a_signer: { label: 'À signer', tone: 'warning' },
  signe_agent: { label: 'Contre-signature attendue', tone: 'info' },
  signe: { label: 'Signé', tone: 'success' },
  annule: { label: 'Annulé', tone: 'danger' },
};
export const KIND_LABEL: Record<Contract['kind'], string> = { contrat: 'Contrat', avenant: 'Avenant', renouvellement: 'Renouvellement' };

export async function loadContract(id: string) {
  const [c, v, s] = await Promise.all([
    supabase.from('contracts').select('*').eq('id', id).maybeSingle(),
    supabase.from('contract_versions').select('*').eq('contract_id', id).order('version', { ascending: false }),
    supabase.from('contract_signatures').select('*').eq('contract_id', id).order('signed_at'),
  ]);
  const contract = unwrap(c) as Contract | null;
  let agent: Agent | null = null;
  if (contract) agent = unwrap(await supabase.from('agents').select('*').eq('id', contract.agent_id).maybeSingle()) as Agent | null;
  return { contract, versions: unwrap(v) as ContractVersion[], signatures: unwrap(s) as ContractSignatureRow[], agent };
}
export type ContractBundle = Awaited<ReturnType<typeof loadContract>>;

/** Données pré-remplies depuis la fiche agent. */
export function prefillFromAgent(a: Agent, grade?: string | null, service?: string | null, superior?: string | null): Record<string, string | number | null> {
  return {
    nom: `${a.first_name} ${a.last_name.toUpperCase()}`, discordId: a.discord_id, naissance: a.birth_date, adresse: a.address,
    email: a.email, telephone: a.phone, poste: a.position ?? grade ?? '', service: service ?? '', superieur: superior ?? '',
    priseFonctions: a.start_date ?? a.arrival_date, type: 'CDI',
  };
}
