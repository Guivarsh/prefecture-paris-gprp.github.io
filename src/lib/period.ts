/** Semaines ISO au format « AAAA-Snn » (même convention que le serveur). */
export function periodOf(date: Date): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const year = d.getUTCFullYear();
  const week = Math.ceil(((d.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `${year}-S${String(week).padStart(2, '0')}`;
}

export function periodMonday(p: string): Date {
  const m = /^(\d{4})-S(\d{2})$/.exec(p);
  if (!m) throw new Error(`Période invalide : ${p}`);
  const jan4 = new Date(Date.UTC(Number(m[1]), 0, 4));
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() || 7) - 1) + (Number(m[2]) - 1) * 7);
  return monday;
}

export function addWeeks(p: string, n: number): string {
  const d = periodMonday(p);
  d.setUTCDate(d.getUTCDate() + 7 * n);
  return periodOf(new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export function periodRange(p: string): string {
  const a = periodMonday(p); const b = new Date(a); b.setUTCDate(a.getUTCDate() + 6);
  const f = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `du ${f.format(a)} au ${f.format(b)}`;
}
