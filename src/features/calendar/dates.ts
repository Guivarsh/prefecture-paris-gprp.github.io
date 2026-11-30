import { frDate } from '@shared/dates.ts';
/** Outils de date pour le calendrier (heure de Paris). */
export const TZ = 'Europe/Paris';
const parts = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  .formatToParts(d).map((p) => [p.type, p.value]));

/** Jour (AAAA-MM-JJ) d'un instant, à Paris. */
export function dayKey(d: Date): string { const p = parts(d); return `${p.year}-${p.month}-${p.day}`; }
/** Minutes depuis minuit (Paris). */
export function minutesOfDay(d: Date): number { const p = parts(d); return Number(p.hour) * 60 + Number(p.minute); }

/** Instant correspondant à « jour + HH:MM » à Paris (gère heure d'été/hiver). */
export function parisInstant(day: string, time: string): Date {
  const guess = new Date(`${day}T${time}:00Z`);
  const p = parts(guess);
  const asIfUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  return new Date(guess.getTime() - (asIfUtc - guess.getTime()));
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
/** Lundi de la semaine contenant le jour. */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T12:00:00Z`); const wd = d.getUTCDay() || 7; return addDays(day, 1 - wd);
}
export function isoWeekday(day: string): number { return new Date(`${day}T12:00:00Z`).getUTCDay() || 7; }

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', ...o });
/** Libellé d'un jour ; par défaut « lundi 30/11/2026 ». */
export const dayLabel = (day: string, o?: Intl.DateTimeFormatOptions) => (o ? fmt(o).format(new Date(`${day}T12:00:00Z`))
  : `${fmt({ weekday: 'long' }).format(new Date(`${day}T12:00:00Z`))} ${frDate(day)}`);
export const timeLabel = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
export const WEEKDAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
