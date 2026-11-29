/** Validation de la fiche agent (miroir des contraintes SQL ; le serveur reste l'autorité). */
export interface AgentFormValues {
  last_name: string; first_name: string; birth_date: string; phone: string; address: string; email: string;
  discord_id: string; grade_id: string; service_id: string; position: string; superior_id: string;
  arrival_date: string; start_date: string; notes: string;
}

export const emptyAgent: AgentFormValues = {
  last_name: '', first_name: '', birth_date: '', phone: '', address: '', email: '', discord_id: '', grade_id: '',
  service_id: '', position: '', superior_id: '', arrival_date: '', start_date: '', notes: '',
};

export function validateAgent(v: AgentFormValues, today = new Date()): Partial<Record<keyof AgentFormValues, string>> {
  const e: Partial<Record<keyof AgentFormValues, string>> = {};
  if (!v.last_name.trim()) e.last_name = 'Nom obligatoire';
  if (!v.first_name.trim()) e.first_name = 'Prénom obligatoire';
  if (!/^[0-9]{5,25}$/.test(v.discord_id.trim())) e.discord_id = 'Identifiant numérique Discord attendu (pas le pseudonyme)';
  if (v.birth_date) {
    const d = new Date(v.birth_date);
    if (Number.isNaN(d.getTime()) || d.getFullYear() < 1900 || d > today) e.birth_date = 'Date de naissance invalide';
  }
  if (v.phone && !/^\+?[0-9 .-]{6,20}$/.test(v.phone.trim())) e.phone = 'Numéro invalide (chiffres, espaces, points ou tirets)';
  if (v.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.email.trim())) e.email = 'Adresse e-mail invalide';
  if (v.address.length > 300) e.address = '300 caractères maximum';
  return e;
}
