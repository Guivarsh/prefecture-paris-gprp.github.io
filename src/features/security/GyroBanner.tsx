import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Siren } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/auth/AuthProvider';

export interface ActiveAlert { visit_id: string; visitor_id: string; ref: string; name: string; arrived_at: string }

const time = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', 'h');

/** Mode « gyrophare » : tant qu'une personne signalée (alerte rouge confirmée) est dans les
 *  locaux, un bandeau rouge et bleu clignote en haut de tout le site et les bords de l'écran
 *  s'illuminent. Réservé aux agents de la Sécurité. */
export function GyroBanner() {
  const { can } = useAuth();
  const allowed = can({ any: ['security.visitors', 'security.watchlist'] });
  const [alerts, setAlerts] = useState<ActiveAlert[]>([]);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('security_active_alerts');
    if (!error) setAlerts((data ?? []) as ActiveAlert[]);
  }, []);
  useEffect(() => {
    if (!allowed) { setAlerts([]); return; }
    void load();
    const t = setInterval(() => void load(), 20_000);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); };
  }, [allowed, load]);

  return <GyroView alerts={alerts} />;
}

export function GyroView({ alerts }: { alerts: ActiveAlert[] }) {
  const key = alerts.map((a) => a.visit_id).sort().join(',');
  const [reduced, setReduced] = useState<string | null>(() => { try { return sessionStorage.getItem('gyro-reduced'); } catch { return null; } });
  if (!alerts.length) return null;
  const small = reduced === key;
  const setSmall = (v: boolean) => { setReduced(v ? key : null); try { if (v) sessionStorage.setItem('gyro-reduced', key); else sessionStorage.removeItem('gyro-reduced'); } catch { /* stockage indisponible */ } };
  const first = alerts[0]!;

  return (
    <>
      <style>{GYRO_CSS}</style>
      {!small && <div className="gyro-edge" aria-hidden />}
      {small ? (
        <button type="button" onClick={() => setSmall(false)} className="gyro-pill fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-white shadow-pop"
          aria-label="Afficher l’alerte rouge en cours">
          <Siren className="h-4 w-4" /> Alerte rouge{alerts.length > 1 ? ` (${alerts.length})` : ''}
        </button>
      ) : (
        <div role="alert" aria-live="assertive" className="gyro-bar sticky top-16 z-[9] overflow-hidden text-white">
          <span className="gyro-beam gyro-beam-l" aria-hidden /><span className="gyro-beam gyro-beam-r" aria-hidden />
          <div className="relative mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6 lg:px-8">
            <span className="gyro-light" aria-hidden><Siren className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-base font-extrabold uppercase tracking-[.2em]">Alerte rouge</p>
              <p className="text-sm font-semibold">Personne signalée présente dans les locaux</p>
              <p className="text-sm opacity-95">
                {alerts.length === 1 ? <>{first.name} · {first.ref} · arrivé(e) à {time(first.arrived_at)}</>
                  : <>{alerts.length} personnes : {alerts.map((a) => a.name).join(', ')}</>}
              </p>
            </div>
            <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
              <Link to={alerts.length === 1 ? `/securite/visiteurs/${first.visitor_id}` : '/securite/registre'}
                className="flex-1 rounded-lg bg-white px-3 py-1.5 text-center text-sm font-bold text-red-700 hover:bg-white/90 sm:flex-none">{alerts.length === 1 ? 'Voir la fiche' : 'Voir le registre'}</Link>
              <button type="button" onClick={() => setSmall(true)} className="rounded-lg border border-white/60 px-3 py-1.5 text-sm font-semibold hover:bg-white/10">Réduire</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const GYRO_CSS = `
.gyro-bar{background:linear-gradient(90deg,#b3001b,#d6001c 30%,#0b2fd6 70%,#001a9e);background-size:300% 100%;
  animation:gyro-slide 1.6s linear infinite;box-shadow:0 6px 24px rgba(200,0,30,.35)}
.gyro-beam{position:absolute;top:-60%;width:45%;height:220%;filter:blur(18px);opacity:.55;pointer-events:none}
.gyro-beam-l{left:-10%;background:radial-gradient(closest-side,rgba(255,60,60,.9),transparent);animation:gyro-blink 1s steps(1) infinite}
.gyro-beam-r{right:-10%;background:radial-gradient(closest-side,rgba(80,120,255,.9),transparent);animation:gyro-blink 1s steps(1) -.5s infinite}
.gyro-light{display:grid;place-items:center;width:36px;height:36px;border-radius:999px;background:rgba(255,255,255,.18);
  animation:gyro-spin 1s ease-in-out infinite}
.gyro-edge{position:fixed;inset:0;z-index:60;pointer-events:none;animation:gyro-edge 1s steps(1) infinite}
.gyro-pill{background:linear-gradient(90deg,#d6001c,#0b2fd6);background-size:200% 100%;animation:gyro-slide 1.2s linear infinite}
@keyframes gyro-slide{from{background-position:0 0}to{background-position:-300% 0}}
@keyframes gyro-blink{0%{opacity:.7}50%{opacity:.15}}
@keyframes gyro-spin{0%,100%{transform:rotate(-12deg);box-shadow:0 0 0 0 rgba(255,80,80,.7)}50%{transform:rotate(12deg);box-shadow:0 0 0 10px rgba(80,120,255,0)}}
@keyframes gyro-edge{0%{box-shadow:inset 0 0 40px 6px rgba(220,0,30,.45)}50%{box-shadow:inset 0 0 40px 6px rgba(20,60,255,.45)}}
@media (prefers-reduced-motion:reduce){.gyro-bar,.gyro-pill,.gyro-beam,.gyro-light,.gyro-edge{animation:none!important}
  .gyro-edge{box-shadow:inset 0 0 30px 4px rgba(220,0,30,.35)}}
`;
