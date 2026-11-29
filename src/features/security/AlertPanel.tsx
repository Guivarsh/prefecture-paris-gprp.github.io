import { CalendarCheck2, ShieldAlert, TriangleAlert } from 'lucide-react';
import { formatDateTime } from '@/lib/format';
import type { LookupResult } from '@/types/db';

/** Résultat du contrôle d'entrée. L'alerte rouge et le rendez-vous s'affichent
 *  SIMULTANÉMENT : un rendez-vous ne masque jamais un signalement (§23). */
export function AlertPanel({ r }: { r: LookupResult }) {
  const confirmed = r.watchlist.filter((w) => w.match === 'confirmee');
  const doubtful = r.watchlist.filter((w) => w.match === 'a_verifier');
  const appt = r.appointments[0];
  return (
    <div className="space-y-3" aria-live="assertive">
      {confirmed.length > 0 && (
        <div role="alert" className="rounded-xl border-2 border-red-700 bg-red-600 p-4 text-white shadow-pop ring-4 ring-red-600/30">
          <p className="flex items-center gap-2 text-lg font-extrabold tracking-wide"><ShieldAlert className="h-6 w-6" /> ALERTE ROUGE — PERSONNE SIGNALÉE</p>
          {confirmed.map((w) => (
            <div key={w.entry_id} className="mt-2 rounded-lg bg-white/10 p-3 text-sm">
              <p className="font-semibold">{w.name}{w.birth_date && ` · né(e) le ${w.birth_date}`} — {w.level_label} ({w.ref})</p>
              <p>Motif : {w.reason}</p>
              {w.instructions && <p className="font-semibold">Consigne : {w.instructions}</p>}
              <p className="text-xs opacity-80">Correspondance : {w.criteria.join(', ')}</p>
            </div>))}
          <p className="mt-2 text-xs opacity-90">Ne pas communiquer ces informations au visiteur. La suite à donner relève des personnes habilitées.</p>
        </div>)}
      {doubtful.length > 0 && confirmed.length === 0 && (
        <div role="alert" className="rounded-xl border-2 border-warning bg-warning/10 p-4">
          <p className="flex items-center gap-2 font-bold text-warning"><TriangleAlert className="h-5 w-5" /> Correspondance à vérifier</p>
          <p className="mt-1 text-sm">Un signalement présente une ressemblance ({doubtful.map((w) => `${w.ref} : ${w.criteria.join(', ')}`).join(' ; ')}).
            Ce n’est pas une identification : vérifiez l’identité (date de naissance, pièce) avant toute conclusion.</p>
        </div>)}
      {appt && (
        <div className={`rounded-xl border-2 p-4 ${appt.match === 'confirmee' ? 'border-success bg-success/10' : 'border-warning bg-warning/10'}`}>
          <p className="flex items-center gap-2 font-bold"><CalendarCheck2 className="h-5 w-5" /> RENDEZ-VOUS PRÉVU : OUI{appt.match === 'a_verifier' && ' (correspondance à vérifier)'}</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Heure</dt><dd className="font-semibold">{formatDateTime(appt.expected_at)}</dd>
            <dt className="text-muted">Agent</dt><dd>{appt.host_name ?? '—'}</dd>
            <dt className="text-muted">Service</dt><dd>{appt.service_name ?? '—'}</dd>
            <dt className="text-muted">Motif autorisé</dt><dd>{appt.authorized_reason}</dd>
          </dl>
          {r.appointments.length > 1 && <p className="mt-2 text-xs text-warning">{r.appointments.length} rendez-vous possibles : vérifiez lequel correspond.</p>}
        </div>)}
      {!appt && <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm"><strong>Rendez-vous prévu : non</strong> — visiteur spontané.</p>}
      {!r.watchlist_checked && <p className="text-xs text-muted">Le contrôle des signalements est effectué côté serveur ; les agents habilités sont alertés automatiquement.</p>}
    </div>
  );
}
