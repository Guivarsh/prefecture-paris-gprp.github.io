import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ClipboardList, Package, Plus, Save, ShieldAlert, Trash2, UserRound, Users } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Card, PageHeader } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { MATERIEL_CAT, type Fiche, type FicheDetail, type Materiel, type MaterielCat } from './api';
import { FicheSummary } from './components';

type Form = Record<Exclude<keyof Fiche, 'materiel' | 'updated_at' | 'updated_by_name' | 'staff_total' | 'staff_lead'>, string> & {
  staff_total: string; staff_lead: string; materiel: Materiel[];
};
const KEYS = ['rep_grade', 'rep_last_name', 'rep_first_name', 'rep_phone', 'rep_function', 'rep_service', 'rep_email', 'rep_discord', 'rep_notes',
  'sup_grade', 'sup_last_name', 'sup_first_name', 'sup_phone', 'sup_function', 'sup_discord', 'consignes', 'skills', 'availability', 'observations'] as const;

function toForm(f: Fiche | null, serviceName: string): Form {
  const out = Object.fromEntries(KEYS.map((k) => [k, (f?.[k] as string | null) ?? ''])) as Record<(typeof KEYS)[number], string>;
  if (!f) out.rep_service = serviceName;
  return { ...out, staff_total: f?.staff_total?.toString() ?? '', staff_lead: f?.staff_lead?.toString() ?? '', materiel: f?.materiel ?? [] };
}

/** Fiche permanente de préparation ORSEC / NOVI d'un service. */
export function FichePage() {
  const { account = '' } = useParams();
  const { can } = useAuth();
  const q = useQuery(async () => unwrap(await supabase.rpc('crise_fiche', { p_account: account })) as FicheDetail, [account]);
  return (
    <AsyncView state={q}>{(d) => (
      <>
        <PageHeader eyebrow="ORSEC / NOVI" title={`Fiche de préparation — ${d.name}`}
          subtitle={can({ any: ['crise.read', 'crise.manage'] })
            ? <Link className="underline" to="/crise?onglet=fiches">← Gestion des crises</Link>
            : <Link className="underline" to={`/crise/service/${account}`}>← Dispositifs du service</Link>} />
        {d.canEdit ? <FicheForm d={d} reload={q.reload} /> : (
          <Card title="Fiche du service" icon={<ClipboardList />} description="Seuls les responsables du service peuvent la modifier.">
            <FicheSummary fiche={d.fiche} />
          </Card>)}
      </>
    )}</AsyncView>
  );
}

function FicheForm({ d, reload }: { d: FicheDetail; reload: () => Promise<void> }) {
  const toast = useToast();
  const [f, setF] = useState<Form>(() => toForm(d.fiche, d.name));
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { setF(toForm(d.fiche, d.name)); setDirty(false); }, [d]);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => { setF((x) => ({ ...x, [k]: e.target.value })); setDirty(true); };
  const setMat = (i: number, patch: Partial<Materiel>) => { setF((x) => ({ ...x, materiel: x.materiel.map((m, j) => (j === i ? { ...m, ...patch } : m)) })); setDirty(true); };
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const payload = { ...f, materiel: f.materiel.filter((m) => m.designation.trim()).map((m) => ({ ...m, quantite: Number(m.quantite) || 0 })) };
    const { error } = await supabase.rpc('crise_fiche_save', { p_account: d.account_id, p: payload });
    setBusy(false);
    if (error) toast('danger', errorMessage(error)); else { toast('success', 'Fiche de préparation enregistrée'); await reload(); }
  }
  const members = d.members;
  return (
    <form onSubmit={(e) => void save(e)} className="space-y-6">
      {!d.fiche && <Alert tone="warning" title="Fiche à compléter">Renseignez au moins le représentant principal : la Préfecture le retrouvera automatiquement lors de chaque dispositif.</Alert>}
      <Card title="Représentant principal" icon={<UserRound />} description="Interlocuteur de la Préfecture pendant une crise. La Préfecture peut toujours consulter ces informations.">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TextField label="Grade" required value={f.rep_grade} onChange={set('rep_grade')} maxLength={80} />
          <TextField label="Nom" required value={f.rep_last_name} onChange={set('rep_last_name')} maxLength={80} />
          <TextField label="Prénom" required value={f.rep_first_name} onChange={set('rep_first_name')} maxLength={80} />
          <TextField label="Téléphone professionnel ou contact RP" required value={f.rep_phone} onChange={set('rep_phone')} maxLength={40} />
          <TextField label="Fonction occupée" required value={f.rep_function} onChange={set('rep_function')} maxLength={120} />
          <TextField label="Service d’appartenance" required value={f.rep_service} onChange={set('rep_service')} maxLength={120} />
          <TextField label="Adresse électronique" type="email" value={f.rep_email} onChange={set('rep_email')} maxLength={160} />
          <SelectField label="Compte du représentant sur le site" value={f.rep_discord} onChange={set('rep_discord')}
            hint="Lui permet d’accuser réception, de déclarer la mobilisation et d’envoyer les comptes rendus.">
            <option value="">— Aucun —</option>
            {members.map((m) => <option key={m.discord_id} value={m.discord_id}>{m.name}{m.role === 'responsable' ? ' (responsable)' : ''}</option>)}
          </SelectField>
        </div>
        <div className="mt-4"><TextArea label="Observations particulières" value={f.rep_notes} onChange={set('rep_notes')} maxLength={2000} /></div>
      </Card>
      <Card title="Représentant suppléant" icon={<Users />} description="Facultatif. S’il est renseigné : grade, nom, prénom, téléphone et fonction.">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TextField label="Grade" value={f.sup_grade} onChange={set('sup_grade')} maxLength={80} />
          <TextField label="Nom" value={f.sup_last_name} onChange={set('sup_last_name')} maxLength={80} />
          <TextField label="Prénom" value={f.sup_first_name} onChange={set('sup_first_name')} maxLength={80} />
          <TextField label="Téléphone" value={f.sup_phone} onChange={set('sup_phone')} maxLength={40} />
          <TextField label="Fonction" value={f.sup_function} onChange={set('sup_function')} maxLength={120} />
          <SelectField label="Compte du suppléant sur le site" value={f.sup_discord} onChange={set('sup_discord')}>
            <option value="">— Aucun —</option>
            {members.map((m) => <option key={m.discord_id} value={m.discord_id}>{m.name}</option>)}
          </SelectField>
        </div>
      </Card>
      <Card title="Consignes permanentes" icon={<ShieldAlert />} description="Mobilisation interne, permanence, rappel des agents, organisation hiérarchique, transmission des informations…">
        <TextArea label="Consignes du service" rows={8} value={f.consignes} onChange={set('consignes')} maxLength={8000} />
      </Card>
      <Card title="Moyens mobilisables" icon={<Package />} description="Moyens théoriquement disponibles en cas de crise.">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Effectif mobilisable" inputMode="numeric" value={f.staff_total} onChange={set('staff_total')} maxLength={6} />
          <TextField label="Encadrement disponible" inputMode="numeric" value={f.staff_lead} onChange={set('staff_lead')} maxLength={6} />
          <TextArea label="Spécialités et compétences" value={f.skills} onChange={set('skills')} maxLength={3000} />
          <TextArea label="Disponibilité du personnel" value={f.availability} onChange={set('availability')} maxLength={2000} />
        </div>
        <h3 className="mb-2 mt-6 text-sm font-semibold">Moyens matériels</h3>
        <div className="space-y-2">
          {f.materiel.map((m, i) => (
            <div key={i} className="grid grid-cols-[1fr_auto] items-end gap-2 rounded-lg border border-border p-2 sm:grid-cols-[180px_1fr_110px_auto]">
              <SelectField label="Catégorie" value={m.categorie} onChange={(e) => setMat(i, { categorie: e.target.value as MaterielCat })}>
                {Object.entries(MATERIEL_CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </SelectField>
              <div className="col-span-2 sm:col-span-1"><TextField label="Désignation" value={m.designation} maxLength={120} onChange={(e) => setMat(i, { designation: e.target.value })} /></div>
              <TextField label="Quantité" inputMode="numeric" value={String(m.quantite)} onChange={(e) => setMat(i, { quantite: Number(e.target.value.replace(/\D/g, '').slice(0, 6)) || 0 })} />
              <Button type="button" variant="ghost" aria-label="Retirer ce matériel" onClick={() => { setF((x) => ({ ...x, materiel: x.materiel.filter((_, j) => j !== i) })); setDirty(true); }}><Trash2 /></Button>
            </div>))}
          <Button type="button" size="sm" variant="secondary" onClick={() => { setF((x) => ({ ...x, materiel: [...x.materiel, { categorie: 'vehicule', designation: '', quantite: 1 }] })); setDirty(true); }}>
            <Plus /> Ajouter un matériel</Button>
        </div>
      </Card>
      <Card title="Observations" icon={<ClipboardList />} description="Contraintes, besoins particuliers, difficultés potentielles, capacités spécifiques…">
        <TextArea label="Observations" rows={5} value={f.observations} onChange={set('observations')} maxLength={6000} />
      </Card>
      <div className="sticky bottom-3 z-10 flex justify-end">
        <Button type="submit" loading={busy} className="shadow-pop"><Save /> {dirty ? 'Enregistrer la fiche' : 'Enregistrer'}</Button>
      </div>
    </form>
  );
}
