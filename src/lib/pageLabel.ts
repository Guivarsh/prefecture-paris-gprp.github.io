import { NAVIGATION } from '@/components/layout/navigation';

/** Pages hors menu (fiches, réglages…), du plus précis au plus général. */
const EXTRA: [RegExp, string][] = [
  [/^\/entreprise\/[^/]+/, 'Entreprises › Fiche entreprise'],
  [/^\/convoyage\/[^/]+/, 'Fiscalité › Convoyage de fonds'],
  [/^\/budget\/compte\/[^/]+/, 'Budget › Compte d’un service'],
  [/^\/budget\/demande\/[^/]+/, 'Budget › Demande de moyens'],
  [/^\/rh\/agents\/[^/]+/, 'RH › Fiche agent'],
  [/^\/rh\/contrats\/[^/]+/, 'RH › Contrat'],
  [/^\/mes-contrats\/[^/]+/, 'Général › Mon contrat'],
  [/^\/admin\/comptes\/[^/]+/, 'Administration › Fiche compte'],
  [/^\/fiscalite\/declarations\/[^/]+/, 'Fiscalité › Déclaration'],
  [/^\/fiscalite\/regles\/modifier/, 'Fiscalité › Modifier les règles fiscales'],
  [/^\/securite\/visiteurs\/[^/]+/, 'Sécurité › Fiche visiteur'],
  [/^\/messagerie\/[^/]+/, 'Général › Conversation'],
  [/^\/informations\/[^/]+/, 'Général › Information'],
  [/^\/autorisations\/[^/]+/, 'Général › Demande de licence'],
  [/^\/generateur\/document\/[^/]+/, 'Général › Document généré'],
  [/^\/notifications\/reglages/, 'Général › Réglages des notifications'],
  [/^\/ma-fiche/, 'Général › Ma fiche'],
  [/^\/candidature/, 'Candidature'],
  [/^\/en-attente/, 'En attente de validation'],
];

const ITEMS = NAVIGATION.flatMap((g) => g.items.map((i) => ({ to: i.to, label: `${g.label} › ${i.label}` })))
  .sort((a, b) => b.to.length - a.to.length);

/** « /paie » → « Ressources humaines › Paie ». */
export function pageLabel(pathname: string): string {
  const path = pathname.replace(/\/+$/, '') || '/';
  for (const [re, label] of EXTRA) if (re.test(path)) return label;
  const exact = ITEMS.find((i) => i.to === path);
  if (exact) return exact.label;
  const prefix = ITEMS.find((i) => i.to !== '/' && path.startsWith(`${i.to}/`));
  if (prefix) return prefix.label;
  return path === '/' ? 'Général › Tableau de bord' : 'Page introuvable';
}
