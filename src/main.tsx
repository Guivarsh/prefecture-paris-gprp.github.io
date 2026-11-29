import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/index.css';
import { App } from './App';
import { registerServiceWorker } from '@/lib/push';

registerServiceWorker();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// Chargement réussi : on oublie la tentative de rechargement et on nettoie l'adresse.
window.setTimeout(() => {
  try { sessionStorage.removeItem('asset-retry'); } catch { /* stockage indisponible */ }
  const u = new URL(window.location.href);
  if (u.searchParams.has('v')) { u.searchParams.delete('v'); window.history.replaceState(window.history.state, '', u.toString()); }
}, 3000);
