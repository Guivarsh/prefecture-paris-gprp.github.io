export function Spinner({ label = 'Chargement…' }: { label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-muted">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-primary" aria-hidden />
      {label}
    </span>
  );
}
export function FullPageSpinner() {
  return <div className="flex min-h-screen items-center justify-center"><Spinner /></div>;
}
