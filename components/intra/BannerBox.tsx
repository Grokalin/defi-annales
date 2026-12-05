'use client';
import { useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import Countdown, { type CountdownItem } from './Countdown';

const COMPACT_ON = ['/holygraph', '/bocal', '/cours', '/profil'];
const isCompact = (p: string) => COMPACT_ON.some((r) => p === r || p.startsWith(`${r}/`));
/* Holy graph, pages d'un projet et profils des autres : pas de bandeau du profil, le contenu prend toute la place */
const isHidden = (p: string) => p.startsWith('/cours/') || p === '/holygraph' || p.startsWith('/holygraph/') || p.startsWith('/profil/');

/** Bandeau du profil : grand sur l'accueil, compact sur le holy graph pour lui laisser la place. */
export default function BannerBox({ html, countdowns = [] }: { html: string; countdowns?: CountdownItem[] }) {
  const path = usePathname();
  // big : bandeau complet ; compact : replié ; open : en train de se redéployer (joue le reflet inverse)
  const [mode, setMode] = useState<'big' | 'compact' | 'open'>(isCompact(path) ? 'compact' : 'big');
  const setCompact = (v: boolean) => setMode((m) => (v ? 'compact' : m === 'compact' ? 'open' : m));
  useEffect(() => { setCompact(isCompact(path)); }, [path]);
  useEffect(() => {
    // La transition annonce l'écran visé dès le clic : le bandeau se replie en même temps que les cartes partent
    const onGo = (e: Event) => setCompact(isCompact((e as CustomEvent<string>).detail));
    window.addEventListener('warp:go', onGo);
    return () => window.removeEventListener('warp:go', onGo);
  }, []);
  // XP gagnée pendant une session : le niveau du bandeau se met à jour sans recharger la page
  useEffect(() => {
    const onXp = (e: Event) => {
      const { level, pct } = (e as CustomEvent<{ level: number; pct: number }>).detail;
      const root = document.querySelector('.bx');
      if (!root) return;
      root.querySelectorAll('.n-lvlnum').forEach((el) => { el.textContent = String(level); });
      root.querySelectorAll('.n-blvt').forEach((el) => { el.textContent = `Niveau ${level}`; });
      root.querySelectorAll('.n-blvp').forEach((el) => { el.textContent = `${pct} %`; });
      root.querySelectorAll<HTMLElement>('.n-lvlfill').forEach((el) => { el.style.width = `${pct}%`; });
      root.querySelectorAll<HTMLElement>('.n-lvlmark').forEach((el) => { el.style.left = `${pct}%`; });
    };
    window.addEventListener('xp:update', onXp);
    return () => window.removeEventListener('xp:update', onXp);
  }, []);
  // Même élément à chaque rendu : React ne réécrit pas le HTML, donc les transitions CSS peuvent jouer
  const inner = useMemo(() => <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: html }} />, [html]);
  return (
    <div className={`bx ${mode === 'big' ? '' : mode} ${isHidden(path) ? 'gone' : ''}`} style={{ display: 'contents' }}>
      <style>{CSS}</style>
      {inner}
      {countdowns.length > 0 && <Countdown items={countdowns} />}
    </div>
  );
}

const E = 'cubic-bezier(.4,0,.2,1)';
const CSS = `
.bx.gone .n-banner-n{display:none}
.bx .n-banner-n{position:relative;z-index:3;transition:transform .38s ${E}}
.bx .n-bt{transition:padding .38s ${E},gap .38s ${E}}
.bx .n-hexwrap{transition:width .38s ${E},height .38s ${E}}
.bx .n-hex{transition:width .38s ${E},height .38s ${E},font-size .38s ${E}}
.bx .n-hexdot{transition:all .38s ${E}}
.bx .n-bpseudo{transition:font-size .38s ${E}}
.bx .n-bsub,.bx .n-bbadges,.bx .n-bstats{max-height:160px;overflow:hidden;transition:max-height .38s ${E},opacity .2s ease,margin .38s ${E}}
.bx .n-lvlx{transition:padding .38s ${E},gap .38s ${E}}
.bx .n-lvlbadge{transition:width .38s ${E},height .38s ${E}}
.bx .n-lvlnum{transition:font-size .38s ${E}}
.bx .n-blvt,.bx .n-blvp{transition:font-size .38s ${E}}
.bx .n-lvltrack,.bx .n-lvlfill{transition:height .38s ${E}}
.bx.compact .n-bt{padding:14px 22px 0!important;gap:16px!important}
.bx.compact .n-hexwrap{width:56px;height:56px}
.bx.compact .n-hex{width:44px;height:44px;font-size:16px}
.bx.compact .n-hexdot{width:12px;height:12px;right:4px;bottom:6px;border-width:2px}
.bx.compact .n-bpseudo{font-size:20px!important}
.bx.compact .n-bsub,.bx.compact .n-bbadges,.bx.compact .n-bstats{max-height:0;opacity:0;margin:0!important}
.bx.compact .n-bn{gap:0!important}
.bx.compact .n-lvlx{padding:8px 22px 16px;gap:14px}
.bx.compact .n-lvlbadge{width:40px;height:40px}
.bx.compact .n-lvlnum{font-size:18px}
.bx.compact .n-blvt,.bx.compact .n-blvp{font-size:15px!important}
.bx.compact .n-lvltrack,.bx.compact .n-lvlfill{height:10px}
.bx .n-bsub,.bx .n-bbadges,.bx .n-bstats{transition-delay:0s}
.bx.open .n-bsub,.bx.open .n-bbadges,.bx.open .n-bstats{transition:max-height .38s cubic-bezier(.65,0,.25,1),opacity .25s ease .15s,margin .38s cubic-bezier(.65,0,.25,1)}
@media (prefers-reduced-motion: reduce){.bx *{transition:none!important}}
`;
