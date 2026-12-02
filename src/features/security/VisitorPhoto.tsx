import { useEffect, useState } from 'react';
import { UserRound } from 'lucide-react';
import { supabase } from '@/lib/supabase';

/** Photo d'identité d'un visiteur (stockage privé, lien temporaire). */
export function VisitorPhoto({ path, className = 'h-20 w-16' }: { path: string | null | undefined; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (path) void supabase.storage.from('visitor-photos').createSignedUrl(path, 600).then(({ data }) => { if (live) setUrl(data?.signedUrl ?? null); });
    return () => { live = false; };
  }, [path]);
  if (!path) return null;
  return url
    ? <img src={url} alt="Photo d’identité du visiteur" className={`${className} shrink-0 rounded-md border border-border object-cover`} />
    : <span className={`${className} flex shrink-0 items-center justify-center rounded-md border border-border bg-surface-2 text-muted`}><UserRound className="h-6 w-6" /></span>;
}
