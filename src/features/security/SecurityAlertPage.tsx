import { useState } from 'react';
import { Plus, Siren, Trash2, UserRound } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { ALERT_KINDS, kindOf, SCOPE_LABEL, type AlertIndividual, type AlertKind, type AlertScope, type SecurityAlert } from './alerts';

/** Sécurité → Alerte : déclencher une alerte (gyrophare sur le site), consulter les consignes, la lever. */
export function SecurityAlertPage() {
  const { can } = useAuth();
  const canRaise = can({ any: ['security.visitors', 'security.watchlist'] });
  const q = useQuery(async () => unwrap(await supabase.from('security_alerts').select('*').order('raised_at', { ascending: false }).limit(30)) as SecurityAlert[], []);
  const [form, setForm] = useState(false);

  return (
    <>
      <PageHeader eyebrow="Sécurité" title="Alerte" subtitle="Déclenchez une alerte : le bandeau gyrophare s’allume sur le site des personnes alertées, avec les consignes à respecter."
        actions={canRaise && !form ? <Button className="!bg-red-600 hover:!bg-red-700" onClick={() => setForm(true)}><Siren className="mr-1.5 h-4 w-4" /> Déclencher une alerte</Button> : undefined} />
      {form && <RaiseForm onClose={() => setForm(false)} onDone={async () => { setForm(false); await q.reload(); }} />}
      <AsyncView state={q}>{(list) => {
        const active = list.filter((a) => a.status === 'active');
        const past = list.filter((a) => a.status !== 'active');
        return (
          <div className="space-y-4">
            {active.length === 0 && !form && <EmptyState title="Aucune alerte en cours" icon={<Siren className="h-8 w-8" />}>Tout est calme.</EmptyState>}
            {active.map((a) => <AlertCard key={a.id} a={a} canLift={canRaise} onDone={q.reload} />)}
            {past.length > 0 && (
              <Card title="Alertes levées">
                <ul className="divide-y divide-border">{past.map((a) => (
                  <li key={a.id} className="py-2 text-sm">
                    <p><span className="mr-1">{kindOf(a.kind).emoji}</span><strong>{kindOf(a.kind).label}</strong>{a.location && ` · ${a.location}`} <span className="font-mono text-xs text-muted">{a.ref}</span></p>
                    <p className="text-xs text-muted">Déclenchée le {formatDateTime(a.raised_at)} par {a.raised_by_name ?? '—'} · levée le {formatDateTime(a.lifted_at)} par {a.lifted_by_name ?? '—'}{a.lift_note && ` — ${a.lift_note}`}</p>
                  </li>))}
                </ul>
              </Card>)}
          </div>
        );
      }}</AsyncView>
    </>
  );
}

function MeasureList({ title, items, tone = 'red' }: { title: string; items: string[]; tone?: 'red' | 'blue' }) {
  const cls = tone === 'red' ? 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-100'
    : 'border-blue-200 bg-blue-50 text-blue-950 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-100';
  return (
    <div>
      <p className="field-label">{title}</p>
      <ol className="space-y-1.5">{items.map((m, n) => (
        <li key={n} className={`flex gap-2 rounded-lg border px-3 py-2 text-sm ${cls}`}><span className="font-bold">{n + 1}.</span><span>{m}</span></li>))}
      </ol>
    </div>
  );
}

export function AlertCard({ a, canLift, onDone }: { a: SecurityAlert; canLift: boolean; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [lift, setLift] = useState(false);
  const k = kindOf(a.kind);
  return (
    <div className="overflow-hidden rounded-2xl border-2 border-red-600 bg-surface shadow-pop">
      <div className="flex flex-wrap items-center gap-3 bg-gradient-to-r from-red-700 via-red-600 to-blue-800 px-4 py-3 text-white">
        <span className="text-2xl" aria-hidden>{k.emoji}</span>
        <div className="min-w-0 flex-1">
          <p className="font-extrabold uppercase tracking-[.16em]">Alerte en cours · {k.label}</p>
          <p className="text-sm opacity-90">{a.location ?? 'Lieu non précisé'} · {SCOPE_LABEL[a.scope]} · depuis {formatDateTime(a.raised_at)}</p>
        </div>
        <span className="font-mono text-xs opacity-80">{a.ref}</span>
      </div>
      <div className="grid gap-4 p-4 md:grid-cols-2">
        <div className="space-y-3">
          <div><p className="field-label">Ce qu’il se passe</p><p className="whitespace-pre-wrap text-sm">{a.situation}</p></div>
          <div>
            <p className="field-label">Individus</p>
            {a.individuals.length === 0 ? <p className="text-sm text-muted">Aucun individu signalé.</p> : (
              <ul className="space-y-2">{a.individuals.map((i, n) => (
                <li key={n} className="rounded-lg bg-surface-2 p-2.5 text-sm">
                  <p className="flex items-center gap-1.5 font-semibold"><UserRound className="h-4 w-4" /> Individu {n + 1}{i.arme && <Badge tone="danger">Armé</Badge>}</p>
                  <p>{i.description}</p>
                  {i.signes && <p className="text-xs text-muted">Signes distinctifs : {i.signes}</p>}
                </li>))}
              </ul>)}
          </div>
          <p className="text-xs text-muted">Déclenchée par {a.raised_by_name ?? '—'}</p>
        </div>
        <div className="space-y-4">
          {canLift && <MeasureList title={a.scope === 'prefecture' ? 'Consignes pour la Sécurité' : 'Consignes à respecter'} items={a.measures} />}
          {a.scope === 'prefecture' && a.staff_measures.length > 0 && (
            <MeasureList title={canLift ? 'Consignes pour le personnel de la Préfecture' : 'Consignes à respecter'} items={a.staff_measures} tone={canLift ? 'blue' : 'red'} />)}
          {canLift && <Button className="mt-3" variant="secondary" onClick={() => setLift(true)}>Lever l’alerte</Button>}
        </div>
      </div>
      <ConfirmDialog open={lift} title="Lever l’alerte" message="Le gyrophare s’éteint et les personnes alertées reçoivent la fin d’alerte." confirmLabel="Lever l’alerte" reason="optional"
        onClose={() => setLift(false)} onConfirm={async (note) => {
          try { unwrap(await supabase.rpc('security_alert_lift', { p_id: a.id, p_note: note || null })); toast('success', 'Alerte levée'); setLift(false); await onDone(); }
          catch (e) { toast('danger', errorMessage(e)); }
        }} />
    </div>
  );
}

export function RaiseForm({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [kind, setKind] = useState<AlertKind | null>(null);
  const [scope, setScope] = useState<AlertScope>('securite');
  const [location, setLocation] = useState('');
  const [situation, setSituation] = useState('');
  const [hasPeople, setHasPeople] = useState(false);
  const [people, setPeople] = useState<AlertIndividual[]>([{ description: '', signes: '', arme: false }]);
  const [measures, setMeasures] = useState<{ text: string; on: boolean }[]>([]);
  const [staff, setStaff] = useState<{ text: string; on: boolean }[]>([]);
  const [confirm, setConfirm] = useState(false);

  const pickKind = (k: AlertKind) => {
    setKind(k);
    setMeasures(kindOf(k).measures.map((text) => ({ text, on: true })));
    setStaff(kindOf(k).staff.map((text) => ({ text, on: true })));
    if (['individu_dangereux', 'arme', 'agression', 'intrusion'].includes(k)) setHasPeople(true);
  };
  const chosen = measures.filter((m) => m.on && m.text.trim());
  const chosenStaff = staff.filter((m) => m.on && m.text.trim());
  const errors = [
    !kind && 'Choisissez le type d’alerte',
    !situation.trim() && 'Décrivez ce qu’il se passe',
    hasPeople && people.some((p) => !p.description.trim()) && 'Décrivez chaque individu',
    chosen.length === 0 && 'Gardez au moins une consigne pour la Sécurité',
    scope === 'prefecture' && chosenStaff.length === 0 && 'Gardez au moins une consigne pour le personnel',
  ].filter(Boolean) as string[];

  return (
    <Card className="mb-4 border-2 border-red-600" title={<span className="flex items-center gap-2 text-red-700 dark:text-red-400"><Siren className="h-5 w-5" /> Nouvelle alerte</span>}>
      <div className="space-y-5">
        <section>
          <p className="field-label">1. Type d’alerte</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{ALERT_KINDS.map((k) => (
            <button key={k.kind} type="button" onClick={() => pickKind(k.kind)}
              className={`rounded-xl border-2 p-3 text-left text-sm font-semibold transition ${kind === k.kind ? 'border-red-600 bg-red-50 dark:bg-red-950/40' : 'border-border hover:border-red-300'}`}>
              <span className="mb-1 block text-xl" aria-hidden>{k.emoji}</span>{k.label}
            </button>))}
          </div>
        </section>

        <section>
          <p className="field-label">2. Qui alerter ?</p>
          <div className="grid gap-2 sm:grid-cols-2">{(['securite', 'prefecture'] as AlertScope[]).map((s) => (
            <label key={s} className={`flex cursor-pointer gap-2 rounded-xl border-2 p-3 text-sm ${scope === s ? 'border-primary bg-primary-soft' : 'border-border'}`}>
              <input type="radio" name="alert-scope" className="mt-1" checked={scope === s} onChange={() => setScope(s)} />
              <span><span className="font-semibold">{SCOPE_LABEL[s]}</span>
                <span className="block text-xs text-muted">{s === 'securite' ? 'Seuls les agents de la Sécurité voient le gyrophare et sont notifiés.' : 'Tous les agents de la Préfecture voient le gyrophare et reçoivent une notification urgente.'}</span></span>
            </label>))}
          </div>
        </section>

        <section className="space-y-3">
          <p className="field-label">3. Que se passe-t-il ?</p>
          <TextField label="Lieu" value={location} maxLength={200} onChange={(e) => setLocation(e.target.value)} placeholder="Hall d’accueil, 2e étage, parking…" />
          <TextArea label="Description de la situation" rows={4} value={situation} maxLength={2000} onChange={(e) => setSituation(e.target.value)}
            placeholder="Ce qui se passe, depuis quand, ce qui a déjà été fait…" />
        </section>

        <section className="space-y-3">
          <p className="field-label">4. Individus</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={hasPeople ? 'secondary' : 'primary'} onClick={() => setHasPeople(false)}>Aucun individu</Button>
            <Button size="sm" variant={hasPeople ? 'primary' : 'secondary'} onClick={() => setHasPeople(true)}>Un ou plusieurs individus</Button>
          </div>
          {hasPeople && people.map((p, n) => (
            <div key={n} className="space-y-2 rounded-xl border border-border p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">Individu {n + 1}</p>
                {people.length > 1 && <button type="button" className="text-muted hover:text-danger" aria-label={`Retirer l’individu ${n + 1}`}
                  onClick={() => setPeople(people.filter((_, i) => i !== n))}><Trash2 className="h-4 w-4" /></button>}
              </div>
              <TextArea label="Description" rows={2} maxLength={500} value={p.description} placeholder="Sexe, âge apparent, taille, corpulence, tenue…"
                onChange={(e) => setPeople(people.map((x, i) => (i === n ? { ...x, description: e.target.value } : x)))} />
              <TextField label="Signes distinctifs" maxLength={500} value={p.signes ?? ''} placeholder="Tatouage, cicatrice, accessoire, véhicule…"
                onChange={(e) => setPeople(people.map((x, i) => (i === n ? { ...x, signes: e.target.value } : x)))} />
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!p.arme}
                onChange={(e) => setPeople(people.map((x, i) => (i === n ? { ...x, arme: e.target.checked } : x)))} /> Armé ou possiblement armé</label>
            </div>))}
          {hasPeople && people.length < 10 && <Button size="sm" variant="secondary" onClick={() => setPeople([...people, { description: '', signes: '', arme: false }])}>
            <Plus className="mr-1 h-4 w-4" /> Ajouter un individu</Button>}
        </section>

        <section className="space-y-2">
          <p className="field-label">5. Consignes pour la Sécurité</p>
          {!kind ? <p className="text-sm text-muted">Choisissez d’abord le type d’alerte : les consignes se pré-remplissent.</p>
            : <MeasuresEditor items={measures} onChange={setMeasures} />}
        </section>

        {scope === 'prefecture' && (
          <section className="space-y-2">
            <p className="field-label">6. Consignes pour le personnel de la Préfecture</p>
            {!kind ? <p className="text-sm text-muted">Choisissez d’abord le type d’alerte.</p> : <>
              <p className="text-xs text-muted">Ce que verront les employés hors Sécurité (ils ne voient pas les consignes de la Sécurité).</p>
              <MeasuresEditor items={staff} onChange={setStaff} />
            </>}
          </section>)}

        {errors.length > 0 && <Alert tone="info">{errors[0]}.</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Annuler</Button>
          <Button className="!bg-red-600 hover:!bg-red-700" disabled={errors.length > 0} onClick={() => setConfirm(true)}><Siren className="mr-1.5 h-4 w-4" /> Déclencher l’alerte</Button>
        </div>
      </div>
      <ConfirmDialog open={confirm} tone="danger" title="Déclencher l’alerte ?" confirmLabel="Déclencher"
        message={<>Le gyrophare va s’allumer pour <strong>{scope === 'prefecture' ? 'toute la Préfecture' : 'la Sécurité'}</strong>, avec une notification urgente.</>}
        onClose={() => setConfirm(false)} onConfirm={async () => {
          try {
            unwrap(await supabase.rpc('security_alert_raise', {
              p_kind: kind, p_scope: scope, p_situation: situation, p_location: location || null,
              p_individuals: hasPeople ? people.map((p) => ({ description: p.description, signes: p.signes || null, arme: !!p.arme })) : [],
              p_measures: chosen.map((m) => m.text),
              p_staff_measures: scope === 'prefecture' ? chosenStaff.map((m) => m.text) : null,
            }));
            toast('success', 'Alerte déclenchée');
            setConfirm(false);
            window.dispatchEvent(new Event('security-alert-changed'));
            await onDone();
          } catch (e) { toast('danger', errorMessage(e)); }
        }} />
    </Card>
  );
}

/** Liste de consignes pré-remplies : cocher/décocher, modifier, ajouter. */
function MeasuresEditor({ items, onChange }: { items: { text: string; on: boolean }[]; onChange: (v: { text: string; on: boolean }[]) => void }) {
  const [extra, setExtra] = useState('');
  return (
    <>
      <p className="text-xs text-muted">Pré-remplies selon le type. Décochez, modifiez ou ajoutez des consignes.</p>
      {items.map((m, n) => (
        <div key={n} className="flex items-start gap-2">
          <input type="checkbox" className="mt-3" checked={m.on} aria-label={`Garder la consigne ${n + 1}`} onChange={(e) => onChange(items.map((x, i) => (i === n ? { ...x, on: e.target.checked } : x)))} />
          <textarea rows={2} className={`field-input flex-1 resize-none ${m.on ? '' : 'opacity-50 line-through'}`} value={m.text} maxLength={200}
            onChange={(e) => onChange(items.map((x, i) => (i === n ? { ...x, text: e.target.value } : x)))} />
        </div>))}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (extra.trim() && items.length < 15) { onChange([...items, { text: extra.trim(), on: true }]); setExtra(''); } }}>
        <input className="field-input flex-1" value={extra} maxLength={200} onChange={(e) => setExtra(e.target.value)} placeholder="Ajouter une consigne…" />
        <Button type="submit" size="sm" variant="secondary" disabled={!extra.trim() || items.length >= 15}>Ajouter</Button>
      </form>
    </>
  );
}
