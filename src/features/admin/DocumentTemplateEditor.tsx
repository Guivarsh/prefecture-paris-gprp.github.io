import { useMemo, useState } from 'react';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import {
  DEFAULT_TEMPLATES, docSvg, SAMPLE_DOCS, TEMPLATE_FIELDS, TEMPLATE_TAGS,
  type BudgetDocKind, type DocTemplate, type DocTemplateField, type RequestDoc,
} from '@shared/budgetDocs.ts';

export const DOC_KIND: Record<string, BudgetDocKind> = { budget_demande: 'demande', budget_decision: 'decision', budget_etat_paye: 'etat_paye' };

type Outcome = 'accordee' | 'partielle' | 'refusee';
function sampleDecision(outcome: Outcome): RequestDoc {
  const d = SAMPLE_DOCS.decision;
  if (outcome === 'accordee') return d;
  const lines = (d.decisionLines ?? []).map((l, i) => (outcome === 'refusee' ? { ...l, quantite: 0, motif: i === 0 ? 'Budget insuffisant' : null }
    : i === 0 ? { ...l, quantite: Math.ceil(l.quantite / 2), motif: 'Quantité réduite' } : l));
  return { ...d, status: outcome, decisionLines: lines, amountGranted: lines.reduce((s, l) => s + l.quantite * l.prixUnitaire, 0) };
}

/** Textes du bulletin joint au message Discord, avec aperçu en direct. */
export function DocumentTemplateEditor({ code, attach, onAttach, template, onTemplate }: {
  code: string; attach: boolean; onAttach: (v: boolean) => void;
  template: Partial<DocTemplate>; onTemplate: (t: Partial<DocTemplate>) => void;
}) {
  const kind = DOC_KIND[code]!;
  const [outcome, setOutcome] = useState<Outcome>('accordee');
  const svg = useMemo(() => {
    try {
      const data = kind === 'decision' ? sampleDecision(outcome) : SAMPLE_DOCS[kind];
      return docSvg(kind, data, template);
    } catch { return ''; }
  }, [kind, outcome, template]);
  const set = (k: DocTemplateField, v: string) => onTemplate({ ...template, [k]: v });

  return (
    <div className="space-y-4 rounded-lg border border-border p-4">
      <div>
        <p className="font-medium">Bulletin joint</p>
        <p className="text-xs text-muted">Le bulletin est créé en image PNG, archivé sur le site et envoyé avec le message dans le salon du webhook ci-dessus (ou celui du service s’il en a un).</p>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={attach} onChange={(e) => onAttach(e.target.checked)} /> Joindre le bulletin en PNG au message Discord</label>

      <div className="grid gap-3 sm:grid-cols-2">
        {TEMPLATE_FIELDS[kind].map((f) => {
          const common = {
            label: f.label, value: template[f.key] ?? '', placeholder: DEFAULT_TEMPLATES[kind][f.key], maxLength: 400, hint: f.where,
          };
          return f.long
            ? <div key={f.key} className="sm:col-span-2"><TextArea {...common} rows={2} onChange={(e) => set(f.key, e.target.value)} /></div>
            : <TextField key={f.key} {...common} onChange={(e) => set(f.key, e.target.value)} />;
        })}
      </div>
      <p className="text-xs text-muted">Champ vide = texte par défaut (affiché en grisé). <button type="button" className="text-primary underline" onClick={() => onTemplate({})}>Tout rétablir par défaut</button></p>

      <div>
        <p className="field-label">Balises du bulletin</p>
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface-2 text-xs text-muted"><tr><th className="px-3 py-2 text-left font-medium">Balise</th><th className="px-3 py-2 text-left font-medium">Ce qu’elle affiche</th></tr></thead>
            <tbody>{TEMPLATE_TAGS[kind].map((t) => (
              <tr key={t.tag} className="border-t border-border"><td className="px-3 py-1.5"><code>{`{${t.tag}}`}</code></td><td className="px-3 py-1.5">{t.label}</td></tr>))}</tbody>
          </table>
        </div>
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
          <p className="field-label mb-0">Aperçu du bulletin (exemple)</p>
          {kind === 'decision' && (
            <div className="w-48"><SelectField label="Cas" value={outcome} onChange={(e) => setOutcome(e.target.value as Outcome)}>
              <option value="accordee">Accordée</option><option value="partielle">Accordée en partie</option><option value="refusee">Refusée</option>
            </SelectField></div>)}
        </div>
        {/* SVG produit localement : toutes les valeurs sont échappées par le générateur. */}
        <div className="overflow-hidden rounded-lg border border-border bg-white [&>svg]:h-auto [&>svg]:w-full" data-testid="bulletin-preview" dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
    </div>
  );
}
