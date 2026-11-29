# Audit initial et plan d'implémentation

Document établi avant tout développement, conformément au §44 du cahier des
charges (`docs/CAHIER_DES_CHARGES_PREFECTURE.md`).

## 1. État du dépôt

Le dépôt `prefecture-paris-gprp.github.io` ne contenait qu'un `README.md` d'une
ligne. Aucun code existant n'est donc à préserver. Le dépôt étant un site
GitHub Pages d'organisation (`<org>.github.io`), le site est servi à la racine :
le chemin de base Vite est `/`.

## 2. Sauvegarde JSON analysée

Fichier : `guichet-fiscal-sauvegarde-2026-11-25-17h14.json` (2,8 Mo,
`format: guichet-fiscal-sauvegarde`, `version: 1`, exporté le
2026-11-25T16:14:18Z). Il s'agit d'un export d'une application précédente
de type documents/collections (identifiants de 16 caractères, horodatages ISO).

La sauvegarde **n'est pas versionnée dans le dépôt** : elle contient des
données personnelles RP (identifiants Discord, téléphones, dates de
naissance). Elle est passée au script d'import en argument (voir §6).

### 2.1 Inventaire des collections (59)

| Collection | Docs | Rôle identifié | Cible Supabase |
|---|---:|---|---|
| config.main | 1 | Paramètres fiscaux, paie, services, Discord | `tax_rule_versions`, `pay_rule_versions`, `settings` |
| rh.modeleContrat | 1 | **Modèle de contrat** | `contract_templates` (version 1) |
| rh.dispo-* | 10 | Disponibilités hebdo/ponctuelles des agents | `availability_*` |
| fonctionnaires | 30 | Fiches agents (grade, discordId, essai) | `agents` |
| contratsTravail | 39 | Contrats de travail (CT-XXXXXX) | `contracts`, `contract_versions`, `contract_signatures` |
| pointages | 393 | Heures pointées | `time_entries` |
| payes | 7 | Paies hebdomadaires (instantanés) | `payroll_runs`, `payslips` |
| rappels | 14 | Rappels/régularisations de paie | `payroll_adjustments` |
| absences | 8 | Absences | `absences` |
| sanctions | 5 | Sanctions RH (SD-XXXXXX) | `hr_sanctions` |
| messagesAgents | 41 | Échanges équipe ↔ agent | `conversations`, `messages` |
| notesService | 2 | Notes de service | `documents` (catégorie note de service) |
| arretes | 1 | Arrêté préfectoral | `documents` (catégorie arrêté) |
| agenda | 12 | Événements internes | `appointments` (type événement) |
| creneaux | 26 | Créneaux de permanence | `appointments` / disponibilités |
| entreprises | 20 | Entreprises | `companies`, `company_leaders` |
| declarations | 92 | Déclarations hebdomadaires S42→S47 | `tax_declarations` |
| decisions | 91 | Validation/paiement de chaque déclaration | `tax_assessments` (bulletins), `payments` |
| depots | 50 | Dépôts (brouillons/accusés) | `tax_declaration_submissions` |
| penalites | 4 | Pénalités | `company_penalties` |
| echeanciers | 1 | Échéancier de paiement | `payment_schedules` |
| relances | 191 | Relances/mises en demeure | `company_notices` + file Discord historique |
| controles | 8 | Contrôles fiscaux | `tax_audits` |
| convocations | 21 | Convocations | `company_notices` |
| transmissions | 4 | Transmissions au parquet | `company_litigations` |
| alertes | 17 | Alertes fiscales | `company_notices` |
| securiteEntrees | 53 | Registre des entrées | `visits`, `visitor_items` |
| securiteControles | 54 | Contrôles de personnes | `visitor_checks` |
| securiteSignalements | 3 | Signalements | `watchlist_entries` |
| securiteAttendus | 9 | Visiteurs attendus | `expected_visitors` |
| securiteRapports | 17 | Rapports de sécurité | `security_incidents` |
| messagesEntreprises | 19 | Échanges avec entreprises | `company_messages` |
| releves, prets, vehicules, contrats, conventions, catalogue, demandes, arbitrages, clotures, attestations, soldesTresor, caisses | — | Trésorerie / achats / blanchiment | **Hors périmètre du cahier des charges** — conservés bruts dans `legacy_records` (voir §4) |
| delais, reclamations, paiementsAnnonces, validations, demandesAgents, entretiens, saisies, soupcons, depotsTresor, prestations, versements, interdictions, rescrits, signalements, rapprochements, interims | 0 | Vides | Aucun import |

### 2.2 Modèle de contrat (`rh.modeleContrat`)

Les 15 champs attendus par le cahier des charges sont **tous présents** :
`lieu`, `byNom`, `duree`, `essai`, `ville`, `qualite`, `fonction`,
`horaires`, `signature`, `versement`, `equipements`, `exemplaires`,
`denomination`, `representant`, `renouvellement` (+ `updatedAt`).

Valeurs actuelles confirmées : « La préfecture de Paris », « Temps Plein »,
« Une semaine », « Paris », « Directeur des Ressources Humaines »,
« Secrétaire général », « 21H – 23H », « Dimanche de chaque semaine »,
« Badge\nTablette », « triple exemplaire », « réussite dans l'emploi ».

Chaque contrat embarque **sa propre copie** du modèle (`modele`) : les
contrats anciens ont une `denomination` différente (« Préfecture de Police de
Paris ») et `signature: "assets/contrat-signature.png"`. Le modèle est donc
versionné et chaque contrat conserve l'instantané du modèle utilisé.

Champs historiques des contrats tous présents : `ref`, `nom`, `type`,
`poste`, `taux`, `heures`, `byNom`, `email`, `essai`, `service`, `adresse`,
`horaires`, `discordId`, `naissance`, `superieur`, `priseFonctions`, `fin`,
`statut`, `modele`, plus `telephone`, `signeLe`, `salarieSigneLe`,
`signeEnregistrePar`, `signeA`, `signatureNom`, `signeParAgent`.

- Référence : `CT-` + 6 derniers caractères de l'identifiant en majuscules
  (vérifié sur les 39 contrats). Le nouveau système conserve ce format
  (`CT-` + 6 caractères alphanumériques aléatoires, unicité garantie en base).
- Statuts observés : `signe` (38), `a_signer` (1). Type : `CDI` (39).

### 2.3 Règles fiscales — reconstituées et vérifiées

Les formules suivantes ont été **reconstituées puis vérifiées
automatiquement** sur les 92 déclarations (script `scripts/verify-backup.py`
à venir dans `scripts/`) :

- `resultat = ca − charges − masse` (92/92).
- Impôt (IS) : barème progressif `baremeIS` appliqué au résultat, arrondi
  par tranche.
- Cotisations : barème progressif `baremeCot`, appliqué **par salarié**
  quand `baremeCotBase = "individuel"`, sur la masse salariale quand
  `"masse"`. Dernière tranche libellée « Surtaxe infraction » (80 %).
- Exonération de démarrage : `exoIS = 85 %`, `exoCot = 35 %`,
  `exoPeriodes = 3`, `exoDegressif = true` → taux appliqué à la période de
  rang *r* : `taux × (sur − r + 1) / sur`, arrondi à 1 décimale
  (85 → 56,7 → 28,3).
- Majoration : `total = impôt + cotisations + majoration − crédit`,
  `majoration = arrondi((impôt + cotisations) × majPct / 100)`.
  `majPct` observé : 0 (82), **10 (8, dépôt en retard → `majoration: 10`)**,
  40 (2, taxation d'office → `majorationOffice: 40`).
  `majorationImpaye: 10` pour paiement tardif.
- Échéance : la déclaration de la semaine ISO *N* doit être déposée au plus
  tard le **mardi 23:59:59 (Europe/Paris) de la semaine N+1**
  (`delaiJours: 2` = lundi + mardi). Vérifié : le drapeau `enRetard` de
  chacune des 92 déclarations correspond exactement à cette règle avec le
  fuseau Europe/Paris.
- Périodicité : `semaine`, périodes au format `AAAA-Snn`, suivi depuis
  `2026-S42`.

Résultat : 87/92 déclarations recalculées à l'euro près ; 5 diffèrent de
1 € (arrondis de l'ancienne application) et **1 déclaration (S42) a été
calculée avec un barème antérieur** (tranches à 52 % et 60 % absentes de la
configuration actuelle). Conséquence : **les déclarations historiques sont
importées comme instantanés (détail des tranches inclus) et ne sont jamais
recalculées**. Les barèmes sont versionnés.

### 2.4 Paie

`config.payes` : 16 grades avec taux horaire, 3 primes de présence
(15 h → 5 000, 10 h → 3 750, 5 h → 1 000), `plafondHeures: 20`,
`payeMax: 100000`, `budgetMois`. Les paies historiques (`payes`) contiennent
des taux différents de la configuration actuelle (ex. Préfet 5 000 vs 4 950)
→ confirmation qu'il faut des instantanés par bulletin.

### 2.5 Discord

`servicesMentions` contient des mentions de **rôles** (`<@&…>`) ; les
entreprises ont `discord: "<@ID>"` (mention du patron) et `patron` (nom RP).
Aucun identifiant de serveur ou de salon n'est présent → à configurer.

## 3. Ambiguïtés et points à valider (non bloquants)

1. **Pénalité de retard** : deux mécanismes coexistent dans les données :
   la majoration de 10 % sur la déclaration (systématique, 8 cas) et une
   pénalité forfaitaire de 5 000 € (1 seul cas, saisie manuelle). Choix :
   la majoration de 10 % est la règle par défaut (paramètre `majoration`) ;
   la pénalité forfaitaire reste une **saisie manuelle** possible, sans
   application automatique.
2. **Comptes de l'ancienne application** : les champs `by` contiennent des
   UUID (3 comptes distincts) sans correspondance Discord dans la sauvegarde.
   Ils sont conservés en texte (`legacy_actor_id`) avec le nom affiché
   (`byNom`) ; ils ne sont pas transformés en comptes.
3. **Photos** : les entrées sécurité référencent des chemins de stockage
   (`securiteEntrees/…/….jpg`) dont les fichiers ne sont **pas** dans la
   sauvegarde. Les métadonnées sont importées, les fichiers sont signalés
   manquants dans le rapport.
4. **Modules trésorerie/achats/blanchiment** (relevés, prêts, véhicules,
   conventions, catalogue…) : non décrits dans le cahier des charges. Ils ne
   sont ni supprimés ni réinventés : conservation intégrale dans
   `legacy_records` (JSON brut indexé), consultable par les administrateurs.
   Leur reprise sous forme de modules métier nécessitera une validation.
5. **Dirigeants** : la sauvegarde ne contient que le dirigeant actuel
   (`patron` + `discord`). L'historique des dirigeants commence donc à
   l'import (début = `createdAt` de l'entreprise).
6. **Fuseau horaire** : Europe/Paris retenu (vérifié sur les échéances).

## 4. Architecture retenue

- **Frontend** : React 18 + TypeScript strict + Vite + Tailwind + React
  Router, déployé sur GitHub Pages (base `/`, `404.html` = copie de
  `index.html` pour les routes profondes).
- **Données** : Supabase Postgres. Toute la logique de sécurité est en base :
  RLS sur toutes les tables, fonctions `SECURITY DEFINER` pour les
  opérations privilégiées (approbation, signature, dépôt de déclaration),
  privilèges de colonnes pour empêcher l'auto-modification des statuts.
- **Calcul fiscal et paie** : implémentés **une seule fois en SQL**
  (fonctions pures), utilisés à la fois pour l'aperçu (RPC) et pour
  l'enregistrement → aucune duplication, aucune confiance dans les montants
  envoyés par le navigateur.
- **Edge Functions (Deno)** : envoi Discord (file durable avec idempotence et
  retentatives), génération PDF (pdf-lib), opérations nécessitant la clé
  `service_role`.
- **Storage** : buckets privés, chemins `companies/<company_id>/…`,
  `agents/<agent_id>/…`, `security/…`, `messages/<conversation_id>/…`, URL
  signées à durée limitée.
- **Audit** : table `audit_log` écrite uniquement par triggers/fonctions
  serveur, non modifiable.

## 5. Plan par étapes

| # | Étape | Contenu | Vérification |
|---|---|---|---|
| 1 | Structure & design system | Vite, Tailwind, composants UI, layout, thème clair/sombre, CI | lint, tsc, vitest, build |
| 2 | Schéma Supabase | Migrations SQL versionnées | exécution sur Postgres 16 local |
| 3 | Auth & permissions | Discord OAuth, statuts, approbation, matrice, RLS | tests SQL multi-comptes |
| 4 | Tableau de bord & espaces | Widgets selon droits, espace agent | tests composants |
| 5 | RH & contrats | Fiches, historique, contrats, PDF, signature RP | tests SQL + unitaires |
| 6 | Heures & paie | Saisie, calcul, bulletins instantanés | tests calcul |
| 7 | Entreprises & fiscalité | Entreprises, dirigeants, déclarations, bulletins | tests contre la sauvegarde |
| 8 | Notifications Discord | File durable, Edge Function, retentatives | tests avec Discord simulé |
| 9 | Calendrier & disponibilités | Vues jour/semaine/mois/liste, conflits | tests SQL |
| 10 | Sécurité & visiteurs | Registre, alertes rouges, consignes | tests SQL |
| 11 | Messagerie & documents | Conversations, pièces jointes, bibliothèque | tests RLS |
| 12 | Audit & durcissement | Revue RLS complète, e2e | Playwright |
| 13 | Déploiement | Procédure Supabase + Pages | build publié |

## 6. Ce qui ne peut pas être fait depuis cet environnement

- Créer le projet Supabase, configurer l'application OAuth Discord et le bot,
  saisir les secrets : actions à réaliser par l'administrateur avec ses
  propres comptes (procédure dans `docs/DEPLOIEMENT.md`).
- Tests contre un vrai projet Supabase : remplacés par des tests sur
  PostgreSQL 16 local avec une reproduction minimale des schémas `auth` et
  `storage` de Supabase (`supabase/tests/`).
