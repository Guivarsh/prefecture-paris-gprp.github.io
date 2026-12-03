import { useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { renderTemplate, WEBHOOK_RE } from '@shared/discord.ts';
import type { DocTemplate } from '@shared/budgetDocs.ts';
import { kickDocuments } from '@/features/budget/api';
import { DocumentTemplateEditor } from './DocumentTemplateEditor';
import { ImagePreview, NOTIFICATION_IMAGES } from './notificationImages';

export interface NotificationEvent {
  code: string; category: string; label: string; description: string; variables: string[]; default_template: string;
  enabled: boolean; has_webhook: boolean; webhook_hint: string | null; message_template: string | null;
  mention_mode: 'aucune' | 'destinataire' | 'role'; role_id: string | null; updated_at: string;
  has_document?: boolean; attach_document?: boolean; document_template?: Partial<DocTemplate> | null;
}

const MENTION: Record<NotificationEvent['mention_mode'], string> = { aucune: 'Aucune mention', destinataire: 'Personne concernée', role: 'Rôle Discord' };
const MENTION_COMPANY: Record<NotificationEvent['mention_mode'], string> = {
  aucune: 'Aucune mention (un message par entreprise)', destinataire: 'Chaque dirigeant, un par un', role: 'Un rôle Discord (un seul message groupé)' };

/** Aperçu local du message, avec des valeurs d'exemple. */
/** Message de test avec l'image d'exemple (rendue par la fonction budget-docs). */
async function sendImageTest(code: string) {
  const { error } = await supabase.functions.invoke('budget-docs', { body: { test: code } });
  if (!error) return;
  // Fonction indisponible : le test part quand même, sans image.
  unwrap(await supabase.rpc('notification_event_test', { p_code: code }));
}

/** Vide la file Discord tout de suite au lieu d'attendre la tâche planifiée. */
async function dispatchNow(): Promise<{ tone: 'success' | 'info' | 'danger'; message: string }> {
  const { data, error } = await supabase.functions.invoke('discord-dispatch', { body: {} });
  const r = (data ?? {}) as { sent?: number; failed?: number; skipped?: boolean };
  if (error) return { tone: 'info', message: 'Configuration enregistrée. Le test est en file et partira d’ici une minute.' };
  if (r.skipped) return { tone: 'info', message: 'Configuration enregistrée, mais Discord est désactivé : le test partira à la réactivation.' };
  if (r.failed) return { tone: 'danger', message: 'Le test n’a pas pu être envoyé : voir Administration → File Discord.' };
  return { tone: 'success', message: 'Configuration enregistrée : message de test envoyé dans le salon.' };
}

export function previewMessage(template: string, variables: string[], mention: NotificationEvent['mention_mode']): string {
  const vars: Record<string, string> = {};
  for (const v of variables) vars[v] = `[${v}]`;
  vars.mention = mention === 'aucune' ? '' : mention === 'role' ? '@Rôle' : '@Destinataire';
  vars.lien = 'https://…/lien';
  return renderTemplate(template.replace(/\\n/g, '\n'), vars).replace(/[ \t]+\n/g, '\n').trim();
}

export function NotificationSettingsPage() {
  const toast = useToast();
  const q = useQuery(async () => {
    const [events, site] = await Promise.all([supabase.rpc('notification_events_list'), supabase.rpc('notification_site_url')]);
    return { events: unwrap(events) as NotificationEvent[], siteUrl: (unwrap(site) as string | null) ?? '' };
  }, []);
  const [edit, setEdit] = useState<NotificationEvent | null>(null);
  const [site, setSite] = useState<string | null>(null);

  return (
    <>
      <PageHeader title="Notifications Discord" subtitle="Pour chaque événement : activation, webhook du salon, message envoyé et mention. Les URL de webhook ne sont jamais réaffichées." />
      <AsyncView state={q}>{({ events, siteUrl }) => {
        const groups = events.reduce<Record<string, NotificationEvent[]>>((acc, e) => { (acc[e.category] ??= []).push(e); return acc; }, {});
        return (
          <div className="space-y-4">
            <Card title="Adresse du site" description="Utilisée pour les liens {lien} des messages.">
              <form className="flex flex-wrap items-end gap-2" onSubmit={async (ev) => {
                ev.preventDefault();
                try { unwrap(await supabase.rpc('notification_site_url_save', { p_url: site ?? siteUrl })); toast('success', 'Adresse enregistrée'); setSite(null); await q.reload(); }
                catch (e) { toast('danger', errorMessage(e)); }
              }}>
                <div className="min-w-[280px] flex-1"><TextField label="Adresse https://" value={site ?? siteUrl} onChange={(e) => setSite(e.target.value)} placeholder="https://prefecture-paris-gprp.github.io" required /></div>
                <Button type="submit" disabled={site === null}>Enregistrer</Button>
              </form>
            </Card>
            {groups.Entreprises && <CompanyMentionCard events={groups.Entreprises} onDone={q.reload} />}
            {Object.entries(groups).map(([cat, list]) => (
              <Card key={cat} title={cat}>
                <ul className="divide-y divide-border">
                  {list.map((e) => (
                    <li key={e.code} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-[220px] flex-1">
                        <p className="font-medium">{e.label}</p>
                        <p className="text-xs text-muted">{e.description}</p>
                      </div>
                      <Badge tone={e.enabled ? 'success' : 'neutral'}>{e.enabled ? 'Activé' : 'Désactivé'}</Badge>
                      <Badge tone={e.has_webhook ? 'info' : 'neutral'}>{e.has_webhook ? `Webhook ${e.webhook_hint}` : 'Salon du bot'}</Badge>
                      <Badge>{e.category === 'Entreprises' ? MENTION_COMPANY[e.mention_mode] : MENTION[e.mention_mode]}</Badge>
                      {e.has_document && e.document_template && <Badge>Bulletin personnalisé</Badge>}
                      <Button size="sm" variant="secondary" onClick={() => setEdit(e)}>Configurer</Button>
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        );
      }}</AsyncView>
      {edit && <EventEditor event={edit} onClose={() => setEdit(null)} onSaved={async () => { setEdit(null); await q.reload(); }} />}
    </>
  );
}

function EventEditor({ event, onClose, onSaved }: { event: NotificationEvent; onClose: () => void; onSaved: () => Promise<void> }) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(event.enabled);
  const [webhook, setWebhook] = useState('');
  const [removeHook, setRemoveHook] = useState(false);
  const [template, setTemplate] = useState((event.message_template ?? event.default_template).replace(/\\n/g, '\n'));
  const [mention, setMention] = useState(event.mention_mode);
  const [role, setRole] = useState(event.role_id ?? '');
  const [busy, setBusy] = useState(false);
  const [attach, setAttach] = useState(event.attach_document ?? true);
  const [docTemplate, setDocTemplate] = useState<Partial<DocTemplate>>(event.document_template ?? {});

  const errors = useMemo(() => ({
    webhook: webhook && !WEBHOOK_RE.test(webhook.trim()) ? 'Adresse attendue : https://discord.com/api/webhooks/…' : null,
    template: /@(everyone|here)/i.test(template) ? '@everyone et @here sont interdits' : template.length > 1500 ? '1 500 caractères maximum' : null,
    role: mention === 'role' && !/^[0-9]{5,25}$/.test(role) ? 'Identifiant numérique du rôle (clic droit sur le rôle → Copier l’identifiant)' : null,
  }), [webhook, template, mention, role]);
  const invalid = Object.values(errors).some(Boolean);
  const stored = template.replace(/\r?\n/g, '\\n');

  async function save(test = false) {
    setBusy(true);
    try {
      unwrap(await supabase.rpc('notification_event_save', {
        p_code: event.code, p_enabled: enabled, p_webhook: removeHook ? '' : webhook.trim() || null,
        p_template: stored === event.default_template ? null : stored, p_mention: mention, p_role: mention === 'role' ? role : null,
      }));
      if (event.has_document) unwrap(await supabase.rpc('notification_event_document_save', { p_code: event.code, p_attach: attach, p_template: docTemplate }));
      if (test) {
        if (event.has_document) { unwrap(await supabase.rpc('notification_event_test', { p_code: event.code })); await kickDocuments(); }
        else if (NOTIFICATION_IMAGES[event.code]) await sendImageTest(event.code);
        else unwrap(await supabase.rpc('notification_event_test', { p_code: event.code }));
        const r = await dispatchNow();
        toast(r.tone, r.message);
      }
      else toast('success', 'Configuration enregistrée');
      await onSaved();
    } catch (e) { toast('danger', errorMessage(e)); } finally { setBusy(false); }
  }

  return (
    <Modal open title={event.label} onClose={onClose} size="lg" footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button variant="secondary" disabled={invalid} loading={busy} onClick={() => save(true)}>Enregistrer et tester</Button>
      <Button disabled={invalid} loading={busy} onClick={() => save()}>Enregistrer</Button>
    </>}>
      <div className="space-y-4">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Envoyer cette notification</label>
        <div>
          <TextField label="Webhook du salon Discord" type="password" autoComplete="off" value={webhook} disabled={removeHook} error={errors.webhook}
            onChange={(e) => setWebhook(e.target.value)} placeholder={event.has_webhook ? `Webhook enregistré (${event.webhook_hint}) — laisser vide pour le conserver` : 'https://discord.com/api/webhooks/…'}
            hint="Paramètres du salon → Intégrations → Webhooks → Copier l’URL. Sans webhook, le message part dans le salon du bot." />
          {event.has_webhook && <label className="mt-1 flex items-center gap-2 text-xs"><input type="checkbox" checked={removeHook} onChange={(e) => setRemoveHook(e.target.checked)} /> Retirer le webhook enregistré</label>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Mention" value={mention} onChange={(e) => setMention(e.target.value as NotificationEvent['mention_mode'])}>
            {Object.entries(MENTION).map(([k, v]) => <option key={k} value={k}>{event.category === 'Entreprises' ? MENTION_COMPANY[k as NotificationEvent['mention_mode']] : v}</option>)}
          </SelectField>
          {mention === 'role' && <TextField label="Identifiant du rôle" inputMode="numeric" value={role} onChange={(e) => setRole(e.target.value.trim())} error={errors.role} />}
        </div>
        {event.category === 'Entreprises' && <p className="text-xs text-muted">{mention === 'role'
          ? 'Les entreprises concernées au même moment sont réunies dans un seul message qui mentionne le rôle une fois ; {entreprise} devient la liste des entreprises.'
          : mention === 'destinataire' ? 'Un message par entreprise, qui mentionne son dirigeant.' : 'Un message par entreprise, sans mention.'}</p>}
        <div>
          <TextArea label="Message" rows={4} value={template} onChange={(e) => setTemplate(e.target.value)} error={errors.template}
            hint={<>Variables : {[...new Set(['mention', 'lien', ...event.variables])].map((v) => <code key={v} className="mr-1">{`{${v}}`}</code>)}</>} />
          <button type="button" className="mt-1 text-xs text-primary underline" onClick={() => setTemplate(event.default_template.replace(/\\n/g, '\n'))}>Rétablir le message par défaut</button>
        </div>
        <div>
          <p className="field-label">Aperçu</p>
          <pre className="whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-sm">{previewMessage(stored, event.variables, mention)}</pre>
        </div>
        {!event.has_document && NOTIFICATION_IMAGES[event.code] && <div>
          <p className="field-label">Image jointe : {NOTIFICATION_IMAGES[event.code]!.title}</p>
          <ImagePreview code={event.code} />
        </div>}
        {!NOTIFICATION_IMAGES[event.code] && <p className="text-xs text-muted">Cette notification part en texte seul, sans image.</p>}
        {event.has_document && <DocumentTemplateEditor code={event.code} attach={attach} onAttach={setAttach} template={docTemplate} onTemplate={setDocTemplate} />}
        {mention === 'destinataire' && <Alert tone="info">Seule la personne concernée est mentionnée (dirigeant actuel, agent destinataire…). Les mentions @everyone et @here sont toujours bloquées.</Alert>}
      </div>
    </Modal>
  );
}

/** Réglage global : comment mentionner les entreprises (tous les événements d'entreprise). */
function CompanyMentionCard({ events, onDone }: { events: NotificationEvent[]; onDone: () => Promise<void> }) {
  const toast = useToast();
  const modes = new Set(events.map((e) => e.mention_mode));
  const current = modes.size === 1 ? events[0]!.mention_mode : null;
  const [mode, setMode] = useState<NotificationEvent['mention_mode']>(current ?? 'destinataire');
  const [role, setRole] = useState(events.find((e) => e.role_id)?.role_id ?? '');
  const [busy, setBusy] = useState(false);
  const roleOk = /^[0-9]{5,25}$/.test(role);
  const OPTS: { v: NotificationEvent['mention_mode']; t: string; d: string }[] = [
    { v: 'destinataire', t: 'Chaque dirigeant, un par un', d: 'Un message par entreprise, qui mentionne son PDG.' },
    { v: 'role', t: 'Un rôle Discord', d: 'Un seul message groupé avec la liste des entreprises ; le rôle est mentionné une fois.' },
    { v: 'aucune', t: 'Aucune mention', d: 'Un message par entreprise, sans mention.' },
  ];
  return (
    <Card title="Mention des entreprises" description={current ? `Réglage actuel : ${MENTION_COMPANY[current]}.` : 'Réglage actuel : différent selon les événements (voir ci-dessous).'}>
      <div className="grid gap-2 sm:grid-cols-3">{OPTS.map((o) => (
        <label key={o.v} className={`flex cursor-pointer gap-2 rounded-lg border p-3 text-sm ${mode === o.v ? 'border-primary bg-primary-soft' : 'border-border'}`}>
          <input type="radio" name="mention-entreprises" className="mt-1" checked={mode === o.v} onChange={() => setMode(o.v)} />
          <span><span className="font-medium">{o.t}</span><span className="block text-xs text-muted">{o.d}</span></span>
        </label>))}
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        {mode === 'role' && <div className="min-w-[240px]"><TextField label="Identifiant du rôle" inputMode="numeric" value={role} onChange={(e) => setRole(e.target.value.trim())}
          error={role && !roleOk ? 'Identifiant numérique (clic droit sur le rôle → Copier l’identifiant)' : null} /></div>}
        <Button loading={busy} disabled={mode === 'role' && !roleOk} onClick={async () => {
          setBusy(true);
          try { const n = unwrap(await supabase.rpc('notification_company_mention_set', { p_mode: mode, p_role: mode === 'role' ? role : null })) as number; toast('success', `Appliqué aux ${n} événements d’entreprise`); await onDone(); }
          catch (e) { toast('danger', errorMessage(e)); } finally { setBusy(false); }
        }}>Appliquer à tous les événements d’entreprise</Button>
      </div>
      <p className="mt-2 text-xs text-muted">Chaque événement reste réglable un par un avec « Configurer ». Les messages déjà en file gardent leur format.</p>
    </Card>
  );
}
