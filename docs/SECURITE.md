# Sécurité, sauvegardes et intégrité

## Principes appliqués

1. **La base de données décide.** RLS activée sur toutes les tables exposées. Le rôle `authenticated` n'a que le
   droit `SELECT` (filtré par RLS) ; toute écriture passe par des fonctions `SECURITY DEFINER` qui vérifient
   l'identité (`auth.uid()`), le statut du compte, la permission et l'entité cible, puis journalisent.
2. **Rien ne vient du navigateur sans contrôle.** Rôles, statuts et montants ne sont jamais acceptés du client :
   par exemple le calcul fiscal est refait côté serveur au dépôt, l'aperçu utilisant la même fonction.
3. **Identité Discord stable.** L'identifiant Discord provient du jeton OAuth (non modifiable par l'utilisateur) ;
   le pseudonyme n'est qu'informatif. Les accès entreprise sont des relations explicites, datées, révocables.
4. **Confidentialité financière.** Entreprises, déclarations, bulletins, paiements, pénalités, sanctions et fichiers
   ne sont lisibles qu'avec `finance.read` / `companies.manage`, ou par un accès entreprise actif. Vérifié par tests
   (API directe, Storage). Les widgets financiers ne sont même pas interrogés sans la permission.
5. **Moindre privilège.** Les grades et services ne donnent aucun droit ; les permissions sont attribuées une à une
   (matrice), avec garde-fou du dernier administrateur.
6. **Secrets côté serveur uniquement.** Seule la clé `anon` (publique) est dans le frontend. Token Discord,
   `CRON_SECRET` et `service_role` restent dans Supabase. La base refuse tout paramètre contenant un token. Les
   journaux d'erreur Discord n'incluent jamais l'en-tête d'autorisation.
7. **Historique jamais perdu.** Déclarations et bulletins immuables (triggers), corrections par nouvelle version ;
   suppression interdite sur les historiques ; journal d'audit non modifiable par les utilisateurs.

## Matrice des profils testés (`supabase/tests/`)

| Profil | Comportement vérifié |
|---|---|
| Anonyme | aucun accès aux tables ni aux fonctions |
| Compte en attente | voit uniquement son profil ; ne peut ni s'approuver ni s'attribuer de droit |
| Agent approuvé sans permission | aucune donnée financière, aucun fichier d'entreprise |
| Agent avec permission | accès au seul périmètre de la permission |
| Compte suspendu | perte immédiate des droits et des accès entreprise |
| Administrateur | gestion des comptes, sans pouvoir modifier son propre statut |
| Dirigeant actuel | son/ses entreprises uniquement, droits vérifiés entreprise par entreprise |
| Ancien dirigeant | plus aucun accès à l'entreprise cédée, conserve ses autres entreprises |
| Accès exceptionnel | limité dans le temps, révocable, effet immédiat |
| Service (Edge Functions) | seul à pouvoir traiter les files Discord/PDF |

## Temps réel

Les abonnements Realtime (`notifications`, `profiles`, `tax_declarations`, `tax_assessments`) sont soumis à la RLS ;
l'interface prévoit un rafraîchissement périodique de secours.

## Sauvegardes et restauration

- **Sauvegardes Supabase** : quotidiennes sur les plans payants (rétention selon le plan) ; *Point-in-Time Recovery*
  en option. Le plan gratuit n'offre pas de sauvegarde restaurable depuis l'interface : dans ce cas, programmer un
  export régulier :
  ```bash
  npx supabase db dump --linked -f sauvegarde-$(date +%F).sql          # schéma
  npx supabase db dump --linked --data-only -f donnees-$(date +%F).sql  # données
  ```
  Les exports contiennent des données personnelles RP : les stocker chiffrés, hors du dépôt.
- **Stockage (PDF)** : non inclus dans les sauvegardes de base ; les PDF sont **régénérables** à partir des
  instantanés (`tax_assessments.snapshot`) via `assessment_pdf_retry`.
- **Restauration** : sur un nouveau projet, appliquer les migrations puis restaurer les données
  (`psql -f donnees-….sql`), ou utiliser la restauration Supabase. Tester la procédure sur une copie une fois par
  trimestre.
- **Conservation** : aucune purge automatique des historiques. Toute règle de durée de conservation devra être
  validée puis implémentée explicitement.
