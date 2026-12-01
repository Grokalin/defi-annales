'use client';
import { useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';

const COMPACT_ON = ['/holygraph'];

/** Bandeau du profil : grand sur l'accueil, compact sur le holy graph pour lui laisser la place. */
export default function BannerBox({ html }: { html: string }) {
  const path = usePathname();
  // big : bandeau complet ; compact : replié ; open : en train de se redéployer (joue le reflet inverse)
  const [mode, setMode] = useState<'big' | 'compact' | 'open'>(COMPACT_ON.includes(path) ? 'compact' : 'big');
  const setCompact = (v: boolean) => setMode((m) => (v ? 'compact' : m === 'compact' ? 'open' : m));
  useEffect(() => { setCompact(COMPACT_ON.includes(path)); }, [path]);
  useEffect(() => {
    // La transition annonce l'écran visé dès le clic : le bandeau se replie en même temps que les cartes partent
    const onGo = (e: Event) => setCompact(COMPACT_ON.includes((e as CustomEvent<string>).detail));
    window.addEventListener('warp:go', onGo);
    return () => window.removeEventListener('warp:go', onGo);
  }, []);
  // Même élément à chaque rendu : React ne réécrit pas le HTML, donc les transitions CSS peuvent jouer
  const inner = useMemo(() => <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: html }} />, [html]);
  return (
    <div className={`bx ${mode === 'big' ? '' : mode}`} style={{ display: 'contents' }}>
      <style>{CSS}</style>
      {inner}
    </div>
  );
}

const E = 'cubic-bezier(.65,0,.25,1)';
const CSS = `
.bx .n-banner-n{position:relative;z-index:3;transition:transform .7s ${E}}
.bx .n-bt{transition:padding .7s ${E},gap .7s ${E}}
.bx .n-hexwrap{transition:width .7s ${E},height .7s ${E}}
.bx .n-hex{transition:width .7s ${E},height .7s ${E},font-size .7s ${E}}
.bx .n-hexdot{transition:all .7s ${E}}
.bx .n-bpseudo{transition:font-size .7s ${E}}
.bx .n-bsub,.bx .n-bbadges,.bx .n-bstats{max-height:160px;overflow:hidden;transition:max-height .7s ${E},opacity .35s ease,margin .7s ${E}}
.bx .n-lvlx{transition:padding .7s ${E},gap .7s ${E}}
.bx .n-lvlbadge{transition:width .7s ${E},height .7s ${E}}
.bx .n-lvlnum{transition:font-size .7s ${E}}
.bx .n-blvt,.bx .n-blvp{transition:font-size .7s ${E}}
.bx .n-lvltrack,.bx .n-lvlfill{transition:height .7s ${E}}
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
/* reflet qui balaie le bandeau quand il se replie ou se déploie */
.bx .n-banner-n::after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(100deg,transparent 30%,rgba(133,183,235,.22) 48%,rgba(207,227,247,.35) 50%,rgba(133,183,235,.22) 52%,transparent 70%);background-size:250% 100%;background-position:120% 0;opacity:0}
.bx.compact .n-banner-n::after{animation:bxSweepUp .9s cubic-bezier(.5,0,.3,1)}
.bx.open .n-banner-n::after{animation:bxSweepDown .9s cubic-bezier(.5,0,.3,1)}
@keyframes bxSweepUp{0%{opacity:1;background-position:120% 0}100%{opacity:1;background-position:-20% 0}}
@keyframes bxSweepDown{0%{opacity:1;background-position:-20% 0}100%{opacity:1;background-position:120% 0}}
.bx .n-bsub,.bx .n-bbadges,.bx .n-bstats{transition-delay:0s}
.bx.open .n-bsub,.bx.open .n-bbadges,.bx.open .n-bstats{transition:max-height .7s cubic-bezier(.65,0,.25,1),opacity .45s ease .3s,margin .7s cubic-bezier(.65,0,.25,1)}
@media (prefers-reduced-motion: reduce){.bx *{transition:none!important}.bx .n-banner-n::after{display:none}}
`;
