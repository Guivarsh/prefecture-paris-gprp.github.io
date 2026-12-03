import { supabase } from '@/lib/supabase';

export type PostKind = 'information' | 'arrete';
export type PostStatus = 'brouillon' | 'publie' | 'archive' | 'abroge';
export type ArreteState = 'en_vigueur' | 'a_venir' | 'expire' | 'abroge';
export interface PostFile { path: string; name: string; mime: string; size: number }

export interface CitizenPost {
  id: string; kind: PostKind; ref: string | null; title: string; summary: string | null; body: string; category: string | null;
  files: PostFile[]; pinned: boolean; effective_from: string | null; effective_until: string | null; signed_by: string | null;
  published_at: string | null; ended_at: string | null; end_reason: string | null;
}
export interface PublicPost extends CitizenPost { state: ArreteState | PostStatus }
export interface StaffPost extends CitizenPost { status: PostStatus; created_at: string; updated_at: string }

export const ARRETE_STATE: Record<ArreteState, { label: string; tone: 'success' | 'info' | 'neutral' | 'danger' }> = {
  en_vigueur: { label: 'En vigueur', tone: 'success' },
  a_venir: { label: 'À venir', tone: 'info' },
  expire: { label: 'Expiré', tone: 'neutral' },
  abroge: { label: 'Abrogé', tone: 'danger' },
};
export const POST_STATUS: Record<PostStatus, { label: string; tone: 'success' | 'warning' | 'neutral' | 'danger' }> = {
  brouillon: { label: 'Brouillon', tone: 'warning' },
  publie: { label: 'Publié', tone: 'success' },
  archive: { label: 'Archivé', tone: 'neutral' },
  abroge: { label: 'Abrogé', tone: 'danger' },
};

/** État d'un arrêté publié à une date donnée (même règle que la base). */
export function arreteState(p: Pick<CitizenPost, 'effective_from' | 'effective_until'> & { status: PostStatus }, today: string): ArreteState | PostStatus {
  if (p.status === 'abroge') return 'abroge';
  if (p.status !== 'publie') return p.status;
  if (p.effective_from && p.effective_from > today) return 'a_venir';
  if (p.effective_until && p.effective_until < today) return 'expire';
  return 'en_vigueur';
}

export const publicUrl = (path: string) => supabase.storage.from('citizen').getPublicUrl(path).data.publicUrl;

// -----------------------------------------------------------------------------
// Rendez-vous
// -----------------------------------------------------------------------------
export type RequestStatus = 'en_attente' | 'contre_proposition' | 'accepte' | 'refuse' | 'annule';
export interface HistoryEntry { at: string; action: string; note: string | null; by: string | null }
export interface BookingAgent { id: string; name: string; grade: string | null; service: string | null; position: string | null; slot_minutes: number; note: string | null }
export interface MyRequest {
  id: string; ref: string; agent_name: string; service: string | null; reason: string; requested_start: string; duration_minutes: number;
  proposed_start: string | null; scheduled_start: string | null; status: RequestStatus; agent_note: string | null; history: HistoryEntry[]; created_at: string;
}
export interface InboxRequest {
  id: string; ref: string; citizen_name: string; discord_username: string | null; agent_id: string; agent_name: string; reason: string;
  requested_start: string; duration_minutes: number; proposed_start: string | null; scheduled_start: string | null; status: RequestStatus;
  agent_note: string | null; appointment_id: string | null; history: HistoryEntry[]; created_at: string; mine: boolean;
}

export const REQUEST_STATUS: Record<RequestStatus, { label: string; tone: 'warning' | 'info' | 'success' | 'danger' | 'neutral' }> = {
  en_attente: { label: 'En attente de réponse', tone: 'warning' },
  contre_proposition: { label: 'Autre créneau proposé', tone: 'info' },
  accepte: { label: 'Rendez-vous confirmé', tone: 'success' },
  refuse: { label: 'Refusée', tone: 'danger' },
  annule: { label: 'Annulée', tone: 'neutral' },
};

export const HISTORY_LABEL: Record<string, string> = {
  demande: 'Demande envoyée',
  accepter: 'Demande acceptée',
  refuser: 'Demande refusée',
  proposer: 'Autre créneau proposé',
  contre_proposition_acceptee: 'Créneau proposé accepté',
  contre_proposition_declinee: 'Créneau proposé décliné',
  annulation: 'Annulée par le demandeur',
  annulation_prefecture: 'Annulée par la Préfecture',
  deplacement: 'Rendez-vous déplacé',
};

/** Horaire à retenir pour une demande : confirmé, sinon proposé, sinon demandé. */
export const requestWhen = (r: Pick<MyRequest, 'scheduled_start' | 'proposed_start' | 'requested_start' | 'status'>) =>
  r.status === 'accepte' && r.scheduled_start ? r.scheduled_start : r.status === 'contre_proposition' && r.proposed_start ? r.proposed_start : r.requested_start;
