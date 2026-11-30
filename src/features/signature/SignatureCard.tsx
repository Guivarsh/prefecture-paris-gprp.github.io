import { useEffect, useRef, useState } from 'react';
import { Copy, Download, IdCard, PenLine } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { TextField } from '@/components/ui/Field';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { photoUrl } from '@/components/ui/Avatar';
import type { Agent } from '@/types/db';
import { canvasBlob, defaultEmail, displayName, renderSignature, withDefaults, type SignaturePerson, type SignatureSettings } from './render';
import { renderCard, type CardPerson } from './card';

export async function loadSignatureSettings(): Promise<SignatureSettings> {
  const { data } = await supabase.rpc('signature_settings');
  return withDefaults(data as Partial<SignatureSettings> | null);
}

/** Données d'une personne à partir de sa fiche agent et de son profil. */
export function personFrom(agent: Pick<Agent, 'first_name' | 'last_name' | 'position' | 'email'> | null, profile: { rp_name?: string | null; discord_username?: string | null; photo_path?: string | null; avatar_url?: string | null } | null,
  gradeName: string | null, settings: SignatureSettings): SignaturePerson {
  const [f, ...rest] = (profile?.rp_name ?? '').split(/\s+/);
  const first = agent?.first_name ?? f ?? '';
  const last = agent?.last_name ?? rest.join(' ');
  return {
    nom: displayName(first, last),
    fonction: agent?.position || gradeName || '',
    email: agent?.email || defaultEmail(first, last, settings.domaine),
    discord: profile?.discord_username ?? '',
    photo: photoUrl(profile?.photo_path) ?? profile?.avatar_url ?? null,
  };
}

/** Aperçu et téléchargement ; les champs restent modifiables avant l'export. */
export function SignaturePreview({ person, settings, editable = true }: { person: SignaturePerson; settings: SignatureSettings; editable?: boolean }) {
  const toast = useToast();
  const [p, setP] = useState(person);
  const [url, setUrl] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => setP(person), [person]);
  useEffect(() => {
    let off = false;
    const t = setTimeout(() => {
      renderSignature(p, settings).then((c) => { if (off) return; canvas.current = c; setUrl(c.toDataURL('image/png')); });
    }, 200);
    return () => { off = true; clearTimeout(t); };
  }, [p, settings]);
  const fileName = `signature-${p.nom.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`;
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-lg border border-border bg-white">
        {url ? <img src={url} alt={`Signature de ${p.nom}`} className="block w-full" data-testid="signature-image" /> : <div className="p-6"><Spinner label="Préparation…" /></div>}
      </div>
      {editable && <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Nom" value={p.nom} maxLength={80} onChange={(e) => setP({ ...p, nom: e.target.value })} />
        <TextField label="Fonction" value={p.fonction} maxLength={120} onChange={(e) => setP({ ...p, fonction: e.target.value })} />
        <TextField label="Adresse e-mail" value={p.email} maxLength={120} onChange={(e) => setP({ ...p, email: e.target.value })} />
        <TextField label="Discord" value={p.discord} maxLength={60} onChange={(e) => setP({ ...p, discord: e.target.value })} />
      </div>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!url} onClick={async () => {
          const a = document.createElement('a'); a.href = URL.createObjectURL(await canvasBlob(canvas.current!)); a.download = fileName; a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }}><Download /> Télécharger l’image</Button>
        <Button variant="secondary" disabled={!url} onClick={async () => {
          try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await canvasBlob(canvas.current!) })]); toast('success', 'Image copiée : collez-la dans Discord ou votre messagerie'); }
          catch { toast('danger', 'Copie impossible sur cet appareil : utilisez « Télécharger »'); }
        }}><Copy /> Copier l’image</Button>
      </div>
      <p className="text-xs text-muted">Modifier les champs ci-dessus ne change que cette image. Les textes de l’organisation et les logos se règlent dans Administration → Signatures.</p>
    </div>
  );
}

/** Carte « Ma signature » (Mon espace). */
export function MySignatureCard({ agent, profile, gradeName }: { agent: Agent | null; profile: Parameters<typeof personFrom>[1]; gradeName: string | null }) {
  const [settings, setSettings] = useState<SignatureSettings | null>(null);
  useEffect(() => { loadSignatureSettings().then(setSettings).catch(() => setSettings(withDefaults(null))); }, []);
  return (
    <Card title="Ma signature et ma carte" description="Bannière à mettre en signature d’e-mail ou à partager sur Discord, et carte professionnelle, générées à partir de votre fiche." icon={<PenLine />} className="lg:col-span-2"
      actions={agent && <ProCardButton agent={agent} profile={profile} gradeName={gradeName} label="Ma carte professionnelle" title="Ma carte professionnelle" size="md" />}>
      {settings ? <SignaturePreview person={personFrom(agent, profile, gradeName, settings)} settings={settings} /> : <Spinner label="Chargement…" />}
    </Card>
  );
}

/** Bouton « Signature » d'une fiche agent (RH). */
export function AgentSignatureButton({ agent, gradeName }: { agent: Agent; gradeName: string | null }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ person: SignaturePerson; settings: SignatureSettings } | null>(null);
  useEffect(() => {
    if (!open) return;
    (async () => {
      const settings = await loadSignatureSettings();
      const prof = agent.profile_id ? (await supabase.from('profiles').select('rp_name, discord_username, photo_path, avatar_url').eq('id', agent.profile_id).maybeSingle()).data : null;
      setData({ person: personFrom(agent, prof, gradeName, settings), settings });
    })().catch(() => undefined);
  }, [open, agent, gradeName]);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}><PenLine /> Signature</Button>
      {open && <Modal open size="lg" title={`Signature — ${displayName(agent.first_name, agent.last_name)}`} onClose={() => setOpen(false)}>
        {data ? <SignaturePreview person={data.person} settings={data.settings} /> : <Spinner label="Préparation…" />}
      </Modal>}
    </>
  );
}

// -----------------------------------------------------------------------------
// Carte professionnelle
// -----------------------------------------------------------------------------
export function cardFrom(agent: Pick<Agent, 'first_name' | 'last_name' | 'position' | 'matricule' | 'start_date' | 'arrival_date'>,
  profile: { photo_path?: string | null; avatar_url?: string | null } | null, gradeName: string | null): CardPerson {
  return {
    nom: agent.last_name.trim(), prenom: displayName(agent.first_name, ''),
    grade: gradeName ?? '', poste: agent.position ?? gradeName ?? '', matricule: agent.matricule,
    depuis: agent.start_date ?? agent.arrival_date ?? null, photo: photoUrl(profile?.photo_path) ?? profile?.avatar_url ?? null,
  };
}

export function CardPreview({ person, settings }: { person: CardPerson; settings: SignatureSettings }) {
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    let off = false;
    const t = setTimeout(() => { renderCard(person, settings).then((c) => { if (off) return; canvas.current = c; setUrl(c.toDataURL('image/png')); }); }, 150);
    return () => { off = true; clearTimeout(t); };
  }, [person, settings]);
  const fileName = `carte-professionnelle-${person.matricule.toLowerCase()}.png`;
  return (
    <div className="space-y-3">
      <div className="mx-auto max-w-[640px]">
        {url ? <img src={url} alt={`Carte professionnelle de ${person.prenom} ${person.nom}`} className="block w-full drop-shadow-lg" data-testid="card-image" /> : <div className="p-6"><Spinner label="Préparation…" /></div>}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={!url} onClick={async () => {
          const a = document.createElement('a'); a.href = URL.createObjectURL(await canvasBlob(canvas.current!)); a.download = fileName; a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }}><Download /> Télécharger</Button>
        <Button disabled={!url} onClick={async () => {
          try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await canvasBlob(canvas.current!) })]); toast('success', 'Carte copiée : collez-la dans Discord'); }
          catch { toast('danger', 'Copie impossible sur cet appareil : utilisez « Télécharger »'); }
        }}><Copy /> Copier l’image</Button>
      </div>
    </div>
  );
}

/** Bouton qui ouvre la carte professionnelle d'un agent. */
export function ProCardButton({ agent, profile, gradeName, label = 'Carte professionnelle', title = 'Carte professionnelle', size = 'sm' }: {
  agent: Agent; profile?: { photo_path?: string | null; avatar_url?: string | null } | null; gradeName: string | null; label?: string; title?: string; size?: 'sm' | 'md';
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ person: CardPerson; settings: SignatureSettings } | null>(null);
  useEffect(() => {
    if (!open) return;
    (async () => {
      const settings = await loadSignatureSettings();
      const prof = profile !== undefined ? profile
        : agent.profile_id ? (await supabase.from('profiles').select('photo_path, avatar_url').eq('id', agent.profile_id).maybeSingle()).data : null;
      setData({ person: cardFrom(agent, prof, gradeName), settings });
    })().catch(() => undefined);
  }, [open, agent, profile, gradeName]);
  return (
    <>
      <Button size={size} variant="secondary" onClick={() => setOpen(true)}><IdCard /> {label}</Button>
      {open && <Modal open size="lg" title={title} onClose={() => setOpen(false)}>
        {data ? <CardPreview person={data.person} settings={data.settings} /> : <Spinner label="Préparation…" />}
        <p className="mt-3 text-xs text-muted">Elle reprend le grade, le poste et la photo du moment : refaites-la après un changement.</p>
      </Modal>}
    </>
  );
}
