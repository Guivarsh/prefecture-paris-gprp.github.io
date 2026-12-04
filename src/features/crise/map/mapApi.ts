import { supabase } from '@/lib/supabase';

export const MAP_BUCKET = 'crise-cartes';

export interface CarteFond { id: string; name: string; path: string; width: number; height: number; is_default: boolean; active: boolean; created_at: string; created_by_name: string | null }
export type ElementKind = 'zone' | 'ligne' | 'cercle' | 'icone' | 'texte';
export type Pt = [number, number];
export type Geom = { points: Pt[] } | { center: Pt; radius: number } | { point: Pt };
export interface MapElement {
  id: string; dispositif_id: string; kind: ElementKind; geom: Geom; color: string; icon: string | null; title: string | null; description: string | null;
  image_path: string | null; visible_services: boolean; created_at: string; created_by_name: string | null; updated_at: string; updated_by_name: string | null;
}

export const KIND_LABEL: Record<ElementKind, string> = { zone: 'Zone', ligne: 'Tracé', cercle: 'Périmètre', icone: 'Icône', texte: 'Annotation' };

/** Icônes de carte (pictogrammes simples, adaptés au jeu de rôle). */
export const ICONS: Record<string, { e: string; label: string }> = {
  point: { e: '📍', label: 'Point' }, danger: { e: '⚠️', label: 'Danger' }, feu: { e: '🔥', label: 'Feu' }, explosion: { e: '💥', label: 'Explosion' },
  police: { e: '🚓', label: 'Police' }, pompiers: { e: '🚒', label: 'Pompiers' }, secours: { e: '🚑', label: 'Secours / SAMU' }, hopital: { e: '🏥', label: 'Hôpital' },
  pc: { e: '📡', label: 'Poste de commandement' }, regroupement: { e: '🅿️', label: 'Point de regroupement' }, barrage: { e: '⛔', label: 'Barrage / bouclage' },
  route: { e: '🚧', label: 'Travaux / déviation' }, eau: { e: '💧', label: 'Eau / inondation' }, chimique: { e: '☣️', label: 'Risque chimique' },
  radiologique: { e: '☢️', label: 'Risque radiologique' }, helico: { e: '🚁', label: 'Hélicoptère / DZ' }, victimes: { e: '🩹', label: 'Victimes / PMA' },
  foule: { e: '👥', label: 'Foule / impliqués' }, hebergement: { e: '🏠', label: 'Hébergement' }, drapeau: { e: '🚩', label: 'Objectif' },
  camera: { e: '📷', label: 'Observation' }, info: { e: 'ℹ️', label: 'Information' },
};

export const COLORS = ['#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#0f172a', '#ffffff'];

const urlCache = new Map<string, { url: string; exp: number }>();
/** Lien temporaire vers une image (fond ou illustration), mis en cache. */
export async function signedUrl(path: string) {
  const hit = urlCache.get(path);
  if (hit && hit.exp > Date.now()) return hit.url;
  const { data, error } = await supabase.storage.from(MAP_BUCKET).createSignedUrl(path, 3600);
  if (error || !data) throw error ?? new Error('Image indisponible');
  urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60_000 });
  return data.signedUrl;
}

export const safeName = (n: string) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120) || 'image';
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export async function uploadMapImage(prefix: string, file: File) {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error('Format accepté : PNG, JPEG ou WebP');
  if (file.size > 25 * 1024 * 1024) throw new Error('Image trop lourde (25 Mo au plus)');
  const path = `${prefix}/${crypto.randomUUID()}/${safeName(file.name)}`;
  const { error } = await supabase.storage.from(MAP_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  return path;
}
