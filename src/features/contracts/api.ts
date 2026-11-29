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


/** Valeurs pré-remplies par le serveur : identité, poste, taux (contrat ou grade),
 *  horaires et valeurs par défaut du modèle. */
export async function contractPrefill(agentId: string): Promise<Record<string, string | number | null>> {
  const data = unwrap(await supabase.rpc('contract_prefill', { p_agent: agentId, p_file_template: null })) as Record<string, string | number | null>;
  delete data._tauxSource;
  return data;
}
