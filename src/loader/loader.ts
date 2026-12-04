// Écran de chargement plein écran : source unique.
// * Le build (vite.config.ts) l'insère dans index.html : il s'affiche avant même
//   le démarrage de l'application (plus de page blanche).
// * React reprend le même écran (FullPageSpinner) pendant la connexion.
// Pur texte (pas d'import) : utilisable par la configuration Vite et par l'application.

export const LOADER_MESSAGES = [
  'Chargement de votre espace…', 'Vérification de votre badge…', 'Ouverture des dossiers…', 'Tamponnage des formulaires…',
  'Mise à jour des registres…', 'Réveil de l’agent d’accueil…', 'Briefing de la patrouille…', 'Signature du registre de garde…',
];

const TITLE = 'PRÉFECTURE DE POLICE';

// Étincelles : position horizontale (%), retard (s), durée (s), couleur, taille (px).
const SPARKS: [number, number, number, string, number][] = [
  [6, 0, 7, 'b', 3], [14, 2.4, 9, 'w', 2], [21, 4.8, 6.5, 'r', 3], [29, 1.2, 8, 'b', 2], [36, 5.6, 7.5, 'w', 3], [43, 3.1, 9.5, 'r', 2],
  [51, 0.6, 6.8, 'b', 3], [58, 4.2, 8.6, 'w', 2], [64, 2, 7.2, 'r', 3], [71, 6.3, 9, 'b', 2], [78, 1.7, 6.6, 'w', 3], [85, 3.8, 8.2, 'r', 2],
  [92, 5.1, 7.8, 'b', 3], [97, 0.9, 9.4, 'w', 2], [10, 6.8, 8.8, 'r', 2], [48, 7.4, 7, 'w', 2],
];

/** Balisage de l'écran. `boot` : version statique d'index.html (rejoue l'apparition du titre). */
export function loaderHtml(base = '/', boot = false): string {
  const letters = [...TITLE].map((c, i) => `<i style="--i:${i}">${c === ' ' ? '&nbsp;' : c}</i>`).join('');
  const msgs = LOADER_MESSAGES.map((m, i) => `<span style="animation-delay:${(i * 1.8).toFixed(1)}s">${m}</span>`).join('');
  const sparks = SPARKS.map(([x, d, t, c, s]) => `<i class="pl-spark ${c}" style="left:${x}%;animation-delay:-${d}s;animation-duration:${t}s;width:${s}px;height:${s}px"></i>`).join('');
  return `<div class="pl${boot ? ' pl-boot' : ''}" role="status" aria-live="polite" aria-label="Chargement"${boot ? ' data-boot' : ''}>`
    + '<div class="pl-beam l"></div><div class="pl-beam r"></div><div class="pl-floor"></div><div class="pl-vignette"></div>'
    + `<div class="pl-sparks" aria-hidden="true">${sparks}</div>`
    + '<div class="pl-emblem" aria-hidden="true">'
    + '<div class="pl-wave"></div><div class="pl-wave" style="animation-delay:1s"></div><div class="pl-wave" style="animation-delay:2s"></div>'
    + '<div class="pl-glow"></div><div class="pl-sweep"></div>'
    + '<svg viewBox="0 0 200 200">'
    + '<g class="pl-ticks"><circle cx="100" cy="100" r="96" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="5" stroke-dasharray="1.2 8.85"/></g>'
    + '<g class="pl-ring2"><circle cx="100" cy="100" r="88" fill="none" stroke="rgba(255,255,255,.25)" stroke-width="1.5" stroke-dasharray="40 14 4 14" stroke-linecap="round"/></g>'
    + '<g class="pl-ring" fill="none" stroke-width="5" stroke-linecap="round">'
    + '<circle cx="100" cy="100" r="78" stroke="#6f86ff" stroke-dasharray="115 375"/>'
    + '<circle cx="100" cy="100" r="78" stroke="#ffffff" stroke-dasharray="115 375" stroke-dashoffset="-163"/>'
    + '<circle cx="100" cy="100" r="78" stroke="#ff3a47" stroke-dasharray="115 375" stroke-dashoffset="-326"/></g></svg>'
    + `<div class="pl-logo"><img src="${base}logo.png" alt="" width="100" height="100"></div></div>`
    + `<p class="pl-title"><b aria-label="${TITLE}">${letters}</b><span>GRAND PARIS · ESPACE RP</span></p>`
    + `<div class="pl-msgs">${msgs}</div>`
    + '<div class="pl-bar"><i></i></div>'
    + '</div>';
}

export const LOADER_CSS = `
.pl{position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;overflow:hidden;
  font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fff;
  background:radial-gradient(900px 560px at 50% 40%,#1c1cb0 0,#00007a 45%,#000033 100%)}
.pl>*{flex-shrink:0}
.pl-vignette{position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% 45%,transparent 45%,rgba(0,0,20,.7) 100%)}
.pl-beam{position:absolute;top:-10%;width:60vmax;height:120%;pointer-events:none;filter:blur(30px);mix-blend-mode:screen;opacity:.15}
.pl-beam.l{left:-30vmax;background:radial-gradient(closest-side,rgba(70,110,255,.95),transparent);animation:pl-flash 2.4s linear infinite}
.pl-beam.r{right:-30vmax;background:radial-gradient(closest-side,rgba(255,40,60,.9),transparent);animation:pl-flash 2.4s linear 1.2s infinite}
.pl-floor{position:absolute;left:-60%;right:-60%;bottom:0;height:70%;pointer-events:none;transform:perspective(300px) rotateX(60deg);transform-origin:50% 100%;
  background-image:linear-gradient(rgba(150,170,255,.7) 1.5px,transparent 1.5px),linear-gradient(90deg,rgba(150,170,255,.7) 1.5px,transparent 1.5px);background-size:56px 56px;
  animation:pl-floor 2.2s linear infinite;-webkit-mask-image:linear-gradient(to top,#000 10%,transparent 85%);mask-image:linear-gradient(to top,#000 5%,transparent 70%);opacity:.55}
.pl-sparks{position:absolute;inset:0;pointer-events:none}
.pl-spark{position:absolute;bottom:-12px;border-radius:50%;animation:pl-rise 8s linear infinite;opacity:0}
.pl-spark.b{background:#8fa2ff;box-shadow:0 0 10px 2px rgba(120,145,255,.9)}
.pl-spark.w{background:#fff;box-shadow:0 0 10px 2px rgba(255,255,255,.8)}
.pl-spark.r{background:#ff5a66;box-shadow:0 0 10px 2px rgba(255,60,80,.9)}
.pl-emblem{position:relative;width:200px;height:200px;display:flex;align-items:center;justify-content:center;animation:pl-float 5s ease-in-out infinite}
.pl-emblem svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.pl-ring{transform-origin:100px 100px;animation:pl-spin 2.4s cubic-bezier(.65,.05,.35,.95) infinite;filter:drop-shadow(0 0 6px rgba(160,180,255,.8))}
.pl-ring2{transform-origin:100px 100px;animation:pl-spin 12s linear infinite reverse}
.pl-ticks{transform-origin:100px 100px;animation:pl-spin 40s linear infinite}
.pl-wave{position:absolute;inset:30px;border-radius:50%;border:2px solid rgba(160,180,255,.55);animation:pl-wave 3s cubic-bezier(.2,.6,.3,1) infinite;opacity:0}
.pl-sweep{position:absolute;inset:16px;border-radius:50%;background:conic-gradient(from 0deg,rgba(255,255,255,0) 0 72%,rgba(150,170,255,.35) 100%);
  animation:pl-spin 2.8s linear infinite;-webkit-mask:radial-gradient(circle,transparent 56%,#000 57%);mask:radial-gradient(circle,transparent 56%,#000 57%)}
.pl-glow{position:absolute;width:170px;height:170px;border-radius:50%;background:radial-gradient(circle,rgba(130,150,255,.6),transparent 65%);animation:pl-glow 2.4s ease-in-out infinite}
.pl-logo{position:relative;width:116px;height:116px;border-radius:50%;background:#fff;padding:6px;overflow:hidden;
  box-shadow:0 0 0 5px rgba(255,255,255,.1),0 0 40px rgba(120,140,255,.55),0 20px 50px rgba(0,0,40,.7)}
.pl-logo img{display:block;width:100%;height:100%;border-radius:50%;object-fit:contain}
.pl-logo::after{content:"";position:absolute;inset:-40%;background:linear-gradient(115deg,transparent 42%,rgba(255,255,255,.85) 50%,transparent 58%);
  transform:translateX(-80%);animation:pl-shine 3.2s ease-in-out infinite}
.pl-title{position:relative;text-align:center;margin:6px 0 0}
.pl-title b{display:block;font-size:15px;font-weight:800;letter-spacing:.32em;padding-left:.32em;white-space:nowrap}
.pl-title b i{display:inline-block;font-style:normal;animation:pl-wave-letter 3.6s ease-in-out calc(1.2s + var(--i) * 60ms) infinite}
.pl-boot .pl-title b i{animation:pl-reveal .7s cubic-bezier(.2,.7,.2,1) calc(var(--i) * 45ms) both,pl-wave-letter 3.6s ease-in-out calc(1.2s + var(--i) * 60ms) infinite}
.pl-title span{display:block;margin-top:8px;font-size:11px;font-weight:600;letter-spacing:.3em;color:rgba(200,210,255,.6)}
.pl-msgs{position:relative;height:20px;width:300px;text-align:center;font-size:14px;font-weight:600;color:rgba(255,255,255,.92)}
.pl-msgs span{position:absolute;inset:0;opacity:0;animation:pl-msg 14.4s ease-in-out infinite}
.pl-bar{position:relative;width:220px;height:3px;border-radius:99px;background:rgba(255,255,255,.12);overflow:hidden;box-shadow:0 0 12px rgba(120,140,255,.35)}
.pl-bar i{position:absolute;top:0;bottom:0;width:45%;border-radius:99px;background:linear-gradient(90deg,#6f86ff 0 33%,#fff 33% 66%,#ff3a47 66%);
  box-shadow:0 0 10px rgba(255,255,255,.8);animation:pl-bar 1.5s cubic-bezier(.65,0,.35,1) infinite}
@keyframes pl-spin{to{transform:rotate(360deg)}}
@keyframes pl-flash{0%{opacity:.15}5%{opacity:.85}11%{opacity:.18}16%{opacity:.8}24%,100%{opacity:.15}}
@keyframes pl-floor{to{background-position:0 56px,0 0}}
@keyframes pl-rise{0%{transform:translate(0,0);opacity:0}10%{opacity:1}50%{transform:translate(18px,-55vh)}85%{opacity:.8}100%{transform:translate(-10px,-110vh);opacity:0}}
@keyframes pl-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
@keyframes pl-wave{0%{transform:scale(.7);opacity:.9}100%{transform:scale(2.1);opacity:0}}
@keyframes pl-glow{0%,100%{opacity:.5;transform:scale(.9)}50%{opacity:1;transform:scale(1.15)}}
@keyframes pl-shine{0%,55%{transform:translateX(-80%)}85%,100%{transform:translateX(80%)}}
@keyframes pl-reveal{from{opacity:0;transform:translateY(10px);filter:blur(6px)}to{opacity:1;transform:none;filter:none}}
@keyframes pl-wave-letter{0%,30%,100%{transform:none;color:#fff;text-shadow:none}12%{transform:translateY(-4px);color:#c9d3ff;text-shadow:0 0 12px rgba(160,180,255,.9)}}
@keyframes pl-msg{0%{opacity:0;transform:translateY(8px);filter:blur(4px)}2.5%,11%{opacity:1;transform:none;filter:none}13.5%,100%{opacity:0;transform:translateY(-8px);filter:blur(4px)}}
@keyframes pl-bar{0%{left:-45%}100%{left:100%}}
@media (max-width:420px){.pl-title b{font-size:13px;letter-spacing:.26em;padding-left:.26em}}
@media (prefers-reduced-motion:reduce){.pl *{animation:none!important}.pl-msgs span:first-child{opacity:1}.pl-spark,.pl-wave{display:none}.pl-logo::after{display:none}}
.pl-mini{display:inline-flex;align-items:center;gap:10px;font-size:14px;color:rgb(var(--muted,100 116 139))}
.pl-mini i{position:relative;width:18px;height:18px;border-radius:50%;flex-shrink:0;
  background:conic-gradient(#000091 0 33%,#cbd5e1 33% 66%,#e1000f 66%);animation:pl-spin .9s linear infinite;
  -webkit-mask:radial-gradient(circle,transparent 5.5px,#000 6px);mask:radial-gradient(circle,transparent 5.5px,#000 6px)}
.dark .pl-mini i{background:conic-gradient(#8a9cff 0 33%,#fff 33% 66%,#ff4d58 66%)}
.pl-mini em{font-style:normal;background:linear-gradient(100deg,currentColor 0 40%,rgba(127,127,127,.35) 50%,currentColor 60% 100%);background-size:250% 100%;
  -webkit-background-clip:text;background-clip:text;color:transparent;animation:pl-text 2.2s linear infinite}
@keyframes pl-text{from{background-position:150% 0}to{background-position:-100% 0}}
@media (prefers-reduced-motion:reduce){.pl-mini *{animation:none!important}}
`;
