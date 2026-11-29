# Import de la sauvegarde JSON

Script : `scripts/import-backup.mjs`. La sauvegarde contient des données personnelles RP : elle n'est **jamais**
commitée (`.gitignore`).


> **Sans ordinateur** : *Administration → Import de la sauvegarde* (permission `admin.settings`). Choisir le fichier
> `.json`, lancer une **simulation** (rien n'est enregistré), puis **Importer**. Le traitement est fait côté serveur par
> l'Edge Function `import-backup` (même logique que le script : transaction unique, idempotente, sans doublon).

## Procédure

1. **Sur une copie d'abord** : créer un projet Supabase de test (ou une branche), y appliquer les migrations.
2. Récupérer la chaîne de connexion PostgreSQL (Project Settings → Database, mode *Session*). Elle est secrète.
3. Simulation (transaction annulée) avec rapport :
   ```bash
   DATABASE_URL='postgresql://…' node scripts/import-backup.mjs guichet-fiscal-sauvegarde-2026-11-25-17h14.json \
     --dry-run --report rapport-simulation.json
   ```
4. Lire le rapport (`warnings`, `unmapped`), puis lancer sans `--dry-run`.
5. Relancer est sans risque : la seconde passe n'insère rien (vérifié par `IMPORT_BACKUP=… npm run test:sql`).

## Garanties

- **Transactionnel** : tout ou rien.
- **Idempotent** : chaque élément est rattaché à son identifiant d'origine (`legacy_id`, références `DF-`/`BI-`
  dérivées des identifiants d'origine). Aucune donnée existante n'est écrasée.
- **Conservation intégrale** : les 2 123 documents des 59 collections sont copiés bruts dans `legacy_records`
  (lecture réservée à la permission `admin.legacy`), y compris les modules hors périmètre.
- **Aucun recalcul** : déclarations et bulletins sont importés comme instantanés (le barème a changé dans le temps).

## Correspondances

| Source | Cible |
|---|---|
| `config.main` (barèmes, exonérations, majorations, délais) | `tax_rule_versions` v1 (`source = import`) |
| `config.main.payes`, `servicesMentions`, budgets | `settings_versions` (`paie.import`, `discord.role_mentions`, `finances.budget_import`) |
| `rh.modeleContrat` | `settings_versions` (`contrats.modele`), champs conservés à l'identique |
| `config.payes.grades` | `grades` |
| services distincts des contrats | `services` |
| `entreprises` | `companies` (+ `company_leaders`, `company_access`, fermetures → `company_sanctions`) |
| `declarations` | `tax_declarations` (+ fenêtres d'exonération reconstituées) |
| `decisions` validées/payées | `tax_assessments` (+ `company_payments`) ; rejetées → statut de la déclaration |
| `penalites` | `company_penalties` (+ paiements) |
| `fonctionnaires` | `agents` (nom découpé prénom/NOM, à vérifier ; coordonnées du dernier contrat ; retirés → anciens agents) |
| `contratsTravail` | `contracts` + `contract_versions` (référence CT- et modèle d'origine) + `contract_signatures` (importées) |
| `absences`, `sanctions` | `hr_absences`, `hr_sanctions` (+ historique) |
| `payes` | `pay_hours` (saisie hebdomadaire) + `payslips` (instantanés : montants versés à l'identique) |
| `rh.dispo-*` | `availability_settings` + `availability_slots` |
| `securiteAttendus` | `expected_visitors` |
| `securiteEntrees` | `visitors` (une fiche par entrée : aucune fusion automatique) + `visits` + `visit_items` |
| `securiteSignalements` | `watchlist_entries` (expirés selon leur date de fin) |
| `securiteRapports` | `security_incidents` (clos, rapports lus) |
| `notesService`, `arretes` | `documents` (texte en description) |
| toutes les collections | `legacy_records` |

## Résultat sur la sauvegarde du 25/11/2026 (testé localement)

20 entreprises, 20 dirigeants, 91 déclarations, 88 bulletins, 50 paiements, 4 pénalités, 2 fermetures,
22 fenêtres d'exonération, 16 grades, 5 services, 2 123 documents bruts. Totaux historiques identiques à l'euro
près à la sauvegarde.

## Points signalés par le rapport (à traiter par un administrateur)

- Déclaration « GPE » (S45) sans identifiant d'entreprise : Grand Paris Evènement ou Grand Paris Média ?
  Non rattachée automatiquement (correspondance à vérifier).
- Services « Cabinet du Préfèt » / « Cabinet du Préfet » : quasi-doublon importé tel quel, fusion à décider.
- Semaines « dispensées » (`semainesPassees`, 7 entreprises) : conservées dans `companies.legacy`.
- Photos des registres de sécurité : fichiers absents de la sauvegarde (métadonnées seules).
- Auteurs de l'ancienne application (UUID sans identifiant Discord) : conservés en texte.
- Découpage prénom / NOM des 29 agents et des visiteurs : heuristique (mots en majuscules = nom), à vérifier.
- Une date de naissance invalide (« 0199-08-08 ») n'est pas reprise : à corriger sur la fiche.
- Signatures « Préfecture » des anciens contrats : sans identifiant Discord, marquées « importée ».
- Paie S45 : coefficient budgétaire 0,81 de l'ancienne application ; montants versés repris tels quels.
- Non importés en tables (conservés bruts) : pointages bruts (les heures retenues sont celles des paies),
  rappels de paie, messages de l'ancienne application, agenda interne, créneaux de permanence, contrôles
  d'identité, relances / contrôles / convocations / transmissions fiscales historiques.
- Trésorerie, prêts, véhicules, catalogue, achats : hors cahier des charges, conservées brutes ; validation requise.
