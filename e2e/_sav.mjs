import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const SHA = createHash('sha256').update(readFileSync(process.argv[2] + '/tpl/modele.docx')).digest('hex');
const TAGS = ['{{denomination}}','{{representant}}','{{nom}}','«Date de naissance»','[ADRESSE]','«Poste»','{service}','[TAUX]','{{horaires}}','{{prime}}','{{signatureAgent}}','{{signaturePrefecture}}','{{ref}}'];
const MAP = { '{{denomination}}': { source: 'champ', key: 'denomination' }, '{{representant}}': { source: 'champ', key: 'representant' }, '{{nom}}': { source: 'champ', key: 'nom' }, '«Date de naissance»': { source: 'champ', key: 'naissance' }, '[ADRESSE]': { source: 'champ', key: 'adresse' }, '«Poste»': { source: 'champ', key: 'poste' }, '{service}': { source: 'champ', key: 'service' }, '[TAUX]': { source: 'champ', key: 'taux' }, '{{horaires}}': { source: 'champ', key: 'horaires' }, '{{prime}}': { source: 'saisie', key: 'x_prime', label: 'Prime' }, '{{signatureAgent}}': { source: 'champ', key: 'signatureAgent' }, '{{signaturePrefecture}}': { source: 'champ', key: 'signaturePrefecture' }, '{{ref}}': { source: 'champ', key: 'ref' } };
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const SCR = process.argv[2];
const { startPagesServer } = await import(resolve('e2e/pages-server.mjs'));
const server = await startPagesServer(resolve(SCR, 'dist-demo'));
const base = `http://127.0.0.1:${server.address().port}`;
const uid = '11111111-1111-1111-1111-111111111111';
const now = new Date().toISOString();
const grades = [{ id: 'g1', name: 'Préfet', service_id: null, rank: 4950, active: true }, { id: 'g2', name: 'Agent service de la protection', rank: 3300, active: true, service_id: null }];
const services = [{ id: 's1', code: 'direction', name: 'Direction', active: true, sort_order: 1 }, { id: 's2', code: 'sdlp', name: 'SDLP', active: true, sort_order: 2 }];
const profile = { id: uid, ...(process.env.PENDING ? { status: 'pending' } : {}), discord_id: '123456789012345678', discord_username: 'demo', avatar_url: null, photo_path: null, rp_name: 'Camille DURAND', status: process.env.PENDING ? 'pending' : 'approved', grade_id: 'g1', service_id: 's1', approved_at: now, created_at: now };
const params = { baremeIS: [{ taux: 0, jusqua: 20000, libelle: '' }, { taux: 17, jusqua: 100000, libelle: '' }, { taux: 25, jusqua: 300000, libelle: '' }, { taux: 35, jusqua: 600000, libelle: '' }, { taux: 43, jusqua: 1000000, libelle: '' }, { taux: 45, jusqua: null, libelle: '' }],
  baremeCot: [{ taux: 0, jusqua: 20000, libelle: '' }, { taux: 10, jusqua: 60000, libelle: '' }, { taux: 15, jusqua: 100000, libelle: '' }, { taux: 20, jusqua: 120000, libelle: '' }, { taux: 80, jusqua: null, libelle: 'Surtaxe infraction' }],
  baremeCotBase: 'individuel', majoration: 10, majorationOffice: 40, majorationImpaye: 10, delaiJours: 2, delaiPaiementJours: 2, exoActive: true, exoIS: 85, exoCot: 35, exoPeriodes: 3, exoDegressif: true, debutSuivi: '2026-S42', rappelEcheance: { actif: true, heure: 18 } };

const env = (id, s, m, extra = []) => [{ id: id + 's', name: 'Salaires', kind: 'salaires', balance: s }, { id: id + 'm', name: 'Moyens', kind: 'moyens', balance: m }, ...extra];
const ov = [
  { id: 'pref', code: 'prefecture', name: 'Préfecture', kind: 'prefecture', active: true, total: 45498614, unallocated: 38498614, envelopes: env('pref', 6000000, 1000000), pendingRequests: 1, urgentRequests: 0 },
  { id: 'pn', code: 'police-nationale', name: 'Police nationale', kind: 'service', active: true, total: 0, unallocated: 0, envelopes: env('pn', 1500000, 2500000), pendingRequests: 2, urgentRequests: 1 },
  { id: 'gd', code: 'gendarmerie', name: 'Gendarmerie', kind: 'service', active: true, total: 4304614, unallocated: 4304614, envelopes: env('gd', 0, 0), pendingRequests: 0, urgentRequests: 0 },
  { id: 'samu', code: 'samu', name: 'SAMU', kind: 'service', active: true, total: 3025000, unallocated: 25000, envelopes: env('samu', 1000000, 2000000), pendingRequests: 1, urgentRequests: 0 }];
const L = [{ designation: 'Radios', quantite: 15, prixUnitaire: 3000 }, { designation: 'Menottes', quantite: 8, prixUnitaire: 3500 }, { designation: 'Plaques II', quantite: 50, prixUnitaire: 5000 }];
const breq = (id, acc, u, st, obj, amt, extra = {}) => ({ id, ref: 'DM-' + id.toUpperCase(), account_id: acc, requester_name: 'Ilan Tyrel', object: obj, nature: 'equipement', urgency: u, justification: 'Pas d’équipements pour certains effectifs de police, et équipement police judiciaire.', lines: L, amount: amt, period: '2026-11', status: st, decision_lines: null, amount_granted: null, decision_comment: null, envelope_id: null, decided_by_name: null, decided_at: null, created_at: now, updated_at: now, ...extra });

const tables = {
  profiles: [profile], grades, services,
  notifications: [{ id: 'n1', user_id: uid, category: 'fiscalite', priority: 'high', title: 'Nouvelle déclaration Garage Exemple (2026-S47)', body: null, link: '/', read_at: null, created_at: now },
    { id: 'n2', user_id: uid, category: 'compte', priority: 'normal', title: 'Votre accès a été approuvé', body: null, link: '/', read_at: now, created_at: now }],
  tax_rule_versions: [{ id: 'v1', version: 1, params, reason: 'Valeurs de la sauvegarde du 25/11/2026 (config.main)', source: 'import', created_at: now, created_by: null }],
  agents: [{ id: 'a1', matricule: 'AG-000001', discord_id: '123456789012345678', profile_id: uid, last_name: 'Durand', first_name: 'Camille', birth_date: '1990-05-01', phone: '06 00 00 00 00', address: 'Paris', email: 'camille@exemple.fr', grade_id: 'g1', service_id: 's1', position: 'Préfet', superior_id: null, arrival_date: '2026-10-12', start_date: '2026-10-12', departure_date: null, departure_reason: null, access_granted: true, notes: null, created_at: now, updated_at: now },
    { id: 'a2', matricule: 'AG-000002', discord_id: '223456789012345678', profile_id: null, last_name: 'Martin', first_name: 'Louis', birth_date: null, phone: null, address: null, email: null, grade_id: 'g2', service_id: 's2', position: 'Agent', superior_id: 'a1', arrival_date: '2026-11-20', start_date: null, departure_date: null, departure_reason: null, access_granted: true, notes: null, created_at: now, updated_at: now }],
  contracts: [{ id: 'c1', ref: 'CT-ABC123', legacy_id: null, agent_id: 'a1', kind: 'contrat', parent_id: null, status: 'a_signer', requires_countersign: true, current_version: 1, cancel_reason: null, signed_pdf_path: null, created_at: now, updated_at: now }],
  contract_versions: [{ id: 'cv1', contract_id: 'c1', version: 1, template_version: 1, content_hash: 'ab'.repeat(32), sent_at: now, revision_reason: null, pdf_path: null, pdf_status: 'pending', created_at: now,
    data: { nom: 'Camille DURAND', type: 'CDI', poste: 'Agent service de la protection', service: 'SDLP', superieur: 'Louis MARTIN', taux: 3300, heures: 20, essai: 'deux semaines', horaires: '21H – 23H', priseFonctions: '2026-12-01', naissance: '1990-05-01', adresse: 'Paris', discordId: '123456789012345678' },
    template: { file: { version_id: 'tv1', name: 'CDI agent de sécurité', format: 'docx', path: 'modeles/x.docx', sha256: SHA, mapping: MAP }, fields: { lieu: 'La préfecture de Paris', byNom: 'X', duree: 'Temps Plein', essai: 'Une semaine', ville: 'Paris', qualite: 'Directeur des Ressources Humaines', fonction: 'Secrétaire général', horaires: '21H – 23H', signature: '', versement: 'Dimanche de chaque semaine', equipements: 'Badge\nTablette', exemplaires: 'triple exemplaire', denomination: 'Préfecture de Police de Paris', representant: 'Mathys Marquina', renouvellement: 'réussite dans l’emploi' },
      articles: [{ titre: 'Entre les soussignés', texte: '{{denomination}}, représentée par {{representant}}, en qualité de {{qualite}}, et {{nom}}, né(e) le {{naissance}}.' }, { titre: 'Article 1 — Engagement', texte: 'L’agent est engagé par contrat {{type}} en qualité de {{poste}}, au sein du service {{service}}, sous l’autorité de {{superieur}}. La prise de fonctions intervient le {{priseFonctions}}.' }, { titre: 'Article 4 — Rémunération', texte: 'L’agent perçoit une rémunération de {{taux}} € par heure de service validée. Le versement intervient le {{versement}}.' }] } }],
  contract_signatures: [],
  budget_requests: [breq('nmz62c', 'pn', 'urgente', 'recue', 'Radios et 2 autres articles', 323000), breq('abc123', 'samu', 'prioritaire', 'precisions', 'Défibrillateurs et 4 autres articles', 182500), breq('def456', 'pn', 'normale', 'recue', 'Véhicules banalisés', 240000),
    breq('old111', 'gd', 'normale', 'accordee', 'Gilets pare-balles', 90000, { amount_granted: 90000, decided_by_name: 'Pierre LALLEMENT', decided_at: now })],
  budget_request_messages: [{ id: 'm1', request_id: 'nmz62c', author_name: 'Pierre LALLEMENT', from_finance: true, body: 'Pour quelles unités ?', created_at: now }, { id: 'm2', request_id: 'nmz62c', author_name: 'Ilan Tyrel', from_finance: false, body: 'Brigade anticriminalité et PJ.', created_at: now }],
  budget_documents: [{ id: 'd1', ref: 'DM-NMZ62C', kind: 'demande', account_id: 'pn', request_id: 'nmz62c', period: '2026-11', status: 'pending', path: null, error: null, created_at: now }],
  budget_movements: [{ id: 'mv1', account_id: 'pn', envelope_id: null, amount: 5000000, kind: 'import', label: 'Enveloppe 2026-11 (sauvegarde)', ref: 'IMPORT', effective_on: '2026-11-01', created_by_name: 'Import', created_at: now, request_id: null },
    { id: 'mv2', account_id: 'pn', envelope_id: 'pnm', amount: -211440, kind: 'demande', label: 'Demande DM-ABCD12 — Gilets', ref: 'DM-ABCD12', effective_on: '2026-11-20', created_by_name: 'Pierre LALLEMENT', created_at: now, request_id: 'old111' }],
  budget_forecasts: [{ id: 'f1', account_id: 'pref', envelope_id: null, kind: 'impots', label: 'Impôts Garage Ouest · 2026-S47', amount: 87350, due_on: '2026-11-26', status: 'prevue', decided_by_name: null, decided_at: null, note: null, assessment_id: 'x' },
    { id: 'f2', account_id: 'pref', envelope_id: 'prefm', kind: 'contrat', label: 'Transport de fonds — Trans’Fond (CB-AB12CD)', amount: -5000, due_on: '2026-11-30', status: 'prevue', decided_by_name: null, decided_at: null, note: null, assessment_id: null },
    { id: 'f3', account_id: 'pref', envelope_id: null, kind: 'impots', label: 'Impôts Bahamas · 2026-S47', amount: 61200, due_on: '2026-12-01', status: 'prevue', decided_by_name: null, decided_at: null, note: null, assessment_id: 'y' }],
  budget_contracts: [{ id: 'c1', ref: 'CB-AB12CD', account_id: 'pref', envelope_id: 'prefm', counterparty: 'Trans’Fond', label: 'Transport de fonds', amount: 5000, frequency: 'hebdomadaire', starts_on: '2026-11-02', ends_on: null, status: 'actif', ended_reason: null, created_at: now }], companies: [{ id: 'co1', code: 'ENT-0001', name: 'Garage Ouest', activity: 'Garage', active: true, aliases: [], exemption_mode: 'aucune', created_at: now }],
  company_leaders: [{ id: 'l1', company_id: 'co1', discord_id: '123456789012345678', rp_name: 'Camille DURAND', started_at: now, ended_at: null }],
  company_access: [{ id: 'ac1', company_id: 'co1', discord_id: '123456789012345678', role: 'dirigeant', valid_from: now, valid_until: null, suspended: false, reason: 'x', revoked_at: null },
    { id: 'ac2', company_id: 'co1', discord_id: '500000000000000032', role: 'declarant', rp_name: 'Paul COMPTA', valid_from: now, valid_until: null, suspended: false, reason: 'Déclarant', revoked_at: null }],
  company_charges: [{ id: 'ch1', company_id: 'co1', period: '2026-S47', spent_on: '2026-11-23', category: 'loyer', label: 'Loyer du local', amount: 30000, created_by_name: 'Camille DURAND', created_at: now, cancelled_at: null, cancel_reason: null },
    { id: 'ch2', company_id: 'co1', period: '2026-S47', spent_on: '2026-11-25', category: 'carburant', label: 'Plein dépanneuse', amount: 5000, created_by_name: 'Paul COMPTA', created_at: now, cancelled_at: null, cancel_reason: null },
    { id: 'ch3', company_id: 'co1', period: '2026-S47', spent_on: '2026-11-25', category: 'achats', label: 'Pièces (doublon)', amount: 15000, created_by_name: 'Paul COMPTA', created_at: now, cancelled_at: now, cancel_reason: 'Doublon' }],
  company_balances: [{ id: 'b1', balance: 845000, note: 'Déclaré avec 2026-S47', created_at: now, declaration_id: null }],
  company_employees: [], tax_declarations: [], tax_assessments: [], company_penalties: [], company_payments: [], company_sanctions: [], notification_preferences: [{ category: 'securite', in_app: true, push: false }], push_subscriptions: [{ id: 'd1', label: 'iPhone – Safari', endpoint: 'https://web.push.apple.com/x', created_at: now, last_success_at: now, failures: 0 }, { id: 'd2', label: 'Windows – Edge', endpoint: 'https://wns2.notify.windows.com/y', created_at: now, last_success_at: null, failures: 0 }], grade_permissions: [{ grade_id: 'g1', permission_code: 'rh.read' }], service_permissions: [{ service_id: 's1', permission_code: 'finance.rules' }], user_permissions: [{ user_id: uid, permission_code: 'admin.users' }],
  contract_file_templates: [{ id: 't1', name: 'CDI agent de sécurité', archived_at: null, created_at: now }],
  contract_file_template_versions: [{ id: 'tv1', template_id: 't1', version: 1, format: 'docx', path: 'modeles/x.docx', file_name: 'modele.docx', sha256: SHA, tags: TAGS, mapping: MAP, defaults: { horaires: '21H – 23H', x_prime: '150 €' }, reason: 'Import du modèle officiel', created_at: now }],
  pay_hours: [{ id: 'h1', agent_id: 'a1', period: 'P', hours: 12.5, bonus: 0, bonus_reason: null, deduction: 0, deduction_reason: null, note: null, entered_by_name: 'X', updated_at: now }],
  payslips: [],
  messages: [{ id: 'm1', conversation_id: 'c1', author_id: 'zz', author_name: 'Louis MARTIN', body: 'Bonjour, le dossier de Grand Paris Média est prêt pour relecture.', attachments: [{ path: 'c1/x.pdf', name: 'dossier.pdf', size: 1000, type: 'application/pdf' }], created_at: now },
    { id: 'm2', conversation_id: 'c1', author_id: '11111111-1111-1111-1111-111111111111', author_name: 'Camille DURAND', body: 'Merci, je regarde ce soir.', attachments: [], created_at: now }],
  appointments: (() => { const b = new Date(); b.setHours(0,0,0,0); const mk = (d, h, m, dur, nom, st, ev, reason) => { const x = new Date(b); x.setDate(b.getDate() - ((b.getDay() + 6) % 7) + d); x.setHours(h, m); return { id: 'r' + d + h, ref: 'RDV-' + d + h, visitor_last_name: nom, visitor_first_name: null, visitor_birth_date: null, visitor_discord_id: null, organization: null, reason, starts_at: x.toISOString(), duration_minutes: dur, ends_at: x.toISOString(), host_agent_id: 'a1', service_id: null, notes: null, status: st, expected_visitor: ev, override_reason: null, created_at: now }; };
    return [mk(0, 20, 30, 30, 'MOREL', 'prevu', true, 'Dépôt de dossier'), mk(1, 21, 0, 60, 'VARREN', 'confirme', false, 'Entretien XPL'), mk(3, 19, 30, 45, 'DIAZ', 'prevu', true, 'Convocation fiscale'), mk(4, 22, 0, 30, 'CENTARUS', 'annule', false, 'Recrutement')]; })(),
  permissions: [{ code: 'rh.read', category: 'Ressources humaines', label: 'Consulter les données RH', sensitive: true }, { code: 'finance.rules', category: 'Finances publiques', label: 'Modifier les règles fiscales', sensitive: true }],
};
const rpcs = { my_conversations: [{ id: 'c1', kind: 'direct', title: null, last_message_at: now, unread: 0, other_name: 'Louis MARTIN', other_id: 'zz', other_photo: null, other_avatar: null },
    { id: 'c2', kind: 'service', title: 'SDLP — coordination', last_message_at: now, unread: 3, other_name: null, other_id: null, other_photo: null, other_avatar: null }],
  security_lookup: { watchlist_checked: true, red_alert: true, to_verify: false,
    appointments: [{ expected_visitor_id: 'e1', appointment_id: 'r1', expected_at: now, host_name: 'Damien PODIL', service_name: 'SDLP', authorized_reason: 'Restitution de documents', visitor: 'Ethan Carter', match: 'confirmee', criteria: ['nom', 'prénom', 'date de naissance'] }],
    watchlist: [{ entry_id: 'w1', ref: 'SIG-7KD2QX', level: 'prioritaire', level_label: 'Alerte prioritaire', severity: 4, name: 'Ethan Carter', birth_date: '1990-07-21', reason: 'Possession d’un sabre lors d’une palpation', instructions: 'Palpation systématique', match: 'confirmee', criteria: ['nom', 'prénom', 'date de naissance'] }] },
  agent_directory: [{ id: 'a1', full_name: 'Camille DURAND', service_id: 's1', active: true, matricule: 'AG-000001', grade_id: 'g1', poste: 'Préfet' }], pay_preview: [{ agent_id: 'a1', agent_name: 'Camille DURAND', hours_id: 'h1', rate_source: 'grade Préfet', existing_payslip: null, existing_status: null,
    calc: { heures: 12.5, heuresPayees: 12.5, plafondHeures: 20, taux: 4950, tauxSource: 'grade Préfet', salaire: 61875, prime: 3750, primeNom: 'Présence moyenne', bonus: 0, bonusMotif: null, retenueMotif: null, retenues: [], totalRetenues: 0, brut: 65625, plafonne: false, payeMax: 100000, regles: 1 } }],
  my_permissions: ['security.visitors', 'security.items', 'security.watchlist', 'security.watchlist_write', 'calendar.read', 'calendar.write', 'calendar.override', 'paie.hours', 'paie.validate', 'paie.pay', 'paie.rules', 'admin.users', 'admin.permissions', 'admin.settings', 'audit.read', 'rh.read', 'rh.write', 'finance.read', 'finance.rules', 'finance.declarations', 'rh.contracts', 'rh.countersign', 'discord.manage', 'companies.manage', 'budget.read', 'budget.manage', 'budget.decide'], budget_overview: ov, budget_forecasts_refresh: 0, budget_access_requests: [{ profile_id: 'p1', discord_id: '600000000000000009', discord_username: 'tyrel', first_name: 'Ilan', last_name: 'Tyrel', service_name: 'Police nationale', request_note: null, requested_at: now }],
  budget_account_summary: { ...ov[1], discordRoleId: '1205629589515276359', hasWebhook: true, members: [{ id: 'mb1', name: 'Ilan TYREL', discordId: '600000000000000001', role: 'responsable', since: now }] },
  my_budget_accounts: [],
  my_companies: [{ company_id: 'co1', code: 'ENT-0001', name: 'Garage Ouest', role: 'dirigeant', valid_until: null }], company_access_requests: [{ profile_id: 'p9', discord_id: '500000000000000011', discord_username: 'jmorel', first_name: 'Jean', last_name: 'Morel', company_name: 'Garage Morel', request_note: 'Garage du 7e', requested_at: now }],
  notification_site_url: 'https://prefecture-paris-gprp.github.io', notification_events_list: [
   { code: 'rappel_echeance', category: 'Entreprises', label: 'Rappel d’échéance', description: 'La veille de l’échéance.', variables: ['entreprise','message','lien'], default_template: '{mention} **{entreprise}** — {message}\\n{lien}', enabled: true, has_webhook: true, webhook_hint: '…x9Qa', message_template: null, mention_mode: 'destinataire', role_id: null, updated_at: now },
   { code: 'message_nouveau', category: 'Messagerie', label: 'Nouveau message', description: 'À chaque destinataire d’un message.', variables: ['auteur','conversation','lien'], default_template: '{mention} Nouveau message de {auteur} ({conversation}).\\n{lien}', enabled: false, has_webhook: false, webhook_hint: null, message_template: null, mention_mode: 'destinataire', role_id: null, updated_at: now },
   { code: 'visiteur_arrive', category: 'Sécurité', label: 'Visiteur arrivé', description: 'À l’agent qui reçoit le visiteur.', variables: ['visiteur','heure','motif','lien'], default_template: '{mention} Votre visiteur {visiteur} est arrivé à {heure} ({motif}).\\n{lien}', enabled: true, has_webhook: false, webhook_hint: null, message_template: null, mention_mode: 'role', role_id: '123456789', updated_at: now }],
  tax_rules_simulate: { ca: 500000, charges: 100000, masse: 235000, resultat: 165000, impotBrut: 29850, impot: 29850, cotisationsBrutes: 23950, cotisations: 23950, majPct: 0, majoration: 0, credit: 0, total: 53800, exoneration: null, detail: { is: [{ de: 0, a: 20000, base: 20000, taux: 0, montant: 0, libelle: '' }, { de: 20000, a: 100000, base: 80000, taux: 17, montant: 13600, libelle: '' }, { de: 100000, a: 300000, base: 65000, taux: 25, montant: 16250, libelle: '' }], cot: [], cotBase: 'individuel', salaries: [] } } };

const browser = await chromium.launch();
const OM = { '{{reference}}': { source: 'champ', key: 'ref' }, '[insérer réponse]': { source: 'champ', key: 'dateSignature' }, '{{nom}}': { source: 'champ', key: 'nom' }, '{{naissance)}}': { source: 'champ', key: 'naissance' }, '{{adresse}}': { source: 'champ', key: 'adresse' }, '{{telephone}}': { source: 'champ', key: 'telephone' }, '{{email}}': { source: 'champ', key: 'email' }, '{{poste}}': { source: 'champ', key: 'poste' }, '{{service}}': { source: 'champ', key: 'service' }, '{{superieur}}': { source: 'champ', key: 'superieur' }, '{{datefonction}}': { source: 'champ', key: 'priseFonctions' }, '{{taux}}': { source: 'champ', key: 'taux' }, '{{duree}}': { source: 'champ', key: 'heures' }, '{{datesignature}}': { source: 'champ', key: 'dateSignature' }, '{{signature}}': { source: 'champ', key: 'signatureAgent' } };
tables.contract_file_templates = [{ id: 't2', name: 'Contrat de travail', archived_at: null, created_at: now }];
tables.contract_file_template_versions = [{ id: 'tv2', template_id: 't2', version: 1, format: 'docx', path: 'modeles/y.docx', file_name: 'contrat-de-travail.docx', sha256: 'a'.repeat(64), tags: Object.keys(OM), mapping: OM, defaults: {}, reason: 'x', created_at: now }];
tables.agents[0].address = null; tables.agents[0].phone = null;
rpcs.contract_prefill = { nom: 'Louis MARTIN', discordId: '223456789012345678', type: 'CDI', poste: 'Agent service de la protection', service: 'SDLP', superieur: 'Camille DURAND', priseFonctions: '2026-11-20', taux: 3300, heures: 20, horaires: '21H – 23H', dateSignature: '2026-11-30', email: null, _tauxSource: 'grade' };

const F = [{ key: 'destinataire', label: 'Destinataire', type: 'texte', required: true }, { key: 'motif', label: 'Motif', type: 'liste', options: ['Convocation', 'Rappel', 'Mise en demeure'], required: true },
  { key: 'date_rdv', label: 'Date du rendez-vous', type: 'date', required: true }, { key: 'montant', label: 'Montant dû (€)', type: 'nombre' }, { key: 'urgent', label: 'Urgent', type: 'case' },
  { key: 'details', label: 'Détails', type: 'long', hint: 'Facultatif' }];
const M = { '{{destinataire}}': { source: 'champ', key: 'destinataire' }, '{{motif}}': { source: 'champ', key: 'motif' }, '{{date}}': { source: 'champ', key: 'date_rdv' },
  '[MONTANT]': { source: 'champ', key: 'montant' }, '{{urgent}}': { source: 'champ', key: 'urgent' }, '{{details}}': { source: 'champ', key: 'details' }, '{{ref}}': { source: 'auto', key: 'reference' },
  '{{signature}}': { source: 'auto', key: 'signature_auteur' }, '«Service»': { source: 'fixe', value: 'Préfecture de police' }, '{{lieu}}': { source: 'ignorer' } };
tables.doc_templates = [{ id: 'dt1', name: 'Convocation', description: 'Lettre de convocation à la préfecture', archived_at: null, created_at: now }, { id: 'dt2', name: 'Attestation de présence', description: null, archived_at: null, created_at: now }];
tables.doc_template_versions = [{ id: 'dv1', template_id: 'dt1', version: 2, format: 'docx', path: 'modeles/a.docx', file_name: 'convocation.docx', sha256: 'a'.repeat(64), tags: Object.keys(M), fields: F, mapping: M, reason: 'x', created_at: now },
  { id: 'dv2', template_id: 'dt2', version: 1, format: 'pdf', path: 'modeles/b.pdf', file_name: 'attestation.pdf', sha256: 'b'.repeat(64), tags: ['{{nom}}'], fields: [F[0]], mapping: { '{{nom}}': { source: 'champ', key: 'destinataire' } }, reason: 'x', created_at: now }];
tables.generated_documents = [{ id: 'g1', ref: 'DOC-AB12CD', template_id: 'dt1', version_id: 'dv1', title: 'Convocation M. Durand', values: {}, created_by: uid, created_by_name: 'Camille DURAND', created_at: now }];
rpcs.my_permissions = [...rpcs.my_permissions, 'docgen.use', 'docgen.manage'];

const OU = (id, name, parent, color, so = 0) => ({ id, name, parent_id: parent, color, sort_order: so });
const OM2 = (id, unit, name, fn, head = false, so = 0) => ({ id, unit_id: unit, agent_id: 'x' + id, is_head: head, sort_order: so, display_name: null, function: null, photo_path: null, name, function_label: fn, profile_photo: null, avatar_url: null, departed: false });
rpcs.org_chart = { units: [OU('p', 'Préfecture de police', null, '#1f3a8a'), OU('cab', 'Cabinet du préfet', 'p', '#7c3aed', 0), OU('sg', 'Secrétariat général', 'p', '#2563eb', 1), OU('dsp', 'Direction de la sécurité', 'p', '#047857', 2),
  OU('rh', 'Ressources humaines', 'sg', '#0e7490', 0), OU('fin', 'Impôts et cotisations', 'sg', '#b45309', 1), OU('sdlp', 'SDLP', 'dsp', '#047857', 0), OU('acc', 'Accueil', 'dsp', '#4d7c0f', 1),
  OU('pn', 'Police nationale', 'dsp', '#1e40af', 2), OU('gd', 'Gendarmerie', 'dsp', '#475569', 3)],
  members: [OM2(1, 'p', 'Camille DURAND', 'Préfète de police', true), OM2(2, 'cab', 'Louis MARTIN', 'Directeur de cabinet', true), OM2(3, 'cab', 'Inès LEROY', 'Cheffe de cabinet'),
    OM2(4, 'sg', 'Mathys MARQUINA', 'Secrétaire général', true), OM2(5, 'rh', 'Paul COMPTA', 'Directeur des ressources humaines', true), OM2(6, 'rh', 'Léa PETIT', 'Gestionnaire RH'),
    OM2(7, 'fin', 'Pierre LALLEMENT', 'Directeur des impôts et cotisations', true), OM2(8, 'dsp', 'Jean BALARIN', 'Directeur de la sécurité publique', true),
    OM2(9, 'sdlp', 'Amine KADER', 'Chef de la protection', true), OM2(10, 'sdlp', 'Hugo BERNARD', 'Agent service de la protection'), OM2(11, 'sdlp', 'Nina ROUX', 'Agent service de la protection'),
    OM2(12, 'acc', 'Sarah MOREL', 'Agent d’accueil', true), OM2(13, 'pn', 'Ilan TYREL', 'Commissaire', true), OM2(14, 'gd', 'Marc VIDAL', 'Capitaine', true)] };
rpcs.my_permissions = [...rpcs.my_permissions, 'org.manage'];

const ANN = (id, kind, title, body, extra = {}) => ({ id, kind, title, body, audience: 'prefecture', popup: false, pinned: false, expires_on: null, created_by: uid, author_name: 'Camille DURAND', published_at: now, updated_at: now, archived_at: null, ...extra });
tables.announcements = [ANN('an1', 'note_service', 'Tenue réglementaire obligatoire', '# Objet\nÀ compter du **lundi 7 décembre**, la tenue réglementaire est *obligatoire* pour tous les agents en service.\n\n- Badge visible\n- Arme de service consignée à l’armurerie\n- Radio chargée\n\nVoir le règlement : https://exemple.fr/reglement', { popup: true, pinned: true }),
  ANN('an2', 'information', 'Fermeture exceptionnelle de l’accueil', 'L’accueil du public sera fermé le 24/12/2026 de 18 h à 22 h.', { audience: 'tous' }),
  ANN('an3', 'information', 'Déclarations de la semaine 49', 'Les déclarations ouvrent lundi à 00 h 00.', { audience: 'entreprises' })];
tables.announcement_files = [{ id: 'f1', announcement_id: 'an1', path: 'x/tenue.png', name: 'tenue.png', mime: 'image/png', size: 182000, is_image: true, sort_order: 0 },
  { id: 'f2', announcement_id: 'an1', path: 'x/note-de-service.pdf', name: 'Note de service n°12.pdf', mime: 'application/pdf', size: 524000, is_image: false, sort_order: 1 }];
tables.announcement_reads = [{ announcement_id: 'an2' }];
rpcs.announcements_popup = [tables.announcements[0]];
rpcs.announcement_read_count = 17;
rpcs.my_permissions = [...rpcs.my_permissions, 'info.publish', 'info.companies'];

const T = (text, marks) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const P = (...c) => ({ type: 'paragraph', content: c });
const LI = (...c) => ({ type: 'listItem', content: [P(...c)] });
tables.rules_sections = [
  { id: 'r1', title: 'Dispositions générales', color: '#1f3a8a', sort_order: 0, updated_by_name: 'Camille DURAND', updated_at: now, content: { type: 'doc', content: [
    { type: 'heading', attrs: { level: 2, textAlign: 'center' }, content: [T('Article 1 — Objet')] },
    P(T('Le présent règlement s’applique à '), T('tous les agents', [{ type: 'bold' }]), T(' de la Préfecture de police, '), T('sans exception', [{ type: 'underline' }, { type: 'textStyle', attrs: { color: '#b91c1c' } }]), T('.')),
    P(T('Il est porté à la connaissance de chaque agent lors de sa prise de fonctions.', [{ type: 'textStyle', attrs: { fontFamily: 'Georgia, serif', fontSize: '18px' } }])),
  ] } },
  { id: 'r2', title: 'Tenue et comportement', color: '#047857', sort_order: 1, updated_by_name: 'Camille DURAND', updated_at: now, content: { type: 'doc', content: [
    P(T('En service, chaque agent doit :')),
    { type: 'bulletList', content: [LI(T('porter la '), T('tenue réglementaire', [{ type: 'bold' }])), LI(T('avoir son badge visible')), LI(T('rester courtois avec le public', [{ type: 'highlight', attrs: { color: '#fef08a' } }]))] },
    { type: 'blockquote', content: [P(T('Tout manquement peut entraîner une sanction disciplinaire.', [{ type: 'italic' }]))] },
  ] } },
  { id: 'r3', title: 'Horaires', color: '#b45309', sort_order: 2, updated_by_name: null, updated_at: now, content: { type: 'doc', content: [
    { type: 'orderedList', content: [LI(T('Prise de service : 21 h')), LI(T('Fin de service : 23 h'))] }] } },
];
rpcs.my_permissions = [...rpcs.my_permissions, 'reglement.manage'];

const ALLP = ['admin.users','admin.permissions','admin.settings','audit.read','discord.manage','rh.read','rh.write','rh.contracts','rh.countersign','rh.sanctions','rh.absences','paie.hours','paie.read','paie.validate','paie.pay','paie.rules','finance.read','finance.declarations','finance.payments','finance.rules','companies.manage','companies.sanctions','calendar.read','calendar.write','calendar.override','security.visitors','security.items','security.notes','security.watchlist','security.watchlist_write','documents.read','documents.write','documents.archive','messages.services','budget.read','budget.manage','budget.decide','docgen.use','docgen.manage','org.manage','info.publish','info.companies','reglement.manage'];
rpcs.my_permissions = ALLP;
const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
tables.pay_rule_versions = [{ id: 'pr1', version: 2, reason: 'Revalorisation des primes de présence', source: 'admin', created_at: now, created_by: null, params: { plafondHeures: 20, payeMax: 100000,
  primes: [{ nom: 'Présence haute', heures: 15, montant: 5000 }, { nom: 'Présence moyenne', heures: 10, montant: 3750 }, { nom: 'Présence faible', heures: 5, montant: 1000 }], retenues: [],
  grades: [{ grade_id: 'g1', grade: 'Préfet', taux: 5000 }, { grade_id: 'g2', grade: 'Agent service de la protection', taux: 3300 }] } }];
tables.contract_template_versions = [{ id: 'ct1', version: 1, reason: 'Modèle de la sauvegarde', source: 'import', created_at: now, created_by: null,
  fields: { lieu: 'La préfecture de Paris', byNom: 'Préfet de police', duree: 'Temps Plein', essai: 'Une semaine', ville: 'Paris', qualite: 'Directeur des Ressources Humaines', fonction: 'Secrétaire général', horaires: '21H – 23H', signature: '', versement: 'Dimanche de chaque semaine', equipements: 'Badge\nTablette', exemplaires: 'triple exemplaire', denomination: 'Préfecture de Police de Paris', representant: 'Mathys Marquina', renouvellement: 'réussite dans l’emploi' },
  articles: [{ titre: 'Entre les soussignés', texte: '{{denomination}}, représentée par {{representant}}, en qualité de {{qualite}}, et {{nom}}.' }, { titre: 'Article 1 — Engagement', texte: 'L’agent est engagé par contrat {{type}} en qualité de {{poste}}, au sein du service {{service}}.' }, { titre: 'Article 4 — Rémunération', texte: 'L’agent perçoit {{taux}} € par heure de service validée.' }] }];
tables.audit_log = [
  { id: 5, at: ago(0.2), actor_id: uid, actor_discord_id: '123456789012345678', action: 'announcement_create', entity: 'announcements', entity_id: 'an1', before: null, after: { title: 'Tenue réglementaire obligatoire' }, module: 'informations', reason: null, result: 'success' },
  { id: 4, at: ago(1), actor_id: uid, actor_discord_id: '123456789012345678', action: 'budget_request_decide', entity: 'budget_requests', entity_id: 'old111', before: null, after: { decision: 'accordee' }, module: 'budget', reason: null, result: 'success' },
  { id: 3, at: ago(3), actor_id: uid, actor_discord_id: '123456789012345678', action: 'pay_validate', entity: 'payslips', entity_id: 'p1', before: null, after: { amount: 65625 }, module: 'paie', reason: null, result: 'success' },
  { id: 2, at: ago(5), actor_id: uid, actor_discord_id: '123456789012345678', action: 'tax_rules_publish', entity: 'tax_rule_versions', entity_id: '2', before: null, after: { majoration: 10 }, module: 'fiscalite', reason: 'Majoration ramenée à 10 %', result: 'success' },
  { id: 1, at: ago(26), actor_id: uid, actor_discord_id: '123456789012345678', action: 'admin_set_account_status', entity: 'profiles', entity_id: 'x', before: { status: 'pending' }, after: { status: 'approved' }, module: 'admin', reason: 'Recrutement', result: 'success' }];
tables.discord_outbox = [
  { id: 'o1', event_type: 'budget_decision', idempotency_key: 'k1', company_id: null, target: 'role', message: 'Décision budgétaire', link: '/budget', status: 'sent', attempts: 1, max_attempts: 8, next_attempt_at: now, locked_at: null, recipient_discord_id: null, discord_message_id: '1', last_error: null, created_at: ago(1), sent_at: ago(1), payload: {} },
  { id: 'o2', event_type: 'periode_ouverte', idempotency_key: 'k2', company_id: 'co1', target: 'company_leader', message: 'Déclaration 2026-S49 ouverte', link: '/entreprise/co1', status: 'sent', attempts: 1, max_attempts: 8, next_attempt_at: now, locked_at: null, recipient_discord_id: '123', discord_message_id: '2', last_error: null, created_at: ago(2), sent_at: ago(2), payload: {} },
  { id: 'o3', event_type: 'visiteur_arrive', idempotency_key: 'k3', company_id: null, target: 'channel', message: 'Visiteur arrivé : MOREL', link: '/calendrier', status: 'failed', attempts: 3, max_attempts: 8, next_attempt_at: now, locked_at: null, recipient_discord_id: null, discord_message_id: null, last_error: 'Webhook invalide', created_at: ago(4), sent_at: null, payload: {} }];
tables.security_incidents = [{ id: 'si1', ref: 'INC-4F2A9C', legacy_id: null, kind: 'objet_non_restitue', title: 'Couteau non restitué', description: 'Objet déposé à l’accueil non récupéré à la sortie.', visit_id: null, status: 'ouvert', resolution: null, created_by_name: 'Camille DURAND', created_at: ago(5), closed_by: null, closed_at: null },
  { id: 'si2', ref: 'INC-8B1D33', legacy_id: null, kind: 'contestation', title: 'Contestation d’un contrôle', description: 'Le visiteur conteste le résultat du contrôle.', visit_id: null, status: 'clos', resolution: 'Explications données, visiteur reparti.', created_by_name: 'Louis MARTIN', created_at: ago(30), closed_by: uid, closed_at: ago(28) }];
tables.watchlist_levels = [{ code: 'information', label: 'Information', severity: 1, active: true }, { code: 'vigilance', label: 'Vigilance', severity: 2, active: true }, { code: 'actif', label: 'Signalement actif', severity: 3, active: true }, { code: 'prioritaire', label: 'Alerte rouge', severity: 4, active: true }];
tables.watchlist_entries = [{ id: 'w1', ref: 'SIG-7C2E11', legacy_id: null, last_name: 'VARREN', first_name: 'Tom', birth_date: '1994-03-02', discord_id: null, aliases: ['T. Varren'], level: 'prioritaire', reason: 'Menaces envers un agent', instructions: 'Prévenir la direction, ne pas laisser entrer.', status: 'actif', valid_until: null, created_by: uid, created_by_name: 'Camille DURAND', created_at: ago(48), validated_by_name: 'Camille DURAND', validated_at: ago(47) },
  { id: 'w2', ref: 'SIG-1A9F02', legacy_id: null, last_name: 'DIAZ', first_name: 'Ana', birth_date: null, discord_id: null, aliases: [], level: 'vigilance', reason: 'Comportement agressif lors d’un rendez-vous', instructions: null, status: 'a_valider', valid_until: '2027-01-31', created_by: uid, created_by_name: 'Louis MARTIN', created_at: ago(6) }];
tables.document_categories = [{ code: 'arrete', label: 'Arrêtés', default_permission: null, sort_order: 1 }, { code: 'note_service', label: 'Notes de service', default_permission: null, sort_order: 2 }, { code: 'juridique', label: 'Documents juridiques', default_permission: null, sort_order: 7 }];
tables.documents = [{ id: 'doc1', ref: 'DOC-11AA', legacy_id: null, title: 'Arrêté portant organisation des services', category: 'arrete', description: 'Organisation des services de la Préfecture', tags: ['organisation'], visibility: 'tous', visibility_services: [], visibility_permission: null, visibility_profiles: [], company_id: null, agent_id: null, status: 'actif', current_version: 2, pinned: true, created_by: uid, created_by_name: 'Camille DURAND', created_at: ago(72) },
  { id: 'doc2', ref: 'DOC-22BB', legacy_id: null, title: 'Procédure d’accueil du public', category: 'note_service', description: null, tags: ['accueil'], visibility: 'tous', visibility_services: [], visibility_permission: null, visibility_profiles: [], company_id: null, agent_id: null, status: 'actif', current_version: 1, pinned: false, created_by: uid, created_by_name: 'Louis MARTIN', created_at: ago(20) }];
tables.document_versions = [{ id: 'dv1', document_id: 'doc1', version: 2, storage_path: 'x', file_name: 'arrete-organisation.pdf', mime_type: 'application/pdf', size_bytes: 240000, note: null, uploaded_by_name: 'Camille DURAND', uploaded_at: ago(70) }];
const DOCX = readFileSync(SCR + '/tpl/modele.docx');
async function shot(path, file, opts = {}) {
  const ctx = await browser.newContext({ deviceScaleFactor: 1.5, viewport: opts.viewport ?? { width: 1366, height: 860 }, colorScheme: opts.dark ? 'dark' : 'light' });
  if (!opts.noauth) await ctx.addInitScript(([s]) => { localStorage.setItem('sb-demo-auth-token', s); }, [JSON.stringify({ access_token: 'x.eyJzdWIiOiIxMTExMTExMS0xMTExLTExMTEtMTExMS0xMTExMTExMTExMTEifQ.x', token_type: 'bearer', expires_in: 3600, expires_at: 9999999999, refresh_token: 'r', user: { id: uid, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: now } })]);
  await ctx.route('https://demo.supabase.co/**', async (route) => {
    const req = route.request(); const url = new URL(req.url());
    if (url.pathname.startsWith('/realtime')) return route.abort();
    if (url.pathname.startsWith('/storage/v1/object/sign/announcements')) { const paths = JSON.parse(req.postData() || '{}').paths || []; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(paths.map((p) => ({ path: p, signedURL: '/object/sign/img/' + p, error: null }))) }); }
    if (url.pathname.startsWith('/storage/v1/object/sign/img/')) { const png = readFileSync(SCR + '/o-view.png'); return route.fulfill({ status: 200, contentType: 'image/png', body: png }); }
    if (url.pathname.startsWith('/storage/v1/object/contract-templates')) return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: DOCX });
    const single = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
    let body;
    if (url.pathname.startsWith('/rest/v1/rpc/')) body = rpcs[url.pathname.split('/').pop()] ?? null;
    else {
      const t = url.pathname.split('/').pop(); body = tables[t] ?? [];
      for (const [k, v] of url.searchParams) if (v.startsWith('eq.') && k !== 'period') body = body.filter((r) => String(r[k]) === v.slice(3));
    }
    if (req.method() === 'HEAD') return route.fulfill({ status: 200, headers: { 'content-range': '0-0/3' }, body: '' });
    if (single) body = Array.isArray(body) ? (body[0] ?? null) : body;
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': '0-1/2' }, body: JSON.stringify(body) });
  });
  const page = await ctx.newPage();
  const reqs = {};
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('WebSocket')) console.log('console', m.type(), m.text().slice(0, 300)); });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('response', (r) => { if (r.status() >= 400) console.log('HTTP', r.status(), r.url()); });
  page.on('request', (r) => { const u = new URL(r.url()); reqs[u.pathname] = (reqs[u.pathname] ?? 0) + 1; });
  await page.goto(base + path, { waitUntil: 'load' });
  await page.waitForTimeout(2200);
  console.log(JSON.stringify(Object.entries(reqs).filter(([, n]) => n > 2)));
  await page.waitForTimeout(opts.wait ?? 400);
  if (opts.fill) { await page.getByRole('textbox', { name: /^Nom/ }).first().fill('Carter'); await page.getByRole('textbox', { name: /^Prénom/ }).first().fill('Ethan'); await page.waitForTimeout(1200); }
  if (opts.editor && !opts._done) { opts._done = true;
    await page.getByRole('button', { name: 'Nouvelle catégorie' }).first().click(); await page.waitForTimeout(500);
    await page.getByRole('textbox', { name: /Titre de la catégorie/ }).fill('Sanctions');
    const ed = page.locator('dialog .ProseMirror').first(); await ed.click();
    await page.keyboard.type('Les sanctions sont prononcées par la direction. ');
    await page.getByRole('button', { name: 'Gras', exact: true }).click(); await page.keyboard.type('Avertissement');
    await page.getByRole('button', { name: 'Gras', exact: true }).click(); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Liste à puces' }).click(); await page.keyboard.type('blâme'); await page.keyboard.press('Enter'); await page.keyboard.type('mise à pied');
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Couleur du texte' }).click(); await page.getByRole('button', { name: 'Appliquer #b91c1c' }).click();
    await page.getByRole('button', { name: 'Souligné' }).click(); await page.keyboard.type('Exclusion définitive');
    await page.waitForTimeout(400);
    await page.locator('dialog').screenshot({ path: `${SCR}/guide/${file}-dialog.png` });
  }
  if (opts.clickN != null) { await page.getByRole('button', { name: 'Configurer' }).nth(opts.clickN).click(); await page.waitForTimeout(1500); }
  if (opts.click) { await page.getByRole(opts.tab ? 'tab' : 'button', { name: opts.click }).first().click(); await page.waitForTimeout(1200); if (await page.locator('dialog[open]').count()) { await page.locator('dialog[open]').first().screenshot({ path: `${SCR}/guide/${file}-dialog.png` }); } }
  if (opts.editor && !opts._done) { opts._done = true;
    await page.getByRole('button', { name: 'Nouvelle catégorie' }).first().click(); await page.waitForTimeout(500);
    await page.getByRole('textbox', { name: /Titre de la catégorie/ }).fill('Sanctions');
    const ed = page.locator('dialog .ProseMirror').first(); await ed.click();
    await page.keyboard.type('Les sanctions sont prononcées par la direction. ');
    await page.getByRole('button', { name: 'Gras', exact: true }).click(); await page.keyboard.type('Avertissement');
    await page.getByRole('button', { name: 'Gras', exact: true }).click(); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Liste à puces' }).click(); await page.keyboard.type('blâme'); await page.keyboard.press('Enter'); await page.keyboard.type('mise à pied');
    await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Couleur du texte' }).click(); await page.getByRole('button', { name: 'Appliquer #b91c1c' }).click();
    await page.getByRole('button', { name: 'Souligné' }).click(); await page.keyboard.type('Exclusion définitive');
    await page.waitForTimeout(400);
    await page.locator('dialog').screenshot({ path: `${SCR}/guide/${file}-dialog.png` });
  }
  if (opts.clickN != null) { await page.locator('dialog').screenshot({ path: `${SCR}/guide/${file}.png` }); const h = await page.locator('[data-testid=bulletin-preview]').innerHTML(); console.log('preview has', h.includes('Crédits de'), h.includes('DÉCISION')); await page.locator('[data-testid=bulletin-preview]').screenshot({ path: `${SCR}/${file}-preview.png` }); }
  else await page.screenshot({ path: `${SCR}/guide/${file}.png`, fullPage: opts.full ?? false });
  await ctx.close();
}

rpcs.announcements_popup = [];

const ROUTES = [
 ['/', 'dashboard'], ['/notifications', 'notifications'], ['/notifications/reglages', 'notif-reglages'],
 ['/informations', 'info-list'], ['/informations/an1', 'info-detail'], ['/messagerie', 'messagerie'], ['/messagerie/c1', 'messagerie-conv'],
 ['/documents', 'documents'], ['/generateur', 'gen-list'], ['/generateur?onglet=modeles', 'gen-modeles'], ['/mon-espace', 'mon-espace'],
 ['/mes-contrats', 'mes-contrats'], ['/mes-bulletins', 'mes-bulletins'], ['/calendrier', 'calendrier'], ['/disponibilites', 'disponibilites'],
 ['/organigramme', 'organigramme'], ['/reglement', 'reglement'],
 ['/securite/registre', 'sec-registre'], ['/securite/attendus', 'sec-attendus'], ['/securite/signalements', 'sec-signalements'], ['/securite/incidents', 'sec-incidents'],
 ['/rh/agents', 'rh-agents'], ['/rh/agents/a1', 'rh-agent'], ['/rh/contrats', 'rh-contrats'], ['/rh/contrats/c1', 'rh-contrat'], ['/rh/modele-contrat', 'rh-modele'], ['/rh/modeles-fichiers', 'rh-modeles-fichiers'],
 ['/paie', 'paie'], ['/paie/regles', 'paie-regles'],
 ['/entreprises', 'entreprises'], ['/entreprise/co1', 'entreprise'], ['/fiscalite/declarations', 'fisc-declarations'], ['/fiscalite/regles', 'fisc-regles'], ['/fiscalite/regles/modifier', 'fisc-regles-modifier'],
 ['/budget', 'budget'], ['/budget?onglet=demandes', 'budget-demandes'], ['/budget?onglet=previsions', 'budget-previsions'], ['/budget?onglet=contrats', 'budget-contrats'], ['/budget/compte/pn', 'budget-compte'], ['/budget/demande/nmz62c', 'budget-demande'],
 ['/admin/comptes', 'admin-comptes'], ['/admin/permissions', 'admin-permissions'], ['/admin/referentiels', 'admin-referentiels'], ['/admin/import', 'admin-import'],
 ['/admin/notifications', 'admin-notifications'], ['/admin/discord', 'admin-discord'], ['/admin/audit', 'admin-audit'],
];

const envx = (id, s, m, ps = 0, pm = 0) => [{ id: id + 's', name: 'Salaires', kind: 'salaires', active: true, balance: s, allocated: s + 200000, consumed: 200000, pending: ps },
  { id: id + 'm', name: 'Moyens', kind: 'moyens', active: true, balance: m, allocated: m + 400000, consumed: 400000, pending: pm },
  ...(id === 'pref' ? [] : [{ id: id + 'e', name: 'Économies', kind: 'economies', active: true, balance: 650000, monthlyCap: 500000, savedThisMonth: 350000 }])];
for (const a of ov) a.envelopes = envx(a.id, a.envelopes[0].balance, a.envelopes[1].balance, a.id === 'pn' ? 0 : 0, a.id === 'pn' ? 563000 : a.id === 'samu' ? 182500 : 0);
rpcs.budget_envelopes_overview = ov.map((a) => ({ id: a.id, name: a.name, kind: a.kind, active: true, total: a.total, envelopes: a.envelopes }));
rpcs.budget_account_summary = { ...rpcs.budget_account_summary, envelopes: ov[1].envelopes };
tables.budget_envelope_movements = [
  { id: 'e1', envelope_id: 'pnm', account_id: 'pn', amount: 2900000, kind: 'allocation', label: 'Enveloppe de décembre', request_id: null, created_by_name: 'Pierre LALLEMENT', created_at: now },
  { id: 'e2', envelope_id: 'pnm', account_id: 'pn', amount: -400000, kind: 'demande', label: 'Demande DM-OLD111 — Gilets pare-balles', request_id: 'old111', created_by_name: 'Pierre LALLEMENT', created_at: now },
  { id: 'e3', envelope_id: 'pns', account_id: 'pn', amount: 1700000, kind: 'allocation', label: 'Allocation', request_id: null, created_by_name: 'Pierre LALLEMENT', created_at: now },
  { id: 'e4', envelope_id: 'samum', account_id: 'samu', amount: 2400000, kind: 'allocation', label: 'Allocation', request_id: null, created_by_name: 'Pierre LALLEMENT', created_at: now }];
await shot('/budget/compte/pn', 'sav-compte', { full: true });
await shot('/budget/compte/pn', 'sav-add', { click: 'Ajouter aux économies' });
await shot('/budget/compte/pn', 'sav-mobile', { viewport: { width: 390, height: 844 }, full: true });
await browser.close();
