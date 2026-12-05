'use client';
import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

const BEAT_MS = 60_000;     // un signal par minute
const IDLE_MS = 5 * 60_000; // inactif au-delà de 5 min sans souris, clavier ni défilement

declare global { interface Window { __logtimeActive?: boolean } }

/** Le projet affiché (page du projet, ses QCM, ses annales, ses images), ou null. */
const itemOf = (path: string) => /^\/cours\/([0-9a-f-]{36})/i.exec(path)?.[1] ?? null;
/** Ce que l'étudiant y fait : la page du projet, des flashcards, des images, des QCM, une partie. */
const whatOf = (path: string) => /^\/partie\//.test(path) ? 'partie'
  : /^\/cours\/[0-9a-f-]{36}\/flash/i.test(path) ? 'flash'
  : /^\/cours\/[0-9a-f-]{36}\/io/i.test(path) ? 'io'
  : /^\/cours\/[0-9a-f-]{36}\/session/i.test(path) ? 'qcm'
  : /^\/cours\/[0-9a-f-]{36}/i.test(path) ? 'projet' : null;

/** Envoie le signal d'activité du logtime tant que l'onglet est visible et l'étudiant actif. */
export default function LogtimeBeacon({ enabled }: { enabled: boolean }) {
  const path = usePathname();
  const item = useRef<string | null>(itemOf(path));
  const what = useRef<string | null>(whatOf(path));
  // présence : où se trouve l'étudiant (le holy graph le fait orbiter autour du projet sur lequel il travaille)
  useEffect(() => {
    item.current = itemOf(path);
    what.current = whatOf(path);
    if (!enabled) return;
    createClient().rpc('presence_ping', { p_item: item.current, p_what: what.current }).then(() => {}, () => {});
  }, [path, enabled]);

  useEffect(() => {
    if (!enabled) { window.__logtimeActive = false; return; }
    const supabase = createClient();
    let lastInput = Date.now();
    let lastBeat = 0;
    const active = () => document.visibilityState === 'visible' && Date.now() - lastInput < IDLE_MS;

    const beat = async () => {
      window.__logtimeActive = active();
      if (!window.__logtimeActive || Date.now() - lastBeat < 45_000) return;
      lastBeat = Date.now();
      const { error } = await supabase.rpc('log_heartbeat');
      supabase.rpc('presence_ping', { p_item: item.current, p_what: what.current }).then(() => {}, () => {});
      if (!error) window.dispatchEvent(new Event('logtime:beat'));
    };
    const onInput = () => {
      const wasIdle = Date.now() - lastInput >= IDLE_MS;
      lastInput = Date.now();
      if (wasIdle) beat(); // reprise après une pause : on rouvre tout de suite une session
    };
    const onVisible = () => { if (document.visibilityState === 'visible') { lastInput = Date.now(); beat(); } else window.__logtimeActive = false; };

    const evs = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll', 'touchstart'] as const;
    evs.forEach((e) => window.addEventListener(e, onInput, { passive: true }));
    document.addEventListener('visibilitychange', onVisible);
    beat();
    const t = window.setInterval(beat, BEAT_MS);
    const s = window.setInterval(() => { window.__logtimeActive = active(); }, 5_000);
    return () => {
      evs.forEach((e) => window.removeEventListener(e, onInput));
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(t); window.clearInterval(s);
      window.__logtimeActive = false;
    };
  }, [enabled]);
  return null;
}
