// GitHub Pages ne gère pas la réécriture d'URL : une route profonde
// (/rh/agents/12) rechargée directement renvoie 404.html. On publie donc
// une copie de index.html sous ce nom ; React Router prend ensuite le relais.
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
if (!existsSync('dist/index.html')) throw new Error('dist/index.html absent : lancer vite build');
copyFileSync('dist/index.html', 'dist/404.html');
writeFileSync('dist/.nojekyll', '');
console.log('404.html et .nojekyll générés');
