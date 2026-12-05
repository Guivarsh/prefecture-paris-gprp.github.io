import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, Inbox, XCircle } from 'lucide-react';

type Tone = 'info' | 'success' | 'warning' | 'danger';
const tones: Record<Tone, { box: string; icon: ReactNode }> = {
  info: { box: 'border-primary/20 bg-primary-soft/60', icon: <Info className="text-primary" /> },
  success: { box: 'border-success/30 bg-success/10', icon: <CheckCircle2 className="text-success" /> },
  warning: { box: 'border-warning/30 bg-warning/10', icon: <AlertTriangle className="text-warning" /> },
  danger: { box: 'border-danger/30 bg-danger/10', icon: <XCircle className="text-danger" /> },
};

export function Alert({ tone = 'info', title, children }: { tone?: Tone; title?: string; children?: ReactNode }) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={`flex gap-3 rounded-lg border px-4 py-3 text-sm text-ink ${tones[tone].box}`}>
      <span className="mt-0.5 shrink-0 [&_svg]:h-4 [&_svg]:w-4">{tones[tone].icon}</span>
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? 'mt-0.5 text-ink/80' : ''}>{children}</div>}
      </div>
    </div>
  );
}

export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-lg border border-dashed border-border px-4 py-12 text-center">
      <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-surface-2 text-muted [&_svg]:h-5 [&_svg]:w-5">{icon ?? <Inbox />}</span>
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

const badgeTones: Record<Tone | 'neutral', string> = {
  neutral: 'bg-surface-2 text-muted ring-border',
  info: 'bg-primary-soft text-primary ring-primary/20',
  success: 'bg-success/10 text-success ring-success/25',
  warning: 'bg-warning/10 text-warning ring-warning/25',
  danger: 'bg-danger/10 text-danger ring-danger/25',
};
/** `wrap` : le texte long passe à la ligne au lieu d'élargir la page (intitulés de permissions…). */
export function Badge({ tone = 'neutral', wrap = false, children }: { tone?: Tone | 'neutral'; wrap?: boolean; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 ${wrap ? 'max-w-full whitespace-normal break-words rounded-xl text-left' : 'whitespace-nowrap rounded-full'} px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${badgeTones[tone]}`}>
      {children}
    </span>
  );
}
