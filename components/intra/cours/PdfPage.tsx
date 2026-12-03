'use client';
import { useEffect, useRef, useState } from 'react';

/** Une page précise d'un PDF, dessinée dans le navigateur (la diapo de référence d'un QCM). */
export default function PdfPage({ url, page }: { url: string; page: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'load' | 'ok' | 'fail'>('load');
  const [total, setTotal] = useState<number | null>(null);
  const [shown, setShown] = useState(page);

  useEffect(() => {
    let alive = true;
    setState('load');
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        const doc = await pdfjs.getDocument({ url }).promise;
        const n = Math.min(Math.max(1, page), doc.numPages);
        const p = await doc.getPage(n);
        const base = p.getViewport({ scale: 1 });
        const vp = p.getViewport({ scale: Math.min(2.5, 880 / base.width) });
        const c = ref.current;
        if (!alive || !c) { doc.destroy(); return; }
        c.width = vp.width; c.height = vp.height;
        await p.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
        if (alive) { setTotal(doc.numPages); setShown(n); setState('ok'); }
        doc.destroy();
      } catch {
        if (alive) setState('fail');
      }
    })();
    return () => { alive = false; };
  }, [url, page]);

  return (
    <div className={`pp ${state}`}>
      <canvas ref={ref} aria-label={`Diapo ${page}`} />
      {state === 'load' && <span className="sk" aria-hidden="true" />}
      {state === 'fail' && <p>Aperçu indisponible : ouvre le PDF à part.</p>}
      {state === 'ok' && total && <span className="pg">{shown} / {total}</span>}
    </div>
  );
}
