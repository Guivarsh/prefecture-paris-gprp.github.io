import { Component, type ErrorInfo, type ReactNode } from 'react';

/** Au lieu d'une page blanche, affiche l'erreur (à transmettre à l'administrateur)
 *  avec un bouton pour recharger. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; where: string }> {
  state = { error: null as Error | null, where: '' };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Erreur d’affichage', error, info.componentStack);
    this.setState({ where: (info.componentStack ?? '').trim().split('\n').slice(0, 4).map((l) => l.trim()).join(' ← ') });
  }
  render() {
    if (!this.state.error) return this.props.children;
    const e = this.state.error;
    return (
      <div style={{ maxWidth: 640, margin: '48px auto', padding: 24, fontFamily: 'system-ui, sans-serif', color: '#111' }}>
        <h1 style={{ fontSize: 20, fontWeight: 700 }}>Une erreur empêche l’affichage de la page</h1>
        <p style={{ marginTop: 8 }}>Faites une capture de ce message et envoyez-la à l’administrateur du site.</p>
        <pre style={{ marginTop: 16, padding: 12, background: '#f3f4f6', borderRadius: 8, whiteSpace: 'pre-wrap', fontSize: 13 }}>
          {`${e.name} : ${e.message}\nPage : ${window.location.pathname}\n${this.state.where}\n${navigator.userAgent}`}
        </pre>
        <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
          <button type="button" onClick={() => window.location.reload()} style={{ padding: '8px 14px', borderRadius: 8, background: '#000091', color: '#fff' }}>Recharger</button>
          <button type="button" onClick={() => { window.location.href = '/'; }} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #ccc' }}>Retour à l’accueil</button>
        </div>
      </div>
    );
  }
}
