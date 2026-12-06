'use client';
import { useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import Countdown, { type CountdownItem } from './Countdown';

const COMPACT_ON = ['/holygraph', '/bocal', '/cours', '/profil', '/partie', '/planning', '/correction'];
const isCompact = (p: string) => COMPACT_ON.some((r) => p === r || p.startsWith(`${r}/`));
/* Holy graph, pages d'un projet et profils des autres : pas de bandeau du profil, le contenu prend toute la place */
const isHidden = (p: string) => p.startsWith('/cours/') || p.startsWith('/partie/') || p === '/holygraph' || p.startsWith('/holygraph/') || p.startsWith('/profil/');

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
/* une seule ligne : avatar (niveau en médaillon) · pseudo · barre de niveau · décompte */
.bx .n-bt{position:relative;display:flex;align-items:center;flex-wrap:wrap;gap:16px 34px;padding:18px 30px;transition:padding .38s ${E},gap .38s ${E}}
.bx .n-hexwrap{position:relative;width:100px;height:100px;flex:none;transition:width .38s ${E},height .38s ${E}}
.bx .n-hex{width:78px;height:78px;font-size:27px;transition:width .38s ${E},height .38s ${E},font-size .38s ${E}}
.bx .n-lvlbadge{position:absolute;right:-6px;bottom:-2px;width:44px;height:44px;transition:width .38s ${E},height .38s ${E}}
.bx .n-lvlhex::after{inset:4px}
.bx .n-lvlnum{font-size:19px;transition:font-size .38s ${E}}
.bx .n-bn{flex:0 1 auto;min-width:0;display:flex;flex-direction:column;gap:6px;transition:gap .38s ${E}}
.bx .n-bpseudo{font:700 27px 'JetBrains Mono',monospace;color:#FFFFFF;overflow-wrap:anywhere;transition:font-size .38s ${E}}
.bx .n-bsub{display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:15px;color:#CFE3F7;max-height:60px;overflow:hidden;transition:max-height .38s ${E},opacity .2s ease}
.bx .n-online{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:#9FE1CB}
.bx .n-online span{width:8px;height:8px;border-radius:4px;background:#3FCF8E}
.bx .n-lvlx{flex:1 1 320px;min-width:240px;display:flex;flex-direction:column;align-items:stretch;gap:10px;padding:0!important;transition:gap .38s ${E}}
.bx .n-lvlh{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.bx .n-lvll{display:flex;align-items:baseline;gap:12px}
.bx .n-blvt{font-size:20px;font-weight:700;letter-spacing:-.01em;transition:font-size .38s ${E}}
.bx .n-blvp{font:700 20px 'JetBrains Mono',monospace;color:#85B7EB;transition:font-size .38s ${E}}
.bx .n-lvln{font:700 12px 'JetBrains Mono',monospace;color:#9DBDDC}
.bx .n-lvltrack,.bx .n-lvlfill{height:14px;transition:height .38s ${E}}
.bx .n-lvlmark{width:20px;height:20px}
@media (max-width:760px){.bx .n-bt{gap:16px 20px;padding:20px}.bx .n-hexwrap{width:84px;height:84px}.bx .n-hex{width:66px;height:66px;font-size:24px}.bx .n-lvlbadge{width:38px;height:38px}.bx .n-lvlnum{font-size:17px}.bx .n-bpseudo{font-size:22px}.bx .n-lvlx{flex-basis:100%}}
/* replié (holy graph, bocal, projets) */
.bx.compact .n-bt{padding:12px 24px;gap:12px 22px}
.bx.compact .n-hexwrap{width:54px;height:54px}
.bx.compact .n-hex{width:44px;height:44px;font-size:16px}
.bx.compact .n-lvlbadge{width:26px;height:26px;right:-6px;bottom:-4px}
.bx.compact .n-lvlhex::after{inset:3px}
.bx.compact .n-lvlnum{font-size:12px}
.bx.compact .n-bpseudo{font-size:20px}
.bx.compact .n-bsub{max-height:0;opacity:0}
.bx.compact .n-bn{gap:0}
.bx.compact .n-lvlx{gap:6px}
.bx.compact .n-blvt,.bx.compact .n-blvp{font-size:14px}
.bx.compact .n-lvltrack,.bx.compact .n-lvlfill{height:8px}
.bx.open .n-bsub{transition:max-height .38s cubic-bezier(.65,0,.25,1),opacity .25s ease .15s}
@media (prefers-reduced-motion: reduce){.bx *{transition:none!important}}
`;
