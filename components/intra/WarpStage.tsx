'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/** Écrans reliés par la transition « hyperespace » (le bandeau du profil reste en place). */
const WARP_ROUTES = ['/', '/holygraph', '/bocal'];
const OUT_MS = 260;

type Phase = 'idle' | 'out' | 'wait' | 'in';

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
  const target = useRef<string | null>(null);

  useEffect(() => { WARP_ROUTES.forEach((r) => router.prefetch(r)); }, [router]);

  const go = useCallback((href: string) => {
    if (phase !== 'idle' || href === path) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !stage.current) { window.dispatchEvent(new CustomEvent('warp:go', { detail: href })); router.push(href); return; }
    aim(stage.current);
    target.current = href;
    window.dispatchEvent(new CustomEvent('warp:go', { detail: href }));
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
    const t = window.setTimeout(() => setPhase('idle'), 700);
    return () => window.clearTimeout(t);
  }, [phase]);

  return (
    <div ref={stage} className={`ws ${phase}`}>
      <style>{CSS}</style>
      <div className="ws-c">{children}</div>
    </div>
  );
}

const CSS = `
.ws{position:relative;min-height:640px;min-width:0}
.ws-c{min-width:0}
.ws .hg-scroll{padding:0}
.ws.out .n-card{animation:wsOut .28s cubic-bezier(.5,0,.9,.5) both;animation-delay:calc(var(--i,0) * 12ms)}
.ws.out .hg-scroll{animation:wsGOut .26s cubic-bezier(.5,0,.9,.5) both}
.ws.wait .ws-c{opacity:0}
.ws.in .n-card{animation:wsIn .42s cubic-bezier(.1,.8,.2,1) both;animation-delay:calc(var(--i,0) * 18ms)}
.ws.in .hg-scroll{animation:wsGIn .45s cubic-bezier(.1,.8,.2,1) both}
@keyframes wsOut{to{transform:translate(calc(var(--dx,0) * 520px),calc(var(--dy,0) * 320px)) scale(1.35);opacity:0;filter:blur(6px)}}
@keyframes wsIn{from{transform:translate(calc(var(--dx,0) * 520px),calc(var(--dy,0) * 320px)) scale(1.35);opacity:0;filter:blur(6px)}}
@keyframes wsGOut{to{transform:scale(1.8);opacity:0;filter:blur(8px)}}
@keyframes wsGIn{from{transform:scale(.55);opacity:0;filter:blur(8px)}}
@media (prefers-reduced-motion: reduce){.ws *{animation:none!important}}
`;
