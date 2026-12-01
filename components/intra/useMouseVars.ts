'use client';
import { useEffect, type RefObject } from 'react';

/** Écrit --mx / --my (de -0,5 à 0,5) sur l'élément, lissés, pour les effets de parallaxe en CSS. */
export function useMouseVars(ref: RefObject<HTMLElement | null>, smooth = 0.06) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const target = { x: 0, y: 0 }, cur = { x: 0, y: 0 };
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      target.x = Math.max(-0.5, Math.min(0.5, (e.clientX - r.left) / r.width - 0.5));
      target.y = Math.max(-0.5, Math.min(0.5, (e.clientY - r.top) / r.height - 0.5));
    };
    const onLeave = () => { target.x = 0; target.y = 0; };
    const tick = () => {
      cur.x += (target.x - cur.x) * smooth;
      cur.y += (target.y - cur.y) * smooth;
      el.style.setProperty('--mx', cur.x.toFixed(4));
      el.style.setProperty('--my', cur.y.toFixed(4));
      raf = requestAnimationFrame(tick);
    };
    window.addEventListener('pointermove', onMove);
    document.addEventListener('pointerleave', onLeave);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('pointermove', onMove); document.removeEventListener('pointerleave', onLeave); };
  }, [ref, smooth]);
}
