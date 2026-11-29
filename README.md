# Préfecture de Police de Paris — Espace RP

Application web de gestion RP (serveur de jeu de rôle) de la Préfecture de Police : comptes Discord validés,
permissions granulaires, entreprises et fiscalité hebdomadaire, notifications Discord, audit.

> Les documents, références et signatures produits sont des mécanismes **internes au jeu de rôle** ; ils n'ont
> aucune valeur juridique réelle et ne constituent pas des signatures électroniques qualifiées.

- **Frontend** : React 18, TypeScript strict, Vite, Tailwind, React Router — publié sur GitHub Pages.
- **Backend** : Supabase (PostgreSQL + RLS, Auth Discord, Realtime, Storage privé, Edge Functions).
- **Sécurité** : toutes les règles d'accès sont appliquées dans la base (RLS + fonctions serveur), jamais
  seulement dans l'interface. Aucun secret dans le dépôt.

## Documentation

| Document | Contenu |
|---|---|
| [docs/CAHIER_DES_CHARGES_PREFECTURE.md](docs/CAHIER_DES_CHARGES_PREFECTURE.md) | Référence fonctionnelle |
| [docs/AUDIT_ET_PLAN.md](docs/AUDIT_ET_PLAN.md) | Analyse de la sauvegarde, règles fiscales vérifiées, plan par étapes |
| [docs/ETAT_AVANCEMENT.md](docs/ETAT_AVANCEMENT.md) | Ce qui est terminé, en cours, bloqué |
| [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md) | Supabase, Discord, secrets, GitHub Pages pas à pas |
| [docs/MIGRATION.md](docs/MIGRATION.md) | Import de la sauvegarde JSON |
| [docs/SECURITE.md](docs/SECURITE.md) | Modèle de sécurité, RLS, sauvegardes et restauration |

## Développement

```bash
npm ci
cp .env.example .env.local     # renseigner l'URL et la clé anon (publique) du projet Supabase
npm run dev
```

| Commande | Rôle |
|---|---|
| `npm run lint` / `npm run typecheck` | ESLint, TypeScript strict |
| `npm test` | Tests unitaires et d'intégration (Vitest) |
| `npm run test:sql` | Migrations + tests RLS multi-comptes sur un PostgreSQL 16 local jetable |
| `IMPORT_BACKUP=chemin.json npm run test:sql` | Idem + import réel de la sauvegarde (2 passes) et contrôles |
| `npm run build && npm run test:e2e` | Build de production + tests de bout en bout « façon GitHub Pages » |

## Organisation

```
src/
  auth/            session, profil, permissions, gardes de routes
  components/ui/   composants réutilisables (tableaux, formulaires, modales…)
  components/layout/ structure (navigation latérale, barre supérieure)
  features/        modules métier (admin, entreprises, fiscalité, notifications…)
  lib/             client Supabase, erreurs, formats, chargement
  types/           types alignés sur le schéma SQL
supabase/
  migrations/      schéma, RLS, fonctions serveur (versionnés)
  functions/       Edge Functions (Discord, PDF) + logique partagée testée
  tests/           banc de test SQL (reproduction auth/storage Supabase)
scripts/           import de la sauvegarde, outils
e2e/               tests de bout en bout
```
