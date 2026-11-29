import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { SelectField, TextField } from '@/components/ui/Field';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import type { AccessEvent, AccountStatus, PermissionRow, Profile } from '@/types/db';
import { STATUS_LABEL } from './AccountsPage';
import { useReferentials } from './useReferentials';

type Action = { status: AccountStatus; title: string; label: string; tone: 'primary' | 'danger'; reason: 'required' | 'optional' };
const ACTIONS: Record<AccountStatus, Action[]> = {
  pending: [
    { status: 'approved', title: 'Approuver le compte', label: 'Approuver', tone: 'primary', reason: 'optional' },
    { status: 'refused', title: 'Refuser la demande', label: 'Refuser', tone: 'danger', reason: 'required' },
  ],
  approved: [
    { status: 'suspended', title: 'Suspendre l’accès', label: 'Suspendre', tone: 'danger', reason: 'required' },
    { status: 'revoked', title: 'Révoquer l’accès', label: 'Révoquer', tone: 'danger', reason: 'required' },
  ],
  suspended: [
    { status: 'approved', title: 'Réactiver l’accès', label: 'Réactiver', tone: 'primary', reason: 'optional' },
    { status: 'revoked', title: 'Révoquer l’accès', label: 'Révoquer', tone: 'danger', reason: 'required' },
  ],
  refused: [{ status: 'approved', title: 'Approuver le compte', label: 'Approuver', tone: 'primary', reason: 'optional' }],
  revoked: [{ status: 'approved', title: 'Réactiver l’accès', label: 'Réactiver', tone: 'primary', reason: 'required' }],
};

const EVENT_LABEL: Record<string, string> = {
  account_created: 'Création du compte', status_changed: 'Changement de statut', assignment_changed: 'Affectation modifiée',
  permission_granted: 'Permission accordée', permission_revoked: 'Permission retirée',
};

export function AccountDetailPage() {
  const { id = '' } = useParams();
  const { session, can } = useAuth();
  const toast = useToast();
  const refs = useReferentials();
  const [action, setAction] = useState<Action | null>(null);
  const q = useQuery(async () => {
    const [p, perms, catalogue, events] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', id).single(),
      supabase.from('user_permissions').select('permission_code').eq('user_id', id),
      supabase.from('permissions').select('*').order('category').order('code'),
      supabase.from('access_events').select('*').eq('user_id', id).order('created_at', { ascending: false }),
    ]);
    return {
      profile: unwrap(p) as Profile,
      granted: new Set((unwrap(perms) as { permission_code: string }[]).map((x) => x.permission_code)),
      catalogue: unwrap(catalogue) as PermissionRow[],
      events: unwrap(events) as AccessEvent[],
    };
  }, [id]);

  const [form, setForm] = useState({ rp_name: '', grade_id: '', service_id: '' });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (q.data) setForm({ rp_name: q.data.profile.rp_name ?? '', grade_id: q.data.profile.grade_id ?? '', service_id: q.data.profile.service_id ?? '' });
  }, [q.data]);

  const isSelf = session?.user.id === id;
  const canPerms = can({ all: ['admin.permissions'] });

  return (
    <>
      <PageHeader title="Fiche compte" subtitle={<Link className="underline" to="/admin/comptes">← Retour aux comptes</Link>} />
      <AsyncView state={q}>{({ profile, granted, catalogue, events }) => (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Identité et statut" actions={!isSelf && ACTIONS[profile.status].map((a) => (
            <Button key={a.status} size="sm" variant={a.tone === 'danger' ? 'danger' : 'primary'} onClick={() => setAction(a)}>{a.label}</Button>))}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted">Statut</dt><dd><Badge tone={STATUS_LABEL[profile.status].tone}>{STATUS_LABEL[profile.status].label}</Badge></dd>
              <dt className="text-muted">Pseudonyme Discord</dt><dd>{profile.discord_username ?? '—'}</dd>
              <dt className="text-muted">Identifiant Discord</dt><dd className="font-mono">{profile.discord_id ?? '—'}</dd>
              <dt className="text-muted">Demande</dt><dd>{formatDateTime(profile.created_at)}</dd>
              <dt className="text-muted">Approbation</dt><dd>{formatDateTime(profile.approved_at)}</dd>
            </dl>
            {isSelf && <p className="mt-3 text-xs text-muted">Vous ne pouvez pas modifier le statut de votre propre compte.</p>}
          </Card>

          <Card title="Affectation">
            <form className="space-y-3" onSubmit={async (e) => {
              e.preventDefault(); setSaving(true);
              try {
                unwrap(await supabase.rpc('admin_set_assignment', { p_user: id, p_rp_name: form.rp_name || null,
                  p_grade: form.grade_id || null, p_service: form.service_id || null, p_reason: null }));
                toast('success', 'Affectation enregistrée'); await q.reload();
              } catch (err) { toast('danger', errorMessage(err)); } finally { setSaving(false); }
            }}>
              <TextField label="Nom RP" value={form.rp_name} onChange={(e) => setForm({ ...form, rp_name: e.target.value })} minLength={2} maxLength={120} />
              <SelectField label="Grade" value={form.grade_id} onChange={(e) => setForm({ ...form, grade_id: e.target.value })}>
                <option value="">— Aucun —</option>
                {refs.data?.grades.filter((g) => g.active || g.id === form.grade_id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </SelectField>
              <SelectField label="Service" value={form.service_id} onChange={(e) => setForm({ ...form, service_id: e.target.value })}>
                <option value="">— Aucun —</option>
                {refs.data?.services.filter((s) => s.active || s.id === form.service_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </SelectField>
              <p className="text-xs text-muted">Le grade et le service ne donnent aucune permission : celles-ci s’attribuent individuellement.</p>
              <Button type="submit" loading={saving}>Enregistrer l’affectation</Button>
            </form>
          </Card>

          <Card title="Permissions" className="lg:col-span-2">
            {profile.status !== 'approved' && <Alert tone="warning">Les permissions ne sont effectives et attribuables que pour un compte approuvé.</Alert>}
            {!canPerms && <Alert tone="info">La modification nécessite la permission « admin.permissions ».</Alert>}
            <PermissionChecklist userId={id} catalogue={catalogue} granted={granted}
              disabled={!canPerms || profile.status !== 'approved'} onChanged={q.reload} />
          </Card>

          <Card title="Historique des accès" className="lg:col-span-2">
            <ul className="divide-y divide-border text-sm">
              {events.map((ev) => (
                <li key={ev.id} className="py-2">
                  <span className="font-medium">{EVENT_LABEL[ev.action] ?? ev.action}</span>
                  {ev.to_status && <> : {ev.from_status ? `${STATUS_LABEL[ev.from_status].label} → ` : ''}{STATUS_LABEL[ev.to_status].label}</>}
                  {typeof ev.details?.permission === 'string' && <> — <code>{ev.details.permission}</code></>}
                  {ev.reason && <span className="text-muted"> — {ev.reason}</span>}
                  <span className="float-right text-xs text-muted">{formatDateTime(ev.created_at)}</span>
                </li>
              ))}
            </ul>
          </Card>

          {action && (
            <ConfirmDialog open title={action.title} confirmLabel={action.label} tone={action.tone} reason={action.reason}
              message={<>Compte <strong>{profile.rp_name ?? profile.discord_username}</strong> ({profile.discord_id}).</>}
              onClose={() => setAction(null)}
              onConfirm={async (reason) => {
                unwrap(await supabase.rpc('admin_set_account_status', { p_user: id, p_status: action.status, p_reason: reason || null }));
                toast('success', 'Statut mis à jour'); await q.reload();
              }} />
          )}
        </div>
      )}</AsyncView>
    </>
  );
}

function PermissionChecklist({ userId, catalogue, granted, disabled, onChanged }: {
  userId: string; catalogue: PermissionRow[]; granted: Set<string>; disabled: boolean; onChanged: () => Promise<void>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const byCat = catalogue.reduce<Record<string, PermissionRow[]>>((acc, p) => { (acc[p.category] ??= []).push(p); return acc; }, {});
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {Object.entries(byCat).map(([cat, perms]) => (
        <fieldset key={cat} className="rounded-md border border-border p-3">
          <legend className="px-1 text-sm font-semibold">{cat}</legend>
          {perms.map((p) => (
            <label key={p.code} className="flex items-start gap-2 py-1 text-sm">
              <input type="checkbox" className="mt-1" checked={granted.has(p.code)} disabled={disabled || busy !== null}
                onChange={async (e) => {
                  setBusy(p.code);
                  try {
                    unwrap(await supabase.rpc('admin_set_permission', { p_user: userId, p_permission: p.code, p_granted: e.target.checked, p_reason: null }));
                    await onChanged();
                  } catch (err) { toast('danger', errorMessage(err)); } finally { setBusy(null); }
                }} />
              <span>{p.label} {p.sensitive && <Badge tone="warning">sensible</Badge>}<br /><code className="text-xs text-muted">{p.code}</code></span>
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}
