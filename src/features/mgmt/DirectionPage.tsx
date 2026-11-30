import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Banknote, Briefcase, Building2, ClipboardCheck, DoorOpen, GraduationCap, Landmark, Scale, Users } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { SelectField } from '@/components/ui/Field';
import { formatEuro } from '@/lib/format';
import { Bars, HBars, Kpi } from './ui';

interface Week { periode: string; heures: number; masse: number; impots: number; encaisse: number; declarations: number; visiteurs: number }
interface Stats {
  periode: string; effectif: number; arrivees30: number; departs30: number; parService: { service: string; nombre: number }[]; semaines: Week[];
  impayes: { montant: number; enRetard: number; nombre: number }; entreprises: number; budget: { compte: string; solde: number; depense_mois: number }[];
  demandesEnCours: number; candidatures: number; habilitationsExpirent: number; controlesOuverts: number; licencesEnAttente: number; tachesEnRetard: number;
}
const wk = (p: string) => `S${Number(p.slice(-2))}`;
const k = (n: number) => (Math.abs(n) >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace('.', ',')} M€` : Math.abs(n) >= 1000 ? `${Math.round(n / 1000)} k€` : `${n} €`);

export function DirectionPage() {
  const [weeks, setWeeks] = useState(8);
  const q = useQuery(async () => unwrap(await supabase.rpc('direction_stats', { p_weeks: weeks })) as Stats, [weeks]);
  return (
    <>
      <PageHeader eyebrow="Direction" title="Tableau de bord de la direction" subtitle="Effectifs, paie, impôts, budget, accueil et activité des services, mis à jour en temps réel."
        actions={<div className="w-40"><SelectField label="Période" value={String(weeks)} onChange={(e) => setWeeks(Number(e.target.value))}>
          <option value="4">4 semaines</option><option value="8">8 semaines</option><option value="12">12 semaines</option><option value="26">26 semaines</option></SelectField></div>} />
      <AsyncView state={q}>{(s) => {
        const last = s.semaines[s.semaines.length - 1]!;
        return (
          <div className="space-y-6">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Kpi label="Agents en poste" value={s.effectif} hint={`+${s.arrivees30} arrivée(s), −${s.departs30} départ(s) sur 30 jours`} icon={<Users />} />
              <Kpi label="Masse salariale (semaine)" value={formatEuro(last.masse)} hint={`${String(last.heures).replace('.', ',')} h de service`} icon={<Banknote />} />
              <Kpi label="Impôts émis (semaine)" value={formatEuro(last.impots)} hint={`${formatEuro(last.encaisse)} encaissés · ${s.entreprises} entreprises actives`} icon={<Landmark />} />
              <Kpi label="Impayés" value={formatEuro(s.impayes.montant)} hint={`dont ${formatEuro(s.impayes.enRetard)} en retard (${s.impayes.nombre} bulletin(s))`} tone={s.impayes.enRetard > 0 ? 'danger' : 'default'} icon={<AlertTriangle />} />
            </div>
            <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
              <Link to="/budget?onglet=demandes"><Kpi label="Demandes de moyens" value={s.demandesEnCours} icon={<Briefcase />} /></Link>
              <Link to="/recrutement"><Kpi label="Candidatures en cours" value={s.candidatures} icon={<Users />} /></Link>
              <Link to="/rh/formations"><Kpi label="Habilitations à renouveler (30 j)" value={s.habilitationsExpirent} tone={s.habilitationsExpirent ? 'warning' : 'default'} icon={<GraduationCap />} /></Link>
              <Link to="/fiscalite/controles"><Kpi label="Contrôles fiscaux ouverts" value={s.controlesOuverts} icon={<Scale />} /></Link>
              <Link to="/autorisations"><Kpi label="Autorisations à instruire" value={s.licencesEnAttente} icon={<ClipboardCheck />} /></Link>
              <Link to="/taches"><Kpi label="Tâches en retard" value={s.tachesEnRetard} tone={s.tachesEnRetard ? 'danger' : 'default'} icon={<AlertTriangle />} /></Link>
            </div>
            <div className="grid gap-6 lg:grid-cols-2">
              <Card title="Masse salariale par semaine" icon={<Banknote />}><Bars data={s.semaines.map((w) => ({ label: wk(w.periode), value: w.masse }))} format={formatEuro} /></Card>
              <Card title="Impôts émis et encaissés" icon={<Landmark />}>
                <Bars data={s.semaines.map((w) => ({ label: wk(w.periode), value: w.impots }))} format={formatEuro} />
                <p className="mt-3 text-xs font-medium text-muted">Encaissé</p>
                <Bars data={s.semaines.map((w) => ({ label: wk(w.periode), value: w.encaisse }))} format={formatEuro} color="#047857" height={90} />
              </Card>
              <Card title="Heures de service par semaine" icon={<Users />}><Bars data={s.semaines.map((w) => ({ label: wk(w.periode), value: w.heures }))} format={(n) => `${n} h`} color="#0e7490" /></Card>
              <Card title="Visiteurs et déclarations par semaine" icon={<DoorOpen />}>
                <Bars data={s.semaines.map((w) => ({ label: wk(w.periode), value: w.visiteurs }))} color="#b45309" height={90} />
                <p className="mt-3 text-xs font-medium text-muted">Déclarations fiscales</p>
                <Bars data={s.semaines.map((w) => ({ label: wk(w.periode), value: w.declarations }))} color="#7c3aed" height={90} />
              </Card>
              <Card title="Effectif par service" icon={<Building2 />}><HBars data={s.parService.map((x) => ({ label: x.service, value: x.nombre }))} /></Card>
              <Card title="Budget : soldes et dépenses du mois" icon={<Briefcase />}>
                <HBars data={s.budget.map((b) => ({ label: b.compte, value: Math.max(0, b.solde) }))} format={k} />
                <p className="mt-4 text-xs font-medium text-muted">Dépensé depuis le début du mois</p>
                <HBars data={s.budget.filter((b) => b.depense_mois > 0).map((b) => ({ label: b.compte, value: b.depense_mois }))} format={k} color="#b91c1c" />
              </Card>
            </div>
          </div>);
      }}</AsyncView>
    </>
  );
}
