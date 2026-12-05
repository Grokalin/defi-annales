'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createClient } from '@/lib/supabase/client';
import { SR_CSS } from './CoursSession';
import { fileUrl, fileUrls } from '@/lib/upload';
import PdfPage, { loadPdf } from './PdfPage';
import { cleanHtml, fmtLines, plain, r2Paths, withUrls } from '@/lib/fchtml';
import SuiteLink from './SuiteLink';

type Card = {
  id: string; front: string; back: string; extra: string | null; theme: string | null; slide: number | null; box: number; fresh: boolean;
  front_imgs?: string[]; back_imgs?: string[]; trap?: string | null; source?: string | null;
};
type Start = { mode: string; item: { id: string; title: string }; pdf: string | null; cards: Card[] };
type Step = Card & { retry: number };
type Log = { label: string; ok: boolean; interval: number | null };

const IVL = [1, 1, 3, 7, 14, 30];
const LABEL: Record<string, string> = { jour: 'Révision du jour', revoir: 'À revoir', tout: 'Toutes les cartes', partiel: 'Veille de partiel' };
/** Numéro de diapo : champ dédié, sinon « diapo 12 » écrit dans la source ou le complément. */
const slideOf = (c: Card) => {
  if (c.slide) return c.slide;
  const m = `${c.source ?? ''} ${plain(c.extra ?? '')}`.match(/\bdiapos?\s*(?:n[°o]\s*)?(\d{1,4})\b/i);
  return m ? Number(m[1]) : null;
};
const days = (d: number | null) => (d == null ? 'hors planning' : d <= 0 ? 'dans la séance' : d === 1 ? 'demain' : `dans ${d} j`);

/** Salle d'étude « flashcards » : on lit la question, on répond de tête, on retourne la carte, puis « Bon » ou « Encore ». */
export default function FcSession({ itemId, mode }: { itemId: string; mode: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [s, setS] = useState<Start | null>(null);
  const [err, setErr] = useState('');
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [queue, setQueue] = useState<Step[]>([]);
  const [pos, setPos] = useState(0);
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState<Record<string, boolean>>({});   // premier essai de chaque carte
  const [log, setLog] = useState<Log[]>([]);
  const [xp, setXp] = useState(0);
  const [streak, setStreak] = useState(0);
  const [pop, setPop] = useState<{ k: number; txt: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [big, setBig] = useState<number | null>(null);   // diapo affichée en grand
  const started = useRef(false);
  const acts = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    supabase.rpc('fc_start', { p_item: itemId, p_mode: mode }).then(async ({ data, error }) => {
      if (error) { setErr(error.message); return; }
      const d = data as Start;
      const paths = [...new Set([...r2Paths(...d.cards.flatMap((c) => [c.front, c.back, c.extra, c.trap])), ...d.cards.flatMap((c) => [...(c.front_imgs ?? []), ...(c.back_imgs ?? [])])])];
      if (paths.length) setUrls(await fileUrls(supabase, paths));
      setQueue(d.cards.map((c) => ({ ...c, retry: 0 })));
      setS(d);
      // le cours est ouvert dès le début : la diapo s'affiche sans attendre quand on retourne la carte
      if (d.pdf && d.cards.some(slideOf)) {
        const { url } = await fileUrl(supabase, d.pdf);
        if (url) { setPdfUrl(url); loadPdf(url).catch(() => {}); }
      }
    });
  }, [supabase, itemId, mode]);

  const html = useCallback((h: string | null | undefined, lines = false) => ({ __html: withUrls(lines ? fmtLines(cleanHtml(h ?? '')) : cleanHtml(h ?? ''), urls) }), [urls]);
  const imgs = (l: string[] | undefined, cls: string) => (l?.length ? (
    <div className={`fc-imgs ${cls}`}>{l.map((p) => (urls[p] ? <button key={p} type="button" onClick={() => setZoom(urls[p])} aria-label="Agrandir l'image"><img src={urls[p]} alt="" /></button> : null))}</div>
  ) : null);
  const total = s?.cards.length ?? 0;
  const cur = queue[pos];
  const partiel = mode === 'partiel';
  const nextIvl = cur ? (partiel ? null : IVL[Math.min(cur.box + 1, 5)]) : null;
  const slide = cur ? slideOf(cur) : null;

  const reveal = useCallback(() => { if (cur && !open) setOpen(true); }, [cur, open]);
  // les boutons de réponse restent visibles, même sur un petit écran
  useEffect(() => { if (open) requestAnimationFrame(() => acts.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); }, [open]);
  const answer = useCallback(async (ok: boolean) => {
    if (!cur || !open || sending) return;
    setSending(true);
    const { data, error } = await supabase.rpc('fc_answer', { p_note: cur.id, p_ok: ok, p_partiel: partiel });
    setSending(false);
    if (error) { setErr(error.message); return; }
    const a = data as { xp: number; interval: number | null };
    if (!(cur.id in first)) setFirst((f) => ({ ...f, [cur.id]: ok }));
    setLog((l) => [{ label: plain(cur.front).slice(0, 70) || 'Carte', ok, interval: a.interval }, ...l].slice(0, 6));
    setStreak((x) => (ok ? x + 1 : 0));
    if (a.xp > 0) { setXp((x) => x + a.xp); setPop({ k: Date.now(), txt: `+${a.xp}` }); }
    // « encore » : la carte revient un peu plus loin dans la séance (3 fois au plus)
    const q2 = !ok && cur.retry < 3 ? [...queue.slice(0, pos + 1), ...queue.slice(pos + 1, pos + 4), { ...cur, retry: cur.retry + 1 }, ...queue.slice(pos + 4)] : queue;
    setQueue(q2);
    setOpen(false);
    if (pos + 1 >= q2.length) setDone(true); else setPos((p) => p + 1);
  }, [cur, open, sending, supabase, partiel, first, queue, pos]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (zoom || big) { if (e.key === 'Escape' || e.key === ' ') { e.preventDefault(); setZoom(null); setBig(null); } return; }
      if (done || !cur || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' || e.key === 'Enter') { if (!open) { e.preventDefault(); reveal(); } }
      else if (open && e.key === '1') { e.preventDefault(); answer(false); }
      else if (open && e.key === '2') { e.preventDefault(); answer(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [done, cur, open, reveal, answer, zoom, big]);

  const back = `/cours/${itemId}`;
  if (err) {
    return (
      <div className="sr"><style>{SR_CSS}</style><style>{CSS}</style>
        <section className="sr-panel sr-msg">
          <p className="sr-warn">{/verrouillé/i.test(err) ? err.replace(/^.*?(Projet verrouillé)/, '$1') + '.' : /brume/i.test(err) ? err.replace(/^.*?(Projet dans la brume)/, '$1') + '.' : /inscris-toi/i.test(err) ? 'Inscris-toi au projet pour jouer : c’est un clic, sur la page du projet.' : /aucune carte/i.test(err) ? 'Rien à revoir dans ce mode pour le moment ✓' : /PGRST|schema cache|could not find/i.test(err) ? 'Les flashcards arrivent : le bocal doit encore lancer la migration 0037_flashcards.sql.' : `Oups : ${err}`}</p>
          <div className="sr-endacts"><SuiteLink itemId={itemId} className="sr-go" /><a className="sr-ghost" href={back}>← RETOUR AU PROJET</a></div>
        </section>
      </div>
    );
  }
  if (!s) return <div className="sr"><style>{SR_CSS}</style><section className="sr-panel sr-msg"><p className="sr-dim">Préparation de la séance…</p></section></div>;

  const firstIds = s.cards.map((c) => c.id);
  const okN = firstIds.filter((id) => first[id]).length;
  const missed = s.cards.filter((c) => first[c.id] === false);

  const hud = (
    <header className="sr-panel sr-hud">
      <a className="sr-quit" href={back} aria-label="Quitter la séance">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </a>
      <div className="sr-core st-app" aria-hidden="true"><span className="ring" /><span className="ring b" /><span className="orb" /></div>
      <div className="sr-meter">
        <div className="ml"><b>{s.item.title.toUpperCase()} · FLASHCARDS · {(LABEL[mode] ?? mode).toUpperCase()}</b><span>{Object.keys(first).length} / {total}</span></div>
        <div className="segs" style={{ gridTemplateColumns: `repeat(${Math.min(total, 60)}, minmax(0, 1fr))` }} role="progressbar" aria-valuenow={Object.keys(first).length} aria-valuemin={0} aria-valuemax={total} aria-label={`${Object.keys(first).length} cartes sur ${total}`}>
          {firstIds.slice(0, 60).map((id) => <i key={id} className={id in first ? (first[id] ? 'ok' : 'ko') : cur?.id === id ? 'now' : ''} />)}
        </div>
      </div>
      <div className="sr-stat fire"><b>×{streak}</b><span>SÉRIE</span></div>
      <div className="sr-stat xp"><b>+{xp}</b><span>XP</span>{pop && <em key={pop.k}>{pop.txt}</em>}</div>
    </header>
  );

  if (done || !cur) {
    return (
      <div className="sr"><style>{SR_CSS}</style><style>{CSS}</style>
        {hud}
        <section className="sr-panel fc-end">
          <span className="k">SÉANCE TERMINÉE</span>
          <h1>{okN} / {total} bonne{okN > 1 ? 's' : ''} du premier coup</h1>
          <p className="sr-dim">Les cartes « encore » reviennent à la prochaine révision du jour, les autres selon ta mémoire.{xp ? ` +${xp} XP.` : ''}</p>
          {missed.length > 0 && (
            <div className="fc-missed">
              <span className="k">À RETRAVAILLER</span>
              <ul>{missed.map((c) => <li key={c.id}><b>{plain(c.front)}</b><span>{plain(c.back)}</span></li>)}</ul>
            </div>
          )}
          <div className="sr-endacts"><SuiteLink itemId={itemId} className="sr-go" /><a href={`/cours/${itemId}/flash?mode=${mode}`} className="sr-go">ENCORE UNE SÉANCE</a><a href={back} className="sr-ghost">RETOUR AU PROJET</a></div>
        </section>
      </div>
    );
  }

  return (
    <div className="sr"><style>{SR_CSS}</style><style>{CSS}</style>
      {hud}
      <div className={`sr-arena ${pdfUrl && slide ? 'fc-wide' : ''}`}>
        <main className="sr-center">
          <div className="sr-frame fc-frame" key={`${cur.id}-${pos}`}>
            <span className="br tl" /><span className="br tr" /><span className="br bl" /><span className="br bri" />
            <div className="sr-tag">
              <span className="chip fc">FLASHCARD</span>
              {cur.theme && <span className="chip th">{cur.theme.toUpperCase()}</span>}
              {cur.fresh && !cur.retry && <span className="chip th">NOUVELLE</span>}
              {cur.retry > 0 && <span className="chip again">ENCORE</span>}
            </div>
            <div className={`fc-sheet ${open ? 'open' : ''}`}>
              <span className="fc-k">QUESTION</span>
              <div className="fc-front" dangerouslySetInnerHTML={html(cur.front)} />
              {imgs(cur.front_imgs, 'q')}
              {!open ? (
                <button type="button" className="fc-hint" onClick={reveal}>Réponds de tête, puis retourne la carte</button>
              ) : (
                <div className="fc-ans">
                  <span className="fc-k ok">RÉPONSE</span>
                  <div className="fc-back" dangerouslySetInnerHTML={html(cur.back, true)} />
                  {imgs(cur.back_imgs, 'a')}
                  {cur.trap && <div className="fc-trap"><span className="lab">⚠ PIÈGE</span><div dangerouslySetInnerHTML={html(cur.trap, true)} /></div>}
                  {cur.extra && <div className="fc-extra" dangerouslySetInnerHTML={html(cur.extra, true)} />}
                  {(cur.source || (pdfUrl && slide)) && (
                    <div className="fc-foot">
                      {cur.source && <span className="srcl">{cur.source}</span>}
                      {pdfUrl && slide ? <button type="button" className="src" onClick={() => setBig(slide)}><i>CM</i>Voir la diapo {slide}</button> : null}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="sr-acts fc-acts" ref={acts}>
            {!open ? (
              <button type="button" className="sr-go" onClick={reveal}>AFFICHER LA RÉPONSE <kbd>ESPACE</kbd></button>
            ) : (
              <div className="fc-fb">
                <button type="button" className="g again" onClick={() => answer(false)} disabled={sending}><b>ENCORE ✕</b><span>revient dans la séance · touche 1</span></button>
                <button type="button" className="g easy" onClick={() => answer(true)} disabled={sending}><b>BON ✓</b><span>revient {days(nextIvl)} · touche 2</span></button>
              </div>
            )}
          </div>
        </main>
        {zoom && createPortal(<button type="button" className="fc-zoom" onClick={() => setZoom(null)} aria-label="Fermer l'image"><style>{CSS}</style><img src={zoom} alt="" /></button>, document.body)}
        {big && pdfUrl && createPortal(
          <div className="fc-zoom fc-bigslide" role="dialog" aria-label={`Diapo ${big} du cours`} onClick={() => setBig(null)}>
            <style>{CSS}</style><style>{SR_CSS}</style>
            <div className="in" onClick={(e) => e.stopPropagation()}>
              <div className="hd"><span className="k">COURS · DIAPO {big}</span>
                <a href={`${pdfUrl}#page=${big}`} target="_blank" rel="noreferrer">Ouvrir le PDF entier ↗</a>
                <button type="button" onClick={() => setBig(null)} aria-label="Fermer">✕</button></div>
              <PdfPage url={pdfUrl} page={big} width={1500} />
            </div>
          </div>, document.body,
        )}
        <aside className="sr-side">
          {pdfUrl && slide ? (
            // rendue dès l'affichage de la question (cachée), montrée quand on retourne la carte
            <section className={`sr-panel sr-box fc-slide ${open ? '' : 'wait'}`} aria-hidden={!open}>
              <span className="k">DANS LE COURS · DIAPO {slide}</span>
              <button type="button" className="sl" onClick={() => setBig(slide)} aria-label={`Agrandir la diapo ${slide}`} tabIndex={open ? 0 : -1}>
                <PdfPage url={pdfUrl} page={slide} width={900} />
                <span className="zm">Agrandir</span>
              </button>
              {cur.source && <span className="srcl">{cur.source}</span>}
              <a className="op" href={`${pdfUrl}#page=${slide}`} target="_blank" rel="noreferrer" tabIndex={open ? 0 : -1}>Ouvrir le PDF à cette page ↗</a>
            </section>
          ) : null}
          <section className="sr-panel sr-box">
            <span className="k">DERNIÈRES CARTES</span>
            {!log.length ? <p className="sr-dim small">Tes réponses s&apos;afficheront ici.</p> : (
              <ul className="sr-log">{log.map((l, i) => <li key={i} className={l.ok ? 'y' : 'n'}><span className="mk">{l.ok ? '✓' : '✕'}</span><span>{l.label}</span><em>{l.ok ? (l.interval == null ? '' : l.interval <= 1 ? 'demain' : `${l.interval} j`) : 'séance'}</em></li>)}</ul>
            )}
          </section>
          <section className="sr-panel sr-box sr-keys"><span className="k">RACCOURCIS</span><span><kbd>Espace</kbd> : afficher la réponse</span><span><kbd>1</kbd> encore · <kbd>2</kbd> bon</span></section>
        </aside>
      </div>
    </div>
  );
}

const CSS = `
.sr .chip.fc{background:#378ADD;color:#FFFFFF}.sr .chip.again{background:#C0302E;color:#FFFFFF}
.fc-frame{width:min(820px,100%)}
.fc-acts{width:min(820px,100%)}
.fc-sheet{position:relative;min-height:260px;padding:28px 32px 26px;background:linear-gradient(160deg,#1A416A,#0B2540 70%);clip-path:polygon(0 0,calc(100% - 28px) 0,100% 28px,100% 100%,28px 100%,0 calc(100% - 28px));display:flex;flex-direction:column;gap:14px}
.fc-k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#85B7EB}.fc-k.ok{color:#7FD3A8}
.fc-front{font:600 22px/1.45 'Space Grotesk',Inter,sans-serif;color:#FFFFFF;overflow-wrap:anywhere}
.fc-back{font:500 18px/1.55 Inter,sans-serif;color:#EAF3FC;overflow-wrap:anywhere}
.fc-front img,.fc-back img,.fc-extra img{max-width:100%;max-height:min(40vh,420px);border-radius:8px;background:#F6F3EC;display:block;margin:8px auto}
.fc-front ul,.fc-back ul,.fc-front ol,.fc-back ol{margin:6px 0;padding-left:24px;text-align:left}
.fc-front table,.fc-back table{border-collapse:collapse;margin:6px 0}.fc-front td,.fc-back td,.fc-front th,.fc-back th{border:1px solid #24486E;padding:5px 9px}
.fc-front .cz{color:#FFB347;font-weight:700}.fc-back .cz{color:#7FD3A8;font-weight:700;background:rgba(63,207,142,.14);padding:0 4px;border-radius:4px}
.fc-hint{all:unset;cursor:pointer;margin-top:auto;align-self:center;padding:14px 22px;border:1px dashed #3B6A9A;border-radius:10px;color:#9DBDDC;font:500 14px Inter,sans-serif;transition:border-color .2s,color .2s}
.fc-hint:hover{border-color:#85B7EB;color:#FFFFFF}.fc-hint:focus-visible{outline:2px solid #FFFFFF}
.fc-ans{display:flex;flex-direction:column;gap:10px;padding-top:16px;border-top:1px solid #24486E;animation:srenter .4s both}
.fc-extra{font-size:14px;line-height:1.55;color:#CFE3F7;padding:10px 14px;border-left:3px solid #378ADD;background:rgba(6,24,43,.45)}
.fc-extra p{margin:0 0 6px}
.fc-imgs{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}
.fc-imgs button{all:unset;cursor:zoom-in;border-radius:8px;overflow:hidden;background:#F6F3EC;box-shadow:0 0 0 1px rgba(133,183,235,.3);transition:box-shadow .2s}
.fc-imgs button:hover,.fc-imgs button:focus-visible{box-shadow:0 0 0 2px #85B7EB}
.fc-imgs img{display:block;max-width:100%;max-height:min(42vh,460px);object-fit:contain}
.fc-imgs.q img{max-height:min(46vh,520px)}
.fc-imgs:has(button:nth-child(2)) img{max-height:min(30vh,320px)}
.fc-trap{padding:10px 14px;border-left:3px solid #EF9F27;background:rgba(239,159,39,.1);font-size:15px;line-height:1.55;color:#F7E3C2}
.fc-trap .lab{display:block;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#F5C77E;margin-bottom:4px}
.fc-trap b{color:#FFD08A}
.fc-back .fh,.fc-trap .fh,.fc-extra .fh{font-weight:700;color:#85B7EB;margin:12px 0 2px;font-size:.95em}.fc-back>.fh:first-child{margin-top:0}
.fc-back b,.fc-back strong{color:#FFFFFF}
.fc-trap ul,.fc-extra ul,.fc-trap ol,.fc-extra ol{margin:4px 0;padding-left:22px}
.sr-arena.fc-wide{grid-template-columns:minmax(0,1fr) minmax(300px,430px)}
.fc-slide{gap:10px!important;animation:srenter .35s both}
.fc-slide.wait{display:none}
.fc-slide .sl{all:unset;position:relative;cursor:zoom-in;display:block}
.fc-slide .sl:focus-visible{outline:2px solid #FFFFFF;outline-offset:3px}
.fc-slide .pp{min-height:150px;box-shadow:0 0 0 1px rgba(133,183,235,.5),0 0 28px rgba(55,138,221,.35)}
.fc-slide .zm{position:absolute;left:8px;bottom:8px;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;padding:4px 8px;background:rgba(11,37,64,.85);color:#FFFFFF;opacity:0;transition:opacity .2s}
.fc-slide .sl:hover .zm,.fc-slide .sl:focus-visible .zm{opacity:1}
.fc-slide .srcl{font:500 11.5px 'JetBrains Mono',monospace;color:#7F9DBD;line-height:1.5}
.fc-slide .op{font:600 12.5px Inter,sans-serif;color:#85B7EB;text-decoration:none}.fc-slide .op:hover{color:#FFFFFF;text-decoration:underline}
.fc-bigslide{cursor:default}
.fc-bigslide .in{width:min(1200px,100%,calc((100vh - 110px) * 16 / 9));max-height:100%;overflow:auto;display:flex;flex-direction:column;gap:12px;cursor:default}
.fc-bigslide .hd{display:flex;align-items:center;gap:14px}.fc-bigslide .hd .k{font:700 11px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#85B7EB}
.fc-bigslide .hd a{margin-left:auto;font:600 13px Inter,sans-serif;color:#85B7EB}
.fc-bigslide .hd button{all:unset;cursor:pointer;width:34px;height:34px;display:flex;align-items:center;justify-content:center;border:1px solid #24486E;color:#CFE3F7}
.fc-bigslide .hd button:hover{border-color:#85B7EB;color:#FFFFFF}
.fc-foot{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding-top:4px}
.fc-foot .srcl{font:500 12px 'JetBrains Mono',monospace;letter-spacing:.03em;color:#7F9DBD}
.fc-zoom{all:unset;position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:rgba(3,12,24,.88);cursor:zoom-out;padding:24px;box-sizing:border-box;animation:srenter .25s both}
.fc-zoom img{max-width:100%;max-height:100%;object-fit:contain;border-radius:10px;background:#F6F3EC;box-shadow:0 20px 60px rgba(0,0,0,.6)}
.fc-ans .src{background:transparent;cursor:pointer;display:inline-flex;align-items:center;gap:8px;min-height:34px;padding:0 12px;border:1px solid #24486E;color:#CFE3F7;font:600 12px Inter,sans-serif}
.fc-ans .src:hover{border-color:#85B7EB;color:#FFFFFF}
.fc-ans .src i{font-style:normal;font:700 9px 'JetBrains Mono',monospace;padding:3px 5px;background:#F09595;color:#0B2540}
.fc-fb{display:grid;grid-template-columns:1fr 1fr;gap:12px;width:100%}
.fc-fb .g{min-height:70px;border:none;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;clip-path:polygon(12px 0,100% 0,calc(100% - 12px) 100%,0 100%);transition:transform .15s,filter .15s}
.fc-fb .g:hover{transform:translateY(-3px);filter:brightness(1.12)}.fc-fb .g:focus-visible{outline:3px solid #FFFFFF;outline-offset:2px}
.fc-fb .g:disabled{opacity:.5;cursor:default;transform:none}
.fc-fb .g b{font:700 14px 'JetBrains Mono',monospace;letter-spacing:.14em}.fc-fb .g span{font:600 11px Inter,sans-serif;opacity:.9}
.fc-fb .again{background:linear-gradient(180deg,#E24B4A,#A32D2D);color:#FFFFFF}
.fc-fb .easy{background:linear-gradient(180deg,#3FCF8E,#1F9E68);color:#04261A}
.fc-end{padding:26px 30px!important;display:flex;flex-direction:column;align-items:center;gap:14px;text-align:center}
.fc-end h1{margin:0;font:700 36px 'Space Grotesk',Inter,sans-serif;background:linear-gradient(180deg,#FFFFFF,#85B7EB);-webkit-background-clip:text;background-clip:text;color:transparent}
.fc-missed{width:100%;max-width:760px;text-align:left;display:flex;flex-direction:column;gap:8px}
.fc-missed ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.fc-missed li{display:grid;grid-template-columns:1fr 1fr;gap:14px;padding:10px 14px;background:#10304F;box-shadow:inset 3px 0 0 #E24B4A;font-size:13.5px;line-height:1.45}
.fc-missed li span{color:#9DBDDC}
@media (max-width:700px){.fc-sheet{padding:22px 20px}.fc-front{font-size:19px}.fc-missed li{grid-template-columns:1fr}}
`;
