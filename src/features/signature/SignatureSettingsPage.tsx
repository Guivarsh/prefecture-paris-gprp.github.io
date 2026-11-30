import { useEffect, useMemo, useState } from 'react';
import { ImagePlus, RotateCcw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/Field';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { brandingUrl, DEFAULT_SIGNATURE, type SignatureSettings } from './render';
import { loadSignatureSettings, personFrom, SignaturePreview } from './SignatureCard';

const COLORS = ['#1f3a8a', '#2563eb', '#0e7490', '#047857', '#b45309', '#b91c1c', '#475569', '#111827'];
const LOGOS: { key: 'logoHaut' | 'logoBas' | 'bandeau'; label: string; file: string }[] = [
  { key: 'logoHaut', label: 'Logo du haut', file: 'logo-rf.png' },
  { key: 'logoBas', label: 'Logo du bas', file: 'logo-gp.png' },
  { key: 'bandeau', label: 'Bandeau central (sur le filet)', file: 'marianne.png' },
];

export function SignatureSettingsPage() {
  const { profile, gradeName } = useAuth();
  const toast = useToast();
  const [s, setS] = useState<SignatureSettings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadSignatureSettings().then(setS).catch((e) => toast('danger', errorMessage(e))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sample = useMemo(() => (s ? personFrom(null, profile, gradeName, s) : null), [s, profile, gradeName]);
  if (!s || !sample) return <Spinner label="Chargement…" />;
  const set = (patch: Partial<SignatureSettings>) => setS({ ...s, ...patch });

  async function upload(key: 'logoHaut' | 'logoBas' | 'bandeau', file: File) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 2 * 1024 * 1024) { toast('danger', 'Image PNG, JPEG ou WebP de 2 Mo au plus'); return; }
    const path = `${crypto.randomUUID()}.${file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'}`;
    const up = await supabase.storage.from('branding').upload(path, file, { contentType: file.type, upsert: false });
    if (up.error) toast('danger', errorMessage(up.error)); else set({ [key]: path });
  }

  return (
    <>
      <PageHeader eyebrow="Administration" title="Signatures" subtitle="Bannière générée pour chaque agent (Mon espace, fiche agent) : photo, nom, fonction, adresse et Discord. Réglez ici ce qui est commun à tous."
        actions={<Button loading={busy} onClick={async () => {
          setBusy(true);
          try { unwrap(await supabase.rpc('signature_settings_save', { p_value: { ...s, lignes: s.lignes.filter((l) => l.trim()) } })); toast('success', 'Réglages enregistrés'); }
          catch (e) { toast('danger', errorMessage(e)); } finally { setBusy(false); }
        }}>Enregistrer</Button>} />
      <div className="grid gap-6 xl:grid-cols-[1fr_1.4fr]">
        <div className="space-y-6">
          <Card title="Organisation">
            <div className="space-y-3">
              <TextField label="Titre (en gras)" maxLength={120} value={s.titre} onChange={(e) => set({ titre: e.target.value })} />
              {[0, 1, 2, 3].map((i) => (
                <TextField key={i} label={`Ligne ${i + 1}`} maxLength={120} value={s.lignes[i] ?? ''} placeholder={i >= s.lignes.length ? 'Facultatif' : undefined}
                  onChange={(e) => { const l = [...s.lignes]; l[i] = e.target.value; set({ lignes: l.slice(0, 4) }); }} />))}
              <TextField label="Domaine des adresses e-mail par défaut" maxLength={120} value={s.domaine} onChange={(e) => set({ domaine: e.target.value.trim() })}
                hint="Sans adresse sur la fiche agent : prenom.nom@domaine" />
            </div>
          </Card>
          <Card title="Affichage">
            <div className="space-y-3 text-sm">
              <div>
                <p className="field-label">Couleur du filet</p>
                <div className="flex flex-wrap gap-2">{COLORS.map((c) => <button key={c} type="button" aria-label={`Couleur ${c}`} aria-pressed={s.couleur === c} onClick={() => set({ couleur: c })}
                  className={`h-8 w-8 rounded-full ring-offset-2 ${s.couleur === c ? 'ring-2 ring-ink' : ''}`} style={{ background: c }} />)}</div>
              </div>
              <label className="flex items-center gap-2"><input type="checkbox" checked={s.afficherEmail} onChange={(e) => set({ afficherEmail: e.target.checked })} /> Afficher l’adresse e-mail</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={s.afficherDiscord} onChange={(e) => set({ afficherDiscord: e.target.checked })} /> Afficher le pseudo Discord</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={s.afficherBandeau} onChange={(e) => set({ afficherBandeau: e.target.checked })} /> Afficher le bandeau central</label>
            </div>
          </Card>
          <Card title="Logos">
            <ul className="space-y-3">{LOGOS.map((l) => (
              <li key={l.key} className="flex items-center gap-3">
                <img src={s[l.key] ? brandingUrl(s[l.key]!) : `${import.meta.env.BASE_URL}signature/${l.file}`} alt="" className="h-12 w-20 rounded border border-border bg-white object-contain" />
                <span className="min-w-0 flex-1 text-sm">{l.label}{!s[l.key] && <span className="block text-xs text-muted">Logo d’origine</span>}</span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-sm hover:bg-surface-2">
                  <ImagePlus className="h-4 w-4" /> Remplacer
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(l.key, f); e.target.value = ''; }} />
                </label>
                {s[l.key] && <Button size="sm" variant="ghost" aria-label="Rétablir le logo d’origine" onClick={() => set({ [l.key]: null })}><RotateCcw /></Button>}
              </li>))}</ul>
          </Card>
          <Button variant="ghost" onClick={() => setS({ ...DEFAULT_SIGNATURE })}><RotateCcw /> Tout rétablir par défaut</Button>
        </div>
        <Card title="Aperçu (avec votre fiche)">
          <SignaturePreview person={sample} settings={s} />
        </Card>
      </div>
    </>
  );
}
