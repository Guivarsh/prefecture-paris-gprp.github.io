// Les styles (.pl, .pl-mini…) sont dans index.html : l'écran de chargement s'affiche
// avant même le démarrage de l'application, puis React reprend exactement le même.

/** Petit chargement en ligne : anneau tricolore et texte qui scintille. */
export function Spinner({ label = 'Chargement…' }: { label?: string }) {
  return (
    <span role="status" className="pl-mini">
      <i aria-hidden />
      <em>{label}</em>
    </span>
  );
}

const MESSAGES = ['Chargement de votre espace…', 'Vérification de votre badge…', 'Ouverture des dossiers…', 'Tamponnage des formulaires…',
  'Mise à jour des registres…', 'Réveil de l’agent d’accueil…'];

/** Écran de chargement plein écran (identique à celui affiché avant le démarrage du site). */
export function FullPageSpinner() {
  return (
    <div className="pl" role="status" aria-live="polite" aria-label="Chargement">
      <div className="pl-orb a" /><div className="pl-orb b" /><div className="pl-grid" />
      <div className="pl-emblem">
        <div className="pl-glow" /><div className="pl-sweep" />
        <svg viewBox="0 0 184 184" aria-hidden>
          <g className="pl-ring2"><circle cx="92" cy="92" r="88" fill="none" stroke="rgba(255,255,255,.22)" strokeWidth="1.5" strokeDasharray="2 9" strokeLinecap="round" /></g>
          <g className="pl-ring" fill="none" strokeWidth="5" strokeLinecap="round">
            <circle cx="92" cy="92" r="76" stroke="#6f86ff" strokeDasharray="110 368" strokeDashoffset="0" />
            <circle cx="92" cy="92" r="76" stroke="#ffffff" strokeDasharray="110 368" strokeDashoffset="-159" />
            <circle cx="92" cy="92" r="76" stroke="#ff3a47" strokeDasharray="110 368" strokeDashoffset="-318" />
          </g>
        </svg>
        <div className="pl-logo"><img src={`${import.meta.env.BASE_URL}logo.png`} alt="" width={100} height={100} /></div>
      </div>
      <p className="pl-title"><b>PRÉFECTURE DE POLICE</b><span>GRAND PARIS · ESPACE RP</span></p>
      <div className="pl-msgs">{MESSAGES.map((m, i) => <span key={m} style={{ animationDelay: `${(i * 1.8).toFixed(1)}s` }}>{m}</span>)}</div>
      <div className="pl-bar"><i /></div>
    </div>
  );
}
