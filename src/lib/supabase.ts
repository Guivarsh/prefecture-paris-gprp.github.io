import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** Vrai si les variables publiques Supabase sont configurées. */
export const supabaseConfigured = Boolean(url && anonKey);

// La clé « anon » est publique par conception : la sécurité repose sur la RLS
// et les fonctions serveur. Aucune clé privilégiée n'est présente côté client.
export const supabase: SupabaseClient = createClient(url ?? 'http://invalid.local', anonKey ?? 'invalid', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
});
