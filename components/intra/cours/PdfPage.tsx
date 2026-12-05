'use client';
import { useEffect, useRef, useState } from 'react';

type Doc = { numPages: number; getPage: (n: number) => Promise<{ getViewport: (o: { scale: number }) => { width: number; height: number }; render: (o: object) => { promise: Promise<void> } }> };
const docs = new Map<string, Promise<Doc>>();
/** Le PDF n'est ouvert qu'une fois par séance, puis gardé : les diapos suivantes s'affichent tout de suite. */
export function loadPdf(url: string): Promise<Doc> {
  let d = docs.get(url);
  if (!d) {
    d = (async () => {
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      return (await pdfjs.getDocument({ url }).promise) as unknown as Doc;
    })();
    d.catch(() => docs.delete(url));
    docs.set(url, d);
  }
  return d;
}

/** Une page précise d'un PDF, dessinée dans le navigateur (la diapo de référence d'un QCM ou d'une flashcard). */
export default function PdfPage({ url, page, width = 880 }: { url: string; page: number; width?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'load' | 'ok' | 'fail'>('load');
  const [total, setTotal] = useState<number | null>(null);
  const [shown, setShown] = useState(page);

  useEffect(() => {
    let alive = true;
    setState('load');
    (async () => {
      try {
        const doc = await loadPdf(url);
        const n = Math.min(Math.max(1, page), doc.numPages);
        const p = await doc.getPage(n);
        const base = p.getViewport({ scale: 1 });
        const vp = p.getViewport({ scale: Math.min(3, width / base.width) });
        const c = ref.current;
        if (!alive || !c) return;
        c.width = vp.width; c.height = vp.height;
        await p.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
        if (alive) { setTotal(doc.numPages); setShown(n); setState('ok'); }
      } catch {
        if (alive) setState('fail');
      }
    })();
    return () => { alive = false; };
  }, [url, page, width]);

  return (
    <div className={`pp ${state}`}>
      <canvas ref={ref} aria-label={`Diapo ${page}`} />
      {state === 'load' && <span className="sk" aria-hidden="true" />}
      {state === 'fail' && <p>Aperçu indisponible : ouvre le PDF à part.</p>}
      {state === 'ok' && total && <span className="pg">{shown} / {total}</span>}
    </div>
  );
}
