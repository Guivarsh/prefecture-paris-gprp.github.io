import type { ReactNode } from 'react';
import { Alert } from './Feedback';
import { Button } from './Button';
import { Spinner } from './Spinner';

export function AsyncView<T>({ state, children }: {
  state: { data: T | null; error: string | null; loading: boolean; reload: () => Promise<void> };
  children: (data: T) => ReactNode;
}) {
  if (state.error) return (
    <Alert tone="danger" title="Chargement impossible">
      <p>{state.error}</p>
      <Button size="sm" variant="secondary" className="mt-2" onClick={() => void state.reload()}>Réessayer</Button>
    </Alert>
  );
  if (state.loading && state.data == null) return <Spinner />;
  if (state.data == null) return <Spinner />;
  return <>{children(state.data)}</>;
}
