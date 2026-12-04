'use client';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Starfield from './Starfield';
import type { ItemProgress } from './Constellation';
import { CYCLE, PEER_COLORS, hash, rd, layoutUniverse, pathTo, type UNode, type UniInfo, type UniUE, type Universe as U } from '@/lib/universe';

/* Holy graph unique : un anneau par semestre. On voit net ce qu'on a traversé et son anneau ;
   le semestre suivant est dans la brume (silhouettes, longue-vue) ; au loin, les phares, la thèse
   et les autres étudiants qui orbitent sur leur semestre. Battre le boss lève le brouillard. */

export type UniverseData = {
  ues: UniUE[];
  info: UniInfo;
  progress: Record<string, ItemProgress>;
  counts: Record<string, number>;
  locked: string[] | null;
  isAdmin: boolean;
  lift?: number | null;
};

type St = 'none' | 'app' | 'cor' | 'ref';
const FROM_STATE: Record<string, St> = { none: 'none', app: 'app', bri: 'cor', gold: 'ref' };
const ST_LABEL: Record<St, string> = { none: 'Éteint', app: 'Lueur', cor: 'Éclat', ref: 'Nova' };
type View = { s: number; tx: number; ty: number };
type Panel = { kind: 'gate' } | { kind: 'lv'; k: number } | null;

const NAMES_AT = 0.56;     // en dessous, les noms dans les astres deviennent illisibles : on les cache
const MAX_S = 2.2;
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export default function Universe({ data }: { data: UniverseData }) {
  const { info, progress, isAdmin } = data;
  const U = useMemo(() => layoutUniverse(data.ues), [data.ues]);
  const [reveal, setReveal] = useState(false);
  const front = reveal ? 13 : info.front;
  const ringOf = (k: number) => U.rings[k - 1];
  // la brume : le premier semestre à contenu après le sien
  const fogK = useMemo(() => U.rings.find((r) => r.k > front && !r.empty)?.k ?? null, [U, front]);
  const lockedSet = useMemo(() => new Set(data.locked ?? []), [data.locked]);

  const stOf = useCallback((id: string): St => FROM_STATE[progress[id]?.state ?? 'none'] ?? 'none', [progress]);
  const isLocked = useCallback((n: UNode) => (data.locked ? lockedSet.has(n.id) : !!n.parent && stOf(n.parent) !== 'ref') || n.k > front, [data.locked, lockedSet, stOf, front]);

  /* ---------- caméra ---------- */
  const viewRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ W: 1200, H: 760 });
  const [view, setView] = useState<View>({ s: 0.5, tx: 600, ty: 380 });
  const [anim, setAnim] = useState(false);
  const animT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const placed = useRef(false);
  const minS = Math.min(size.W, size.H) / (2 * (U.R + 260));

  const go = useCallback((v: View, smooth = true) => {
    setAnim(smooth);
    if (animT.current) clearTimeout(animT.current);
    if (smooth) animT.current = setTimeout(() => setAnim(false), 950);
    setView(v);
  }, []);
  const centerOn = useCallback((x: number, y: number, s: number, smooth = true) => {
    const ss = clamp(s, minS, MAX_S);
    go({ s: ss, tx: size.W / 2 - x * ss, ty: size.H / 2 - y * ss }, smooth);
  }, [go, size, minS]);
  /** cadre un anneau entier ; s'il est trop grand pour lire les noms, on montre le haut de l'anneau */
  const frameRing = useCallback((k: number, smooth = true) => {
    const r = U.rings[Math.min(12, Math.max(1, k)) - 1];
    const s = Math.min(size.W, size.H) / (2 * (r.r1 + 70));
    if (s >= 0.75 || r.empty) centerOn(0, 0, Math.min(s, 1.05), smooth);
    else centerOn(0, -r.r1 + (size.H * 0.22) / 0.85, 0.85, smooth);   // le haut de l'anneau, sa porte et la brume au-dessus
  }, [U, size, centerOn]);
  const frameAll = useCallback(() => centerOn(0, 0, minS * 1.08), [centerOn, minS]);

  useLayoutEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ W: el.clientWidth, H: el.clientHeight }));
    ro.observe(el);
    setSize({ W: el.clientWidth, H: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  /* ---------- lever du brouillard ---------- */
  const [lift, setLift] = useState<number | null>(null);
  const [liftOn, setLiftOn] = useState(false);
  useEffect(() => {
    const key = `uv-front:${info.me ?? ''}`;
    let seen: number | null = null;
    try { const v = localStorage.getItem(key); seen = v ? Number(v) : null; localStorage.setItem(key, String(info.front)); } catch { /* stockage indisponible */ }
    const want = data.lift && data.lift === info.front ? data.lift : seen && seen < info.front && info.front <= 12 ? info.front : null;
    if (want) setLift(want);
    if (data.lift) { try { const u = new URL(window.location.href); u.searchParams.delete('leve'); window.history.replaceState(null, '', u.toString()); } catch { /* rien */ } }
  }, [data.lift, info.front, info.me]);
  useEffect(() => {
    if (!lift) return;
    const a = setTimeout(() => setLiftOn(true), 350);
    const b = setTimeout(() => { setLift(null); setLiftOn(false); }, 9000);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [lift]);

  // premier cadrage : son anneau (ou celui qui vient de s'ouvrir)
  useEffect(() => {
    if (placed.current || size.W < 50) return;
    placed.current = true;
    frameRing(Math.min(12, lift ?? info.front), false);
  }, [size, frameRing, info.front, lift]);

  /* ---------- apparition ---------- */
  const [intro, setIntro] = useState<'pre' | 'on' | 'off'>('pre');
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const r = requestAnimationFrame(() => requestAnimationFrame(() => { setIntro('on'); t = setTimeout(() => setIntro('off'), 3600); }));
    return () => { cancelAnimationFrame(r); if (t) clearTimeout(t); };
  }, []);

  /* ---------- souris : glisser, molette, clavier ---------- */
  const drag = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean; id: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, a, input, aside, nav, .uv-ui')) return;
    drag.current = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) { d.moved = true; setDragging(true); try { (e.currentTarget as HTMLElement).setPointerCapture(d.id); } catch { /* rien */ } }
    setAnim(false);
    setView((v) => ({ ...v, tx: d.tx + dx, ty: d.ty + dy }));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) setTimeout(() => setDragging(false), 0);
  };
  const zoomAt = useCallback((f: number, px: number, py: number, smooth = false) => {
    setView((v) => {
      const s = clamp(v.s * f, minS, MAX_S);
      const k = s / v.s;
      return { s, tx: px - (px - v.tx) * k, ty: py - (py - v.ty) * k };
    });
    setAnim(smooth);
    if (smooth) { if (animT.current) clearTimeout(animT.current); animT.current = setTimeout(() => setAnim(false), 950); }
  }, [minS]);
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('aside, nav, .uv-ui')) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const z = r.width / el.clientWidth || 1;   // l'interface peut être agrandie (zoom CSS)
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-dy * 0.0016), (e.clientX - r.left) / z, (e.clientY - r.top) / z);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  /* ---------- sélection, panneaux ---------- */
  const [hover, setHover] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [warp, setWarp] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select');
      if (e.key === 'Escape') { setSel(null); setPanel(null); setQ(''); return; }
      if (typing) return;
      if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === '+' || e.key === '=') zoomAt(1.25, size.W / 2, size.H / 2, true);
      else if (e.key === '-') zoomAt(0.8, size.W / 2, size.H / 2, true);
      else if (e.key === '0') frameAll();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomAt, size, frameAll]);

  const pick = useCallback((n: UNode) => {
    setPanel(null);
    setSel(n.id);
    setWarp((w) => w + 1);
    setView((v) => {
      const s = Math.max(v.s, 0.9);
      // l'astre se place un peu à gauche : la fiche s'ouvre à droite
      return { s, tx: size.W * 0.42 - n.x * s, ty: size.H / 2 - n.y * s };
    });
    setAnim(true);
    if (animT.current) clearTimeout(animT.current);
    animT.current = setTimeout(() => setAnim(false), 950);
  }, [size]);

  /* ---------- recherche ---------- */
  const [q, setQ] = useState('');
  const found = useMemo(() => {
    const t = norm(q.trim());
    if (t.length < 2) return [];
    return U.nodes.filter((n) => n.k <= front && (norm(n.title).includes(t) || norm(n.name).includes(t))).slice(0, 8);
  }, [q, U, front]);

  /* ---------- étoile filante : un étudiant vient de vaincre un boss ---------- */
  const [news, setNews] = useState<UniInfo['recent'][number] | null>(null);
  useEffect(() => {
    if (!info.recent?.length) return;
    const a = setTimeout(() => setNews(info.recent[0]), 2600);
    const b = setTimeout(() => setNews(null), 11000);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [info.recent]);

  /* ---------- chiffres ---------- */
  const frontRing = front <= 12 ? ringOf(front) : null;
  const frontNodes = useMemo(() => U.nodes.filter((n) => n.k === front), [U, front]);
  const goldFront = frontNodes.filter((n) => stOf(n.id) === 'ref').length;
  const ahead = Object.entries(info.counts ?? {}).reduce((a, [k, n]) => (Number(k) > info.front ? a + n : a), 0);
  const setting = (k: number) => info.settings?.find((s) => s.semester === k);
  const bossName = (k: number) => setting(k)?.name || `Gardien du S${k}`;
  const focus = sel ?? hover;
  const lit = useMemo(() => (focus ? pathTo(U, focus) : new Set<string>()), [U, focus]);
  const cur = sel ? U.byId[sel] : null;
  const showNames = view.s >= NAMES_AT;
  const sw = Math.max(1, 0.85 / view.s);
  const swq = Math.round(sw * 4) / 4;

  /* ---------- couches du monde (mémorisées : la caméra bouge sans tout redessiner) ---------- */
  const svg = useMemo(() => <WorldSvg U={U} front={front} fogK={fogK} lift={lift} sw={swq} lit={lit} isLocked={isLocked} stOf={stOf} />, [U, front, fogK, lift, swq, lit, isLocked, stOf]);
  const orbs = useMemo(() => (
    <Orbs U={U} front={front} lift={lift} hover={focus} sel={sel} progress={progress} counts={data.counts} isLocked={isLocked} stOf={stOf}
      onHover={setHover} onPick={(n) => { if (!dragging) pick(n); }} />
  ), [U, front, lift, focus, sel, progress, data.counts, isLocked, stOf, dragging, pick]);
  const fog = useMemo(() => <FogLayer U={U} front={front} fogK={fogK} lift={lift} onOpen={(k) => { setSel(null); setPanel({ kind: 'lv', k }); }} />, [U, front, fogK, lift]);
  const peers = useMemo(() => <Peers U={U} info={info} />, [U, info]);

  const gate = frontRing && !frontRing.empty ? { x: 0, y: -frontRing.r1 } : null;
  const finalPos = { x: rd(Math.cos((32 * Math.PI) / 180) * (U.R + 150)), y: rd(Math.sin((32 * Math.PI) / 180) * (U.R + 150)) };
  const lastRing = lift ? ringOf(Math.max(1, prevContent(U, lift))) : null;
  const news2 = news ? peerScreen(U, info, news, view) : null;

  const lvK = panel?.kind === 'lv' ? panel.k : null;

  return (
    <div className="uv-wrap">
      <style>{CSS}</style>
      <header className="uv-head">
        <div>
          <span className="uv-k">HOLY GRAPH · TON UNIVERS</span>
          <h1>{info.front > 12 ? 'Tu as traversé tout l’univers' : 'Ton univers s’étend à mesure que tu avances'}</h1>
        </div>
        <div className="uv-stats">
          <span><b>{Math.max(0, Math.min(12, info.front - 1))}</b> semestre{info.front - 1 > 1 ? 's' : ''} traversé{info.front - 1 > 1 ? 's' : ''}</span>
          {info.front <= 12 && <span><b>{goldFront}/{frontNodes.length}</b> projets du S{info.front} en Nova</span>}
          <span><b>{ahead}</b> étudiant{ahead > 1 ? 's' : ''} plus loin que toi</span>
        </div>
      </header>

      <div ref={viewRef} className={`uv-view ${intro === 'pre' ? 'pre' : intro === 'on' ? 'intro' : ''} ${showNames ? '' : 'far'} ${focus ? 'has-focus' : ''} ${dragging ? 'dragging' : ''} ${liftOn ? 'lifting' : ''}`}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onClick={(e) => { if (!dragging && !(e.target as HTMLElement).closest('button, a, aside, nav, input, .uv-ui')) { setSel(null); setPanel(null); } }}>
        <div className="uv-nebula" aria-hidden="true" />
        <Starfield speed={0.3} count={650} boost={warp} />

        <div className={`uv-world ${anim ? 'anim' : ''}`} style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.s})`, ['--inv' as string]: 1 / view.s, ['--sw' as string]: sw }}>
          {svg}
          {fog}
          <div className="uv-core" aria-hidden="true">
            <b>{info.front > 12 ? '✦' : `S${info.front}`}</b><span>{info.front > 12 ? 'univers traversé' : 'ton anneau'}</span>
          </div>
          {orbs}
          {lift && lastRing && <span className="uv-wave" style={{ width: 2 * lastRing.r1, height: 2 * lastRing.r1, marginLeft: -lastRing.r1, marginTop: -lastRing.r1 }} aria-hidden="true" />}
          {ringLabels(U, front, view.s).map((r) => (
            <span key={r.k} className="uv-pin" style={{ left: -r.r1, top: 0 }} aria-hidden="true">
              <span className={`uv-rlab ${r.k < front ? 'done' : r.k === front ? 'cur' : r.k === fogK ? 'fog' : 'far'}`}>S{r.k}</span>
            </span>
          ))}
          {showNames && U.rings.filter((r) => r.k <= front && !r.empty).flatMap((r) => r.sectors.map((sct) => {
            const a = (sct.a0 + sct.a1) / 2;
            const rr = r.r1 + 16;
            return (
              <span key={sct.id} className="uv-pin" style={{ left: rd(Math.cos(a) * rr), top: rd(Math.sin(a) * rr) }}>
                <a href={`/holygraph?ue=${sct.id}`} className="uv-uel" title={`Ouvrir le holy graph de ${sct.code}`}>{sct.code} · {sct.title}</a>
              </span>
            );
          }))}
          {gate && (
            <span className="uv-pin" style={{ left: gate.x, top: gate.y }}>
              <button type="button" className={`uv-gate ${info.boss?.ready && (info.boss.gold || !info.boss.direct_wait) ? 'awake' : ''}`}
                onClick={() => { setSel(null); setPanel({ kind: 'gate' }); }} aria-label={`Porte du S${front} : ${bossName(front)}`}>
                <i aria-hidden="true">⚔</i>
              </button>
            </span>
          )}
          {peers}
          <span className="uv-pin uv-final" style={{ left: finalPos.x, top: finalPos.y }} aria-hidden="true">
            <i />
            <b>THÈSE D’EXERCICE</b><em>au bout de l’univers</em>
          </span>
        </div>

        {news && news2 && (
          <>
            <span className="uv-shoot" style={{ left: news2.x - 190, top: news2.y - 150 }} aria-hidden="true" />
            <span className="uv-news uv-ui" role="status"><i aria-hidden="true">✦</i><b>{news.pseudo}</b> vient de vaincre le boss du S{news.semester}</span>
          </>
        )}
        {lift && liftOn && (
          <div className="uv-toast uv-ui" role="status">
            <span className="uv-k">BOSS DU S{prevContent(U, lift)} VAINCU</span>
            <b>Le brouillard se lève sur le S{lift}</b>
            <span>{ringOf(lift).n} projets découverts{fogK ? ` · une nouvelle brume apparaît sur le S${fogK}` : ''}</span>
          </div>
        )}

        {/* navigation */}
        <div className="uv-top uv-ui">
          <div className="uv-crumb"><b>Univers</b><span>·</span>{info.front > 12 ? 'tout est découvert' : fogK ? 'clique sur la brume pour sortir ta longue-vue' : 'tu es au bord de l’univers connu'}</div>
          <div className="uv-find">
            <label>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
              <input ref={searchRef} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un projet découvert…" aria-label="Chercher un projet dans le holy graph"
                onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) { pick(found[0]); setQ(''); (e.target as HTMLInputElement).blur(); } }} />
              <kbd>/</kbd>
            </label>
            {found.length > 0 && (
              <ul role="listbox">
                {found.map((n) => (
                  <li key={n.id}><button type="button" onClick={() => { pick(n); setQ(''); }}>
                    <i style={{ background: n.color }} /><span>{n.title}</span><em>S{n.k}</em>
                  </button></li>
                ))}
              </ul>
            )}
          </div>
          {isAdmin && <button type="button" className={`uv-admin ${reveal ? 'on' : ''}`} onClick={() => setReveal((r) => !r)}>{reveal ? 'Remettre la brume' : 'Bocal : voir sans brume'}</button>}
        </div>

        <nav className="uv-rail uv-ui" aria-label="Semestres">
          <span className="uv-k">SEMESTRES</span>
          {U.rings.map((r) => {
            const st = r.k < front ? 'done' : r.k === front ? 'cur' : r.k === fogK ? 'fog' : 'off';
            return (
              <button key={r.k} type="button" className={st} onClick={() => { frameRing(r.k); if (r.k > front && !r.empty) { setSel(null); setPanel({ kind: 'lv', k: r.k }); } }}>
                <span>S{r.k}</span>
                <em>{CYCLE[r.k]}{st === 'done' ? ' ✓' : st === 'cur' ? ` · ${goldFront}/${frontNodes.length}` : st === 'fog' ? ' · brume' : ''}</em>
              </button>
            );
          })}
        </nav>

        <div className="uv-zoom uv-ui">
          {front <= 12 && <button type="button" className="me" onClick={() => frameRing(front)}>◎ Mon anneau</button>}
          <div className="zb">
            <button type="button" onClick={() => zoomAt(0.8, size.W / 2, size.H / 2, true)} aria-label="Dézoomer">−</button>
            <button type="button" className="p" onClick={frameAll} title="Tout l’univers (0)">{Math.round(view.s * 100)} %</button>
            <button type="button" onClick={() => zoomAt(1.25, size.W / 2, size.H / 2, true)} aria-label="Zoomer">+</button>
          </div>
        </div>

        <div className="uv-legend uv-ui" aria-hidden="true">
          <span><i className="lg ref" />Nova</span><span><i className="lg cor" />Éclat</span><span><i className="lg app" />Lueur</span>
          <span><i className="lg fog" />Dans la brume</span><span><i className="lg phare" />Phare</span><span><i className="lg peer" />Un autre étudiant</span>
          <span className="hint">glisser · molette · /</span>
        </div>

        {/* fiche d'un projet */}
        {cur && !panel && (
          <aside className="uv-card" key={cur.id} aria-live="polite">
            <button type="button" className="x" onClick={() => setSel(null)} aria-label="Fermer">×</button>
            <span className="uv-k">S{cur.k} · {data.ues.find((u) => u.id === cur.ue)?.code ?? ''}</span>
            <h2>{cur.title}</h2>
            <NodeBody n={cur} st={stOf(cur.id)} p={progress[cur.id]} count={data.counts[cur.id] ?? 0} locked={isLocked(cur)} parent={cur.parent ? U.byId[cur.parent] : undefined} />
          </aside>
        )}

        {/* porte du semestre */}
        {panel?.kind === 'gate' && front <= 12 && (
          <aside className="uv-card wide" aria-live="polite">
            <button type="button" className="x" onClick={() => setPanel(null)} aria-label="Fermer">×</button>
            <span className="uv-k">PORTE DU S{front} · {CYCLE[front]}</span>
            <h2>{bossName(front)}</h2>
            <GateBody k={front} nodes={frontNodes} stOf={stOf} info={info} setting={setting(front)} onPick={pick} />
          </aside>
        )}

        {/* longue-vue */}
        {lvK && (
          <aside className="uv-card wide" aria-live="polite">
            <button type="button" className="x" onClick={() => setPanel(null)} aria-label="Fermer">×</button>
            <span className="uv-k">LONGUE-VUE · SEMESTRE {lvK} · {CYCLE[lvK]}</span>
            <h2>{lvK === fogK ? 'Ce qui t’attend dans la brume' : 'Loin dans la brume'}</h2>
            <LongueVue k={lvK} near={lvK === fogK} U={U} info={info} front={front} ues={data.ues} onGate={() => setPanel({ kind: 'gate' })} />
          </aside>
        )}
      </div>
    </div>
  );
}

/** Étiquettes S1…S12 à gauche des anneaux : on saute celles qui se chevaucheraient à ce zoom. */
function ringLabels(U: U, front: number, s: number) {
  const out: U['rings'] = [];
  let last = -1e9;
  for (const r of [...U.rings].sort((a, b) => (a.k === front ? -1 : b.k === front ? 1 : a.k - b.k))) {
    if (r.k !== front && out.some((o) => Math.abs(o.r1 - r.r1) * s < 30)) continue;
    out.push(r);
    last = r.r1;
  }
  void last;
  return out;
}

function prevContent(U: U, k: number) {
  for (let j = k - 1; j >= 1; j--) if (!U.rings[j - 1].empty) return j;
  return k - 1;
}

/** Position à l'écran de l'avatar d'un étudiant (pour viser l'étoile filante). */
function peerScreen(U: U, info: UniInfo, n: UniInfo['recent'][number], v: View) {
  const peer = info.peers.find((p) => p.pseudo === n.pseudo);
  const k = peer?.semester ?? Math.min(13, n.semester + 1);
  const r = k > 12 ? U.R + 90 : (U.rings[k - 1].r0 + U.rings[k - 1].r1) / 2;
  const a = ((hash(n.pseudo) % 360) * Math.PI) / 180;
  return { x: v.tx + Math.cos(a) * r * v.s, y: v.ty + Math.sin(a) * r * v.s };
}

/* ---------- anneaux, chemins et brouillard (SVG, coordonnées du monde) ---------- */
const WorldSvg = memo(function WorldSvg({ U, front, fogK, lift, sw, lit, isLocked, stOf }: {
  U: U; front: number; fogK: number | null; lift: number | null; sw: number; lit: Set<string>; isLocked: (n: UNode) => boolean; stOf: (id: string) => St;
}) {
  const R = U.R + 320;
  return (
    <svg className="uv-svg" viewBox={`${-R} ${-R} ${2 * R} ${2 * R}`} style={{ left: -R, top: -R, width: 2 * R, height: 2 * R }} aria-hidden="true">
      {/* la bande de son semestre, à peine teintée */}
      {front <= 12 && !U.rings[front - 1].empty && (() => { const r = U.rings[front - 1]; return <circle cx="0" cy="0" r={(r.r0 + r.r1) / 2} fill="none" stroke="rgba(55,138,221,.06)" strokeWidth={r.r1 - r.r0} />; })()}
      {U.rings.map((r) => {
        const cls = r.k < front ? 'done' : r.k === front ? 'cur' : r.k === fogK ? 'fog' : 'far';
        const dash = cls === 'fog' ? `${6 * sw} ${8 * sw}` : cls === 'far' ? `${1.5 * sw} ${9 * sw}` : undefined;
        return <circle key={r.k} className={`uv-ring ${cls} ${lift === r.k ? 'lifted' : ''}`} cx="0" cy="0" r={r.r1} fill="none" strokeDasharray={dash}
          strokeWidth={(cls === 'cur' ? 2.6 : cls === 'done' ? 2 : cls === 'fog' ? 1.6 : 1.1) * sw} />;
      })}
      <circle cx="0" cy="0" r={U.core + 10} fill="none" className="uv-ring done" strokeWidth={1.2 * sw} strokeDasharray={`${2 * sw} ${7 * sw}`} />
      {U.links.filter((l) => U.byId[l.to].k <= front).map((l) => {
        const n = U.byId[l.to];
        const dead = isLocked(n);
        const on = stOf(l.to) !== 'none';
        return (
          <g key={l.id} className={`uv-lk ${dead ? 'dead' : 'acc'} ${on ? 'on' : ''} ${lit.has(l.id) ? 'lit' : ''} ${lift === n.k ? 'rvl' : ''}`}
            style={{ ['--c' as string]: l.color, ['--d' as string]: `${rd(Math.min(2.4, 0.2 + Math.hypot(l.x1, l.y1) / 1500))}s`, ['--dl' as string]: `${rd(2 + Math.abs(n.a + Math.PI / 2) * 0.9)}s` }}>
            <line className="base" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} pathLength={1} strokeWidth={(lit.has(l.id) ? 3.6 : 2.6) * sw} />
            <line className="flow" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} strokeWidth={2 * sw} strokeDasharray={`${4 * sw} ${10 * sw}`} />
          </g>
        );
      })}
    </svg>
  );
});

/* ---------- la brume : nébuleuses, silhouettes, phares ---------- */
const FogLayer = memo(function FogLayer({ U, front, fogK, lift, onOpen }: { U: U; front: number; fogK: number | null; lift: number | null; onOpen: (k: number) => void }) {
  const out: React.ReactNode[] = [];
  const blobs = (k: number, dense: boolean, cls: string) => {
    const r = U.rings[k - 1];
    const mid = (r.r0 + r.r1) / 2, th = Math.max(140, r.r1 - r.r0);
    const n = Math.max(dense ? 18 : 10, Math.round((2 * Math.PI * mid) / (dense ? 130 : 260)));
    for (let i = 0; i < n; i++) {
      const h = hash(`${k}-${i}`);
      const a = (2 * Math.PI * i) / n + ((h % 100) / 100) * 0.2;
      const rr = mid + (((h >> 8) % 100) / 100 - 0.5) * th * 0.35;
      const d = th * (dense ? 1.5 : 1.9) * (0.8 + ((h >> 16) % 40) / 100);
      const top = Math.abs(((a + Math.PI / 2 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);   // distance au haut de l'anneau
      out.push(<span key={`f${k}-${i}`} className={`uv-fog ${dense ? '' : 'thin'} ${cls}`} style={{ left: rd(Math.cos(a) * rr), top: rd(Math.sin(a) * rr), width: rd(d), height: rd(d), ['--dl' as string]: `${rd(1.1 + (Math.PI - top) * 0.5)}s` }} />);
    }
  };
  // le semestre qui vient de s'ouvrir : sa brume se dissipe
  if (lift) {
    blobs(lift, true, 'lift');
    for (const n of U.nodes) if (n.k === lift) out.push(<span key={`g${n.id}`} className="uv-sil gone" style={{ left: n.x, top: n.y, ['--c' as string]: n.color, ['--dl' as string]: `${rd(1.9 + Math.abs(n.a + Math.PI / 2) * 0.9)}s` }} />);
  }
  if (fogK) {
    blobs(fogK, true, lift ? 'newfog' : '');
    for (const n of U.nodes) {
      if (n.k !== fogK) continue;
      if (n.beacon) continue;
      out.push(<button key={`s${n.id}`} type="button" className={`uv-sil ${lift ? 'newfog' : ''}`} style={{ left: n.x, top: n.y, ['--c' as string]: n.color }} onClick={() => onOpen(fogK)} aria-label={`Un projet du S${fogK}, dans la brume : sortir la longue-vue`} />);
    }
    const r = U.rings[fogK - 1];
    out.push(<span key="lvb" className="uv-pin" style={{ left: rd(Math.cos(-1.22) * ((r.r0 + r.r1) / 2)), top: rd(Math.sin(-1.22) * ((r.r0 + r.r1) / 2)) }}><button type="button" className="uv-lvhint" onClick={() => onOpen(fogK)}>🔭 Longue-vue</button></span>);
  }
  for (const r of U.rings) if (r.k > front && r.k !== fogK && !r.empty) blobs(r.k, false, '');
  // les phares : visibles à travers la brume, à n'importe quelle distance
  for (const n of U.nodes) {
    if (!n.beacon || n.k <= front) continue;
    out.push(
      <button key={`p${n.id}`} type="button" className="uv-pin uv-phare" style={{ left: n.x, top: n.y }} onClick={() => onOpen(n.k)} aria-label={`Phare : ${n.title}, S${n.k}`}>
        <i /><b className={n.k % 2 ? '' : 'up'}>{n.name.toUpperCase()} · S{n.k}</b>
      </button>,
    );
  }
  return <>{out}</>;
});

/* ---------- les astres découverts ---------- */
const Orbs = memo(function Orbs({ U, front, lift, hover, sel, progress, counts, isLocked, stOf, onHover, onPick }: {
  U: U; front: number; lift: number | null; hover: string | null; sel: string | null; progress: Record<string, ItemProgress>; counts: Record<string, number>;
  isLocked: (n: UNode) => boolean; stOf: (id: string) => St; onHover: (id: string | null) => void; onPick: (n: UNode) => void;
}) {
  return (
    <>
      {U.nodes.filter((n) => n.k <= front).map((n) => {
        const st = stOf(n.id), p = progress[n.id], locked = isLocked(n);
        const tip = locked ? `Verrouillé · valide d’abord « ${U.byId[n.parent ?? '']?.name ?? 'le projet précédent'} »` : st !== 'none' ? `${ST_LABEL[st]} · ${p?.pct ?? 0} %` : 'Éteint';
        const long = Math.max(...n.name.split(/\s+/).map((w) => w.length)) >= 12;
        const c = counts[n.id] ?? 0;
        return (
          <button key={n.id} type="button"
            className={`uv-nd ${st} ${p?.pale ? 'pale' : ''} ${locked ? 'locked' : 'acc'} ${hover === n.id ? 'hot' : ''} ${sel === n.id ? 'sel' : ''} ${lift === n.k ? 'rv' : ''}`}
            style={{ left: n.x, top: n.y, ['--c' as string]: n.color, ['--p' as string]: p?.pct ?? 0, ['--d' as string]: `${rd(Math.min(2.6, 0.25 + n.r / 1500))}s`,
                     ['--dl' as string]: `${rd(2 + Math.abs(n.a + Math.PI / 2) * 0.9)}s`, ['--fl' as string]: `${rd(-(n.r % 7))}s` }}
            onMouseEnter={locked ? undefined : () => onHover(n.id)} onMouseLeave={locked ? undefined : () => onHover(null)}
            onFocus={locked ? undefined : () => onHover(n.id)} onBlur={locked ? undefined : () => onHover(null)}
            onClick={(e) => { e.stopPropagation(); if (!locked) onPick(n); }}
            aria-disabled={locked || undefined} tabIndex={locked ? -1 : undefined} aria-label={`${n.title}, ${tip}${c ? `, ${c} inscrits` : ''}`}>
            {st === 'app' && !locked && <span className="pr" />}
            <span className="orb"><span className={`nm ${long ? 'sm' : ''}`} lang="fr">{n.name}</span></span>
            <span className="tip"><b>{n.title}</b><span>{tip}</span></span>
          </button>
        );
      })}
    </>
  );
});

/* ---------- les autres étudiants, en orbite lente sur leur semestre ---------- */
const Peers = memo(function Peers({ U, info }: { U: U; info: UniInfo }) {
  const by: Record<number, UniInfo['peers']> = {};
  for (const p of info.peers ?? []) (by[p.semester] ??= []).push(p);
  const out: React.ReactNode[] = [];
  for (const [ks, list] of Object.entries(by)) {
    const k = Number(ks);
    const r = rd(k > 12 ? U.R + 90 : (U.rings[k - 1].r0 + U.rings[k - 1].r1) / 2);
    const per = Math.round(480 + r * 0.45);          // un tour en 8 à 15 minutes
    const shown = list.slice(0, 8);
    shown.forEach((p, i) => {
      const deg = hash(p.pseudo) % 360;
      const col = PEER_COLORS[hash(p.pseudo + '#') % PEER_COLORS.length];
      out.push(
        <span key={p.pseudo} className="uv-orbit" style={{ ['--per' as string]: `${per}s`, ['--del' as string]: `${rd(-(deg / 360) * per)}s` }}>
          <span className="uv-peerpos" style={{ left: r }}>
            <span className="uv-peer" title={`${p.pseudo} · S${k > 12 ? '12 ✓' : k}`}>
              <i style={{ background: col }}>{p.pseudo.slice(0, 2).toUpperCase()}</i>
              <span>{p.pseudo} <em>{k > 12 ? '✦' : `S${k}`}</em>{i === shown.length - 1 && list.length > shown.length ? <em> +{list.length - shown.length}</em> : null}</span>
            </span>
          </span>
        </span>,
      );
    });
  }
  return <>{out}</>;
});

/* ---------- contenus des panneaux ---------- */
function NodeBody({ n, st, p, count, locked, parent }: { n: UNode; st: St; p?: ItemProgress; count: number; locked: boolean; parent?: UNode }) {
  const pct = p?.pct ?? 0;
  return (
    <>
      <div className="row">
        <span className="ring" style={{ ['--p' as string]: pct }}><b>{pct}<small>%</small></b></span>
        <div className="meta">
          <span className={`chip ${st}`}>{ST_LABEL[st]}</span>
          {count > 0 && <span>{count} inscrit{count > 1 ? 's' : ''}</span>}
          {n.teacher && <span className="dim">{n.teacher}</span>}
          <span className="hint">{st === 'none' ? '' : p?.pale ? 'Il pâlit : reviens le réviser' : st === 'app' ? `Éclat à ${p?.bright ?? 60} %` : st === 'cor' ? `Nova à ${p?.master ?? 85} %` : 'Validé'}</span>
        </div>
      </div>
      {locked
        ? <p className="msg">Verrouillé : valide d’abord « {parent?.title ?? 'le projet précédent'} » (en Nova) pour ouvrir ce projet.</p>
        : <a href={`/cours/${n.id}`} className="go">{p ? 'Reprendre le projet' : 'Voir le projet'} →</a>}
    </>
  );
}

function GateBody({ k, nodes, stOf, info, setting, onPick }: {
  k: number; nodes: UNode[]; stOf: (id: string) => St; info: UniInfo; setting?: UniInfo['settings'][number]; onPick: (n: UNode) => void;
}) {
  const left = nodes.filter((n) => stOf(n.id) !== 'ref');
  const done = nodes.length - left.length;
  const boss = info.boss && info.boss.semester === k ? info.boss : null;
  const pass = setting?.pass ?? 70, direct = setting?.direct ?? 80, xp = setting?.xp ?? 300;
  const wait = boss?.direct_wait ?? 0;
  const h = Math.ceil(wait / 3600);
  return (
    <>
      <div className="gbar"><span style={{ width: `${nodes.length ? (100 * done) / nodes.length : 0}%` }} /></div>
      <span className="small"><b>{done}/{nodes.length}</b> projets du S{k} en Nova{boss?.ready ? ` · ${boss.questions} QCM dans l’arène` : ''}</span>
      {left.length > 0 && (
        <ul className="left">
          {left.slice(0, 7).map((n) => (
            <li key={n.id}><button type="button" onClick={() => onPick(n)}><i style={{ background: n.color }} /><span>{n.title}</span><em>{ST_LABEL[stOf(n.id)]}</em></button></li>
          ))}
          {left.length > 7 && <li className="more">et {left.length - 7} autre{left.length - 7 > 1 ? 's' : ''}</li>}
        </ul>
      )}
      {!boss?.ready ? (
        <p className="msg">Le boss du S{k} se prépare : il lui faut au moins 5 QCM. En attendant, l’anneau s’ouvre dès que tous ses projets sont en Nova.</p>
      ) : boss.gold ? (
        <>
          <p className="msg">Tous tes projets brillent en Nova. Le boss t’attend : {setting?.questions ?? 20} QCM pris dans tout le semestre, {pass} % pour passer, +{xp} XP.</p>
          <a className="go boss" href={`/holygraph/boss/${k}`}>⚔ Affronter le boss →</a>
        </>
      ) : (
        <>
          <p className="msg">Valide les {left.length} projet{left.length > 1 ? 's' : ''} restant{left.length > 1 ? 's' : ''} pour affronter le boss dans les règles ({pass} %).
            Tu arrives en cours de route ? Le défi direct t’ouvre l’anneau d’un coup, mais il faut {direct} % et tu n’as qu’un essai par jour.</p>
          {wait > 0
            ? <span className="go off">Défi direct : prochain essai dans {h} h</span>
            : <a className="go ghost" href={`/holygraph/boss/${k}?direct=1`}>Tenter le défi direct ({direct} %) →</a>}
        </>
      )}
      {boss?.last && <span className="small dim">Dernier combat : {boss.last.score} % {boss.last.won ? '· gagné' : '· perdu'}{boss.last.direct ? ' (défi direct)' : ''}</span>}
    </>
  );
}

function LongueVue({ k, near, U, info, front, ues, onGate }: { k: number; near: boolean; U: U; info: UniInfo; front: number; ues: UniUE[]; onGate: () => void }) {
  const st = info.sems?.find((s) => s.semester === k);
  const ring = U.rings[k - 1];
  const beacons = U.nodes.filter((n) => n.k === k && n.beacon);
  const there = (info.peers ?? []).filter((p) => p.semester === k);
  const nThere = info.counts?.[String(k)] ?? there.length;
  return (
    <>
      <div className="kv">
        <div><b>{st?.items ?? ring.n}</b><span>projets</span></div>
        <div><b>{ring.sectors.length}</b><span>UE</span></div>
        <div><b>{(st?.xp ?? 0).toLocaleString('fr-FR')}</b><span>XP à gagner</span></div>
      </div>
      {near && <div className="chips">{ring.sectors.map((s) => <span key={s.id}>{s.code} · {ues.find((u) => u.id === s.id)?.title ?? s.title}</span>)}</div>}
      {beacons.length > 0 && (
        <>
          <span className="uv-k">PHARE{beacons.length > 1 ? 'S' : ''}</span>
          {beacons.map((b) => <span key={b.id} className="small">✦ <b>{b.title}</b> brille à travers la brume.</span>)}
        </>
      )}
      <span className="uv-k">ILS Y SONT DÉJÀ</span>
      {nThere > 0 ? (
        <div className="peers2">
          {there.slice(0, 5).map((p) => <i key={p.pseudo} style={{ background: PEER_COLORS[hash(p.pseudo + '#') % PEER_COLORS.length] }} title={p.pseudo}>{p.pseudo.slice(0, 2).toUpperCase()}</i>)}
          <span>{nThere} étudiant{nThere > 1 ? 's' : ''}{there.length > 5 ? `, dont ${there.slice(0, 2).map((p) => p.pseudo).join(', ')}` : ''}</span>
        </div>
      ) : <span className="small dim">Personne pour l’instant : sois le premier à lever la brume.</span>}
      <div className="sep" />
      {front <= 12 && (
        <>
          <span className="small dim">{near
            ? `Pour dissiper la brume : vaincs le boss du S${front}${info.boss?.gold ? '' : ', après avoir validé tous ses projets (ou en défi direct)'}.`
            : `Il faudra d’abord franchir les anneaux qui t’en séparent.`}</span>
          <button type="button" className="go" onClick={onGate}>Voir la porte du S{front} →</button>
        </>
      )}
    </>
  );
}

const CSS = `
.uv-wrap{display:flex;flex-direction:column;gap:14px}
.uv-head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
.uv-head h1{margin:4px 0 0;font-size:26px;letter-spacing:-.01em}
.uv-k{font:700 10.5px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.uv-stats{display:flex;gap:22px;flex-wrap:wrap;font-size:13px;color:#9DBDDC}
.uv-stats b{color:#FFFFFF;font-size:17px;margin-right:4px}
.uv-view{--mx:0;--my:0;position:relative;height:clamp(560px,calc(100dvh / var(--z,1) - 230px),980px);overflow:hidden;background:radial-gradient(ellipse at 50% 50%,#0C2742 0%,#07192D 55%,#05121F 100%);clip-path:polygon(0 0,calc(100% - 26px) 0,100% 26px,100% 100%,26px 100%,0 calc(100% - 26px));font-family:Inter,system-ui,sans-serif;color:#FFFFFF;user-select:none;cursor:grab;touch-action:none}
.uv-view.dragging{cursor:grabbing}
.uv-nebula{position:absolute;inset:-60px;pointer-events:none;background:radial-gradient(ellipse 40% 30% at 22% 30%,rgba(55,138,221,.10),transparent 70%),radial-gradient(ellipse 35% 28% at 82% 70%,rgba(139,133,240,.07),transparent 70%)}
.uv-world{position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0;will-change:transform}
.uv-world.anim{transition:transform .9s cubic-bezier(.65,0,.25,1)}
.uv-svg{position:absolute;overflow:visible;pointer-events:none}
.uv-ring{stroke:#1E3A5C}
.uv-ring.done{stroke:rgba(239,159,39,.7)}
.uv-ring.cur{stroke:#378ADD;filter:drop-shadow(0 0 6px rgba(55,138,221,.6))}
.uv-ring.fog{stroke:rgba(133,183,235,.4)}
.uv-ring.far{stroke:rgba(60,93,128,.55)}
.uv-lk .base{stroke:#24609A;transition:stroke .3s,opacity .3s}
.uv-lk.acc .base{stroke:color-mix(in srgb,var(--c,#378ADD) 60%,#1B3E63);opacity:.95}
.uv-lk.dead .base{stroke:#6E737B;opacity:.9}
.uv-lk .flow{stroke:#85B7EB;opacity:0}
.uv-lk.on.acc .flow{opacity:.35;animation:uvflow 16s linear infinite}
.uv-lk.lit .base{stroke:var(--c,#85B7EB);filter:drop-shadow(0 0 5px var(--c,#378ADD))}
.uv-lk.lit .flow{opacity:1;stroke:color-mix(in srgb,var(--c,#85B7EB) 40%,#FFFFFF);animation:uvflow 2.4s linear infinite}
.has-focus .uv-lk:not(.lit){opacity:.35}
@keyframes uvflow{to{stroke-dashoffset:-140}}
/* le cœur */
.uv-core{position:absolute;left:0;top:0;width:150px;height:150px;margin:-75px 0 0 -75px;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;background:radial-gradient(circle at 40% 35%,#FFF7DA,#F5C56B 40%,#B7761A 85%);box-shadow:0 0 50px rgba(239,159,39,.6),0 0 120px rgba(239,159,39,.25);color:#3A2405;pointer-events:none}
.uv-core b{font:700 40px 'JetBrains Mono',monospace;line-height:1}
.uv-core span{font:700 12px Inter,sans-serif;letter-spacing:.04em}
/* étiquettes des anneaux et des UE (taille constante à l'écran) */
.uv-pin{position:absolute;width:0;height:0;transform:scale(var(--inv));transform-origin:0 0}
.uv-rlab{position:absolute;right:6px;top:0;transform:translateY(-50%);font:700 11px 'JetBrains Mono',monospace;letter-spacing:.1em;color:#6F8FB0;white-space:nowrap;pointer-events:none;padding:2px 6px;border-radius:4px;background:rgba(5,18,31,.75)}
.uv-rlab.done{color:#F5C77E}.uv-rlab.cur{color:#FFFFFF;background:#378ADD}.uv-rlab.fog{color:#9DBDDC}
.uv-uel{position:absolute;left:0;top:0;transform:translate(-50%,-50%);font:700 10px 'JetBrains Mono',monospace;letter-spacing:.08em;text-transform:uppercase;color:#9DBDDC!important;white-space:nowrap;padding:3px 9px;border-radius:999px;background:rgba(7,25,45,.85);box-shadow:inset 0 0 0 1px #24486E;text-decoration:none}
.uv-uel:hover{color:#FFFFFF!important;box-shadow:inset 0 0 0 1px #85B7EB}
/* les astres */
.uv-nd{position:absolute;width:88px;height:88px;margin:-44px 0 0 -44px;padding:0;border:none;background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-family:Inter,sans-serif;outline:none;transition:opacity .35s}
.uv-nd .orb{position:relative;width:78px;height:78px;border-radius:50%;display:flex;align-items:center;justify-content:center;transition:transform .35s cubic-bezier(.3,1.6,.5,1),box-shadow .3s;animation:uvfloat 6s ease-in-out infinite;animation-delay:var(--fl)}
.uv-nd.none .orb{background:radial-gradient(circle at 35% 30%,#2A4D74,#10304F 75%);box-shadow:inset 0 0 0 1px #24486E}
.uv-nd.app .orb{background:radial-gradient(circle at 35% 30%,#85B7EB,#378ADD 50%,#0C447C);box-shadow:0 0 14px rgba(55,138,221,.55)}
.uv-nd.cor .orb{background:radial-gradient(circle at 35% 30%,#FFFFFF,#85B7EB 55%,#378ADD);box-shadow:0 0 22px rgba(133,183,235,.8)}
.uv-nd.ref .orb{background:radial-gradient(circle at 35% 30%,#FFF3C4,#EF9F27 55%,#8A5A0B);box-shadow:0 0 24px rgba(239,159,39,.8)}
.uv-nd .nm{width:68px;text-align:center;font:600 9.5px/1.18 Inter,sans-serif;letter-spacing:-.01em;hyphens:auto;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;color:#FFFFFF;pointer-events:none;transition:opacity .25s}
.uv-nd .nm.sm{font-size:8.6px}
.uv-nd.none .nm{color:#9DBDDC}.uv-nd.cor .nm{color:#0B2540;font-weight:700}.uv-nd.ref .nm{color:#3A2405;font-weight:700}
.uv-nd.acc .orb::before{content:"";position:absolute;inset:-4px;border-radius:50%;box-shadow:0 0 0 2px var(--c,#85B7EB),0 0 16px color-mix(in srgb,var(--c,#85B7EB) 70%,transparent);opacity:.85;pointer-events:none;transition:opacity .3s}
.uv-nd.acc.hot .orb::before{opacity:1;box-shadow:0 0 0 2.5px var(--c,#85B7EB),0 0 26px var(--c,#85B7EB)}
.uv-nd.locked{cursor:default}
.uv-nd.locked .orb{filter:grayscale(1) brightness(.72);box-shadow:inset 0 0 0 1px #24486E}
.uv-nd.locked .nm{color:#6F8FB0}
.uv-nd.locked .tip{display:none}
.uv-nd.pale .orb{filter:saturate(.45) brightness(.7)}
.uv-nd .pr{position:absolute;width:90px;height:90px;border-radius:50%;background:conic-gradient(#85B7EB calc(var(--p) * 1%),rgba(133,183,235,.14) 0);-webkit-mask:radial-gradient(circle,transparent 42px,#000 43px);mask:radial-gradient(circle,transparent 42px,#000 43px)}
.uv-nd.hot{z-index:4}
.uv-nd.hot .orb{transform:scale(1.14)}
.uv-nd.hot.none .nm,.uv-nd.hot.app .nm{color:#FFFFFF}
.uv-nd .tip{position:absolute;bottom:96px;left:50%;transform:translate(-50%,6px) scale(var(--inv));transform-origin:50% 100%;display:flex;flex-direction:column;gap:2px;align-items:center;width:max-content;max-width:240px;text-align:center;line-height:1.3;padding:5px 9px;border-radius:4px;background:#FFFFFF;color:#0B2540;opacity:0;pointer-events:none;transition:opacity .2s;z-index:3}
.uv-nd .tip b{font:700 12px Inter,sans-serif}.uv-nd .tip span{font:700 10px 'JetBrains Mono',monospace;color:#24486E}
.uv-nd.hot .tip{opacity:1}
.uv-nd.sel .orb{box-shadow:0 0 0 3px #FFFFFF,0 0 30px rgba(255,255,255,.6)}
.has-focus .uv-nd:not(.hot):not(.sel){opacity:.5}
@keyframes uvfloat{0%,100%{translate:0 0}50%{translate:0 -3px}}
.far .uv-nd .nm{opacity:0}
.far .uv-nd .orb{animation:none}
.far .uv-nd .pr{display:none}
.far .uv-nd .tip{bottom:70px}
/* la porte */
.uv-pin:has(.uv-gate){z-index:5}
.uv-gate{position:absolute;left:0;top:0;width:40px;height:40px;margin:-20px 0 0 -20px;padding:0;border:2px solid #EF9F27;background:#0B2540;transform:rotate(45deg);display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:5;box-shadow:0 0 16px rgba(239,159,39,.45)}
.uv-gate i{transform:rotate(-45deg);font-style:normal;font-size:17px;color:#F5C77E}
.uv-gate.awake{background:#EF9F27;animation:uvgate 2.2s ease-in-out infinite}.uv-gate.awake i{color:#3A2405}
.uv-gate:hover{box-shadow:0 0 0 3px #FFFFFF,0 0 30px rgba(239,159,39,.9)}
@keyframes uvgate{50%{box-shadow:0 0 34px rgba(239,159,39,1)}}
/* la brume */
.uv-fog{position:absolute;transform:translate(-50%,-50%);border-radius:50%;pointer-events:none;background:radial-gradient(circle,rgba(150,175,210,.2) 0%,rgba(120,150,190,.09) 45%,transparent 70%)}
.uv-fog.thin{background:radial-gradient(circle,rgba(120,150,190,.07) 0%,transparent 70%)}
.uv-sil{position:absolute;width:62px;height:62px;margin:-31px 0 0 -31px;padding:0;border:none;border-radius:50%;background:radial-gradient(circle at 35% 30%,color-mix(in srgb,var(--c,#85B7EB) 55%,#3A5272),#14243A 78%);box-shadow:0 0 22px color-mix(in srgb,var(--c,#85B7EB) 45%,transparent);filter:blur(2.4px);opacity:.85;cursor:zoom-in}
.uv-sil.gone{pointer-events:none}
.uv-lvhint{position:absolute;left:0;top:0;transform:translate(-50%,-50%);display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;border:none;background:rgba(7,25,45,.9);box-shadow:inset 0 0 0 1px #85B7EB;font:700 11px Inter,sans-serif;color:#FFFFFF;cursor:pointer;white-space:nowrap;z-index:3}
.uv-lvhint:hover{background:#17375A}
.uv-phare{padding:0;border:none;background:none;cursor:pointer;z-index:3}
.uv-phare i{position:absolute;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:#FFFFFF;box-shadow:0 0 12px #FFFFFF,0 0 34px #85B7EB,0 0 70px rgba(133,183,235,.7);animation:uvtw 2.8s ease-in-out infinite}
.uv-phare i::before,.uv-phare i::after{content:"";position:absolute;left:50%;top:50%;width:60px;height:1.5px;margin:-.75px 0 0 -30px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.85),transparent)}
.uv-phare i::after{transform:rotate(90deg)}
.uv-phare b.up{transform:translate(-50%,-38px)}
.uv-phare b{position:absolute;left:0;top:0;transform:translate(-50%,16px);font:700 9.5px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#CFE3F7;white-space:nowrap;padding:3px 8px;border-radius:999px;background:rgba(7,25,45,.85);box-shadow:inset 0 0 0 1px rgba(133,183,235,.45)}
@keyframes uvtw{50%{filter:brightness(1.3);box-shadow:0 0 16px #FFFFFF,0 0 44px #85B7EB,0 0 90px rgba(133,183,235,.9)}}
/* le repère final */
.uv-final{pointer-events:none}
.uv-final i{position:absolute;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:radial-gradient(circle at 40% 35%,#FFFFFF,#FFE7A8 35%,#EF9F27 70%,transparent 72%);box-shadow:0 0 40px rgba(255,215,140,.9),0 0 110px rgba(239,159,39,.55)}
.uv-final b,.uv-final em{position:absolute;left:0;transform:translateX(-50%);white-space:nowrap}
.uv-final b{top:30px;font:700 11px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#FFD08A}
.uv-final em{top:46px;font:normal 11px Inter,sans-serif;color:#CFE3F7}
/* les autres étudiants : une orbite très lente */
.uv-orbit{position:absolute;left:0;top:0;width:0;height:0;animation:uvspin var(--per) linear infinite;animation-delay:var(--del);pointer-events:none}
.uv-peerpos{position:absolute;top:0;width:0;height:0}
.uv-peer{position:absolute;left:0;top:0;display:flex;flex-direction:column;align-items:center;gap:3px;transform:translate(-50%,-14px) rotate(0) scale(var(--inv));transform-origin:50% 14px;animation:uvcounter var(--per) linear infinite;animation-delay:var(--del)}
.uv-peer i{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font:700 10px Inter,sans-serif;font-style:normal;color:#0B2540;box-shadow:0 0 0 2px #07192D,0 0 12px rgba(255,255,255,.25)}
.uv-peer span{font:600 10.5px Inter,sans-serif;color:#CFE3F7;white-space:nowrap;text-shadow:0 0 6px #07192D,0 0 10px #07192D}
.uv-peer em{font-style:normal;color:#85B7EB;font:700 9.5px 'JetBrains Mono',monospace}
@keyframes uvspin{to{transform:rotate(360deg)}}
@keyframes uvcounter{from{transform:translate(-50%,-14px) rotate(0) scale(var(--inv))}to{transform:translate(-50%,-14px) rotate(-360deg) scale(var(--inv))}}
/* étoile filante et nouvelles */
.uv-shoot{position:absolute;width:200px;height:2px;border-radius:2px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.95));transform-origin:100% 50%;transform:rotate(38deg);box-shadow:0 0 10px #FFFFFF;pointer-events:none;animation:uvshoot 1.4s cubic-bezier(.3,.6,.4,1) both}
.uv-shoot::after{content:"";position:absolute;right:-3px;top:-3px;width:8px;height:8px;border-radius:50%;background:#FFFFFF;box-shadow:0 0 14px #FFFFFF,0 0 30px #85B7EB}
@keyframes uvshoot{0%{opacity:0;translate:-120px -100px}20%{opacity:1}80%{opacity:1}100%{opacity:0;translate:0 0}}
.uv-news{position:absolute;left:50%;bottom:72px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:8px 16px;border-radius:999px;background:rgba(7,25,45,.92);box-shadow:inset 0 0 0 1px #24486E;font-size:13px;color:#CFE3F7;white-space:nowrap;z-index:7;animation:uvin .5s ease both}
.uv-news i{font-style:normal;color:#FFD08A}.uv-news b{color:#FFFFFF}
@keyframes uvin{from{opacity:0;transform:translate(-50%,-8px)}to{opacity:1;transform:translate(-50%,0)}}
/* interface */
.uv-ui{z-index:6}
.uv-top{position:absolute;left:16px;right:16px;top:14px;display:flex;align-items:flex-start;gap:12px;pointer-events:none}
.uv-top>*{pointer-events:auto}
.uv-crumb{display:flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border-radius:6px;background:rgba(7,25,45,.88);box-shadow:inset 0 0 0 1px #24486E;font-size:13px;color:#9DBDDC}
.uv-crumb b{color:#FFFFFF}
.uv-find{position:relative;margin-left:auto;width:340px}
.uv-find label{display:flex;align-items:center;gap:10px;min-height:40px;padding:0 12px;border-radius:6px;background:rgba(7,25,45,.88);box-shadow:inset 0 0 0 1px #24486E;color:#85B7EB}
.uv-find label:focus-within{box-shadow:inset 0 0 0 1px #85B7EB}
.uv-find input{flex:1;min-width:0;border:none;background:transparent;color:#FFFFFF;font:14px Inter,sans-serif;outline:none}
.uv-find input::placeholder{color:#6F8FB0}
.uv-find kbd{font:700 11px 'JetBrains Mono',monospace;color:#6F8FB0;border:1px solid #24486E;border-radius:4px;padding:1px 6px}
.uv-find ul{list-style:none;margin:6px 0 0;padding:6px;border-radius:6px;background:rgba(11,37,64,.98);box-shadow:0 0 0 1px #24486E,0 20px 40px rgba(0,0,0,.5)}
.uv-find li button{width:100%;display:flex;align-items:center;gap:10px;min-height:38px;padding:0 10px;border:none;border-radius:4px;background:transparent;color:#FFFFFF;font:500 13px Inter,sans-serif;text-align:left;cursor:pointer}
.uv-find li button:hover{background:#17375A}
.uv-find li i{width:10px;height:10px;border-radius:50%;flex:none}.uv-find li span{flex:1}.uv-find li em{font:700 10px 'JetBrains Mono',monospace;font-style:normal;color:#85B7EB}
.uv-admin{min-height:40px;padding:0 14px;border-radius:6px;border:1px dashed #EF9F27;background:rgba(7,25,45,.88);color:#F5C77E;font:600 12px Inter,sans-serif;cursor:pointer}
.uv-admin.on{background:#EF9F27;color:#3A2405;border-style:solid}
.uv-rail{position:absolute;left:16px;top:66px;display:flex;flex-direction:column;gap:2px;padding:10px;border-radius:6px;background:rgba(7,25,45,.88);box-shadow:inset 0 0 0 1px #24486E;max-height:calc(100% - 140px);overflow:auto}
.uv-rail .uv-k{font-size:9.5px;padding:0 6px 6px}
.uv-rail button{display:flex;align-items:center;gap:10px;min-height:30px;padding:0 8px;border:none;border-radius:4px;background:transparent;color:#6F8FB0;font:600 12px Inter,sans-serif;text-align:left;cursor:pointer;white-space:nowrap}
.uv-rail button span{font:700 11px 'JetBrains Mono',monospace;width:26px}
.uv-rail button em{font-style:normal;font-size:11.5px}
.uv-rail button:hover{background:#10304F;color:#FFFFFF}
.uv-rail .done{color:#F5C77E}.uv-rail .cur{background:#17375A;color:#FFFFFF;box-shadow:inset 3px 0 0 #378ADD}.uv-rail .fog{color:#9DBDDC}
.uv-zoom{position:absolute;right:16px;bottom:16px;display:flex;flex-direction:column;align-items:flex-end;gap:8px}
.uv-zoom .me{min-height:40px;padding:0 16px;border-radius:999px;border:none;background:#FFFFFF;color:#0B2540;font:700 13px Inter,sans-serif;cursor:pointer}
.uv-zoom .zb{display:flex;align-items:center;border-radius:999px;background:rgba(7,25,45,.88);box-shadow:inset 0 0 0 1px #24486E}
.uv-zoom .zb button{min-width:40px;height:40px;border:none;background:transparent;color:#FFFFFF;font:700 18px Inter,sans-serif;cursor:pointer;border-radius:999px}
.uv-zoom .zb button.p{font:700 11px 'JetBrains Mono',monospace;min-width:64px}
.uv-zoom .zb button:hover{background:#17375A}
.uv-legend{position:absolute;left:16px;bottom:16px;display:flex;flex-wrap:wrap;gap:14px;align-items:center;padding:8px 14px;border-radius:6px;background:rgba(7,25,45,.8);font-size:12px;color:#9DBDDC;pointer-events:none;max-width:calc(100% - 260px)}
.uv-legend span{display:flex;align-items:center;gap:6px}
.uv-legend .lg{width:11px;height:11px;border-radius:50%;display:inline-block}
.uv-legend .lg.ref{background:#EF9F27;box-shadow:0 0 6px rgba(239,159,39,.8)}.uv-legend .lg.cor{background:#85B7EB}.uv-legend .lg.app{background:#378ADD}
.uv-legend .lg.fog{background:#5D7393;filter:blur(1px)}.uv-legend .lg.phare{background:#FFFFFF;box-shadow:0 0 6px #85B7EB}.uv-legend .lg.peer{background:#8B85F0}
.uv-legend .hint{font:600 10.5px 'JetBrains Mono',monospace;color:#6F8FB0}
/* fiches */
.uv-card{position:absolute;right:16px;top:66px;z-index:8;width:320px;max-height:calc(100% - 150px);overflow:auto;display:flex;flex-direction:column;gap:12px;padding:20px;border-radius:8px;background:rgba(11,37,64,.96);box-shadow:0 0 0 1px #24486E,0 20px 50px rgba(0,0,0,.55);animation:uvcard .45s cubic-bezier(.2,.8,.2,1) both;cursor:default}
.uv-card.wide{width:350px}
@keyframes uvcard{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:none}}
.uv-card .x{position:absolute;right:10px;top:8px;width:32px;height:32px;border:none;background:transparent;color:#9DBDDC;font-size:22px;line-height:1;cursor:pointer;border-radius:4px}
.uv-card .x:hover{color:#FFFFFF;background:#17375A}
.uv-card h2{margin:0;padding-right:28px;font-size:21px;line-height:1.2;letter-spacing:-.01em}
.uv-card .row{display:flex;align-items:center;gap:16px}
.uv-card .ring{flex:none;width:72px;height:72px;border-radius:36px;background:conic-gradient(#85B7EB calc(var(--p) * 1%),#17375A 0);display:flex;align-items:center;justify-content:center;position:relative}
.uv-card .ring::before{content:"";position:absolute;inset:6px;border-radius:50%;background:#0B2540}
.uv-card .ring b{position:relative;font:700 20px 'JetBrains Mono',monospace}.uv-card .ring small{font-size:11px;color:#9DBDDC;margin-left:1px}
.uv-card .meta{display:flex;flex-direction:column;gap:6px;font-size:13px;color:#CFE3F7}
.uv-card .chip{align-self:flex-start;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;background:#17375A;color:#CFE3F7}
.uv-card .chip.app{background:#378ADD;color:#FFFFFF}.uv-card .chip.cor{background:#85B7EB;color:#0B2540}.uv-card .chip.ref{background:#EF9F27;color:#0B2540}
.uv-card .hint,.uv-card .dim{font-size:11.5px;color:#7F9DBB}
.uv-card .small{font-size:12.5px;color:#CFE3F7;line-height:1.45}
.uv-card .small.dim{color:#9DBDDC}
.uv-card .msg{margin:0;padding:12px 14px;border-radius:6px;background:#10304F;color:#CFE3F7;font-size:13px;line-height:1.5}
.uv-card .go{min-height:46px;border-radius:6px;border:none;background:#FFFFFF;color:#0B2540!important;font:700 14px Inter,sans-serif;display:flex;align-items:center;justify-content:center;text-decoration:none;cursor:pointer}
.uv-card .go:hover{background:#CFE3F7}
.uv-card .go.boss{background:#EF9F27;color:#3A2405!important;box-shadow:0 0 24px rgba(239,159,39,.5)}
.uv-card .go.ghost{background:transparent;color:#FFFFFF!important;box-shadow:inset 0 0 0 1px #85B7EB}
.uv-card .go.ghost:hover{background:#17375A}
.uv-card .go.off{background:#10304F;color:#7F9DBB!important;cursor:default}
.uv-card .gbar{height:8px;border-radius:4px;background:#06182B;overflow:hidden}.uv-card .gbar span{display:block;height:100%;background:linear-gradient(90deg,#B7761A,#EF9F27)}
.uv-card .left{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.uv-card .left button{width:100%;display:flex;align-items:center;gap:10px;min-height:34px;padding:0 8px;border:none;border-radius:4px;background:transparent;color:#FFFFFF;font:500 13px Inter,sans-serif;text-align:left;cursor:pointer}
.uv-card .left button:hover{background:#17375A}
.uv-card .left i{width:9px;height:9px;border-radius:50%;flex:none}.uv-card .left span{flex:1}.uv-card .left em{font-style:normal;font:700 10px 'JetBrains Mono',monospace;color:#85B7EB}
.uv-card .left .more{font-size:12px;color:#9DBDDC;padding:4px 8px}
.uv-card .kv{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.uv-card .kv div{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:6px;background:#10304F}
.uv-card .kv b{font-size:17px}.uv-card .kv span{font-size:11px;color:#9DBDDC}
.uv-card .chips{display:flex;flex-wrap:wrap;gap:6px}
.uv-card .chips span{font:600 11.5px Inter,sans-serif;padding:4px 9px;border-radius:999px;background:#10304F;color:#CFE3F7}
.uv-card .peers2{display:flex;align-items:center}
.uv-card .peers2 i{width:26px;height:26px;border-radius:50%;margin-right:-6px;display:flex;align-items:center;justify-content:center;font:700 9.5px Inter,sans-serif;font-style:normal;color:#0B2540;box-shadow:0 0 0 2px #0B2540}
.uv-card .peers2 span{margin-left:14px;font-size:12px;color:#9DBDDC}
.uv-card .sep{height:1px;background:#17375A}
/* apparition */
.pre .uv-nd,.pre .uv-lk,.pre .uv-core,.pre .uv-sil,.pre .uv-phare,.pre .uv-orbit{opacity:0}
.intro .uv-core{animation:uvhub .55s cubic-bezier(.2,1.4,.4,1) both}
@keyframes uvhub{from{opacity:0;transform:scale(.2)}to{opacity:1;transform:none}}
.intro .uv-nd:not(.rv){animation:uvpop .42s cubic-bezier(.2,1.6,.4,1) both;animation-delay:var(--d)}
@keyframes uvpop{from{opacity:0;transform:scale(.1)}to{opacity:1;transform:none}}
.intro .uv-lk:not(.rvl) .base{stroke-dasharray:1 2;stroke-dashoffset:1;animation:uvdraw .45s linear both;animation-delay:var(--d)}
@keyframes uvdraw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
.intro .uv-sil:not(.newfog):not(.gone),.intro .uv-phare i,.intro .uv-phare b{animation:uvfade 1s ease both;animation-delay:1.2s}
@keyframes uvfade{from{opacity:0}to{opacity:1}}
/* le brouillard se lève */
.uv-nd.rv{opacity:0}
.lifting .uv-nd.rv{animation:uvreveal 1s ease both;animation-delay:var(--dl,2s)}
@keyframes uvreveal{from{opacity:0;filter:blur(6px) grayscale(1);transform:scale(.85)}60%{opacity:1;filter:blur(0) grayscale(0);transform:scale(1.12)}to{opacity:1;filter:none;transform:none}}
.uv-lk.rvl{opacity:0}
.lifting .uv-lk.rvl{animation:uvfade .8s ease both;animation-delay:calc(var(--dl,2s) + .4s)}
.lifting .uv-sil.gone{animation:uvsilout .8s ease both;animation-delay:var(--dl,2s)}
@keyframes uvsilout{to{opacity:0;transform:scale(1.3)}}
.lifting .uv-fog.lift{animation:uvfogout 1.6s ease both;animation-delay:var(--dl,1.2s)}
@keyframes uvfogout{to{opacity:0;transform:translate(-50%,-50%) scale(1.8)}}
.uv-fog.newfog,.uv-sil.newfog{opacity:0}
.lifting .uv-fog.newfog,.lifting .uv-sil.newfog{animation:uvfade 1.8s ease 4.4s both}
.uv-wave{position:absolute;left:0;top:0;border-radius:50%;border:6px solid #FFD08A;box-shadow:0 0 50px rgba(239,159,39,.85),inset 0 0 50px rgba(239,159,39,.5);opacity:0;pointer-events:none}
.lifting .uv-wave{animation:uvwave 2.4s cubic-bezier(.2,.7,.3,1) .4s both}
@keyframes uvwave{0%{opacity:0;transform:scale(1)}12%{opacity:1}100%{opacity:0;transform:scale(1.35)}}
.uv-toast{position:absolute;right:16px;top:66px;z-index:9;display:flex;flex-direction:column;gap:4px;padding:16px 20px;border-radius:8px;background:rgba(11,37,64,.96);box-shadow:inset 0 0 0 1px #378ADD,0 0 30px rgba(55,138,221,.45);max-width:340px;font-size:12.5px;color:#9DBDDC;animation:uvtoast .5s ease 3.8s both}
.uv-toast b{font-size:20px;color:#FFFFFF}
@keyframes uvtoast{from{opacity:0;transform:translateY(-10px)}to{opacity:1;transform:none}}
@media (max-width:900px){.uv-rail,.uv-legend{display:none}.uv-find{width:auto;flex:1}.uv-crumb{display:none}.uv-card{left:12px;right:12px;width:auto!important}}
@media (prefers-reduced-motion: reduce){.uv-view *,.uv-view *::before,.uv-view *::after{animation:none!important;transition:none!important}.uv-nd.rv,.uv-lk.rvl{opacity:1}.uv-fog.newfog,.uv-sil.newfog{opacity:.85}}
`;
