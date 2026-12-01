'use client';
import { useEffect, useState } from 'react';

/** Les liens vers les écrans pas encore codés affichent « bientôt » au lieu de rien. */
export default function SoonLinks() {
  const [show, setShow] = useState(0);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a[data-soon]');
      if (!a) return;
      e.preventDefault();
      setShow(Date.now());
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
  useEffect(() => {
    if (!show) return;
    const t = setTimeout(() => setShow(0), 2400);
    return () => clearTimeout(t);
  }, [show]);
  return (
    <div role="status" aria-live="polite" style={{
      position: 'fixed', left: '50%', bottom: 28, zIndex: 50, transform: `translate(-50%, ${show ? 0 : 12}px)`, opacity: show ? 1 : 0,
      transition: 'opacity .25s, transform .25s', pointerEvents: 'none', padding: '12px 18px', borderRadius: 6,
      background: 'rgba(11,37,64,.92)', border: '1px solid #24486E', color: '#CFE3F7', fontFamily: 'Inter, sans-serif', fontSize: 14,
      boxShadow: '0 12px 30px rgba(3,12,23,.6)', backdropFilter: 'blur(8px)',
    }}>
      {show ? <><span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 11, fontWeight: 700, letterSpacing: '.12em', color: '#85B7EB', marginRight: 10 }}>BIENTÔT</span>Cet écran arrive dans la prochaine version.</> : null}
    </div>
  );
}
