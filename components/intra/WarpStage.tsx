'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/** Écrans reliés par la transition « hyperespace » (le bandeau du profil reste en place). */
const WARP_ROUTES = ['/', '/holygraph'];
const OUT_MS = 520;

type Phase = 'idle' | 'out' | 'wait' | 'in';

const STREAKS = Array.from({ length: 40 }, (_, i) => ({ a: i * 9, w: 30 + ((i * 37) % 26), o: [0.35, 0.55, 0.8][i % 3] }));

/** Donne à chaque carte la direction dans laquelle elle part (depuis le centre de la scène). */
function aim(stage: HTMLElement) {
  const r = stage.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + Math.min(r.height, window.innerHeight - r.top) / 2;
  stage.querySelectorAll<HTMLElement>('.n-card').forEach((el, i) => {
    const c = el.getBoundingClientRect();
    const dx = ((c.left + c.width / 2 - cx) / (r.width / 2)) || (i % 2 ? 0.3 : -0.3);
    const dy = (c.top + c.height / 2 - cy) / Math.max(300, r.height / 2);
    el.style.setProperty('--dx', dx.toFixed(3));
    el.style.setProperty('--dy', Math.max(-1.4, Math.min(1.4, dy)).toFixed(3));
    el.style.setProperty('--i', String(i));
  });
}

export default function WarpStage({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const stage = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [burst, setBurst] = useState(0);
  const target = useRef<string | null>(null);

  useEffect(() => { WARP_ROUTES.forEach((r) => router.prefetch(r)); }, [router]);

  const go = useCallback((href: string) => {
    if (phase !== 'idle' || href === path) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !stage.current) { window.dispatchEvent(new CustomEvent('warp:go', { detail: href })); router.push(href); return; }
    aim(stage.current);
    target.current = href;
    window.dispatchEvent(new CustomEvent('warp:go', { detail: href }));
    setBurst((b) => b + 1);
    setPhase('out');
    window.setTimeout(() => { setPhase('wait'); router.push(href, { scroll: false }); }, OUT_MS);
  }, [phase, path, router]);

  // Intercepte les liens internes (menu de gauche, logo, cartes) vers les écrans reliés
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank') return;
      const href = a.getAttribute('href') ?? '';
      if (!WARP_ROUTES.includes(href)) return;
      e.preventDefault();
      go(href);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [go]);

  // Nouvel écran arrivé : on vise les cartes avant l'affichage, puis on les fait revenir
  useLayoutEffect(() => {
    if (phase !== 'wait' || path !== target.current) return;
    if (stage.current) aim(stage.current);
    setPhase('in');
  }, [path, phase]);

  useEffect(() => {
    if (phase !== 'in') return;
    const t = window.setTimeout(() => setPhase('idle'), 1400);
    return () => window.clearTimeout(t);
  }, [phase]);

  return (
    <div ref={stage} className={`ws ${phase}`}>
      <style>{CSS}</style>
      <div className="ws-c">{children}</div>
      <div className="ws-fx" key={burst} aria-hidden="true" data-on={burst ? '1' : undefined}>
        {STREAKS.map((s, i) => <i key={i} style={{ transform: `rotate(${s.a}deg)`, width: `${s.w}%`, opacity: s.o }} />)}
      </div>
    </div>
  );
}

const CSS = `
.ws{position:relative;min-height:640px}
.ws .hg-scroll{padding:0}
.ws-fx{position:absolute;left:0;right:0;top:0;height:min(100%,760px);pointer-events:none;opacity:0;z-index:20}
.ws-fx i{position:absolute;left:50%;top:50%;height:1.5px;transform-origin:0 50%;background:linear-gradient(90deg,transparent,#CFE3F7 70%,#FFFFFF)}
.ws-fx[data-on]{animation:wsStreak 1.1s ease-out both}
@keyframes wsStreak{0%{opacity:0;transform:scale(.2)}35%{opacity:1}100%{opacity:0;transform:scale(1.9)}}
.ws.out .n-card{animation:wsOut .55s cubic-bezier(.6,0,.9,.4) both;animation-delay:calc(var(--i,0) * 35ms)}
.ws.out .hg-scroll{animation:wsGOut .5s cubic-bezier(.6,0,.9,.4) both}
.ws.wait .ws-c{opacity:0}
.ws.in .n-card{animation:wsIn .75s cubic-bezier(.15,.8,.25,1) both;animation-delay:calc(var(--i,0) * 45ms)}
.ws.in .hg-scroll{animation:wsGIn .85s cubic-bezier(.15,.8,.25,1) both}
@keyframes wsOut{to{transform:translate(calc(var(--dx,0) * 760px),calc(var(--dy,0) * 460px)) scale(1.6);opacity:0;filter:blur(10px)}}
@keyframes wsIn{from{transform:translate(calc(var(--dx,0) * 760px),calc(var(--dy,0) * 460px)) scale(1.6);opacity:0;filter:blur(10px)}}
@keyframes wsGOut{to{transform:scale(2.4);opacity:0;filter:blur(14px)}}
@keyframes wsGIn{from{transform:scale(.3);opacity:0;filter:blur(14px)}}
@media (prefers-reduced-motion: reduce){.ws *{animation:none!important}}
`;
