import { useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import type { Agent, Grade, Service } from '@/types/db';
import { emptyAgent, validateAgent, type AgentFormValues } from './validation';

const fromAgent = (a: Agent): AgentFormValues => ({
  last_name: a.last_name, first_name: a.first_name, birth_date: a.birth_date ?? '', phone: a.phone ?? '', address: a.address ?? '',
  email: a.email ?? '', discord_id: a.discord_id, grade_id: a.grade_id ?? '', service_id: a.service_id ?? '', position: a.position ?? '',
  superior_id: a.superior_id ?? '', arrival_date: a.arrival_date ?? '', start_date: a.start_date ?? '', notes: a.notes ?? '',
});

/** Création ou modification d'une fiche agent. L'enregistrement passe par la
 *  fonction serveur rh_agent_save (droits, validation, historique, liaison du compte). */
export function AgentForm({ agent, grades, services, agents, onClose, onSaved }: {
  agent?: Agent; grades: Grade[]; services: Service[]; agents: { id: string; full_name: string }[];
  onClose: () => void; onSaved: (id: string) => Promise<void> | void;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const [v, setV] = useState<AgentFormValues>(agent ? fromAgent(agent) : emptyAgent);
  const [grant, setGrant] = useState(!agent);
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const errors = useMemo(() => validateAgent(v), [v]);
  const canGrant = can({ all: ['admin.users'] });
  const linked = !!agent?.profile_id;
  const set = (k: keyof AgentFormValues) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const show = (k: keyof AgentFormValues) => (touched ? errors[k] : undefined);
  const invalid = Object.keys(errors).length > 0 || (!!agent && !reason.trim());

  return (
    <Modal open title={agent ? `Modifier la fiche — ${agent.matricule}` : 'Nouvel agent'} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Annuler</Button>
      <Button loading={busy} onClick={async () => {
        setTouched(true);
        if (invalid) return;
        setBusy(true); setErr(null);
        try {
          const id = unwrap(await supabase.rpc('rh_agent_save', { p_id: agent?.id ?? null, p_data: v,
            p_grant_access: canGrant && grant && !agent?.access_granted, p_reason: agent ? reason.trim() : null })) as string;
          toast('success', agent ? 'Fiche mise à jour' : 'Agent enregistré');
          await onSaved(id); onClose();
        } catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}>{agent ? 'Enregistrer les modifications' : 'Enregistrer l’agent'}</Button>
    </>}>
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Identité</legend>
        <TextField label="Nom" required value={v.last_name} onChange={set('last_name')} error={show('last_name')} autoComplete="off" />
        <TextField label="Prénom" required value={v.first_name} onChange={set('first_name')} error={show('first_name')} autoComplete="off" />
        <TextField label="Date de naissance" type="date" value={v.birth_date} onChange={set('birth_date')} error={show('birth_date')} />
        <TextField label="Identifiant Discord" required inputMode="numeric" value={v.discord_id} disabled={linked}
          onChange={(e) => setV({ ...v, discord_id: e.target.value.trim() })} error={show('discord_id')}
          hint={linked ? 'Fiche liée au compte : identifiant verrouillé.' : 'Discord → Mode développeur → clic droit sur le profil → Copier l’identifiant'} />
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Coordonnées</legend>
        <TextField label="Téléphone" type="tel" value={v.phone} onChange={set('phone')} error={show('phone')} />
        <TextField label="Adresse e-mail" type="email" value={v.email} onChange={set('email')} error={show('email')} />
        <div className="sm:col-span-2"><TextField label="Adresse" value={v.address} onChange={set('address')} error={show('address')} /></div>
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 text-sm font-semibold">Affectation</legend>
        <SelectField label="Grade" value={v.grade_id} onChange={set('grade_id')}>
          <option value="">— Aucun —</option>
          {grades.filter((g) => g.active || g.id === v.grade_id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </SelectField>
        <SelectField label="Service" value={v.service_id} onChange={set('service_id')}>
          <option value="">— Aucun —</option>
          {services.filter((s) => s.active || s.id === v.service_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </SelectField>
        <TextField label="Poste" value={v.position} onChange={set('position')} />
        <SelectField label="Supérieur hiérarchique" value={v.superior_id} onChange={set('superior_id')}>
          <option value="">— Aucun —</option>
          {agents.filter((a) => a.id !== agent?.id).map((a) => <option key={a.id} value={a.id}>{a.full_name}</option>)}
        </SelectField>
        <TextField label="Date d’arrivée" type="date" value={v.arrival_date} onChange={set('arrival_date')} hint={agent ? undefined : 'Par défaut : aujourd’hui'} />
        <TextField label="Prise de fonctions" type="date" value={v.start_date} onChange={set('start_date')} />
      </fieldset>
      <TextArea label="Notes RH" value={v.notes} onChange={set('notes')} />
      {canGrant && !agent?.access_granted && (
        <label className="flex items-start gap-2 rounded-md border border-border p-3 text-sm">
          <input type="checkbox" className="mt-1" checked={grant} onChange={(e) => setGrant(e.target.checked)} />
          <span><strong>Autoriser l’accès à l’application</strong><br />
            <span className="text-muted">L’agent est approuvé automatiquement à sa connexion Discord (sans passer par la file d’attente).
              Il n’obtient aucune permission : à attribuer ensuite dans Comptes.</span></span>
        </label>)}
      {agent && <TextArea label="Motif de la modification" required value={reason} onChange={(e) => setReason(e.target.value)}
        error={touched && !reason.trim() ? 'Le motif est conservé dans l’historique' : null} />}
      {touched && Object.keys(errors).length > 0 && <Alert tone="warning">Corrigez les champs signalés.</Alert>}
      {err && <Alert tone="danger">{err}</Alert>}
    </Modal>
  );
}
