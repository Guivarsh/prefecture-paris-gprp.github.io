# État d'avancement

Mis à jour le 29/11/2026. « Terminé » signifie implémenté **et** couvert par des tests automatisés qui passent.

## Vérifications automatisées

| Suite | Résultat |
|---|---|
| Tests SQL (migrations, RLS multi-comptes, fiscalité, Discord, Storage, tâche planifiée, RH, règles fiscales, photos) | 162 assertions ✔ |
| Import réel de la sauvegarde (2 passes + contrôles) | idempotent ✔, 18 contrôles ✔ |
| Vitest (permissions, gardes de routes, erreurs, règles fiscales, Discord, PDF, formulaire agent, photo) | 41 tests ✔ |
| Bout en bout (build servi comme GitHub Pages, routes profondes, mobile) | 7 contrôles ✔ |
| ESLint, TypeScript strict, build | ✔ |

## Terminé

- **Étape 1** — structure, design system (clair/sombre, responsive), CI/CD GitHub Pages, routes profondes.
- **Étapes 2-3** — schéma socle, comptes Discord (attente / approuvé / suspendu / refusé / révoqué), écrans
  d'attente et de blocage, approbation, affectation, permissions granulaires, matrice, historique des accès,
  référentiels grades/services, paramètres versionnés, journal d'audit, notifications internes temps réel.
- **Étape 7** — entreprises indépendantes du dirigeant (`ENT-000001`), historique des dirigeants, changement de
  dirigeant sans perte, accès explicites et exceptionnels, salariés actifs/anciens, déclarations hebdomadaires
  (calcul serveur vérifié sur 90 déclarations réelles, échéance mardi 23h59 Europe/Paris, majoration 10 %,
  exonération dégressive, doublons interdits, rectificatives versionnées), validation/rejet, bulletins
  d'imposition instantanés et versionnés, paiements idempotents, pénalités, sanctions/litiges historisés,
  règles fiscales versionnées et éditables, ouverture automatique de période.
- **Étape 8 (partie entreprises)** — file Discord durable (idempotence, tentatives, backoff, abandon, relance),
  dirigeant résolu à l'envoi, mentions ciblées, Edge Function `discord-dispatch`.
- **PDF des bulletins** — Edge Function `generate-assessment-pdf`, archivage privé versionné, reprise après échec.
- **Étape 5 (partie fiches agents)** — personnel (en poste / anciens), création d'un agent avec nom, prénom,
  date de naissance, téléphone, adresse, e-mail, identifiant Discord, grade, service, poste, supérieur ;
  liaison automatique au compte Discord ; accès autorisé directement à l'enregistrement (avec `admin.users`) ;
  modifications motivées et historisées (avant/après) ; départ/retour sans suppression ; « Ma fiche » ;
  annuaire sans coordonnées ; grades (16, sauvegarde) et services préchargés.
- **Règles fiscales administrables dans le site** — version initiale = valeurs de la sauvegarde (sans import de
  fichier), éditeur pleine page (barèmes tranche par tranche, pénalités, délais, exonération, rappel), validation
  serveur, simulateur comparant règles actuelles et nouvelles, publication motivée et versionnée, historique.
- **Interface** — refonte (barre latérale à icônes, thème clair/sombre, police Inter embarquée), pastille de profil
  (photo, prénom NOM, grade) avec menu, « Mon espace » avec photo de profil modifiable (recadrée côté navigateur,
  stockée dans le dossier personnel, 2 Mo max).
- **Import de la sauvegarde** — partie fiscale/entreprises + conservation brute intégrale.

## Non vérifiable depuis l'environnement de développement

- Connexion OAuth Discord réelle, Realtime, Storage et Edge Functions sur un vrai projet Supabase, envoi réel sur
  Discord : la logique est testée (PostgreSQL local reproduisant Supabase, Discord simulé), mais un essai sur le
  projet réel reste à faire après la configuration (DEPLOIEMENT.md §10).

## À faire (étapes suivantes du plan)

| Étape | Contenu | Données de la sauvegarde concernées |
|---|---|---|
| 4 | Espace personnel agent complet (documents, heures, bulletins, absences) | fonctionnaires |
| 5 | Contrats (modèle JSON, PDF, lecteur intégré, signature RP, contre-signature, avenants), sanctions et absences RH, import des 30 fiches de la sauvegarde | fonctionnaires, contratsTravail, sanctions, absences, rh.modeleContrat |
| 6 | Heures et paie : saisie hebdomadaire, calcul centralisé, bulletins instantanés | pointages, payes, rappels, config.payes |
| 9 | Calendrier et disponibilités (jour/semaine/mois/liste, conflits, dérogations) | agenda, creneaux, rh.dispo-* |
| 10 | Sécurité : registre visiteurs, attendus, alerte rouge, consignes d'objets, notes, incidents | securite* |
| 11 | Messagerie interne et bibliothèque documentaire | messagesAgents, messagesEntreprises, notesService, arretes |
| 12 | Durcissement, e2e authentifiés sur projet de recette | — |

## Questions ouvertes (non bloquantes)

1. Déclaration « GPE » (S45) : à quelle entreprise la rattacher ?
2. Faut-il fusionner « Cabinet du Préfèt » et « Cabinet du Préfet » ?
3. Les modules trésorerie / prêts / véhicules / catalogue / achats de l'ancienne application doivent-ils être
   repris ? (conservés bruts en attendant)
4. Les « semaines dispensées » (pas de PDG) doivent-elles devenir une fonctionnalité (dispense de déclaration) ?
