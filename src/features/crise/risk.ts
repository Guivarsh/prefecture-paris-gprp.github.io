import type { Famille } from './api';

/**
 * Champs spécifiques à chaque famille de risque. Le moteur de dispositif est
 * unique : seule cette liste change l'affichage du formulaire. Tous les champs
 * sont facultatifs.
 */
export interface RiskField { key: string; label: string; kind?: 'text' | 'textarea' | 'number' | 'date' | 'select'; options?: [string, string][]; wide?: boolean }

const area = (key: string, label: string): RiskField => ({ key, label, kind: 'textarea', wide: true });
const sel = (key: string, label: string, options: [string, string][]): RiskField => ({ key, label, kind: 'select', options });
const num = (key: string, label: string): RiskField => ({ key, label, kind: 'number' });
const txt = (key: string, label: string): RiskField => ({ key, label });

const EVALUATION: [string, string][] = [['en_cours', 'En cours'], ['terminee', 'Terminée'], ['a_completer', 'À compléter']];

export const FAMILLES: Record<Famille, { label: string; fields: RiskField[] }> = {
  generique: { label: 'Générique (sans champs spécifiques)', fields: [] },
  ordre_public: { label: 'Ordre public et sécurité', fields: [
    txt('type_evenement', 'Type d’événement'), num('participants', 'Participants estimés'), txt('organisateur', 'Organisateur ou meneurs'),
    area('itineraire', 'Itinéraire ou périmètre'), area('points_sensibles', 'Points sensibles'), area('risques', 'Risques identifiés'),
    sel('etat_ordre_public', 'État de l’ordre public', [['calme', 'Calme'], ['tendu', 'Tendu'], ['troubles', 'Troubles en cours'], ['retour_calme', 'Retour au calme']]),
  ] },
  secours: { label: 'Secours aux personnes', fields: [
    txt('type_evenement', 'Type d’événement'), num('victimes', 'Victimes déclarées'), num('impliques', 'Personnes impliquées'),
    area('capacites', 'Capacités d’accueil et hospitalières'), area('besoins', 'Besoins d’assistance'),
    sel('prise_en_charge', 'État de la prise en charge', [['en_cours', 'En cours'], ['partielle', 'Partielle'], ['terminee', 'Terminée']]),
  ] },
  naturel: { label: 'Risque naturel', fields: [
    sel('phenomene', 'Type de phénomène', [['Inondation', 'Inondation / crue'], ['Tempête', 'Tempête'], ['Canicule', 'Canicule'], ['Grand froid', 'Grand froid'],
      ['Neige / verglas', 'Neige / verglas'], ['Séisme', 'Séisme'], ['Mouvement de terrain', 'Mouvement de terrain'], ['Feu d’espace naturel', 'Feu d’espace naturel'], ['Autre', 'Autre']]),
    sel('intensite', 'Intensité estimée', [['faible', 'Faible'], ['moderee', 'Modérée'], ['forte', 'Forte'], ['extreme', 'Extrême']]),
    area('zone_touchee', 'Zone touchée'),
    sel('evolution', 'Évolution de la situation', [['stable', 'Stable'], ['amelioration', 'En amélioration'], ['aggravation', 'En aggravation'], ['incertaine', 'Incertaine']]),
    area('risque_population', 'Risque pour la population'), area('infrastructures', 'Infrastructures concernées'),
    area('evacuations', 'Évacuations éventuelles'), area('hebergement', 'Besoins en hébergement et assistance'),
  ] },
  incendie: { label: 'Incendie', fields: [
    txt('type_batiment', 'Type de bâtiment ou de zone'), txt('nature_incendie', 'Nature de l’incendie'),
    sel('propagation', 'État de la propagation', [['circonscrit', 'Circonscrit'], ['en_cours', 'En cours de propagation'], ['non_maitrise', 'Non maîtrisé'], ['eteint', 'Éteint']]),
    area('risque_voisins', 'Risque de propagation aux bâtiments voisins'), area('personnes_exposees', 'Personnes potentiellement exposées'),
    area('dommages', 'Dommages constatés'), area('besoins_secours', 'Besoins de secours'), txt('etat_situation', 'État de la situation'),
  ] },
  accident: { label: 'Accident ou catastrophe collective', fields: [
    txt('type_accident', 'Type d’accident'), num('vehicules', 'Véhicules ou installations concernés'), num('victimes', 'Victimes déclarées (si connu)'),
    num('impliques', 'Personnes impliquées'), area('perturbations', 'Perturbations des infrastructures'), area('besoins_assistance', 'Besoins d’assistance'),
    sel('prise_en_charge', 'État de la prise en charge', [['en_cours', 'En cours'], ['partielle', 'Partielle'], ['terminee', 'Terminée']]),
  ] },
  chimbio: { label: 'Risque chimique ou biologique', fields: [
    txt('produit', 'Produit ou agent (si connu)'), sel('risque_statut', 'Risque', [['confirme', 'Confirmé'], ['suspecte', 'Suspecté']]),
    txt('origine', 'Origine de l’incident'), area('zone', 'Zone concernée'), area('population_exposee', 'Population potentiellement exposée'),
    area('contamination', 'Risque de contamination'), area('services_specialises', 'Services spécialisés sollicités'), sel('evaluation', 'État de l’évaluation', EVALUATION),
  ] },
  seveso: { label: 'Risque industriel / SEVESO', fields: [
    txt('site_nom', 'Nom du site'), sel('seveso_seuil', 'Classement', [['haut', 'SEVESO seuil haut'], ['bas', 'SEVESO seuil bas'], ['non_classe', 'Non classé SEVESO']]),
    txt('activite', 'Activité industrielle'), txt('nature_incident', 'Nature de l’incident'), area('substances', 'Produits ou substances (si connus)'),
    area('etat_installations', 'État des installations'), area('population_exposee', 'Population potentiellement exposée'),
    sel('poi_ppi', 'Plan activé dans le scénario RP', [['aucun', 'Aucun'], ['poi', 'Plan d’opération interne (POI)'], ['ppi', 'Plan particulier d’intervention (PPI)'], ['poi_ppi', 'POI puis PPI']]),
    area('coordination_exploitant', 'Coordination avec l’exploitant'),
  ] },
  menace: { label: 'Menace terroriste ou NRBC', fields: [
    txt('nature_menace', 'Nature de la menace'), txt('origine_signalement', 'Origine du signalement'),
    sel('confirmation', 'Niveau de confirmation', [['non_confirmee', 'Non confirmée'], ['verification', 'En vérification'], ['credible', 'Crédible'], ['confirmee', 'Confirmée']]),
    txt('cible', 'Infrastructure ou secteur concerné'), area('services_competents', 'Services compétents sollicités'), sel('evaluation', 'État de l’évaluation', EVALUATION),
    area('consequences', 'Conséquences potentielles'), area('situation_actuelle', 'Situation actuelle'),
  ] },
  techno: { label: 'Risque technologique ou énergétique', fields: [
    txt('type_installation', 'Type d’installation'), txt('nature_incident', 'Nature de l’incident'), txt('infrastructure', 'Infrastructure concernée'),
    area('consequences', 'Conséquences potentielles'), area('zone', 'Zone concernée'), area('population_exposee', 'Population exposée'),
    txt('etat_installation', 'État de l’installation'), area('services_specialises', 'Services spécialisés mobilisés'),
  ] },
  pollution: { label: 'Pollution environnementale', fields: [
    txt('type_pollution', 'Type de pollution'), sel('milieu', 'Milieu concerné', [['air', 'Air'], ['eau', 'Eau'], ['sol', 'Sol'], ['plusieurs', 'Plusieurs milieux']]),
    sel('origine', 'Origine', [['connue', 'Connue'], ['inconnue', 'Inconnue']]), txt('origine_detail', 'Précisions sur l’origine'), area('etendue', 'Étendue estimée'),
    area('consequences', 'Conséquences potentielles'), area('services_environnement', 'Services environnementaux sollicités'),
    area('suivi_administratif', 'Mesures de suivi administratif'),
  ] },
  administratif: { label: 'Procédure administrative', fields: [
    txt('etablissement', 'Établissement ou organisme concerné'), txt('motif', 'Motif de la procédure'), txt('autorite', 'Autorité décisionnaire'),
    txt('base_reglementaire', 'Base réglementaire RP (facultative)'), { key: 'date_decision', label: 'Date de décision', kind: 'date' },
    area('justificatifs', 'Documents justificatifs'), area('notification', 'Notification aux parties concernées'),
    sel('etat_procedure', 'État de la procédure', [['instruction', 'En instruction'], ['decidee', 'Décidée'], ['notifiee', 'Notifiée'], ['executee', 'Exécutée'], ['levee', 'Levée'], ['contestee', 'Contestée']]),
    { key: 'date_reexamen', label: 'Date de réexamen éventuelle', kind: 'date' },
  ] },
};

/** Valeur lisible d'un champ spécifique (libellé de liste, date…). */
export function riskValue(f: RiskField, v: string | undefined) {
  if (!v) return null;
  if (f.kind === 'select') return f.options?.find(([k]) => k === v)?.[1] ?? v;
  if (f.kind === 'date') { const d = new Date(v); return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString('fr-FR'); }
  return v;
}
