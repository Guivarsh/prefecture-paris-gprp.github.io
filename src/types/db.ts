/** Types alignés sur le schéma SQL (supabase/migrations). */
export type AccountStatus = 'pending' | 'approved' | 'suspended' | 'refused' | 'revoked';

export interface Profile {
  id: string;
  discord_id: string | null;
  discord_username: string | null;
  avatar_url: string | null;
  photo_path: string | null;
  rp_name: string | null;
  status: AccountStatus;
  grade_id: string | null;
  service_id: string | null;
  approved_at: string | null;
  created_at: string;
}

export interface Service { id: string; code: string; name: string; description: string | null; active: boolean; sort_order: number }
export interface Grade { id: string; name: string; service_id: string | null; rank: number; active: boolean }
export interface PermissionRow { code: string; category: string; label: string; description: string | null; sensitive: boolean }

export interface AccessEvent {
  id: number; user_id: string; action: string; from_status: AccountStatus | null; to_status: AccountStatus | null;
  details: Record<string, unknown>; reason: string | null; actor_id: string | null; created_at: string;
}

export interface AuditEntry {
  id: number; at: string; actor_id: string | null; actor_discord_id: string | null; action: string; entity: string;
  entity_id: string | null; before: unknown; after: unknown; module: string | null; reason: string | null; result: string;
}

export interface Notification {
  id: string; user_id: string; category: string; priority: 'low' | 'normal' | 'high' | 'urgent'; title: string;
  body: string | null; link: string | null; read_at: string | null; created_at: string;
}

export interface MyCompany { company_id: string; code: string; name: string; role: 'dirigeant' | 'acces_exceptionnel'; valid_until: string | null }

export interface Company {
  id: string; code: string; legacy_id: string | null; name: string; activity: string | null; aliases: string[];
  exemption_mode: 'auto' | 'accordee' | 'aucune'; activity_start_period: string | null; active: boolean; created_at: string;
}

export interface CompanyLeader {
  id: string; company_id: string; discord_id: string; rp_name: string; started_at: string; ended_at: string | null;
  reason: string | null; end_reason: string | null; changed_by: string | null; changed_at: string;
}

export interface CompanyAccess {
  id: string; company_id: string; discord_id: string; role: 'dirigeant' | 'acces_exceptionnel'; valid_from: string;
  valid_until: string | null; suspended: boolean; reason: string | null; revoked_at: string | null; revoke_reason: string | null;
}

export interface CompanyEmployee {
  id: string; company_id: string; full_name: string; discord_id: string | null; position: string | null;
  hired_at: string | null; left_at: string | null; left_reason: string | null;
}

export interface Tranche { de: number; a: number | null; base: number; taux: number; libelle: string; montant: number }

export interface Declaration {
  id: string; ref: string; company_id: string; period: string; version: number; supersedes_id: string | null;
  status: 'submitted' | 'validated' | 'rejected' | 'superseded'; rectificative: boolean; late: boolean; no_activity: boolean;
  ca: number; charges: number; masse: number; nb_salaries: number; resultat: number; impot_brut: number; impot: number;
  cotisations_brutes: number; cotisations: number; maj_pct: number; majoration: number; credit: number; total: number;
  detail: { is: Tranche[]; cot: Tranche[]; cotBase: string };
  salaries: { nom: string; salaire: number }[];
  exoneration: null | { rang: number; sur: number; tauxIS: number; tauxCot: number; montantIS: number; montantCot: number; fin: string };
  declarant_name: string; note: string | null; submitted_at: string; deadline: string; review_note: string | null;
}

export interface Assessment {
  id: string; ref: string; company_id: string; declaration_id: string; version: number; status: 'a_payer' | 'payee' | 'annulee' | 'remplacee';
  amount: number; issued_at: string; due_at: string; paid_at: string | null; pdf_status: 'pending' | 'generated' | 'failed'; pdf_path: string | null;
}

export interface DeclarationPreview {
  ca: number; charges: number; masse: number; resultat: number; impotBrut: number; impot: number; cotisationsBrutes: number;
  cotisations: number; majPct: number; majoration: number; total: number; late: boolean; deadline: string; period: string;
  ruleVersion: number; exoneration: Declaration['exoneration'];
  detail: { is: Tranche[]; cot: Tranche[]; cotBase: string; salaries: { nom: string; salaire: number; cotisation: number; taux: number }[] };
}

export interface Agent {
  id: string; matricule: string; discord_id: string; profile_id: string | null; last_name: string; first_name: string;
  birth_date: string | null; phone: string | null; address: string | null; email: string | null; grade_id: string | null;
  service_id: string | null; position: string | null; superior_id: string | null; arrival_date: string | null;
  start_date: string | null; departure_date: string | null; departure_reason: string | null; access_granted: boolean;
  notes: string | null; created_at: string; updated_at: string;
}

export interface AgentHistory {
  id: number; agent_id: string; action: 'creation' | 'modification' | 'depart' | 'retour' | 'liaison_compte';
  changes: Record<string, unknown>; reason: string | null; actor_name: string | null; at: string;
}

export type ContractStatus = 'brouillon' | 'a_signer' | 'signe_agent' | 'signe' | 'annule';
export interface Contract {
  id: string; ref: string; legacy_id: string | null; agent_id: string; kind: 'contrat' | 'avenant' | 'renouvellement'; parent_id: string | null;
  status: ContractStatus; requires_countersign: boolean; current_version: number; cancel_reason: string | null; signed_pdf_path: string | null;
  created_at: string; updated_at: string;
}
export interface ContractVersion {
  id: string; contract_id: string; version: number; data: Record<string, string | number | null>;
  template: { fields: Record<string, string>; articles: { titre: string; texte: string }[] }; template_version: number;
  content_hash: string; sent_at: string | null; revision_reason: string | null; pdf_path: string | null; pdf_status: string; created_at: string;
}
export interface ContractSignatureRow {
  id: string; contract_id: string; version_id: string; role: 'agent' | 'prefecture'; discord_id: string; rp_name: string;
  signer_quality: string | null; content_hash: string; signed_at: string; legacy: boolean;
}
export interface ContractTemplateVersion { id: string; version: number; fields: Record<string, string>; articles: { titre: string; texte: string }[]; reason: string; source: string; created_at: string }

export interface PayCalc {
  heures: number; heuresPayees: number; plafondHeures: number | null; taux: number | null; tauxSource: string; salaire: number; prime: number;
  primeNom: string; bonus: number; bonusMotif: string | null; retenueMotif: string | null; retenues: { nom: string; montant: number }[];
  totalRetenues: number; brut: number; plafonne: boolean; payeMax: number | null; regles: number;
}
export interface PayHours { id: string; agent_id: string; period: string; hours: number; bonus: number; bonus_reason: string | null; deduction: number; deduction_reason: string | null; note: string | null; entered_by_name: string | null; updated_at: string }
export interface Payslip {
  id: string; ref: string; agent_id: string; period: string; version: number; supersedes_id: string | null; status: 'valide' | 'paye' | 'remplace';
  amount: number; snapshot: PayCalc & { agent: { nom: string; matricule: string; discordId: string; grade: string | null; service: string | null }; debut: string; fin: string };
  rule_version: number; correction_reason: string | null; validated_by_name: string | null; validated_at: string; paid_by_name: string | null; paid_at: string | null;
  pdf_path: string | null; pdf_status: string; created_at: string;
}

export type AppointmentStatus = 'prevu' | 'confirme' | 'annule' | 'termine' | 'absent';
export interface Appointment {
  id: string; ref: string; visitor_last_name: string; visitor_first_name: string | null; visitor_birth_date: string | null; visitor_discord_id: string | null;
  organization: string | null; reason: string; starts_at: string; duration_minutes: number; ends_at: string; host_agent_id: string | null;
  service_id: string | null; notes: string | null; status: AppointmentStatus; expected_visitor: boolean; override_reason: string | null; created_at: string;
}
export interface AppointmentHistory { id: number; appointment_id: string; action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; reason: string | null; actor_name: string | null; at: string }
export interface AvailabilitySlot { id: string; agent_id: string; weekday: number; start_time: string; end_time: string }
export interface AvailabilitySettings { agent_id: string; accepting: boolean; slot_minutes: number; note: string | null }
export interface AvailabilityException { id: string; agent_id: string | null; kind: 'indisponible' | 'conge' | 'fermeture'; starts_at: string; ends_at: string; reason: string | null; cancelled_at: string | null }
