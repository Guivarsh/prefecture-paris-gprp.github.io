import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, supabaseConfigured } from '@/lib/supabase';
import type { MyCompany, Profile } from '@/types/db';
import { satisfies, type PermissionCheck } from './permissions';

interface AuthState {
  loading: boolean;
  session: Session | null;
  profile: Profile | null;
  permissions: ReadonlySet<string>;
  companies: MyCompany[];
  error: string | null;
  can: (check: PermissionCheck) => boolean;
  refresh: () => Promise<void>;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [permissions, setPermissions] = useState<ReadonlySet<string>>(new Set());
  const [companies, setCompanies] = useState<MyCompany[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfile(null); setPermissions(new Set()); setCompanies([]); setLoading(false);
      return;
    }
    const [p, perms, comps] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle(),
      supabase.rpc('my_permissions'),
      supabase.rpc('my_companies'),
    ]);
    if (p.error) setError(p.error.message);
    else setError(null);
    setProfile((p.data as Profile | null) ?? null);
    setPermissions(new Set(((perms.data as string[] | null) ?? []).map(String)));
    setCompanies((comps.data as MyCompany[] | null) ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!supabaseConfigured) { setLoading(false); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); void load(data.session); });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      // Différé : éviter un appel Supabase à l'intérieur du callback d'auth.
      setTimeout(() => void load(s), 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [load]);

  // Changement de statut ou de droits en temps réel (approbation, suspension).
  // Rafraîchissement de secours toutes les 2 minutes si le temps réel échoue.
  useEffect(() => {
    if (!session) return;
    const ch = supabase
      .channel(`profile-${session.user.id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${session.user.id}` },
        () => void load(session))
      .subscribe();
    const timer = window.setInterval(() => void load(session), 120_000);
    return () => { void supabase.removeChannel(ch); window.clearInterval(timer); };
  }, [session, load]);

  const value = useMemo<AuthState>(() => ({
    loading, session, profile, permissions, companies, error,
    can: (check) => profile?.status === 'approved' && satisfies(permissions, check),
    refresh: () => load(session),
    signIn: async () => {
      const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}`;
      const { error: e } = await supabase.auth.signInWithOAuth({ provider: 'discord', options: { redirectTo, scopes: 'identify' } });
      if (e) setError(e.message);
    },
    signOut: async () => { await supabase.auth.signOut(); },
  }), [loading, session, profile, permissions, companies, error, load]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth doit être utilisé dans <AuthProvider>');
  return ctx;
}
