import { useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { displayValue, type DocTemplateVersion, type GeneratedDoc } from './engine';
import { FileView, renderDocument } from './api';

export function GeneratedDocPage() {
  const { id = '' } = useParams();
  const q = useQuery(async () => {
    const doc = unwrap(await supabase.from('generated_documents').select('*').eq('id', id).maybeSingle()) as GeneratedDoc | null;
    if (!doc) return null;
    const [v, t] = await Promise.all([supabase.from('doc_template_versions').select('*').eq('id', doc.version_id).maybeSingle(),
      supabase.from('doc_templates').select('name').eq('id', doc.template_id).maybeSingle()]);
    return { doc, version: unwrap(v) as DocTemplateVersion, templateName: (unwrap(t) as { name: string } | null)?.name ?? '' };
  }, [id]);
  return (
    <AsyncView state={q}>{(d) => d ? <DocView {...d} /> : <EmptyState title="Document introuvable"><Link className="underline" to="/generateur?onglet=documents">Retour aux documents</Link></EmptyState>}</AsyncView>
  );
}

function DocView({ doc, version, templateName }: { doc: GeneratedDoc; version: DocTemplateVersion; templateName: string }) {
  const { profile, can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const job = useCallback(() => renderDocument(version, doc), [version, doc]);
  const canDelete = can({ all: ['docgen.manage'] }) || (doc.created_by === profile?.id && can({ all: ['docgen.use'] }));
  const filled = version.fields.filter((f) => (doc.values[f.key] ?? '').trim());
  return (
    <>
      <PageHeader eyebrow={`${doc.ref} · ${templateName} (version ${version.version})`} title={doc.title}
        subtitle={`Généré par ${doc.created_by_name ?? '—'} le ${formatDateTime(doc.created_at)}`}
        actions={<div className="flex flex-wrap gap-2">
          <Link to="/generateur?onglet=documents"><Button variant="secondary"><ArrowLeft /> Documents</Button></Link>
          {canDelete && <Button variant="danger" onClick={() => setConfirm(true)}><Trash2 /> Retirer</Button>}
        </div>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0"><FileView job={job} /></div>
        <Card title="Valeurs saisies">
          {filled.length === 0 ? <p className="text-sm text-muted">Aucune valeur saisie.</p> : (
            <dl className="space-y-2 text-sm">{filled.map((f) => (
              <div key={f.key}><dt className="text-xs text-muted">{f.label}</dt><dd className="whitespace-pre-wrap font-medium">{displayValue(f, doc.values[f.key])}</dd></div>))}</dl>)}
        </Card>
      </div>
      <ConfirmDialog open={confirm} tone="danger" title="Retirer ce document" reason="optional" confirmLabel="Retirer"
        message="Le document n’apparaîtra plus dans la liste. Il reste conservé dans l’historique."
        onClose={() => setConfirm(false)} onConfirm={async (reason) => {
          try { unwrap(await supabase.rpc('doc_generated_delete', { p_id: doc.id, p_reason: reason || null })); toast('success', 'Document retiré'); navigate('/generateur?onglet=documents'); }
          catch (e) { toast('danger', errorMessage(e)); }
        }} />
    </>
  );
}
