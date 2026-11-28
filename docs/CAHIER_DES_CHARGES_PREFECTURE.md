# Cahier des charges --- Préfecture de Police de Paris

**Document de référence pour Claude / Claude Code**\
**Version :** 1.0\
**Objectif :** construire une application web complète, réellement
fonctionnelle, destinée à la gestion RP de la Préfecture de Police de
Paris.

------------------------------------------------------------------------

## 1. Mission et règles générales

Tu agis comme un développeur full-stack senior. Tu dois concevoir,
développer, tester et documenter une application web complète
correspondant à ce cahier des charges.

Le site ne doit pas être une simple maquette : - chaque bouton doit
déclencher une vraie action ; - chaque formulaire doit valider et
enregistrer les données ; - les données doivent être persistées dans
Supabase ; - les droits doivent être contrôlés côté serveur/base de
données, pas uniquement dans l'interface ; - les changements pertinents
doivent être synchronisés en temps réel ; - aucun faux contenu, faux
indicateur, faux utilisateur ou bouton décoratif ne doit être ajouté
pour donner l'illusion d'une fonctionnalité.

Ne supprime, ne simplifie et ne remplace aucune fonctionnalité décrite
ci-dessous sans l'expliquer et obtenir une validation. Si une exigence
est ambiguë, documente l'ambiguïté et propose une solution sans inventer
de règle métier.

Le contexte est un serveur de jeu de rôle. Les documents et signatures
constituent des mécanismes internes au RP et ne doivent pas être
présentés comme des signatures électroniques qualifiées ou comme ayant
automatiquement une valeur juridique réelle.

## 2. Architecture technique imposée

-   Frontend : React, TypeScript et Vite.
-   Interface : Tailwind CSS, composants réutilisables et design
    responsive.
-   Navigation : React Router.
-   Hébergement du frontend : GitHub Pages.
-   Backend et données : Supabase (PostgreSQL, Auth, Realtime, Storage
    et Edge Functions).
-   Authentification : OAuth Discord via Supabase Auth.
-   Déploiement : GitHub Actions vers GitHub Pages.
-   Génération PDF : solution compatible avec l'architecture retenue,
    avec génération fiable côté serveur lorsque cela est nécessaire.
-   Versionner le code et les migrations SQL dans Git.

Le site doit fonctionner en tant que SPA sur GitHub Pages. Prévoir une
stratégie de redirection/réécriture compatible avec les routes profondes
et vérifier le rafraîchissement direct d'une URL interne.

Ne jamais placer dans le code frontend ou dans le dépôt : - clé Supabase
`service_role` ; - token du bot Discord ; - secrets d'Edge Functions ; -
mots de passe ou clés privées.

La clé Supabase anon/public peut être utilisée dans le frontend
uniquement avec des politiques RLS correctement configurées. Toute
opération privilégiée doit passer par une Edge Function ou un mécanisme
serveur sécurisé.

Avant de choisir une dépendance, vérifier sa compatibilité avec Vite,
GitHub Pages et l'environnement Supabase.

## 3. Identité visuelle et expérience utilisateur

Créer une interface administrative moderne, sobre et professionnelle,
cohérente avec une préfecture : - dominante claire ou sombre
configurable ; - typographie lisible ; - navigation latérale ; - barre
supérieure avec profil, notifications et accès rapides ; - tableaux
filtrables, triables et paginés ; - formulaires clairs avec validation
; - fenêtres de confirmation pour les actions sensibles ; - états de
chargement, erreurs, absence de données et succès ; - responsive mobile,
tablette et ordinateur.

La navigation doit s'adapter aux permissions. Masquer un menu ne
constitue jamais une protection de sécurité : les routes, requêtes,
fichiers et opérations doivent également être protégés.

Éviter les interfaces surchargées. Utiliser des libellés français
cohérents et une présentation adaptée à un outil administratif.

## 4. Authentification Discord et validation des comptes

Mettre en place une connexion OAuth Discord via Supabase Auth.

Règles : - se connecter ne donne pas automatiquement accès à
l'application ; - un nouveau compte est créé avec le statut « en attente
» ; - la Direction ou un administrateur autorisé doit approuver le
compte ; - l'approbation permet d'attribuer un grade, un service et des
permissions précises ; - possibilité de suspendre, réactiver ou révoquer
un accès ; - conserver l'historique des changements d'accès ; - les
utilisateurs doivent être identifiés par leur identifiant Discord
stable, pas uniquement par leur pseudonyme, qui peut changer.

Créer un écran d'attente pour les comptes non approuvés et un écran
explicite pour les comptes suspendus ou refusés.

## 5. Grades, services et permissions granulaires

Prévoir la gestion des grades et services, notamment : - Direction ; -
Direction adjointe ; - Ressources humaines ; - Finances publiques ; -
Juridique ; - Sécurité ; - Accueil ; - agents et autres services
configurables.

Les grades et les services ne doivent pas donner automatiquement tous
les droits. Les permissions sont indépendantes, granulaires et
administrables.

Exemples de permissions à prévoir : - consulter, créer, modifier,
supprimer ou archiver des dossiers ; - consulter les données RH ; -
gérer les contrats ; - consulter les données financières ; - gérer les
déclarations fiscales ; - gérer les entreprises ; - gérer le calendrier
; - gérer les visiteurs ; - gérer les signalements ; - gérer les
documents ; - administrer les utilisateurs et les paramètres.

Créer une matrice de permissions modifiable par les administrateurs
habilités. Appliquer le principe du moindre privilège.

**Confidentialité financière impérative :** un agent sans permission
financière ne doit jamais pouvoir accéder aux données des entreprises,
chiffres d'affaires, déclarations, impôts, bulletins, dettes ou
paiements. Cela doit être garanti par RLS, Edge Functions, stockage
privé et contrôles des requêtes directes, et pas seulement par le
masquage des menus.

## 6. Tableau de bord

Créer un tableau de bord personnalisé selon les droits de l'utilisateur
: - widgets et statistiques pertinents ; - tâches ou demandes en attente
; - derniers événements ; - rendez-vous à venir ; - notifications ; -
raccourcis vers les modules autorisés.

Les widgets financiers ne doivent être chargés ou affichés que pour les
personnes possédant les permissions correspondantes. Ne pas envoyer de
données confidentielles au navigateur d'un utilisateur non autorisé.

## 7. Espace personnel de chaque agent

Chaque agent possède un espace personnel sécurisé comprenant, selon ses
droits : - profil et informations administratives ; - grade, service et
affectation ; - contrats et avenants qui le concernent ; - documents à
lire ou signer ; - historique des documents ; - heures déclarées et
bulletins de paie accessibles ; - absences et demandes éventuelles ; -
notifications et messages ; - historique pertinent de ses démarches.

Un agent ne doit consulter que ses propres informations et les
informations explicitement partagées avec lui.

## 8. Ressources humaines

Créer un module RH permettant de : - créer et modifier les fiches agents
; - enregistrer identité, nom RP, identifiant Discord et coordonnées
nécessaires ; - gérer grade, service, poste, supérieur et affectation
; - suivre date d'arrivée, prise de fonctions et départ ; - gérer
contrats, avenants et renouvellements ; - gérer les heures ; - suivre
rémunérations, primes et éléments variables ; - gérer absences et
justificatifs ; - enregistrer sanctions RH et décisions ; - joindre des
documents ; - conserver un historique des modifications.

Ne pas écraser les anciennes informations : conserver les changements
importants avec auteur, date et valeurs précédentes/nouvelles.

## 9. Contrats et modèle JSON existant

Le modèle de contrat doit respecter fidèlement le modèle présent dans la
sauvegarde JSON fournie au projet. Avant toute implémentation, analyser
le fichier JSON réel, ses propriétés, ses valeurs et ses structures. Ne
pas inventer un modèle de remplacement et ne pas perdre les champs
existants.

Champs de modèle connus à vérifier dans le JSON : - `lieu` - `byNom` -
`duree` - `essai` - `ville` - `qualite` - `fonction` - `horaires` -
`signature` - `versement` - `equipements` - `exemplaires` -
`denomination` - `representant` - `renouvellement`

Exemples de valeurs précédemment repérées, à confirmer dans le fichier
source avant utilisation : « La préfecture de Paris », « Temps Plein »,
« Une semaine », « Paris », « Directeur des Ressources Humaines », «
Secrétaire général », « 21H -- 23H », « Dimanche de chaque semaine », «
Badge / Tablette », « triple exemplaire ». Ne pas considérer ces
exemples comme des valeurs universelles ou définitives.

Le système doit permettre : - création d'un contrat depuis une fiche
agent ; - préremplissage des champs connus ; - édition contrôlée des
champs autorisés ; - aperçu fidèle avant validation ; - génération PDF
; - attribution d'une référence unique (exemple de format existant :
`CT-XXXXXX`, à confirmer) ; - versionnage du modèle et du contrat ; -
avenants et renouvellements ; - archivage des versions ; - suivi des
statuts : brouillon, à signer, signé, annulé ou autres statuts
justifiés.

Conserver les champs historiques connus des contrats, notamment
lorsqu'ils existent dans la sauvegarde : `ref`, `nom`, `type`, `poste`,
`taux`, `heures`, `byNom`, `email`, `essai`, `service`, `adresse`,
`horaires`, `discordId`, `naissance`, `superieur`, `priseFonctions`,
`fin`, `statut`, `modele`, ainsi que les champs de signature.

### Circuit de lecture et signature RP

1.  Les RH créent le contrat.
2.  Le document est généré et attribué à son destinataire.
3.  L'agent reçoit une notification dans son espace personnel.
4.  Le bouton « Lire le document » ouvre le PDF dans un lecteur intégré
    au site, sans imposer un téléchargement.
5.  Le bouton « Signer le document » n'est disponible que pour le
    destinataire authentifié et pour la version exacte qui lui a été
    présentée.
6.  La signature enregistre au minimum l'identifiant Discord, le nom RP,
    la date/heure, l'identifiant du document, sa version et le rôle du
    signataire.
7.  Si une contre-signature de la Préfecture est requise, elle suit un
    circuit distinct.
8.  Après finalisation, archiver le PDF final et notifier l'agent et les
    RH.

Une version signée ne doit jamais être modifiée silencieusement. Toute
correction passe par une nouvelle version ou un avenant, en conservant
l'ancienne.

## 10. Heures, rémunérations et bulletins agents

Permettre aux personnes autorisées de saisir les heures de travail des
agents, notamment par période hebdomadaire.

Calculer les montants à partir des paramètres enregistrés : - taux ou
rémunération du grade ; - heures validées ; - primes et bonus
applicables ; - éventuelles retenues configurées.

Les règles de calcul doivent être centralisées et modifiables avec
historique. Afficher le détail du calcul avant validation.

Générer un bulletin PDF consultable dans l'espace de l'agent et archivé.
Les données historiques d'un bulletin doivent être des instantanés :
modifier un taux aujourd'hui ne doit pas recalculer les anciens
bulletins.

Prévoir les statuts de saisie, validation, paiement et correction. Toute
correction doit être historisée.

## 11. Gestion des entreprises

Créer un module de gestion des entreprises comprenant : - fiche
entreprise ; - identifiant stable ; - dénomination et activité ; -
représentant actuel ; - historique des dirigeants ; - salariés actifs et
anciens salariés ; - contrats et postes ; - déclarations de chiffre
d'affaires ; - bulletins d'imposition ; - paiements, dettes et pénalités
; - sanctions, contrôles et litiges ; - documents et échanges avec
l'administration.

Les listes doivent proposer recherche, filtres, tri et consultation
détaillée.

## 12. Espace entreprise persistant et indépendant du dirigeant

**Règle fondamentale : l'entreprise est une entité indépendante du
compte Discord de son dirigeant.**

Chaque entreprise possède un identifiant stable, par exemple
`ENT-000001`. Toutes les données de l'entreprise sont rattachées à cet
identifiant `company_id`, jamais à l'identifiant Discord du patron.

Cela concerne notamment : - salariés et anciens salariés ; - contrats
; - heures et rémunérations ; - déclarations ; - bulletins d'imposition
; - paiements et dettes ; - sanctions et contrôles ; - courriers et
documents ; - historique des actions et échanges.

Changer de patron ne doit jamais créer un nouvel espace, supprimer,
déplacer ou réinitialiser les données de l'entreprise.

Créer un historique des dirigeants contenant au minimum : - `company_id`
; - identifiant Discord ; - nom RP ; - date de début ; - date de fin ; -
auteur de la modification ; - date de modification ; - motif éventuel.

Lors d'un changement de dirigeant : - le nouveau dirigeant autorisé
accède au même espace entreprise ; - l'ancien dirigeant perd l'accès lié
à son ancien mandat, sauf permission distincte explicitement accordée
; - l'historique reste intact ; - les anciennes déclarations et
notifications restent attribuées à leur contexte historique ; - les
prochaines notifications sont adressées au dirigeant actuel.

Un utilisateur peut être dirigeant de plusieurs entreprises. Les droits
sont vérifiés entreprise par entreprise.

## 13. Authentification et accès des dirigeants d'entreprise

Les dirigeants utilisent également l'authentification Discord OAuth.

L'accès à une entreprise doit être accordé par une relation explicite
entre le compte et l'entreprise, avec rôle et période de validité. Ne
jamais déduire l'accès uniquement d'un pseudonyme Discord ou d'un champ
texte modifiable.

Prévoir les cas : - dirigeant actuel ; - dirigeant remplacé ; -
dirigeant de plusieurs entreprises ; - accès exceptionnel accordé par
l'administration ; - retrait ou suspension d'accès.

## 14. Conservation des salariés et des données de paie des entreprises

Ne jamais supprimer un salarié lorsqu'il quitte une entreprise.

Le passage en ancien salarié doit : - rendre le salarié inactif dans la
liste des effectifs actuels ; - le conserver dans une liste « anciens
salariés » ; - conserver ses contrats, heures, rémunérations, bulletins
et paiements ; - conserver les dates d'entrée et de sortie ; - préserver
les historiques.

Les bulletins et paiements historiques sont immuables ou corrigés par
une procédure historisée. Modifier un taux ou un poste ne doit pas
modifier rétroactivement les anciens documents.

Un changement de patron ne doit pas effacer les salariés actifs ou
anciens ni leurs historiques.

## 15. Déclarations fiscales hebdomadaires

Créer un module de déclaration fiscale des entreprises.

Règle métier à reprendre de la sauvegarde et des paramètres existants :
la déclaration hebdomadaire porte sur la semaine précédente et la
période de dépôt est du lundi au mardi à 23 h 59. Vérifier les valeurs
exactes et le fuseau horaire dans les données de référence avant de les
figer.

Le système doit : - ouvrir automatiquement la période de déclaration ; -
afficher la période concernée ; - permettre la saisie du chiffre
d'affaires et des charges prévues ; - enregistrer les salariés et leurs
rémunérations hebdomadaires si requis ; - calculer les montants selon
les barèmes configurés ; - vérifier les champs obligatoires ; - empêcher
les doublons de déclaration pour une même entreprise et une même période
; - conserver les déclarations envoyées et leur historique ; - gérer les
déclarations tardives et rectificatives.

Une pénalité de retard de 10 % a été mentionnée dans les règles
existantes : la confirmer dans la sauvegarde/les paramètres, la rendre
configurable et ne pas appliquer un autre taux par défaut sans
validation.

Les tranches, exonérations, taux, contributions et règles fiscales
doivent être importés depuis les données existantes et conservés. Ne pas
inventer de barème.

## 16. Bulletins d'imposition automatiques

Après validation ou traitement d'une déclaration, générer
automatiquement le bulletin d'imposition PDF selon les règles
configurées.

Le bulletin doit présenter clairement : - entreprise concernée ; -
période fiscale ; - chiffre d'affaires déclaré ; - charges retenues ; -
base de calcul ; - tranches et taux appliqués ; - exonérations
éventuelles ; - pénalités éventuelles ; - contributions et total dû ; -
date d'émission ; - échéance et statut de paiement ; - référence unique.

Le document est archivé dans l'espace de l'entreprise et consultable par
son dirigeant actuel et les personnels administratifs autorisés.

Les bulletins générés ne doivent pas disparaître après un changement de
dirigeant. Une correction doit produire une nouvelle version et
conserver l'ancienne.

## 17. Notifications Discord aux dirigeants d'entreprise

Les dirigeants doivent recevoir des notifications dans un salon Discord
configuré, avec une mention personnelle de leur compte Discord.

Événements à notifier, selon configuration : - ouverture d'une nouvelle
période de déclaration ; - rappel de l'échéance ; - déclaration
manquante ou en retard ; - pénalité de retard appliquée ; - génération
d'un bulletin d'imposition ; - mise à disposition d'un nouveau document
; - demande de pièces ; - contrôle fiscal ; - réponse ou demande de
l'administration ; - dette ou paiement attendu ; - retard de paiement
; - confirmation de paiement ; - sanction, fermeture ou levée de
fermeture ; - rectification ou décision administrative.

Le message doit être concis, identifier l'entreprise et indiquer
l'action à effectuer. Ne pas publier d'informations financières
confidentielles dans un salon public : utiliser uniquement le canal
privé ou le contenu minimal approprié et renvoyer vers l'espace
authentifié.

### Sécurité du bot et fiabilité

-   Le token du bot Discord est stocké uniquement dans les secrets
    Supabase Edge Functions.
-   Aucun token dans le frontend, le dépôt Git ou les logs.
-   Configurer l'identifiant du serveur et du salon.
-   Utiliser les mentions ciblées (`<@DISCORD_ID>`) et
    `allowed_mentions` pour éviter les mentions globales `@everyone` et
    `@here`.
-   Résoudre le dirigeant actuel au moment de l'envoi, pas depuis un
    ancien identifiant enregistré dans la déclaration.
-   Ne pas réécrire les anciennes notifications déjà envoyées.
-   Créer une file d'attente durable des notifications sortantes avec
    identifiant d'événement, clé d'idempotence, statut, nombre de
    tentatives, dates et erreurs.
-   Prévoir les tentatives de renvoi et une consultation des échecs.
-   Une panne Discord ne doit pas bloquer la création d'une déclaration
    ou d'un bulletin : l'événement reste en attente et sera retenté.
-   Journaliser les envois sans exposer de secrets.

## 18. Sanctions et contentieux des entreprises

Permettre aux personnes habilitées de : - créer une sanction ; -
renseigner le motif, la date, la référence et l'autorité ; - enregistrer
une amende ; - enregistrer une fermeture administrative RP ; - suivre
une contestation ou un litige ; - enregistrer une décision ; - lever ou
modifier une sanction ; - joindre les documents justificatifs.

Toute action doit être historisée. Les sanctions doivent être rattachées
à l'entreprise par `company_id`.

## 19. Calendrier de la Préfecture

Ajouter un calendrier dans l'espace Préfecture avec vues : - journée ; -
semaine ; - mois ; - liste des rendez-vous.

Les agents doivent pouvoir créer un rendez-vous selon leurs permissions,
avec : - nom et prénom du visiteur ; - date de naissance si nécessaire
; - identifiant Discord facultatif ; - entreprise ou organisme ; - motif
; - date et heure ; - durée ; - agent destinataire ; - service ; - notes
; - statut (prévu, confirmé, annulé, terminé, absent, etc.) ; - option «
Visiteur attendu ».

Permettre de modifier, déplacer ou annuler un rendez-vous en conservant
l'historique.

## 20. Disponibilités personnalisables des employés

Chaque employé de la Préfecture peut définir les plages pendant
lesquelles il accepte des rendez-vous, dans la limite de ses
permissions.

Fonctions : - choix des jours ; - plusieurs plages horaires par jour ; -
durée habituelle des rendez-vous ; - indisponibilités exceptionnelles
; - périodes de congé ou de fermeture ; - activation/désactivation
temporaire de la prise de rendez-vous ; - personnalisation des créneaux.

Lors de la création d'un rendez-vous, vérifier les disponibilités et les
conflits. Les administrateurs autorisés peuvent déroger à une
disponibilité, avec justification et journalisation.

## 21. Transmission des visiteurs attendus à la Sécurité

Lorsqu'un rendez-vous comporte l'option « Visiteur attendu » : - créer
ou mettre à jour automatiquement une entrée dans l'espace Sécurité ; -
notifier les agents de sécurité concernés ; - indiquer le nom du
visiteur, le rendez-vous, l'heure, le service, l'agent reçu et le motif
autorisé ; - mettre à jour l'entrée en cas de déplacement ou
d'annulation ; - conserver l'historique des modifications.

La synchronisation doit être en temps réel lorsque possible. Une
annulation ne doit pas supprimer les traces historiques.

## 22. Registre des visiteurs --- espace Sécurité

Créer un registre centralisé avec les statuts : - attendu ; - présent
; - sorti ; - absent au rendez-vous ; - visiteur spontané ; - entrée
annulée.

À l'arrivée, l'agent de sécurité habilité peut enregistrer : - nom ; -
prénom ; - date de naissance ; - identifiant Discord facultatif ; -
entreprise/organisme ; - fonction ou qualité ; - motif de visite ; -
agent et service demandés ; - rendez-vous associé ; - heure d'arrivée
; - agent ayant enregistré l'entrée ; - notes autorisées.

Permettre de rechercher un visiteur et de retrouver son historique selon
les droits d'accès.

La correspondance avec un rendez-vous ou un dossier doit utiliser
plusieurs éléments pertinents. Une correspondance sur le seul nom ne
doit pas être considérée comme certaine. En cas de plusieurs candidats
ou de doute, afficher « Correspondance à vérifier » et demander une
vérification humaine.

## 23. Signalements et alertes rouges

Mettre en place un système de signalement avec niveaux configurables,
par exemple : - information ; - vigilance ; - signalement actif ; -
alerte prioritaire.

Un signalement ne doit être visible qu'aux personnels disposant des
permissions appropriées.

Lors de l'enregistrement d'un visiteur : - rechercher les signalements
actifs accessibles ; - si une correspondance est confirmée par une
vérification appropriée, afficher une alerte visuelle rouge très visible
: « ALERTE ROUGE --- PERSONNE SIGNALÉE » ; - si la correspondance est
incertaine, afficher « Correspondance à vérifier » sans affirmer que la
personne est signalée ; - journaliser la consultation et les décisions
lorsque requis.

Si la personne signalée a aussi un rendez-vous prévu, afficher
simultanément : - l'alerte rouge ; - « RENDEZ-VOUS PRÉVU : OUI » ; -
l'heure ; - l'agent destinataire ; - le service ; - le motif autorisé.

Un rendez-vous ne masque jamais un signalement. Un signalement n'annule
pas automatiquement un rendez-vous. La décision de suite appartient aux
personnes habilitées selon les procédures RP du serveur. Ne pas afficher
les informations de signalement au visiteur.

Prévoir création, modification, validation, expiration et levée des
signalements, avec motif, auteur, date et historique.

## 24. Consignation des objets à l'entrée

Lorsqu'un visiteur remet un objet à la sécurité, enregistrer chaque
objet séparément : - type ; - description ; - marque/référence si connue
; - quantité ; - état apparent ; - heure de consignation ; - agent
responsable ; - emplacement de stockage ; - reçu ou référence de dépôt
; - notes ; - statut.

Statuts possibles : - à restituer ; - consigné ; - restitué ; - non
restitué ; - contesté ; - perdu ou incident.

Un visiteur peut avoir plusieurs objets consignés. Chaque objet possède
son propre suivi et son propre historique.

## 25. Sortie du visiteur et restitution des objets

À la sortie, enregistrer : - heure de départ ; - agent ayant effectué la
sortie ; - observations ; - statut de chaque objet consigné.

Pour chaque objet, l'agent doit indiquer individuellement : - rendu ; -
non rendu ; - rendu partiellement ; - incident ou contestation.

Ne pas permettre de clôturer la consignation sans statut de restitution
pour chaque objet. Si un objet n'est pas rendu, exiger un motif et créer
ou rattacher un incident. Conserver les traces et l'identité des agents
intervenants.

## 26. Dossier visiteur centralisé

Chaque visiteur doit avoir une fiche regroupant, selon les droits : -
identité enregistrée ; - rendez-vous liés ; - passages à la Préfecture
; - entrées et sorties ; - notes ; - signalements accessibles ; - objets
consignés ; - restitutions ; - incidents ; - historique des
modifications.

Ne pas fusionner automatiquement deux personnes sur une simple
ressemblance de nom. Prévoir une procédure de rapprochement contrôlée et
historisée.

## 27. Notes de sécurité

Les agents habilités peuvent ajouter des notes : - horodatées ; -
signées par leur auteur ; - catégorisées ; - avec niveau de
confidentialité ; - rattachées au visiteur, au rendez-vous ou à un
incident.

Les notes historiques ne doivent pas être modifiées silencieusement. Une
correction doit conserver la note d'origine, l'auteur, la date et le
motif.

## 28. Notifications internes Préfecture / Sécurité

Prévoir des notifications dans l'application : - nouveau visiteur
attendu ; - rendez-vous déplacé ou annulé ; - visiteur arrivé ; -
visiteur signalé détecté ou correspondance à vérifier ; - objet consigné
; - objet non restitué ; - incident déclaré ; - visiteur sorti.

Les notifications doivent être adressées aux services et utilisateurs
concernés selon les permissions. Prévoir lecture/non-lu, horodatage et
historique.

## 29. Messagerie interne

Créer une messagerie avec : - messages directs ; - conversations par
service ; - conversations autorisées entre services ; - pièces jointes
privées ; - statut lu/non lu ; - notifications ; - historique ; -
recherche selon les droits.

Les utilisateurs ne doivent pas pouvoir consulter les conversations
privées auxquelles ils ne participent pas. Les pièces jointes doivent
être protégées par des règles de stockage et des URL signées à durée
limitée lorsque nécessaire.

## 30. Notifications dans l'application

Créer un centre de notifications avec : - catégories ; - priorité ; -
date ; - lien vers l'élément concerné ; - statut lu/non lu ; - actions
de marquage ; - préférences de notification selon les permissions et
paramètres.

Les notifications ne doivent jamais divulguer un contenu auquel le
destinataire n'a pas accès.

## 31. Gestion documentaire

Créer une bibliothèque documentaire sécurisée pour : - arrêtés ; - notes
de service ; - contrats ; - avenants ; - bulletins ; - documents fiscaux
; - documents juridiques ; - pièces d'entreprise ; - documents de
sécurité autorisés.

Fonctions : - classement par catégorie ; - recherche ; - métadonnées ; -
auteur et date ; - versionnage ; - archivage ; - droits de consultation
; - téléchargement ou lecture intégrée selon le type de document.

Utiliser Supabase Storage privé. Les chemins de fichiers et les
politiques d'accès doivent être liés aux droits et aux entités
concernées. Ne jamais rendre publics les documents RH, financiers ou de
sécurité.

## 32. Paramètres et administration

Créer un espace d'administration pour configurer : - grades ; - services
; - permissions ; - taux de rémunération ; - primes et bonus ; - règles
fiscales ; - tranches ; - exonérations ; - contributions ; - échéances
; - pénalités ; - modèles de contrats ; - modèles de documents ; -
paramètres Discord ; - catégories et niveaux de signalement ; - durées
et règles de rendez-vous ; - paramètres généraux.

Toute modification sensible doit être autorisée, validée et journalisée.
Les paramètres doivent être stockés dans Supabase et appliqués aux
modules concernés sans devoir modifier le code ou redéployer le
frontend.

Prévoir un historique des versions de paramètres. Un changement de
barème ne doit pas modifier les calculs ou documents historiques déjà
finalisés.

## 33. Journal d'audit

Créer un journal d'audit central pour les opérations sensibles : -
utilisateur et identifiant Discord ; - action ; - entité et identifiant
; - date/heure ; - valeurs avant/après lorsque pertinent ; - origine ou
module ; - motif de l'action si requis ; - résultat.

Le journal doit être protégé contre la modification ou la suppression
par les utilisateurs ordinaires. Les événements doivent être écrits de
manière fiable côté serveur pour les actions critiques.

Ne jamais inscrire de secrets, tokens ou données d'authentification dans
les logs.

## 34. Modèle de données et schéma Supabase

Concevoir un schéma relationnel normalisé, documenté et livré sous forme
de migrations SQL versionnées.

Prévoir les tables nécessaires, notamment : - profils utilisateurs ; -
rôles, grades et services ; - permissions et attributions ; - demandes
et statuts d'accès ; - agents et historique RH ; - contrats, versions,
signatures et avenants ; - heures, taux, primes, bulletins et paiements
; - entreprises ; - dirigeants actuels et historiques ; - accès des
utilisateurs aux entreprises ; - salariés actifs et anciens ; -
déclarations fiscales ; - paramètres fiscaux versionnés ; - bulletins
d'imposition ; - paiements, dettes et sanctions ; - événements et file
de notifications Discord ; - rendez-vous ; - disponibilités et
indisponibilités ; - visiteurs attendus ; - fiches visiteurs et
identités ; - notes ; - signalements et historique ; - objets consignés
et historique de restitution ; - incidents ; - messages et conversations
; - notifications internes ; - documents et versions ; - journal
d'audit.

Les noms définitifs et relations peuvent être optimisés, mais toutes les
fonctionnalités et relations métier de ce cahier des charges doivent
être représentées. Ajouter clés étrangères, contraintes, index et
contraintes d'unicité adaptés.

Utiliser des identifiants stables. Prévoir `company_id` comme référence
centrale des données d'entreprise.

## 35. Sécurité Supabase et Row Level Security

Activer RLS sur toutes les tables exposées au client.

Écrire et tester des politiques pour : - compte en attente ; - agent
approuvé ; - agent consultant ses propres données ; - RH ; - Finance ; -
Direction ; - Sécurité ; - dirigeant d'entreprise ; - ancien dirigeant
; - accès exceptionnel ; - administrateur.

Les politiques doivent être testées avec plusieurs comptes et rôles. Ne
pas faire confiance à un rôle transmis par le frontend ou à une valeur
modifiable par l'utilisateur.

Les opérations privilégiées passent par Edge Functions avec vérification
de l'identité, des permissions et de l'entité cible. Vérifier les
entrées côté serveur.

Protéger aussi : - les routes ; - les requêtes directes ; - les vues et
fonctions SQL ; - les fichiers Storage ; - les téléchargements ; - les
notifications ; - les opérations en temps réel.

Un utilisateur non autorisé ne doit pas pouvoir obtenir les données en
appelant directement l'API Supabase.

## 36. Migration de la sauvegarde JSON existante

Analyser la sauvegarde JSON fournie au projet, notamment
`guichet-fiscal-sauvegarde-2026-11-25-17h14.json`, ainsi que tout autre
fichier source fourni.

Avant d'importer : 1. inventorier les clés, tableaux et objets ; 2.
identifier les paramètres, barèmes, contrats, entreprises, salariés,
déclarations et relations ; 3. documenter le mapping JSON vers les
tables Supabase ; 4. identifier les données manquantes ou ambiguës ; 5.
conserver les valeurs et identifiants existants quand ils sont
exploitables ; 6. signaler les éléments non mappables au lieu de les
supprimer ou de les inventer.

La migration doit être : - reproductible ; - idempotente (pas de
doublons si elle est relancée) ; - transactionnelle lorsque possible ; -
accompagnée d'un rapport ; - testable sur une copie avant production.

Ne pas remplacer les règles fiscales existantes par des valeurs
inventées. Ne pas écraser les données déjà présentes sans procédure
explicite.

## 37. Synchronisation en temps réel

Utiliser Supabase Realtime lorsque cela apporte une vraie valeur : -
notifications ; - rendez-vous et visiteurs attendus ; - changements de
statut ; - messagerie ; - mises à jour autorisées des dossiers.

Ne diffuser que les données que chaque utilisateur est autorisé à
recevoir. Les événements Realtime ne doivent pas contourner RLS. Prévoir
un rafraîchissement de secours si la connexion temps réel échoue.

## 38. Génération et consultation des PDF

Les PDF doivent être lisibles, structurés et adaptés à l'impression.
Prévoir : - références uniques ; - dates ; - identité de l'entité ; -
pagination si nécessaire ; - versions ; - archivage ; - accès contrôlé.

Le lecteur intégré doit permettre la consultation sans téléchargement
forcé. Le téléchargement reste possible pour les utilisateurs autorisés.

Ne jamais modifier un PDF final signé ou émis sans produire une nouvelle
version et conserver l'ancienne.

## 39. Conservation, sauvegardes et intégrité

Définir une politique de sauvegarde et de restauration Supabase.
Documenter la procédure de restauration et les limites du plan utilisé.

Ne pas supprimer automatiquement les historiques RH, financiers,
fiscaux, contrats, bulletins, documents, dirigeants, visiteurs,
signalements, consignations ou audits sans règle explicite et validée.

Prévoir les mécanismes d'archivage et les durées configurables si
nécessaire. Les opérations de suppression sensibles doivent être
restreintes et auditées.

## 40. Gestion des erreurs et robustesse

Prévoir : - validation frontend et backend ; - messages d'erreur
compréhensibles ; - gestion des expirations de session ; - reprise après
perte de réseau ; - prévention des doubles soumissions ; - idempotence
des opérations sensibles ; - transactions pour les opérations
multi-étapes ; - journalisation technique sans secrets ; - états de
chargement ; - mécanisme de reprise des tâches en échec.

Une panne Discord ne doit pas empêcher les traitements métier. Une
erreur de génération PDF ne doit pas faire perdre la déclaration ou le
contrat : conserver l'enregistrement et permettre une nouvelle
génération.

## 41. Tests obligatoires

Écrire des tests unitaires, d'intégration et, pour les parcours
essentiels, des tests de bout en bout.

Tester au minimum :

### Authentification et permissions

-   nouveau compte en attente ;
-   approbation ;
-   suspension ;
-   permissions indépendantes du grade ;
-   accès refusé aux données financières ;
-   accès direct à une route interdite ;
-   accès direct à l'API et au Storage ;
-   accès d'un ancien dirigeant après changement.

### RH et contrats

-   création d'agent ;
-   génération de contrat avec le modèle JSON ;
-   lecture intégrée ;
-   signature par le bon destinataire ;
-   refus de signature par un autre utilisateur ;
-   contre-signature ;
-   versionnage et avenant ;
-   archivage.

### Heures et paie

-   calcul ;
-   validation ;
-   génération PDF ;
-   conservation des anciens montants après changement de taux.

### Entreprises et fiscalité

-   création d'entreprise ;
-   plusieurs entreprises pour un dirigeant ;
-   changement de patron sans perte de données ;
-   conservation des anciens dirigeants ;
-   conservation des anciens salariés ;
-   déclaration hebdomadaire ;
-   absence de doublon ;
-   retard et pénalité configurée ;
-   calcul à partir des paramètres existants ;
-   génération et archivage du bulletin ;
-   accès du nouveau dirigeant aux documents historiques ;
-   notification Discord ;
-   panne Discord et reprise de la file.

### Calendrier et sécurité

-   définition des disponibilités ;
-   conflit de créneaux ;
-   création, déplacement et annulation ;
-   transmission d'un visiteur attendu ;
-   visiteur avec rendez-vous ;
-   visiteur sans rendez-vous ;
-   correspondance ambiguë ;
-   signalement confirmé et alerte rouge ;
-   affichage simultané du signalement et du rendez-vous ;
-   plusieurs objets consignés ;
-   restitution complète et partielle ;
-   objet non rendu et incident ;
-   clôture impossible sans statut de chaque objet ;
-   conservation de l'historique.

### Documents et audit

-   accès autorisé/refusé ;
-   versionnage ;
-   stockage privé ;
-   audit des actions sensibles.

## 42. Déploiement GitHub Pages

Configurer le dépôt et GitHub Actions : - installation reproductible des
dépendances ; - lint ; - vérification TypeScript ; - tests ; - build ; -
déploiement uniquement si les vérifications réussissent.

Configurer correctement le chemin de base Vite pour GitHub Pages et
vérifier que les ressources statiques et routes fonctionnent après
publication.

Documenter les variables publiques nécessaires au frontend et les
secrets serveur à configurer dans Supabase. Aucun secret ne doit être
commité.

Fournir une procédure claire pour : - créer le projet Supabase ; -
exécuter les migrations ; - configurer OAuth Discord ; - configurer les
URL de redirection ; - configurer les secrets Edge Functions ; -
configurer le bot Discord ; - connecter le dépôt GitHub ; - activer
GitHub Pages ; - déployer et vérifier le site.

## 43. Organisation du code

Organiser le projet par domaines fonctionnels, avec séparation claire
entre : - composants UI ; - pages ; - logique métier ; - services
Supabase ; - types ; - validation ; - hooks ; - permissions ; -
fonctions serveur ; - tests.

Éviter les composants monolithiques et la duplication de logique.
Centraliser les règles de calcul et d'autorisation. Utiliser TypeScript
de manière stricte et des types partagés cohérents avec le schéma de
base.

## 44. Méthode de travail attendue de Claude

Avant de coder : 1. inspecter le dépôt et les fichiers existants ; 2.
lire intégralement ce cahier des charges ; 3. analyser réellement la
sauvegarde JSON et le modèle de contrat ; 4. inventorier ce qui existe
déjà ; 5. identifier les écarts et les risques ; 6. proposer une
architecture et un plan par étapes ; 7. lister les questions réellement
bloquantes sans en inventer.

Ensuite, avancer par étapes vérifiables : 1. structure du projet et
design system ; 2. Supabase, schéma et migrations ; 3. authentification
et permissions ; 4. tableau de bord et espaces ; 5. RH et contrats ; 6.
heures et rémunérations ; 7. entreprises et fiscalité ; 8. notifications
Discord ; 9. calendrier et disponibilités ; 10. sécurité et visiteurs ;
11. messagerie et documents ; 12. audit, tests et durcissement ; 13.
déploiement GitHub Pages.

À chaque étape : - implémenter réellement les fonctionnalités ; -
exécuter les tests ; - corriger les erreurs ; - mettre à jour la
documentation ; - indiquer clairement ce qui est terminé, en cours ou
bloqué ; - ne pas prétendre qu'une fonctionnalité est terminée si elle
n'est pas testée.

Si tu as accès au dépôt, travaille directement dans celui-ci. Ne
remplace pas les fichiers existants sans les avoir inspectés. Fais des
modifications progressives et conserve les éléments déjà fonctionnels.

## 45. Règles non négociables et résultat attendu

1.  Toutes les fonctionnalités demandées doivent être présentes et
    reliées à une vraie logique métier.
2.  Aucune donnée financière ne doit être accessible à un utilisateur
    non autorisé.
3.  L'entreprise et son espace sont indépendants du compte Discord de
    son dirigeant.
4.  Le changement de dirigeant ne supprime ni ne réinitialise aucun
    historique.
5.  Les salariés sortants restent consultables dans les anciens
    effectifs.
6.  Les anciens bulletins et documents restent inchangés.
7.  Les notifications Discord mentionnent le dirigeant actuel au moment
    de l'envoi.
8.  Les notifications en échec sont conservées et retentées.
9.  Les rendez-vous et visiteurs attendus sont synchronisés avec
    l'espace Sécurité.
10. Les signalements confirmés déclenchent une alerte rouge, sans être
    masqués par un rendez-vous.
11. Chaque objet consigné possède un suivi de restitution individuel.
12. Les modèles et paramètres issus du JSON doivent être préservés, sans
    inventer de barèmes.
13. Les signatures sont des signatures internes au RP, avec traçabilité,
    sans prétention de qualification juridique réelle.
14. Les secrets restent exclusivement côté serveur.
15. Les contrôles d'accès sont appliqués dans Supabase et côté serveur,
    pas seulement dans l'interface.
16. Les actions sensibles sont auditées.
17. Les données historiques ne sont jamais supprimées ou recalculées
    silencieusement.
18. Le site doit être réellement déployable sur GitHub Pages et
    opérationnel avec Supabase.

**Livrable final :** une application web complète, sécurisée,
responsive, documentée, testée et déployable, avec ses migrations SQL,
ses fonctions serveur, ses tests, sa procédure d'installation et sa
procédure de déploiement.

Commence par l'audit du dépôt et l'analyse du JSON. Ne commence pas par
fabriquer une maquette avec des données fictives.
