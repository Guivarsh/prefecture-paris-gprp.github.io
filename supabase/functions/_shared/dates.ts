// Format des dates affichées partout (site, documents, bulletins) : jj/mm/aaaa.

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' });
const DAY_UTC = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const TIME = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

/** « 2026-11-30 » ou un instant → « 30/11/2026 » (heure de Paris pour un instant). */
export function frDate(v: string | Date): string {
  if (typeof v === 'string' && ISO_DAY.test(v)) return DAY_UTC.format(new Date(`${v}T12:00:00Z`));
  return DAY.format(typeof v === 'string' ? new Date(v) : v);
}

/** Instant → « 30/11/2026 à 14:05 » (heure de Paris). */
export function frDateTime(v: string | Date): string {
  const d = typeof v === 'string' ? new Date(v) : v;
  return `${DAY.format(d)} à ${TIME.format(d)}`;
}
