const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const dateTime = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris' });
const dateOnly = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' });

export const formatEuro = (n: number | null | undefined) => (n == null ? '—' : eur.format(n));
export const formatDateTime = (s: string | null | undefined) => (s ? dateTime.format(new Date(s)) : '—');
export const formatDate = (s: string | null | undefined) => (s ? dateOnly.format(new Date(s)) : '—');

/** « 2026-S47 » → « Semaine 47 de 2026 » */
export function formatPeriod(p: string): string {
  const m = /^(\d{4})-S(\d{2})$/.exec(p);
  return m ? `Semaine ${Number(m[2])} de ${m[1]}` : p;
}

/** Clé d'idempotence pour éviter les doubles soumissions. */
export function idempotencyKey(): string {
  return crypto.randomUUID();
}
