'use client';
import { useEffect, useState } from 'react';

/** Un morceau de la session du jour : « flash:jour », « io:revoir », « qcm:nouveaux »… */
const SEG = /^(flash|io|qcm):(jour|revoir|tout|partiel|nouveaux|rates)$/;
const LABEL: Record<string, string> = {
  'flash:jour': 'Flashcards', 'flash:revoir': 'Flashcards à revoir', 'flash:partiel': 'Flashcards',
  'io:jour': 'Images à légender', 'io:revoir': 'Images à revoir', 'io:partiel': 'Images à légender',
  'qcm:revoir': 'QCM à revoir', 'qcm:nouveaux': 'Nouveaux QCM', 'qcm:jour': 'QCM du jour', 'qcm:partiel': 'QCM',
};

/** Adresse du premier morceau ; les suivants voyagent dans « suite ». */
export function suiteHref(itemId: string, segs: string[]) {
  const [first, ...rest] = segs;
  const [kind, mode] = first.split(':');
  const path = kind === 'flash' ? 'flash' : kind === 'io' ? 'io' : 'session';
  return `/cours/${itemId}/${path}?mode=${mode}${rest.length ? `&suite=${rest.join(',')}` : ''}`;
}

/** À la fin d'une séance lancée depuis « Ta session du jour » : enchaîner sur la suite. */
export default function SuiteLink({ itemId, className }: { itemId: string; className?: string }) {
  const [segs, setSegs] = useState<string[]>([]);
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get('suite') ?? '';
    setSegs(raw.split(',').filter((x) => SEG.test(x)));
  }, []);
  if (!segs.length) return null;
  return <a href={suiteHref(itemId, segs)} className={className}>CONTINUER · {(LABEL[segs[0]] ?? 'la suite').toUpperCase()} ›</a>;
}
