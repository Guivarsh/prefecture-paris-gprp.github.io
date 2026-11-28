import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import type { Grade, Service } from '@/types/db';

export function useReferentials() {
  return useQuery(async () => {
    const [g, s] = await Promise.all([
      supabase.from('grades').select('*').order('rank', { ascending: false }),
      supabase.from('services').select('*').order('sort_order'),
    ]);
    return { grades: unwrap(g) as Grade[], services: unwrap(s) as Service[] };
  }, []);
}
