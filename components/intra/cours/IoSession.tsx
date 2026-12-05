'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { IoShape } from '@/lib/anki';
import { SR_CSS } from './CoursSession';
import { fileUrl, fileUrls } from '@/lib/upload';
import SuiteLink from './SuiteLink';

type Mask = { id: string; ord: number; label: string | null; shapes: IoShape[] };
type Img = { id: string; title: string; path: string; width: number | null; height: number | null; mode: 'all' | 'one'; theme: string | null; slide: number | null; note: string | null; masks: Mask[] };
type Card = { mask: string; image: string; ord: number; box: number; fresh: boolean };
type Start = { mode: string; item: { id: string; title: string }; pdf: string | null; cards: Card[]; images: Img[] };
type Step = Card & { retry: number };
type Log = { label: string; ok: boolean; interval: number | null };

const IVL = [1, 1, 3, 7, 14, 30];
const LABEL: Record<string, string> = { jour: 'Révision du jour', revoir: 'À revoir', tout: 'Toutes les images', partiel: 'Veille de partiel' };
const days = (d: number | null) => (d == null ? 'hors planning' : d <= 0 ? 'dans la séance' : d === 1 ? 'demain' : `dans ${d} j`);

/** Une forme de masque posée sur l'image (coordonnées en fractions). */
export function shapeStyle(s: IoShape): React.CSSProperties {
  return { left: `${s.x * 100}%`, top: `${s.y * 100}%`, width: `${s.w * 100}%`, height: `${s.h * 100}%`, borderRadius: s.e ? '50%' : undefined };
}

/** Salle d'étude « image occlusion » : on dévoile le masque, puis on dit si on avait retrouvé la légende. */
export default function IoSession({ itemId, mode }: { itemId: string; mode: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [s, setS] = useState<Start | null>(null);
  const [err, setErr] = useState('');
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [queue, setQueue] = useState<Step[]>([]);
  const [pos, setPos] = useState(0);
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState<Record<string, boolean>>({});   // premier essai de chaque masque
  const [log, setLog] = useState<Log[]>([]);
  const [xp, setXp] = useState(0);
  const [streak, setStreak] = useState(0);
  const [pop, setPop] = useState<{ k: number; txt: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const started = useRef(false);
  const acts = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    supabase.rpc('io_start', { p_item: itemId, p_mode: mode }).then(async ({ data, error }) => {
      if (error) { setErr(error.message); return; }
      const d = data as Start;
      const paths = Array.from(new Set(d.images.map((i) => i.path)));
      const byPath = await fileUrls(supabase, paths);
      setUrls(Object.fromEntries(d.images.map((i) => [i.id, byPath[i.path] ?? ''])));
      setQueue(d.cards.map((c) => ({ ...c, retry: 0 })));
      setS(d);
    });
  }, [supabase, itemId, mode]);

  const images = useMemo(() => Object.fromEntries((s?.images ?? []).map((i) => [i.id, i])), [s]);
  const total = s?.cards.length ?? 0;
  const cur = queue[pos];
  const img = cur ? images[cur.image] : null;
  const mask = img?.masks.find((m) => m.id === cur?.mask) ?? null;
  const partiel = mode === 'partiel';
  const nextIvl = cur ? (partiel ? null : IVL[Math.min(cur.box + 1, 5)]) : null;

  const reveal = useCallback(() => { if (cur && !open) setOpen(true); }, [cur, open]);
  // les boutons de réponse restent visibles, même sur un petit écran
  useEffect(() => { if (open) requestAnimationFrame(() => acts.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); }, [open]);
  const answer = useCallback(async (ok: boolean) => {
    if (!cur || !open || sending) return;
    setSending(true);
    const { data, error } = await supabase.rpc('io_answer', { p_mask: cur.mask, p_ok: ok, p_partiel: partiel });
    setSending(false);
    if (error) { setErr(error.message); return; }
    const a = data as { xp: number; interval: number | null };
    if (!(cur.mask in first)) setFirst((f) => ({ ...f, [cur.mask]: ok }));
    setLog((l) => [{ label: mask?.label || `Masque ${cur.ord}`, ok, interval: a.interval }, ...l].slice(0, 6));
    setStreak((x) => (ok ? x + 1 : 0));
    if (a.xp > 0) { setXp((x) => x + a.xp); setPop({ k: Date.now(), txt: `+${a.xp}` }); }
    // raté : la carte revient un peu plus loin dans la séance (3 fois au plus)
    const q2 = !ok && cur.retry < 3 ? [...queue.slice(0, pos + 1), ...queue.slice(pos + 1, pos + 4), { ...cur, retry: cur.retry + 1 }, ...queue.slice(pos + 4)] : queue;
    setQueue(q2);
    setOpen(false);
    if (pos + 1 >= q2.length) setDone(true); else setPos((p) => p + 1);
  }, [cur, open, sending, supabase, partiel, first, mask, queue, pos]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (done || !cur || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' || e.key === 'Enter') { if (!open) { e.preventDefault(); reveal(); } }
      else if (open && e.key === '1') { e.preventDefault(); answer(false); }
      else if (open && e.key === '2') { e.preventDefault(); answer(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [done, cur, open, reveal, answer]);

  const back = `/cours/${itemId}`;
  if (err) {
    return (
      <div className="sr"><style>{SR_CSS}</style><style>{CSS}</style>
        <section className="sr-panel sr-msg">
          <p className="sr-warn">{/verrouillé/i.test(err) ? err.replace(/^.*?(Projet verrouillé)/, '$1') + '.' : /brume/i.test(err) ? err.replace(/^.*?(Projet dans la brume)/, '$1') + '.' : /inscris-toi/i.test(err) ? 'Inscris-toi au projet pour jouer : c’est un clic, sur la page du projet.' : /aucune carte/i.test(err) ? 'Rien à revoir dans ce mode pour le moment ✓' : /PGRST|schema cache|could not find/i.test(err) ? 'Les images arrivent : le bocal doit encore lancer la migration 0022_image_occlusion.sql.' : `Oups : ${err}`}</p>
          <div className="sr-endacts"><SuiteLink itemId={itemId} className="sr-go" /><a className="sr-ghost" href={back}>← RETOUR AU PROJET</a></div>
        </section>
      </div>
    );
  }
  if (!s) return <div className="sr"><style>{SR_CSS}</style><section className="sr-panel sr-msg"><p className="sr-dim">Préparation de la séance…</p></section></div>;

  const firstIds = s.cards.map((c) => c.mask);
  const okN = firstIds.filter((id) => first[id]).length;

  const hud = (
    <header className="sr-panel sr-hud">
      <a className="sr-quit" href={back} aria-label="Quitter la séance">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </a>
      <div className="sr-core st-app" aria-hidden="true"><span className="ring" /><span className="ring b" /><span className="orb" /></div>
      <div className="sr-meter">
        <div className="ml"><b>{s.item.title.toUpperCase()} · IMAGE OCCLUSION · {(LABEL[mode] ?? mode).toUpperCase()}</b><span>{Object.keys(first).length} / {total}</span></div>
        <div className="segs" style={{ gridTemplateColumns: `repeat(${Math.min(total, 60)}, minmax(0, 1fr))` }} role="progressbar" aria-valuenow={Object.keys(first).length} aria-valuemin={0} aria-valuemax={total} aria-label={`${Object.keys(first).length} cartes sur ${total}`}>
          {firstIds.slice(0, 60).map((id) => <i key={id} className={id in first ? (first[id] ? 'ok' : 'ko') : cur?.mask === id ? 'now' : ''} />)}
        </div>
      </div>
      <div className="sr-stat fire"><b>×{streak}</b><span>SÉRIE</span></div>
      <div className="sr-stat xp"><b>+{xp}</b><span>XP</span>{pop && <em key={pop.k}>{pop.txt}</em>}</div>
    </header>
  );

  if (done || !cur || !img || !mask) {
    return (
      <div className="sr"><style>{SR_CSS}</style><style>{CSS}</style>
        {hud}
        <section className="sr-panel io-end">
          <span className="k">SÉANCE TERMINÉE</span>
          <h1>{okN} / {total} retrouvée{okN > 1 ? 's' : ''}</h1>
          <p className="sr-dim">Les légendes ratées reviennent à la prochaine révision du jour, les autres selon ta mémoire.{xp ? ` +${xp} XP.` : ''}</p>
          <div className="io-recap">
            {s.images.map((im) => (
              <figure key={im.id}>
                <div className="io-img">
                  {urls[im.id] && <img src={urls[im.id]} alt={im.title} />}
                  {im.masks.filter((m) => m.id in first).flatMap((m) => m.shapes.map((sh, k) => <span key={`${m.id}-${k}`} className={`mask ${first[m.id] ? 'r-ok' : 'r-ko'}`} style={shapeStyle(sh)} title={m.label ?? ''} />))}
                </div>
                <figcaption>{im.title}</figcaption>
              </figure>
            ))}
          </div>
          <div className="sr-endacts"><SuiteLink itemId={itemId} className="sr-go" /><a href={`/cours/${itemId}/io?mode=${mode}`} className="sr-go">ENCORE UNE SÉANCE</a><a href={back} className="sr-ghost">RETOUR AU PROJET</a></div>
        </section>
      </div>
    );
  }

  const others = img.mode === 'all' ? img.masks.filter((m) => m.id !== mask.id) : [];
  return (
    <div className="sr"><style>{SR_CSS}</style><style>{CSS}</style>
      {hud}
      <div className="sr-arena">
        <main className="sr-center">
          <div className="sr-frame io-frame" key={`${cur.mask}-${pos}`}>
            <span className="br tl" /><span className="br tr" /><span className="br bl" /><span className="br bri" />
            <div className="sr-tag">
              <span className="chip io">IMAGE OCCLUSION</span>
              <span className="chip th">{img.title.toUpperCase()}</span>
              <span className="chip th">{img.mode === 'all' ? 'TOUT MASQUÉ, UNE À TROUVER' : 'UN SEUL MASQUE'}</span>
              {cur.retry > 0 && <span className="chip again">À REVOIR</span>}
            </div>
            <div className="io-sheet">
              <p className="io-q">Retrouve la structure masquée en <b className="hl">orange</b>.</p>
              <div className="io-img">
                {urls[img.id] ? <img src={urls[img.id]} alt={img.title} draggable={false} /> : <div className="io-miss">Image introuvable</div>}
                {others.flatMap((m) => m.shapes.map((sh, k) => <span key={`${m.id}-${k}`} className="mask other" style={shapeStyle(sh)} aria-hidden="true" />))}
                {mask.shapes.map((sh, k) => (
                  <button key={k} type="button" className={`mask ${open ? 'open' : 'target'}`} style={shapeStyle(sh)} onClick={reveal} disabled={open} aria-label={open ? `Réponse : ${mask.label ?? 'dévoilée'}` : 'Dévoiler ce masque'}>
                    {!open && k === 0 && <span>?</span>}
                  </button>
                ))}
              </div>
              {open && (
                <div className="io-ans">
                  <span className="k">RÉPONSE</span>
                  <b>{mask.label || 'Regarde la légende dévoilée'}</b>
                  {s.pdf && img.slide ? <button type="button" className="src" onClick={async () => {
                    const { url } = await fileUrl(supabase, s.pdf!);
                    if (url) window.open(`${url}#page=${img.slide}`, '_blank', 'noopener');
                  }}><i>CM</i>Diapo {img.slide}</button> : null}
                </div>
              )}
              {open && img.note && <p className="io-note">{img.note}</p>}
            </div>
          </div>
          <div className="sr-acts io-acts" ref={acts}>
            {!open ? (
              <button type="button" className="sr-go" onClick={reveal}>DÉVOILER <kbd>ESPACE</kbd></button>
            ) : (
              <div className="io-fb">
                <button type="button" className="g again" onClick={() => answer(false)} disabled={sending}><b>À REVOIR</b><span>revient dans la séance · touche 1</span></button>
                <button type="button" className="g easy" onClick={() => answer(true)} disabled={sending}><b>RETROUVÉ ✓</b><span>revient {days(nextIvl)} · touche 2</span></button>
              </div>
            )}
          </div>
        </main>
        <aside className="sr-side">
          <section className="sr-panel sr-box">
            <span className="k">DERNIÈRES LÉGENDES</span>
            {!log.length ? <p className="sr-dim small">Tes réponses s&apos;afficheront ici.</p> : (
              <ul className="sr-log">{log.map((l, i) => <li key={i} className={l.ok ? 'y' : 'n'}><span className="mk">{l.ok ? '✓' : '✕'}</span><span>{l.label}</span><em>{l.ok ? (l.interval == null ? '' : l.interval <= 1 ? 'demain' : `${l.interval} j`) : 'séance'}</em></li>)}</ul>
            )}
          </section>
          <section className="sr-panel sr-box sr-keys"><span className="k">RACCOURCIS</span><span><kbd>Espace</kbd> ou clic sur le masque : dévoiler</span><span><kbd>1</kbd> à revoir · <kbd>2</kbd> retrouvé</span></section>
        </aside>
      </div>
    </div>
  );
}

const CSS = `
.sr .chip.io{background:#EF9F27;color:#0B2540}.sr .chip.again{background:#C0302E;color:#FFFFFF}
.io-frame{width:min(860px,100%)}
.sr .io-frame~.sr-acts,.io-acts{width:min(860px,100%)}
.io-sheet{position:relative;padding:24px 28px 22px;background:linear-gradient(160deg,#1A416A,#0B2540 70%);clip-path:polygon(0 0,calc(100% - 28px) 0,100% 28px,100% 100%,28px 100%,0 calc(100% - 28px));display:flex;flex-direction:column;gap:14px}
.io-q{margin:0;font:600 18px 'Space Grotesk',Inter,sans-serif}.io-q .hl{color:#FFB347}
.io-img{position:relative;width:fit-content;max-width:100%;margin:0 auto;border-radius:8px;overflow:hidden;background:#F6F3EC;box-shadow:0 0 0 1px rgba(133,183,235,.3);user-select:none}
.io-img img{display:block;max-width:100%;max-height:min(46vh,560px);width:auto;height:auto}
.io-recap .io-img img{max-height:none;width:100%}
.io-miss{padding:60px;text-align:center;color:#6F8FB0}
.io-img .mask{position:absolute;box-sizing:border-box;border:none;padding:0;border-radius:4px;display:flex;align-items:center;justify-content:center;transition:background .35s,box-shadow .35s}
.io-img .mask span{font:700 13px 'JetBrains Mono',monospace;color:#3A1E00}
.io-img .mask.other{background:#7C8A9C;box-shadow:inset 0 0 0 1px rgba(255,255,255,.25)}
.io-img .mask.target{background:#FF9A3C;cursor:pointer;box-shadow:0 0 0 3px rgba(255,154,60,.35),0 0 24px rgba(255,154,60,.6);animation:iopulse 1.6s ease-in-out infinite}
.io-img .mask.target:hover{background:#FFB347}.io-img .mask.target:focus-visible{outline:3px solid #FFFFFF}
@keyframes iopulse{50%{box-shadow:0 0 0 6px rgba(255,154,60,.2),0 0 34px rgba(255,154,60,.85)}}
.io-img .mask.open{background:transparent;box-shadow:inset 0 0 0 3px #3FCF8E,0 0 18px rgba(63,207,142,.55);cursor:default}
.io-img .mask.r-ok{box-shadow:inset 0 0 0 3px #3FCF8E}
.io-img .mask.r-ko{box-shadow:inset 0 0 0 3px #F09595;background:rgba(240,149,149,.18)}
.io-ans{display:flex;align-items:center;gap:14px;padding-top:12px;border-top:1px solid #24486E;animation:srenter .4s both}
.io-ans b{font:700 22px 'Space Grotesk',Inter,sans-serif;color:#7FD3A8}
.io-ans .src{margin-left:auto;background:transparent;cursor:pointer;display:inline-flex;align-items:center;gap:8px;min-height:34px;padding:0 12px;border:1px solid #24486E;color:#CFE3F7;font:600 12px Inter,sans-serif;text-decoration:none}
.io-ans .src:hover{border-color:#85B7EB;color:#FFFFFF}
.io-ans .src i{font-style:normal;font:700 9px 'JetBrains Mono',monospace;padding:3px 5px;background:#F09595;color:#0B2540}
.io-note{margin:0;font-size:14px;line-height:1.5;color:#CFE3F7;white-space:pre-line}
.io-acts{width:min(860px,100%)}
.io-fb{display:grid;grid-template-columns:1fr 1fr;gap:12px;width:100%}
.io-fb .g{min-height:70px;border:none;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;clip-path:polygon(12px 0,100% 0,calc(100% - 12px) 100%,0 100%);transition:transform .15s,filter .15s}
.io-fb .g:hover{transform:translateY(-3px);filter:brightness(1.12)}.io-fb .g:focus-visible{outline:3px solid #FFFFFF;outline-offset:2px}
.io-fb .g:disabled{opacity:.5;cursor:default;transform:none}
.io-fb .g b{font:700 14px 'JetBrains Mono',monospace;letter-spacing:.14em}.io-fb .g span{font:600 11px Inter,sans-serif;opacity:.9}
.io-fb .again{background:linear-gradient(180deg,#E24B4A,#A32D2D);color:#FFFFFF}
.io-fb .easy{background:linear-gradient(180deg,#3FCF8E,#1F9E68);color:#04261A}
.io-end{padding:26px 30px!important;display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center}
.io-end h1{margin:0;font:700 40px 'Space Grotesk',Inter,sans-serif;background:linear-gradient(180deg,#FFFFFF,#85B7EB);-webkit-background-clip:text;background-clip:text;color:transparent}
.io-recap{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px;width:100%}
.io-recap figure{margin:0;display:flex;flex-direction:column;gap:6px}
.io-recap figcaption{font-size:12px;color:#9DBDDC}
@media (prefers-reduced-motion:reduce){.io-img .mask{animation:none!important}}
`;
