import { useState } from 'react';
import { supabase } from '@/lib/supabase';

/** URL publique d'une photo de profil (bucket « avatars »). */
export function photoUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl;
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]![0] : '')).toUpperCase();
}

const SIZES = { sm: 'h-8 w-8 text-xs', md: 'h-10 w-10 text-sm', lg: 'h-20 w-20 text-xl', xl: 'h-28 w-28 text-3xl' } as const;

/** Photo de profil, sinon avatar Discord, sinon initiales. */
export function Avatar({ name, photoPath, fallbackUrl, size = 'md', className = '' }: {
  name: string | null | undefined; photoPath?: string | null; fallbackUrl?: string | null; size?: keyof typeof SIZES; className?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const src = [photoUrl(photoPath), fallbackUrl].find((u) => u && u !== broken) ?? null;
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-soft font-semibold text-primary ring-2 ring-surface ${SIZES[size]} ${className}`}>
      {src ? <img src={src} alt="" className="h-full w-full object-cover" onError={() => setBroken(src)} /> : <span aria-hidden>{initials(name)}</span>}
    </span>
  );
}
