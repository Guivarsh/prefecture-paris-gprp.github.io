import { useMemo, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Feedback';
import { Modal } from '@/components/ui/Modal';
import { avisSvg, rappelSvg, SAMPLE_AVIS, SAMPLE_RAPPEL, SAMPLE_RETARD } from '@shared/avisDoc.ts';
import { docSvg, SAMPLE_DOCS } from '@shared/budgetDocs.ts';

/** Image jointe à chaque notification Discord (les autres partent en texte seul). */
export interface NotificationImage { title: string; when: string; svg: () => string }

export const NOTIFICATION_IMAGES: Record<string, NotificationImage> = {
  bulletin_emis: { title: 'Avis d’imposition', when: 'Tampon « À PAYER », montants et détail par employé (hauteur selon le nombre d’employés). Dans l’espace entreprise, il passe à « PAYÉ » une fois réglé.', svg: () => avisSvg(SAMPLE_AVIS) },
  rappel_echeance: { title: 'Rappel de déclaration', when: 'Tampon « À DÉCLARER », envoyé 2 h avant l’échéance (réglable dans les règles fiscales).', svg: () => rappelSvg(SAMPLE_RAPPEL) },
  declaration_manquante: { title: 'Déclaration en retard', when: 'Tampon « MAJORATION » : déclaration non déposée à la date limite, la majoration automatique s’applique.', svg: () => rappelSvg(SAMPLE_RETARD) },
  budget_demande: { title: 'Demande de moyens', when: 'Bulletin de la demande budgétaire d’un service.', svg: () => docSvg('demande', SAMPLE_DOCS.demande) },
  budget_decision: { title: 'Décision budgétaire', when: 'Tampon accordé, accordé en partie ou refusé.', svg: () => docSvg('decision', SAMPLE_DOCS.decision) },
  budget_etat_paye: { title: 'État de paye', when: 'Récapitulatif des salaires versés.', svg: () => docSvg('etat_paye', SAMPLE_DOCS.etat_paye) },
};

/** Les images de rappel et de retard ne partent pas en mention de rôle (message groupé en texte). */
const TEXT_IN_ROLE_MODE = new Set(['rappel_echeance', 'declaration_manquante']);

export function ImageBadge({ code, mention, onShow }: { code: string; mention: string; onShow: () => void }) {
  const img = NOTIFICATION_IMAGES[code];
  if (!img) return <Badge tone="neutral">Texte seul</Badge>;
  const textOnly = mention === 'role' && TEXT_IN_ROLE_MODE.has(code);
  return (
    <button type="button" onClick={onShow} className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <Badge tone={textOnly ? 'neutral' : 'info'}>🖼 {img.title}{textOnly ? ' (texte seul en mention de rôle)' : ''}</Badge>
    </button>
  );
}

export function ImagePreview({ code }: { code: string }) {
  const img = NOTIFICATION_IMAGES[code];
  const svg = useMemo(() => (img ? img.svg() : ''), [img]);
  if (!img) return null;
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted">{img.when}</p>
      <div className="overflow-hidden rounded-lg border border-border bg-white [&>svg]:h-auto [&>svg]:w-full" data-testid="notification-image" dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="text-xs text-muted">Exemple avec des données fictives.</p>
    </div>
  );
}

export function ImageModal({ code, label, onClose }: { code: string; label: string; onClose: () => void }) {
  const img = NOTIFICATION_IMAGES[code];
  return (
    <Modal open title={`${img?.title ?? 'Image'} · ${label}`} onClose={onClose} size="lg">
      <ImagePreview code={code} />
    </Modal>
  );
}

/** Récapitulatif : quelle image accompagne quelle notification. */
export function NotificationImagesCard({ labels }: { labels: Record<string, string> }) {
  const [open, setOpen] = useState<string | null>(null);
  const entries = Object.entries(NOTIFICATION_IMAGES).filter(([code]) => labels[code]);
  return (
    <Card title="Images jointes aux notifications" description="Ces notifications partent avec une image en pièce jointe. Les autres sont envoyées en texte seul. Touchez une ligne pour voir l’image.">
      <ul className="divide-y divide-border">
        {entries.map(([code, img]) => (
          <li key={code}>
            <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left" onClick={() => setOpen(code)}>
              <span className="min-w-[180px] flex-1">
                <span className="block font-medium">{labels[code]}</span>
                <span className="block text-xs text-muted">{img.when}</span>
              </span>
              <Badge tone="info">🖼 {img.title}</Badge>
              <span className="text-xs text-primary underline">Voir</span>
            </button>
          </li>
        ))}
      </ul>
      {open && <ImageModal code={open} label={labels[open] ?? ''} onClose={() => setOpen(null)} />}
    </Card>
  );
}
