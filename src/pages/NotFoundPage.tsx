import { useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/Button';

const QUIPS = [
  'Le dossier a peut-être été reclassé dans une autre armoire.',
  'Même le service des archives ne l’a pas trouvé.',
  'L’agent de permanence a fouillé tous les tiroirs.',
  'Ce formulaire n’a jamais été tamponné.',
];

/** Page introuvable : une loupe fouille les dossiers, puis le tampon « INTROUVABLE » tombe. */
export function NotFoundPage() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const quip = useMemo(() => QUIPS[Math.floor(Math.random() * QUIPS.length)]!, []);
  const ref = useMemo(() => `404-${Math.random().toString(36).slice(2, 6).toUpperCase()}`, []);

  return (
    <div className="nf mx-auto flex max-w-xl flex-col items-center px-2 py-6 text-center">
      <style>{NF_CSS}</style>
      <div className="nf-stage relative h-56 w-full max-w-sm" aria-hidden>
        <div className="nf-glow" />
        {/* Armoire à dossiers */}
        <div className="nf-cabinet absolute bottom-2 left-1/2 w-56 -translate-x-1/2 rounded-xl border border-border bg-surface-2 p-2 shadow-lg">
          {[0, 1, 2].map((i) => (
            <div key={i} className={`nf-drawer nf-d${i} relative mb-2 h-11 rounded-lg border border-border bg-surface last:mb-0`}>
              <span className="absolute left-1/2 top-1/2 h-1.5 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-border" />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[10px] text-muted">{['A–F', 'G–P', 'Q–Z'][i]}</span>
            </div>
          ))}
        </div>
        {/* Feuilles qui s'envolent du tiroir */}
        {[0, 1, 2].map((i) => <div key={i} className={`nf-paper nf-p${i}`}><i /><i /><i /></div>)}
        {/* Loupe qui fouille */}
        <svg className="nf-loupe" viewBox="0 0 80 80" width="72" height="72">
          <circle cx="32" cy="32" r="20" fill="rgba(63,106,168,.14)" stroke="currentColor" strokeWidth="6" />
          <circle cx="25" cy="25" r="6" fill="#fff" opacity=".55" />
          <rect x="47" y="46" width="12" height="28" rx="5" transform="rotate(-45 53 60)" fill="currentColor" />
        </svg>
        {/* Tampon final */}
        <div className="nf-stamp">INTROUVABLE</div>
      </div>

      <p className="nf-num mt-4 font-mono text-5xl font-bold tracking-tight text-primary"><span>4</span><span>0</span><span>4</span></p>
      <h1 className="mt-1 text-2xl font-bold">Page introuvable</h1>
      <p className="mt-2 text-sm text-muted">Cette adresse ne correspond à aucune page. {quip}</p>
      <p className="mt-3 max-w-full truncate rounded-lg bg-surface-2 px-3 py-1.5 font-mono text-xs text-muted">Adresse demandée : {pathname}</p>

      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Link to="/"><Button>Retour au tableau de bord</Button></Link>
        <Button variant="secondary" onClick={() => navigate(-1)}>Page précédente</Button>
      </div>
      <p className="mt-5 font-mono text-[11px] tracking-wider text-muted">Dossier n° {ref} · classé sans suite</p>
    </div>
  );
}

const NF_CSS = `
.nf-glow{position:absolute;left:50%;top:45%;width:260px;height:160px;transform:translate(-50%,-50%);border-radius:50%;
  background:radial-gradient(closest-side,rgba(0,0,145,.16),transparent);filter:blur(6px)}
.nf-d1{animation:nf-drawer 4.8s ease-in-out infinite}
.nf-d0{animation:nf-drawer 4.8s ease-in-out -1.6s infinite}
.nf-d2{animation:nf-drawer 4.8s ease-in-out -3.2s infinite}
.nf-paper{position:absolute;left:50%;bottom:90px;width:34px;height:44px;margin-left:-17px;border-radius:4px;background:#fff;
  border:1px solid rgba(20,32,43,.15);box-shadow:0 4px 10px rgba(20,32,43,.12);opacity:0;padding:6px 5px}
.nf-paper i{display:block;height:3px;border-radius:2px;background:#d8dde1;margin-bottom:5px}
.nf-paper i:last-child{width:60%}
.nf-p0{animation:nf-fly0 4.8s ease-out infinite}
.nf-p1{animation:nf-fly1 4.8s ease-out -1.6s infinite}
.nf-p2{animation:nf-fly2 4.8s ease-out -3.2s infinite}
.nf-loupe{position:absolute;left:50%;top:8px;margin-left:-36px;color:#000091;animation:nf-search 4.8s ease-in-out infinite;filter:drop-shadow(0 6px 8px rgba(0,0,60,.25))}
.dark .nf-loupe{color:#9db4ff}
.nf-stamp{position:absolute;left:50%;top:46%;border:3px solid #b3261e;color:#b3261e;border-radius:6px;padding:4px 10px;
  font:800 16px/1 ui-monospace,Menlo,monospace;letter-spacing:.16em;background:rgba(255,255,255,.75);
  transform:translate(-50%,-50%) rotate(-10deg) scale(1.6);opacity:0;animation:nf-stamp 4.8s ease-in-out infinite}
.dark .nf-stamp{background:rgba(21,27,35,.8);color:#ff8a80;border-color:#ff8a80}
.nf-num span{display:inline-block;animation:nf-bob 2.4s ease-in-out infinite}
.nf-num span:nth-child(2){animation-delay:.15s}.nf-num span:nth-child(3){animation-delay:.3s}
@keyframes nf-drawer{0%,20%,45%,100%{transform:translateX(0)}28%,38%{transform:translateX(16px)}}
@keyframes nf-fly0{0%,24%{opacity:0;transform:translate(0,0) rotate(0)}30%{opacity:1}60%{opacity:0;transform:translate(-110px,-70px) rotate(-35deg)}100%{opacity:0}}
@keyframes nf-fly1{0%,24%{opacity:0;transform:translate(0,0) rotate(0)}30%{opacity:1}60%{opacity:0;transform:translate(115px,-60px) rotate(30deg)}100%{opacity:0}}
@keyframes nf-fly2{0%,24%{opacity:0;transform:translate(0,0) rotate(0)}30%{opacity:1}60%{opacity:0;transform:translate(-20px,-110px) rotate(12deg)}100%{opacity:0}}
@keyframes nf-search{0%{transform:translate(-80px,30px) rotate(-10deg)}25%{transform:translate(70px,10px) rotate(10deg)}
  50%{transform:translate(-40px,60px) rotate(-6deg)}75%{transform:translate(60px,50px) rotate(8deg)}100%{transform:translate(-80px,30px) rotate(-10deg)}}
@keyframes nf-stamp{0%,62%{opacity:0;transform:translate(-50%,-50%) rotate(-10deg) scale(1.6)}68%{opacity:1;transform:translate(-50%,-50%) rotate(-10deg) scale(1)}
  92%{opacity:1;transform:translate(-50%,-50%) rotate(-10deg) scale(1)}100%{opacity:0;transform:translate(-50%,-50%) rotate(-10deg) scale(1)}}
@keyframes nf-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}
@media (prefers-reduced-motion:reduce){.nf *{animation:none!important}.nf-stamp{opacity:1;transform:translate(-50%,-50%) rotate(-10deg)}}
`;
