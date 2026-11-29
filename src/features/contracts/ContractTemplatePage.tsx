import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, FileText, Plus, Save, Trash2 } from 'lucide-react';
import { renderContract } from '@shared/contract.ts';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { formatDateTime } from '@/lib/format';
import type { ContractTemplateVersion } from '@/types/db';

/** Les 15 champs du modèle de la sauvegarde (aucun ne peut être supprimé). */
const FIELD_LABELS: Record<string, string> = {
  denomination: 'Dénomination de l’employeur', representant: 'Représentant', qualite: 'Qualité du représentant', fonction: 'Fonction',
  byNom: 'Établi par', lieu: 'Lieu', ville: 'Ville', duree: 'Durée du travail', essai: 'Période d’essai par défaut', horaires: 'Horaires par défaut',
  versement: 'Versement de la rémunération', equipements: 'Équipements (un par ligne)', exemplaires: 'Exemplaires', renouvellement: 'Condition de renouvellement',
  signature: 'Signature (image, ancienne application)',
};
const VARIABLES = ['nom', 'naissance', 'adresse', 'discordId', 'email', 'telephone', 'type', 'poste', 'service', 'superieur', 'taux', 'heures',
  'essai', 'horaires', 'priseFonctions', 'fin', 'finTexte', ...Object.keys(FIELD_LABELS)];
const SAMPLE = { nom: 'Prénom NOM', naissance: '1995-01-01', adresse: 'Adresse de l’agent', discordId: '000000000000000000', type: 'CDI', poste: 'Poste',
  service: 'Service', superieur: 'Supérieur', taux: 3300, heures: 20, priseFonctions: '2026-12-01' };

export function ContractTemplatePage() {
  const q = useQuery(async () => unwrap(await supabase.from('contract_template_versions').select('*').order('version', { ascending: false })) as ContractTemplateVersion[], []);
  return <AsyncView state={q}>{(versions) => <Editor versions={versions} reload={q.reload} />}</AsyncView>;
}

function Editor({ versions, reload }: { versions: ContractTemplateVersion[]; reload: () => Promise<void> }) {
  const { can } = useAuth();
  const toast = useToast();
  const cur = versions[0]!;
  const [fields, setFields] = useState<Record<string, string>>(cur.fields);
  const [articles, setArticles] = useState(cur.articles);
  const [confirm, setConfirm] = useState(false);
  const editable = can({ all: ['rh.contracts'] });
  const dirty = JSON.stringify(fields) !== JSON.stringify(cur.fields) || JSON.stringify(articles) !== JSON.stringify(cur.articles);
  const invalid = articles.length === 0 || articles.some((a) => !a.titre.trim() || !a.texte.trim());
  const preview = useMemo(() => renderContract({ kind: 'contrat', data: SAMPLE, template: { fields, articles } }), [fields, articles]);
  const move = (i: number, d: -1 | 1) => { const n = [...articles]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x!); setArticles(n); };

  return (
    <>
      <PageHeader eyebrow="Ressources humaines" title="Modèle de contrat"
        subtitle={<>Version {cur.version} en vigueur ({cur.reason}). Chaque contrat conserve le modèle utilisé : publier une nouvelle version ne modifie aucun contrat existant.</>}
        actions={editable && <Button disabled={!dirty || invalid} onClick={() => setConfirm(true)}><Save /> Publier la version {cur.version + 1}</Button>} />
      {cur.version === 1 && <div className="mb-6"><Alert tone="info" title="Texte des articles à valider">
        La sauvegarde contient les 15 champs du modèle mais pas le texte des articles. Un texte de départ neutre est proposé : adaptez-le à votre modèle officiel puis publiez.</Alert></div>}
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          <Card title="Champs du modèle" description="Repris de la sauvegarde ; utilisables dans les articles sous la forme {{champ}}." icon={<FileText />}>
            <div className="grid gap-3 sm:grid-cols-2">
              {Object.keys(FIELD_LABELS).map((k) => k === 'equipements'
                ? <div key={k} className="sm:col-span-2"><TextArea label={FIELD_LABELS[k]!} disabled={!editable} value={fields[k] ?? ''} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} /></div>
                : <TextField key={k} label={FIELD_LABELS[k]!} disabled={!editable} value={fields[k] ?? ''} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} />)}
            </div>
          </Card>
          <Card title="Articles" icon={<FileText />} actions={editable && <Button size="sm" variant="secondary" onClick={() => setArticles([...articles, { titre: `Article ${articles.length}`, texte: '' }])}><Plus /> Ajouter</Button>}>
            <p className="mb-3 text-xs text-muted">Variables : {VARIABLES.map((v) => <code key={v} className="mr-1 rounded bg-surface-2 px-1">{`{{${v}}}`}</code>)}</p>
            <div className="space-y-4">{articles.map((a, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border p-3">
                <div className="flex items-center gap-2">
                  <input aria-label={`Titre de l’article ${i + 1}`} className="field-input font-medium" disabled={!editable} value={a.titre}
                    onChange={(e) => setArticles(articles.map((x, j) => (j === i ? { ...x, titre: e.target.value } : x)))} />
                  {editable && <>
                    <Button size="sm" variant="ghost" aria-label="Monter" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                    <Button size="sm" variant="ghost" aria-label="Descendre" disabled={i === articles.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                    <Button size="sm" variant="ghost" aria-label="Supprimer" disabled={articles.length === 1} onClick={() => setArticles(articles.filter((_, j) => j !== i))}><Trash2 /></Button>
                  </>}
                </div>
                <textarea aria-label={`Texte de l’article ${i + 1}`} className="field-input min-h-[90px]" disabled={!editable} value={a.texte}
                  onChange={(e) => setArticles(articles.map((x, j) => (j === i ? { ...x, texte: e.target.value } : x)))} />
              </div>))}
            </div>
          </Card>
        </div>
        <div className="space-y-6 xl:sticky xl:top-24 xl:self-start">
          <Card title="Aperçu (données d’exemple)" icon={<Eye />}>
            <article className="max-h-[70vh] space-y-4 overflow-auto rounded-lg bg-white p-6 text-[13px] leading-relaxed text-slate-900 shadow-inner">
              <h3 className="text-center text-base font-bold uppercase tracking-wide">{preview.title}</h3>
              {preview.articles.map((a, i) => <section key={i}><h4 className="font-semibold">{a.titre}</h4><p className="whitespace-pre-line">{a.texte}</p></section>)}
            </article>
          </Card>
          <Card title="Versions du modèle">
            <ul className="space-y-2 text-sm">{versions.map((v) => <li key={v.id}><strong>v{v.version}</strong> {v.id === cur.id && <Badge tone="success">En vigueur</Badge>}<br />
              <span className="text-muted">{v.reason} — {formatDateTime(v.created_at)}</span></li>)}</ul>
          </Card>
        </div>
      </div>
      {confirm && <ConfirmDialog open title={`Publier la version ${cur.version + 1} du modèle`} reason="required" confirmLabel="Publier"
        message="Les prochains contrats utiliseront ce modèle. Les contrats existants conservent leur version." onClose={() => setConfirm(false)}
        onConfirm={async (reason) => { unwrap(await supabase.rpc('contract_template_publish', { p_fields: fields, p_articles: articles, p_reason: reason })); toast('success', 'Modèle publié'); await reload(); }} />}
    </>
  );
}
