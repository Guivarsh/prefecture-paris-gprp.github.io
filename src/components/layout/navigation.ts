import type { PermissionCheck } from '@/auth/permissions';

export interface NavItem { to: string; label: string; check?: PermissionCheck; companyOnly?: boolean }
export interface NavGroup { label: string; items: NavItem[] }

/** Seuls les modules réellement implémentés figurent ici. Le masquage d'un
 *  lien n'est pas une protection : routes et base de données sont protégées. */
export const NAVIGATION: NavGroup[] = [
  { label: 'Général', items: [
    { to: '/', label: 'Tableau de bord' },
    { to: '/notifications', label: 'Notifications' },
    { to: '/ma-fiche', label: 'Ma fiche' },
  ] },
  { label: 'Ressources humaines', items: [
    { to: '/rh/agents', label: 'Personnel', check: { any: ['rh.read'] } },
  ] },
  { label: 'Finances publiques', items: [
    { to: '/entreprises', label: 'Entreprises', check: { any: ['finance.read', 'companies.manage'] } },
    { to: '/fiscalite/declarations', label: 'Déclarations', check: { any: ['finance.read', 'finance.declarations'] } },
    { to: '/fiscalite/regles', label: 'Règles fiscales', check: { any: ['finance.read', 'finance.rules'] } },
  ] },
  { label: 'Administration', items: [
    { to: '/admin/comptes', label: 'Comptes', check: { any: ['admin.users'] } },
    { to: '/admin/permissions', label: 'Matrice des permissions', check: { any: ['admin.permissions'] } },
    { to: '/admin/referentiels', label: 'Grades et services', check: { any: ['admin.settings'] } },
    { to: '/admin/discord', label: 'File Discord', check: { any: ['discord.manage'] } },
    { to: '/admin/audit', label: 'Journal d’audit', check: { any: ['audit.read'] } },
  ] },
];
