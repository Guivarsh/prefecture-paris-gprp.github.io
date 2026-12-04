import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { MyDispositif } from '@/features/crise/api';

/** Dispositifs ORSEC / NOVI actifs qui engagent un service de l'utilisateur
 *  (onglet ajouté au menu). Rechargé à chaque nouvelle notification et en
 *  direct quand un dispositif change d'état. */
export function useMyCrises(enabled: boolean, unread: number): MyDispositif[] {
  const [list, setList] = useState<MyDispositif[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) { setList([]); return; }
    let alive = true;
    void supabase.rpc('crise_my_dispositifs').then(({ data, error }) => {
      if (alive && !error) setList(((data ?? []) as MyDispositif[]).filter((d) => d.status === 'actif'));
    });
    return () => { alive = false; };
  }, [enabled, unread, tick]);
  useEffect(() => {
    if (!enabled) return;
    const ch = supabase.channel(`my-crises-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'crise_dispositifs' }, () => setTick((t) => t + 1)).subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [enabled]);
  return list;
}

/** Nombre de dispositifs actifs (Préfecture : pastille du menu). */
export function useActiveCrisisCount(enabled: boolean, unread: number): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) { setN(0); return; }
    let alive = true;
    void supabase.from('crise_dispositifs').select('id', { count: 'exact', head: true }).eq('status', 'actif').then(({ count, error }) => {
      if (alive && !error) setN(count ?? 0);
    });
    return () => { alive = false; };
  }, [enabled, unread]);
  return n;
}
