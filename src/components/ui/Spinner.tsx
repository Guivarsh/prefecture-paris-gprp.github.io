import { loaderHtml } from '@/loader/loader';

// Les styles (.pl, .pl-mini…) sont insérés dans index.html au build (src/loader/loader.ts).

/** Petit chargement en ligne : anneau tricolore et texte qui scintille. */
export function Spinner({ label = 'Chargement…' }: { label?: string }) {
  return (
    <span role="status" className="pl-mini">
      <i aria-hidden />
      <em>{label}</em>
    </span>
  );
}

const FULL = loaderHtml(import.meta.env.BASE_URL);

/** Écran de chargement plein écran (le même que celui affiché avant le démarrage du site). */
export function FullPageSpinner() {
  // Balisage constant, sans aucune donnée extérieure.
  return <div className="contents" dangerouslySetInnerHTML={{ __html: FULL }} />;
}
