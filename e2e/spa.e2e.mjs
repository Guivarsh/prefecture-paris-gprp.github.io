/* global document, window -- utilisés dans page.evaluate (contexte navigateur) */
// Parcours de bout en bout sur le build de production servi « comme GitHub
// Pages » : rafraîchissement direct d'une route profonde, ressources
// statiques, redirection d'un visiteur non connecté vers la connexion.
// Usage : npm run build && node e2e/spa.e2e.mjs
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
// Playwright est chargé via la résolution CommonJS (node_modules ou NODE_PATH) :
// en CI il est installé à la volée (voir .github/workflows/deploy.yml).
const { chromium } = createRequire(import.meta.url)('playwright');
import { startPagesServer } from './pages-server.mjs';

const server = await startPagesServer(resolve('dist'));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const failures = [];
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('requestfailed', (r) => errors.push(`échec ${r.url()}`));

  for (const route of ['/', '/admin/comptes', '/entreprise/00000000-0000-0000-0000-000000000001', '/fiscalite/declarations']) {
    const resp = await page.goto(base + route, { waitUntil: 'networkidle' });
    assert.ok(resp, `réponse pour ${route}`);
    await page.getByRole('button', { name: 'Se connecter avec Discord' }).waitFor({ timeout: 5000 });
    assert.equal(new URL(page.url()).pathname, '/connexion', `${route} : visiteur non connecté redirigé vers /connexion`);
    console.log(`ok - rafraîchissement direct de ${route} (HTTP ${resp.status()}) → écran de connexion`);
  }
  // Sans configuration Supabase (build local), l'erreur est explicite et le bouton désactivé.
  if (!process.env.VITE_SUPABASE_URL) {
    await page.getByText('Configuration manquante').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Se connecter avec Discord' }).isDisabled(), true);
    console.log('ok - configuration absente signalée, connexion désactivée');
  }
  assert.deepEqual(errors, [], `aucune erreur JavaScript ni ressource manquante : ${errors.join(', ')}`);
  console.log('ok - aucune erreur JavaScript ni ressource statique manquante');

  // Mobile : pas de défilement horizontal
  const mobile = await browser.newPage({ viewport: { width: 375, height: 740 } });
  await mobile.goto(base + '/connexion', { waitUntil: 'networkidle' });
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, 'pas de défilement horizontal sur mobile');
  console.log('ok - affichage mobile sans débordement horizontal');
} catch (e) {
  failures.push(e);
  console.error('ÉCHEC :', e.message);
} finally {
  await browser.close();
  server.close();
}
process.exit(failures.length ? 1 : 0);
