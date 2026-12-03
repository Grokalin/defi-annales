'use client';
import { useEffect, useRef, useState } from 'react';

/* Aperçus déjà calculés pendant la visite (un rendu de la première page par fichier). */
const cache = new Map<string, { src: string; pages: number }>();

/** Aperçu de la première page d'un PDF, calculé dans le navigateur quand la carte devient visible. */
export default function PdfThumb({ id, title, getUrl, onOpen }: { id: string; title: string; getUrl: () => Promise<string | null>; onOpen: () => void }) {
  const [thumb, setThumb] = useState(cache.get(id) ?? null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (thumb || failed || !box.current) return;
    let alive = true;
    const io = new IntersectionObserver(async (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      try {
        const url = await getUrl();
        if (!url) throw new Error('url');
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        const doc = await pdfjs.getDocument({ url }).promise;
        const page = await doc.getPage(1);
        const base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: Math.min(2, 640 / base.width) });
        const canvas = document.createElement('canvas');
        canvas.width = vp.width; canvas.height = vp.height;
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
        const t = { src: canvas.toDataURL('image/jpeg', 0.82), pages: doc.numPages };
        cache.set(id, t);
        doc.destroy();
        if (alive) setThumb(t);
      } catch {
        if (alive) setFailed(true);
      }
    }, { rootMargin: '200px' });
    io.observe(box.current);
    return () => { alive = false; io.disconnect(); };
  }, [id, thumb, failed, getUrl]);

  if (failed) return null;
  return (
    <button ref={box} type="button" className={`cp-thumb ${thumb ? 'ok' : ''}`} onClick={onOpen} aria-label={`Ouvrir ${title}`}>
      {thumb ? <img src={thumb.src} alt="" /> : <span className="sk" aria-hidden="true" />}
      {thumb && <span className="pg">{thumb.pages} page{thumb.pages > 1 ? 's' : ''}</span>}
    </button>
  );
}
