import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, BookOpen, Siren, CircleHelp, FileImage, Inbox, KeyRound, ListChecks, PiggyBank, Scale, Users, Wallet } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { Alert, Badge } from '@/components/ui/Feedback';
import { REQUEST_STATUS, URGENCY, type RequestStatus, type Urgency } from './api';

const SECTIONS = [
  { id: 'acces', title: 'Accéder à l’espace du service', icon: KeyRound },
  { id: 'budget', title: 'Comprendre le budget du service', icon: Wallet },
  { id: 'demande', title: 'Faire une demande de moyens', icon: Inbox },
  { id: 'suivi', title: 'Suivre une demande', icon: ListChecks },
  { id: 'decision', title: 'Lire la décision', icon: Scale },
  { id: 'economies', title: 'Les économies du service', icon: PiggyBank },
  { id: 'bulletins', title: 'Bulletins et notifications Discord', icon: BellRing },
  { id: 'membres', title: 'Gérer les accès', icon: Users },
  { id: 'crise', title: 'Gestion de crise ORSEC / NOVI', icon: Siren },
  { id: 'faq', title: 'Questions fréquentes', icon: CircleHelp },
] as const;

const STATUS_HELP: [RequestStatus, string][] = [
  ['recue', 'La demande est arrivée aux finances et attend leur décision.'],
  ['precisions', 'Les finances vous posent une question : répondez dans « Échanges », la demande leur revient aussitôt.'],
  ['a_valider', 'Une décision est proposée, mais elle dépasse le seuil de double validation : une seconde personne des finances doit la confirmer. Rien n’est prélevé avant.'],
  ['accordee', 'Tous les articles sont accordés.'],
  ['partielle', 'Une partie seulement est accordée (quantité ou prix réduits, ou articles refusés) : le motif est indiqué sous chaque article.'],
  ['refusee', 'Rien n’est accordé ; les observations des finances expliquent pourquoi.'],
  ['annulee', 'La demande a été close sans décision (par le service ou par les finances). Elle reste dans l’historique.'],
];

const URGENCY_HELP: [Urgency, string][] = [
  ['normale', 'Besoin courant, traité dans l’ordre d’arrivée.'],
  ['prioritaire', 'Besoin important pour le fonctionnement du service.'],
  ['urgente', 'Besoin immédiat (sécurité, mission bloquée). À réserver aux vraies urgences.'],
];

function Section({ id, children }: { id: (typeof SECTIONS)[number]['id']; children: ReactNode }) {
  const s = SECTIONS.find((x) => x.id === id)!;
  const n = SECTIONS.indexOf(s) + 1;
  return (
    <div id={id} className="scroll-mt-20">
      <Card title={`${n}. ${s.title}`} icon={<s.icon />}>
        <div className="space-y-3 text-sm leading-relaxed [&_li]:ml-5 [&_ol]:list-decimal [&_ol]:space-y-1.5 [&_ul]:list-disc [&_ul]:space-y-1">{children}</div>
      </Card>
    </div>
  );
}

/** Manuel d'utilisation de l'espace d'un service public (budget, enveloppes, demandes de moyens). */
export function ManualPage() {
  const { budgetAccounts } = useAuth();
  const mine = budgetAccounts[0];
  return (
    <>
      <PageHeader eyebrow="Service public" title="Manuel des services publics"
        subtitle="Tout ce qu’un service public doit savoir pour suivre son budget, obtenir des moyens auprès des finances et répondre à un dispositif de crise ORSEC / NOVI." />
      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Sommaire" className="lg:sticky lg:top-20 lg:self-start">
          <Card title="Sommaire" icon={<BookOpen />}>
            <ol className="space-y-1 text-sm">{SECTIONS.map((s, i) => (
              <li key={s.id}><a href={`#${s.id}`} className="block rounded-md px-2 py-1 hover:bg-surface-2"
                onClick={(e) => { e.preventDefault(); document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                {i + 1}. {s.title}</a></li>))}</ol>
          </Card>
        </nav>

        <div className="space-y-6">
          <Alert tone="info" title="En bref">
            Votre service n’a pas de compte bancaire : il dispose d’<strong>enveloppes</strong> allouées par les finances. Pour obtenir du matériel, des véhicules
            ou des crédits, vous faites une <strong>demande de moyens</strong> ; les finances l’accordent (en tout ou en partie) ou la refusent, et le montant accordé
            est prélevé sur l’enveloppe du service. Tout est suivi dans le site et annoncé sur Discord. En cas de crise, la Préfecture peut aussi engager votre service
            dans un <strong>dispositif ORSEC ou NOVI</strong> : préparez dès maintenant votre <strong>fiche de préparation</strong> (partie 9).
            {mine && <> <Link className="font-medium underline" to={`/budget/compte/${mine.account_id}`}>Ouvrir l’espace {mine.name}</Link>.</>}
          </Alert>

          <Section id="acces">
            <ol>
              <li>Connectez-vous au site avec <strong>Discord</strong> (bouton « Se connecter avec Discord »).</li>
              <li>L’accès est donné à votre <strong>identifiant Discord</strong> par le responsable du service ou par les finances. Dès qu’il est ajouté,
                votre service apparaît dans le menu, rubrique <strong>« Mes services publics »</strong>.</li>
              <li>Première connexion ? Sur l’écran de demande d’accès, choisissez <strong>« Service public »</strong> et indiquez le nom de votre service :
                les finances sont prévenues et vous donnent l’accès.</li>
              <li>Pas besoin d’être agent de la Préfecture : un compte en attente de validation suffit pour accéder à l’espace de son service.</li>
            </ol>
            <p className="text-muted">Vous ne voyez pas votre service ? Vérifiez que vous êtes connecté avec le bon compte Discord, puis demandez au responsable
              de vérifier l’identifiant saisi (appui long sur votre profil Discord → « Copier l’identifiant »).</p>
          </Section>

          <Section id="budget">
            <p>La page du service présente le budget sous forme d’<strong>enveloppes</strong>, c’est-à-dire des plafonds de dépense :</p>
            <ul>
              <li><strong>Salaires</strong> : sert aux demandes de nature « Salaires » et au versement des salaires.</li>
              <li><strong>Moyens</strong> : sert à toutes les autres demandes (équipement, véhicules, autre).</li>
              <li><strong>Économies</strong> : l’argent mis de côté par le service (voir la partie 6).</li>
              <li>D’autres enveloppes peuvent être créées par les finances (Formation, Réserve…).</li>
            </ul>
            <p>Sur chaque enveloppe :</p>
            <ul>
              <li>le <strong>grand montant</strong> est ce qui reste disponible ;</li>
              <li><strong>Consommé</strong> : ce qui a déjà été dépensé ;</li>
              <li><strong>Demandes en attente</strong> : le total des demandes pas encore décidées (en orange s’il dépasse le disponible).</li>
            </ul>
            <p>« Historique des enveloppes » liste chaque mouvement : allocations des finances, réductions, demandes accordées, salaires versés, mises de côté.
              Rien n’y est jamais modifié ni supprimé.</p>
            <p className="text-muted">Seules les finances peuvent allouer ou réduire une enveloppe. Le service, lui, demande des moyens.</p>
          </Section>

          <Section id="demande">
            <ol>
              <li>Sur la page du service, appuyez sur <strong>« Nouvelle demande de moyens »</strong>.</li>
              <li>Ajoutez un article par besoin : <strong>désignation</strong>, <strong>quantité</strong> et <strong>prix à l’unité</strong> (nombres entiers, en euros).
                « Ajouter un article » pour en mettre plusieurs ; le montant total se calcule tout seul.</li>
              <li>Choisissez la <strong>nature</strong> : Équipement &amp; moyens, Véhicules, Salaires ou Autre. Une demande « Salaires » sera prise sur l’enveloppe
                Salaires, toutes les autres sur l’enveloppe Moyens.</li>
              <li>Choisissez la <strong>priorité</strong> (obligatoire) :
                <ul className="mt-1">{URGENCY_HELP.map(([u, t]) => (
                  <li key={u}><span className={`mr-1.5 inline-block rounded-full border px-2 text-xs font-semibold ${URGENCY[u].badge}`}>{URGENCY[u].label}</span>{t}</li>))}</ul></li>
              <li>Rédigez la <strong>justification</strong> : pourquoi ces moyens sont nécessaires (effectifs concernés, missions, état du matériel actuel…).
                Une demande bien justifiée est traitée plus vite et plus souvent accordée.</li>
              <li>Appuyez sur <strong>« Envoyer la demande »</strong>. Elle reçoit un numéro, les finances sont prévenues et un bulletin est publié sur Discord.</li>
            </ol>
            <Alert tone="info">Vérifiez le disponible de l’enveloppe avant d’envoyer : une demande plus élevée que l’enveloppe n’est pas interdite,
              mais les finances devront d’abord l’allouer ou la réduire.</Alert>
          </Section>

          <Section id="suivi">
            <p>Toutes les demandes du service sont listées sur sa page (« Demandes de moyens ») ; appuyez sur une ligne pour l’ouvrir.</p>
            <ul className="!list-none !ml-0 space-y-2">{STATUS_HELP.map(([s, t]) => (
              <li key={s} className="!ml-0 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-3">
                <span className="w-40 shrink-0"><Badge tone={REQUEST_STATUS[s].tone}>{REQUEST_STATUS[s].label}</Badge></span><span>{t}</span></li>))}</ul>
            <p><strong>Échanges</strong> : tant que la demande est ouverte, vous pouvez écrire aux finances depuis la demande (ajouter une information,
              répondre à une question). Les messages du service et des finances s’affichent dans des couleurs différentes.</p>
            <p><strong>Annuler</strong> : tant qu’elle n’est pas décidée, un membre du service peut annuler la demande (« Annuler la demande »), par exemple si
              le besoin a disparu ou pour la refaire autrement.</p>
          </Section>

          <Section id="decision">
            <p>Les finances décident <strong>article par article</strong> : elles peuvent accorder la quantité et le prix demandés, les réduire ou refuser
              un article, avec un motif. La demande affiche alors :</p>
            <ul>
              <li>pour chaque article, le demandé et l’<strong>accordé</strong> (en orange s’il a été réduit, en rouge s’il est refusé) ;</li>
              <li>le <strong>montant demandé</strong> et les <strong>crédits accordés</strong> ;</li>
              <li>les <strong>observations des finances</strong> ;</li>
              <li>qui a décidé, quand, et sur quelle enveloppe le montant a été prélevé.</li>
            </ul>
            <p>Le montant accordé est prélevé sur l’enveloppe du service : <strong>Moyens</strong> (ou Salaires pour une demande de salaires),
              ou bien sur les <strong>Économies</strong> du service si les finances le choisissent.</p>
            <p>La mention <strong>« versé par la Préfecture »</strong> indique que la Préfecture a aussi payé la somme depuis son compte ;
              <strong> « sans virement »</strong> indique que seule l’enveloppe a été prélevée. Pour une demande de moyens, c’est par défaut l’enveloppe seule qui est prélevée.</p>
            <p className="text-muted">Au-delà d’un certain montant, la décision doit être confirmée par une seconde personne des finances
              (statut « Seconde validation ») avant tout prélèvement.</p>
          </Section>

          <Section id="economies">
            <p>La case <strong>« Économies du service »</strong> est la cagnotte du service : de l’argent mis de côté pour plus tard.</p>
            <ul>
              <li>Ce sont les <strong>finances</strong> qui ajoutent aux économies : un nouveau budget, ou le budget non dépensé d’une enveloppe.</li>
              <li>Un <strong>plafond mensuel</strong> peut limiter ce qui est mis de côté chaque mois ; la jauge montre où en est le mois en cours.</li>
              <li>Les économies servent de deux façons : reversées sur l’enveloppe Salaires ou Moyens, ou <strong>prélevées directement</strong> pour payer
                une demande de moyens accordée.</li>
            </ul>
            <p>Vous voulez que votre demande soit payée sur vos économies plutôt que sur l’enveloppe Moyens ? Dites-le dans la justification ou dans les échanges.</p>
          </Section>

          <Section id="bulletins">
            <p>Chaque étape produit un <strong>bulletin</strong> (une image officielle) : demande de moyens, décision budgétaire, états de paye.
              Ils sont archivés dans la carte « Bulletins » de la demande et du service, et publiés sur Discord.</p>
            <p>Les notifications destinées au service (décision, précisions demandées, fonds reçus) partent dans le salon Discord du service
              s’il en a un, en mentionnant son rôle Discord. Vous les retrouvez aussi dans la cloche du site.</p>
          </Section>

          <Section id="membres">
            <p>La carte « Accès à l’espace du service » liste les personnes qui ont accès, avec leur rôle :</p>
            <ul>
              <li><strong>Responsable</strong> : peut ajouter et retirer des membres. Les responsables sont nommés par les finances.</li>
              <li><strong>Membre</strong> : consulte le budget, fait et suit les demandes, participe à la gestion de crise et peut modifier la fiche de préparation du service.</li>
            </ul>
            <p>Pour ajouter quelqu’un : « Ajouter », puis son nom et son identifiant Discord. Pensez à retirer l’accès des personnes qui quittent le service.</p>
          </Section>

          <Section id="crise">
            <p>La Préfecture peut déclencher un <strong>dispositif de gestion de crise</strong> (ORSEC ou NOVI) et y engager un ou plusieurs services.
              Chaque service tient à l’avance une <strong>fiche de préparation</strong> pour que la Préfecture n’ait rien à redemander le jour J.</p>
            <h3 className="pt-1 font-semibold">a) Avant toute crise : la fiche de préparation</h3>
            <ol>
              <li>Sur la page du service, appuyez sur <strong>« ORSEC / NOVI »</strong>, puis sur <strong>« Fiche de préparation »</strong>
                {mine && <> (<Link className="underline" to={`/crise/fiche/${mine.account_id}`}>ouvrir la fiche de {mine.name}</Link>)</>}.</li>
              <li><strong>Représentant principal</strong> (obligatoire) : grade, nom, prénom, téléphone professionnel ou contact RP, fonction et service d’appartenance.
                Adresse électronique et observations sont facultatives.</li>
              <li><strong>Compte du représentant sur le site</strong> : choisissez-le parmi les membres du service. C’est ce qui lui permet d’agir pendant une crise
                (accuser réception, déclarer la mobilisation, transmettre des comptes rendus). Faites de même pour le <strong>suppléant</strong> si vous en désignez un
                (grade, nom, prénom, téléphone et fonction sont alors obligatoires).</li>
              <li><strong>Consignes permanentes</strong> : mobilisation interne, permanence, rappel des agents, organisation hiérarchique, transmission des informations…</li>
              <li><strong>Moyens mobilisables</strong> : effectif, encadrement, spécialités, disponibilité, puis le matériel (véhicules, équipements, matériels spécialisés,
                moyens de communication, autres) avec les quantités.</li>
              <li><strong>Observations</strong> : contraintes, besoins particuliers, difficultés possibles, capacités spécifiques.</li>
            </ol>
            <p>Tous les <strong>membres</strong> du service peuvent modifier la fiche ; tenez-la à jour (changement de représentant, matériel en panne…).
              La Préfecture la consulte à tout moment.</p>
            <h3 className="pt-1 font-semibold">b) Quand un dispositif est activé</h3>
            <ul>
              <li>Un <strong>onglet rouge « ORSEC / NOVI »</strong> apparaît dans le menu, rubrique « Mes services publics », et un bandeau rouge s’affiche sur la page du service.
                Vous êtes aussi prévenus dans la cloche du site et sur Discord (mention du rôle du service).</li>
              <li><strong>Situation</strong> : type, niveau de mobilisation, zone, autorité responsable, et les <strong>consignes de la Préfecture</strong>
                (générales et particulières à votre service). Elles ne sont pas modifiables. La <strong>fiche du dispositif</strong> précise le scénario,
                la gravité, les lieux concernés, l’origine de l’alerte et les informations propres au risque (incendie, inondation, site industriel, menace…).</li>
              <li><strong>Accuser réception</strong> : un membre du service appuie sur « Accuser réception » dès qu’il a pris connaissance du dispositif.</li>
              <li><strong>Carte</strong> : carte opérationnelle tenue par la Préfecture (zones, périmètres, itinéraires, icônes et annotations). Zoomez et déplacez-vous
                à la souris ou au doigt ; touchez un élément pour lire son titre, sa description et son image. Elle se met à jour en direct et n’est pas modifiable par les services.</li>
              <li><strong>Missions</strong> : chaque mission attribuée (priorité, objectif, responsable, échéance, consignes, documents). Mettez à jour son état avec
                « Actualiser l’état » : prise en compte, en cours, terminée, bloquée ou nécessitant une intervention préfectorale (la Préfecture est alors alertée immédiatement).</li>
              <li><strong>Mobilisation</strong> : déclarez l’effectif réellement mobilisé, les véhicules et moyens disponibles ou indisponibles, le délai et les difficultés.
                Refaites la déclaration à chaque changement : la Préfecture la voit en direct.</li>
              <li><strong>Comptes rendus</strong> : objet, description, difficultés, besoins et état de la situation. Choisissez une <strong>mission concernée</strong>
                pour en rendre compte : le compte rendu apparaît alors sous la mission. La date, l’heure et l’auteur sont ajoutés automatiquement.</li>
              <li><strong>Communication</strong> : annonces de la Préfecture (les plus importantes sont encadrées en rouge), messages adressés à votre service,
                et le bouton <strong>« Transmettre une demande à la Préfecture »</strong> (manque de moyens, renfort, clarification, coordination…). La réponse arrive dans le même fil.</li>
              <li><strong>Documents</strong> : arrêtés, notes, cartographies… mis à disposition de votre service.</li>
            </ul>
            <Alert tone="info">Tous les <strong>membres</strong> du service peuvent accuser réception, déclarer la mobilisation, mettre à jour les missions et écrire à la Préfecture.
              Le <strong>représentant désigné</strong> reste l’interlocuteur principal de la Préfecture.</Alert>
            <h3 className="pt-1 font-semibold">c) À la clôture</h3>
            <p>Quand la Préfecture clôture le dispositif, l’onglet disparaît du menu et plus rien ne peut être envoyé. Tout reste consultable dans
              « ORSEC / NOVI » → <strong>Archives</strong> (consignes, missions, comptes rendus, échanges, historique).</p>
          </Section>

          <Section id="faq">
            <dl className="space-y-3">
              {([
                ['Pourquoi ma demande est-elle « accordée en partie » ?', 'Les finances ont réduit une quantité, un prix, ou refusé un article. Le motif est écrit sous l’article concerné.'],
                ['Puis-je modifier une demande envoyée ?', 'Non. Écrivez aux finances dans « Échanges » pour ajouter une précision, ou annulez la demande et refaites-la.'],
                ['L’enveloppe est vide, que faire ?', 'Faites quand même la demande en expliquant le besoin : les finances peuvent allouer l’enveloppe, utiliser vos économies ou autoriser un dépassement.'],
                ['Qui voit nos demandes ?', 'Les membres du service et les agents des finances de la Préfecture.'],
                ['Pourquoi je ne peux pas accuser réception ou envoyer un compte rendu ?', 'Seuls les membres du service peuvent le faire : vérifiez que votre compte Discord est bien ajouté au service (demandez à un responsable).'],
                ['Je ne vois pas l’onglet ORSEC / NOVI.', 'Il n’apparaît que lorsqu’un dispositif engageant votre service est actif. La fiche de préparation et les archives restent accessibles par le bouton « ORSEC / NOVI » de la page du service.'],
                ['Je ne reçois pas les notifications Discord.', 'Le salon Discord du service est réglé par les finances : demandez-leur de vérifier le webhook et le rôle du service.'],
              ] as const).map(([q, a]) => (
                <div key={q}><dt className="font-semibold">{q}</dt><dd className="text-muted">{a}</dd></div>))}
            </dl>
          </Section>

          <p className="flex items-center gap-2 text-xs text-muted"><FileImage className="h-4 w-4" />Outil interne au jeu de rôle — sans valeur juridique réelle.</p>
        </div>
      </div>
    </>
  );
}
