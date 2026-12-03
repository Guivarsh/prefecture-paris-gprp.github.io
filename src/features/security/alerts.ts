/** Alertes de sécurité déclenchées à la main : types et mesures pré-remplies. */
export type AlertKind = 'intrusion' | 'individu_dangereux' | 'arme' | 'agression' | 'colis_suspect' | 'incendie' | 'rassemblement' | 'autre';
export type AlertScope = 'securite' | 'prefecture';

export interface AlertIndividual { description: string; signes?: string | null; arme?: boolean }
export interface SecurityAlert {
  id: string; ref: string; kind: AlertKind; scope: AlertScope; situation: string; location: string | null;
  individuals: AlertIndividual[]; measures: string[]; status: 'active' | 'levee';
  raised_by_name: string | null; raised_at: string; lifted_by_name: string | null; lifted_at: string | null; lift_note: string | null;
}

export const ALERT_KINDS: { kind: AlertKind; label: string; emoji: string; measures: string[] }[] = [
  { kind: 'intrusion', label: 'Intrusion', emoji: '🚪', measures: [
    'Fermer et verrouiller les accès du secteur', 'Ne pas intervenir seul : attendre un binôme', 'Signaler toute présence suspecte à la Sécurité',
    'Accompagner les visiteurs vers un lieu sûr'] },
  { kind: 'individu_dangereux', label: 'Individu dangereux', emoji: '⚠️', measures: [
    'Ne pas intervenir seul : attendre un binôme', 'Garder ses distances et ne pas provoquer', 'Éloigner le public et les visiteurs',
    'Transmettre position et déplacements à la Sécurité'] },
  { kind: 'arme', label: 'Personne armée', emoji: '🔫', measures: [
    'Se mettre à l’abri immédiatement, s’enfermer si possible', 'Ne pas s’approcher, ne pas tenter de désarmer', 'Silence radio sauf information utile',
    'Appeler les renforts (police / GIGN)', 'Bloquer les accès sans s’exposer'] },
  { kind: 'agression', label: 'Agression', emoji: '🥊', measures: [
    'Porter assistance à la victime si possible sans danger', 'Séparer les personnes et éloigner les témoins', 'Appeler les secours si blessé',
    'Relever les identités des témoins'] },
  { kind: 'colis_suspect', label: 'Colis suspect', emoji: '📦', measures: [
    'Ne pas toucher ni déplacer l’objet', 'Établir un périmètre de sécurité', 'Évacuer la zone proche',
    'Couper les radios et téléphones à proximité', 'Prévenir les démineurs'] },
  { kind: 'incendie', label: 'Incendie / évacuation', emoji: '🔥', measures: [
    'Évacuer par les escaliers, jamais par l’ascenseur', 'Fermer portes et fenêtres derrière soi', 'Rejoindre le point de rassemblement',
    'Ne pas revenir en arrière', 'Appeler les pompiers (BSPP)'] },
  { kind: 'rassemblement', label: 'Rassemblement hostile', emoji: '📢', measures: [
    'Fermer les accès publics', 'Ne pas répondre aux provocations', 'Interdire les sorties par l’entrée principale',
    'Tenir la Sécurité informée de l’évolution'] },
  { kind: 'autre', label: 'Autre', emoji: '🚨', measures: ['Rester calme et suivre les consignes de la Sécurité', 'Signaler toute information utile'] },
];
export const kindOf = (k: AlertKind) => ALERT_KINDS.find((x) => x.kind === k) ?? ALERT_KINDS[ALERT_KINDS.length - 1]!;
export const SCOPE_LABEL: Record<AlertScope, string> = { securite: 'Sécurité uniquement', prefecture: 'Toute la Préfecture' };
