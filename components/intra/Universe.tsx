'use client';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Starfield from './Starfield';
import { createClient } from '@/lib/supabase/client';
import { levelOf } from '@/lib/cours';
import type { ItemProgress } from './Constellation';
import { DEMO_PEERS, PEER_COLORS, TIER_SCALE, YEAR_OF, hash, layoutUniverse, needsOf, pathTo, rd, type UNode, type UniInfo, type UniUE, type URing, type Universe as U } from '@/lib/universe';

/* Holy graph unique : au centre, le noyau du premier cycle, qui brûle tant que ses projets restent en Nova.
   Autour, un anneau par cycle (externat, 6e année…). L'anneau suivant est dans la brume (silhouettes, longue-vue) ;
   au loin, les phares et la thèse. Les autres étudiants orbitent sur l'anneau où ils se trouvent. Battre le boss lève le brouillard. */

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
/** Repère de la fac : une année, un semestre ou une UE. Les projets concernés restent allumés, les autres s'éteignent. */
type Lens = { kind: 'year'; v: string } | { kind: 'sem'; v: number } | { kind: 'ue'; v: string } | null;

const NAMES_AT = 0.42;     // en dessous, les noms dans les astres deviennent illisibles : on les cache
const MAX_S = 2.2;
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ringTitle = (r?: URing) => (r ? r.name : '');

export default function Universe({ data }: { data: UniverseData }) {
  const { info, progress, isAdmin } = data;
  const U = useMemo(() => layoutUniverse(data.ues, info.rings, info.layout ?? {}, { placedOnly: true }), [data.ues, info.rings, info.layout]);
  const nR = U.rings.length;
  const [reveal, setReveal] = useState(false);
  const [lens, setLensRaw] = useState<Lens>(null);
  const [lensOpen, setLensOpen] = useState(false);
  const setLens = (l: Lens) => { setLensRaw(l); setLensOpen(false); try { localStorage.setItem('uv-lens', JSON.stringify(l)); } catch { /* rien */ } };
  useEffect(() => { try { const v = localStorage.getItem('uv-lens'); if (v) setLensRaw(JSON.parse(v)); } catch { /* rien */ } }, []);
  const ueInfo = useMemo(() => Object.fromEntries(data.ues.map((u) => [u.id, u])), [data.ues]);
  const inLens = useMemo(() => {
    if (!lens) return null;
    const semOf = (id: string) => ueInfo[id]?.semester ?? 3;
    const ok = (n: UNode) => lens.kind === 'ue' ? n.ues.includes(lens.v)
      : lens.kind === 'sem' ? n.ues.some((u) => semOf(u) === lens.v) : n.ues.some((u) => YEAR_OF[semOf(u)] === lens.v);
    return new Set(U.nodes.filter(ok).map((n) => n.id));
  }, [lens, ueInfo, U]);
  const realFront = Math.min(info.front, nR + 1);
  const front = reveal ? nR + 1 : realFront;
  const ringOf = (k: number) => U.rings[Math.min(nR, Math.max(1, k)) - 1];
  const fogK = useMemo(() => U.rings.find((r) => r.k > front && !r.empty)?.k ?? null, [U, front]);
  const lockedSet = useMemo(() => new Set(data.locked ?? []), [data.locked]);

  const stOf = useCallback((id: string): St => FROM_STATE[progress[id]?.state ?? 'none'] ?? 'none', [progress]);
  const gateOn = !!U.center && info.layout?.gate !== false;
  const isLocked = useCallback((n: UNode) => (data.locked ? lockedSet.has(n.id)
    : needsOf(n).some((p) => U.byId[p] && stOf(p) !== 'ref') || (gateOn && n.k === 1 && !n.center && !needsOf(n).length && stOf(U.center!.id) !== 'ref')) || n.k > front,
    [data.locked, lockedSet, stOf, front, U, gateOn]);

  /* ---------- caméra ---------- */
  const viewRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ W: 1200, H: 760 });
  const [view, setView] = useState<View>({ s: 0.4, tx: 600, ty: 380 });
  const [anim, setAnim] = useState(false);
  const animT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const placed = useRef(false);
  const minS = Math.min(size.W, size.H) / (2 * (U.R + 300));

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
  /** cadre un anneau entier (le noyau : le disque du premier cycle) */
  const frameRing = useCallback((k: number, smooth = true) => {
    const r = ringOf(k);
    centerOn(0, 0, Math.min(1.05, Math.min(size.W, size.H) / (2 * (r.r1 + 90))), smooth);
  // eslint-disable-next-line react-hooks/exhaustive-deps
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
    const key = `uv-ring:${info.me ?? ''}`;
    let seen: number | null = null;
    try { const v = localStorage.getItem(key); seen = v ? Number(v) : null; localStorage.setItem(key, String(realFront)); } catch { /* stockage indisponible */ }
    const want = data.lift && data.lift === realFront && realFront <= nR ? data.lift : seen && seen < realFront && realFront <= nR ? realFront : null;
    if (want) setLift(want);
    if (data.lift) { try { const u = new URL(window.location.href); u.searchParams.delete('leve'); window.history.replaceState(null, '', u.toString()); } catch { /* rien */ } }
  }, [data.lift, realFront, info.me, nR]);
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
    if (lift) { frameRing(Math.min(nR, lift), false); return; }
    // à l'arrivée : les astres à taille lisible (×0,7), centrés sur les projets de son anneau
    const mine = U.nodes.filter((n) => n.k === Math.min(nR, realFront));
    const cx = mine.length ? mine.reduce((a, n) => a + n.x, 0) / mine.length : 0;
    const cy = mine.length ? mine.reduce((a, n) => a + n.y, 0) / mine.length : 0;
    centerOn(cx, cy, 0.7, false);
  }, [size, frameRing, centerOn, realFront, lift, nR, U]);

  /* ---------- calque GPU seulement pendant un mouvement (sinon fonds flous ou en morceaux) ---------- */
  const [moving, setMoving] = useState(false);
  const movT = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setMoving(true);
    if (movT.current) clearTimeout(movT.current);
    movT.current = setTimeout(() => setMoving(false), 1000);
    return () => { if (movT.current) clearTimeout(movT.current); };
  }, [view]);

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
      const box = (e.target as HTMLElement).closest('aside, nav, .uv-ui');
      if (box) {
        // une fiche qui défile garde la molette ; sinon on bloque, pour que la page ne saute pas
        const sc = (e.target as HTMLElement).closest('.uv-ci, nav, .uv-ui, ul, ol') as HTMLElement | null;
        if (sc && sc.scrollHeight > sc.clientHeight + 1) return;
        e.preventDefault();
        return;
      }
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
  const [q, setQ] = useState('');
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

  /** fly : amener l'astre au centre (recherche, longue-vue). Un clic zoome autour de l'astre sans le déplacer :
      il reste sous la souris et la fiche s'ouvre à côté. */
  const pick = useCallback((n: UNode, fly = true) => {
    setPanel(null);
    setSel(n.id);
    if (fly) setWarp((w) => w + 1);
    setView((v) => {
      const s = Math.max(v.s, 0.9);
      if (fly) return { s, tx: size.W * 0.42 - n.x * s, ty: size.H / 2 - n.y * s };
      // clic : on zoome autour de l'astre, qui reste sous la souris
      const sx = n.x * v.s + v.tx, sy = n.y * v.s + v.ty;
      return { s, tx: sx - n.x * s, ty: sy - n.y * s };
    });
    setAnim(true);
    if (animT.current) clearTimeout(animT.current);
    animT.current = setTimeout(() => setAnim(false), 950);
  }, [size]);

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
  const frontRing = front <= nR ? ringOf(front) : null;
  const frontNodes = useMemo(() => U.nodes.filter((n) => n.k === front), [U, front]);
  const goldFront = frontNodes.filter((n) => stOf(n.id) === 'ref').length;
  // l'anneau en cours reste grisé tant que tous ses projets ne sont pas en Nova
  const frontReady = frontNodes.length > 0 && goldFront === frontNodes.length;
  const coreNodes = useMemo(() => U.nodes.filter((n) => n.k === 1), [U]);
  const coreGold = coreNodes.filter((n) => stOf(n.id) === 'ref' && !progress[n.id]?.pale).length;
  const corePale = coreNodes.filter((n) => stOf(n.id) === 'ref' && progress[n.id]?.pale).length;
  const burn = coreNodes.length ? coreGold / coreNodes.length : 0;
  const ahead = Object.entries(info.counts ?? {}).reduce((a, [k, n]) => (Number(k) > realFront ? a + n : a), 0);
  const ringDef = (k: number) => info.rings.find((r) => r.ring === k) ?? ringOf(k);
  const bossName = (k: number) => ringDef(k)?.boss || `Gardien · ${ringTitle(ringOf(k))}`;
  const focus = sel ?? hover;
  const lit = useMemo(() => (focus ? pathTo(U, focus) : new Set<string>()), [U, focus]);
  const cur = sel ? U.byId[sel] : null;
  const showNames = view.s >= NAMES_AT;
  const sw = Math.max(1, 0.85 / view.s);
  const swq = Math.round(sw * 4) / 4;

  /* ---------- couches du monde (mémorisées : la caméra bouge sans tout redessiner) ---------- */
  const svg = useMemo(() => <WorldSvg U={U} front={front} ready={frontReady} fogK={fogK} lift={lift} sw={swq} lit={lit} isLocked={isLocked} stOf={stOf} lens={inLens} />, [U, front, frontReady, fogK, lift, swq, lit, isLocked, stOf, inLens]);
  const orbs = useMemo(() => (
    <Orbs U={U} front={front} lift={lift} hover={focus} sel={sel} progress={progress} counts={data.counts} isLocked={isLocked} stOf={stOf} lens={inLens}
      onHover={setHover} onPick={(n) => { if (!dragging) pick(n, false); }} />
  ), [U, front, lift, focus, sel, progress, data.counts, isLocked, stOf, dragging, pick, inLens]);
  const fog = useMemo(() => <FogLayer U={U} front={front} fogK={fogK} lift={lift} onOpen={(k) => { setSel(null); setPanel({ kind: 'lv', k }); }} />, [U, front, fogK, lift]);
  // admin : des étudiants fictifs pour voir le rendu des orbites (rien n'est écrit en base)
  const [fakes, setFakes] = useState(false);
  // seuls les étudiants connectés à l'intra orbitent (mis à jour chaque minute)
  const [online, setOnline] = useState<UniInfo['peers']>([]);
  useEffect(() => {
    const sb = createClient();
    let alive = true;
    const load = () => { sb.rpc('online_peers').then(({ data, error }) => { if (alive) setOnline(error ? [] : ((data as UniInfo['peers']) ?? [])); }); };
    load();
    const t = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  const peerInfo = useMemo(() => {
    // étudiants fictifs : la moitié travaille sur un astre du premier cycle, les autres déambulent
    const firsts = U.nodes.filter((n) => n.k === 1);
    const demo = DEMO_PEERS.map((p, i) => (i % 2 === 0 && firsts.length ? { ...p, item: firsts[(i * 7) % firsts.length].id } : p));
    return { ...info, peers: [...online, ...(fakes ? demo : [])] };
  }, [info, online, fakes, U]);
  const peers = useMemo(() => <Peers U={U} info={peerInfo} front={front} sel={sel} />, [U, peerInfo, front, sel]);

  const gate = frontRing && !frontRing.empty ? { x: 0, y: -frontRing.r1 } : null;
  const prevK = lift ? prevContent(U, lift) : 0;
  const lastRing = lift && prevK ? ringOf(prevK) : null;
  const news2 = news ? peerScreen(U, info, news, view) : null;
  const lvK = panel?.kind === 'lv' ? panel.k : null;
  // la fiche d'un projet s'ouvre à côté de son astre (à droite, ou à gauche s'il n'y a pas la place)
  const curMat = cur ? U.branches.find((b) => b.key === cur.branch) : null;
  const cardRef = useRef<HTMLElement>(null);
  const [cardH, setCardH] = useState(340);
  useLayoutEffect(() => { const h = cardRef.current?.offsetHeight; if (h && Math.abs(h - cardH) > 2) setCardH(h); });
  const cardAt = cur ? (() => {
    const W = 320, sx = cur.x * view.s + view.tx, sy = cur.y * view.s + view.ty;
    const rr = (cur.center ? 92 : 46 * (TIER_SCALE[cur.tier] ?? 1)) * view.s;
    let left = sx + rr * 1.2 + 30, side = 'r';
    if (left + W > size.W - 12) { left = sx - rr * 1.2 - 30 - W; side = 'l'; }
    left = Math.max(12, Math.min(size.W - W - 12, left));
    const half = Math.min(cardH / 2 + 12, size.H / 2);
    const top = Math.max(half, Math.min(size.H - half, sy));
    return { left: Math.round(left), top: Math.round(top), side };
  })() : null;

  return (
    <div className="uv-wrap">
      <style>{CSS}</style>

      <div ref={viewRef} className={`uv-view ${intro === 'pre' ? 'pre' : intro === 'on' ? 'intro' : ''} ${showNames ? '' : 'far'} ${focus ? 'has-focus' : ''} ${dragging ? 'dragging' : ''} ${liftOn ? 'lifting' : ''} ${inLens ? 'lensed' : ''}`}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onClick={(e) => { if (!dragging && !(e.target as HTMLElement).closest('button, a, aside, nav, input, .uv-ui')) { setSel(null); setPanel(null); } }}>
        <div className="uv-nebula" aria-hidden="true" />
        <Starfield speed={0.3} count={650} boost={warp} />

        <div className={`uv-world ${anim ? 'anim' : ''} ${moving ? 'moving' : ''}`} style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.s})`, ['--inv' as string]: 1 / view.s, ['--sw' as string]: sw, ['--burn' as string]: rd(0.25 + 0.75 * burn) }}>
          {svg}
          {fog}
          {orbs}
          {lift && lastRing && <span className="uv-wave" style={{ width: 2 * lastRing.r1, height: 2 * lastRing.r1, marginLeft: -lastRing.r1, marginTop: -lastRing.r1 }} aria-hidden="true" />}
          {peers}
          {U.rings.map((r) => (
            <span key={r.k} className="uv-pin" style={{ left: rd(-r.r1 * Math.cos(0.5)), top: rd(-r.r1 * Math.sin(0.5)) }}>
              <button type="button" className={`uv-rlab ${r.k < front ? 'done' : r.k === front ? (frontReady ? 'cur' : 'dim') : r.k === fogK ? 'fog' : 'far'} ${gate && r.k === front ? `boss ${frontReady && info.boss?.ready ? 'awake' : ''}` : ''}`}
                disabled={r.k === front && !frontReady}
                onClick={() => { setSel(null); if (gate && r.k === front) setPanel({ kind: 'gate' }); else { frameRing(r.k); if (r.k > front && !r.empty) setPanel({ kind: 'lv', k: r.k }); } }}
                aria-label={gate && r.k === front ? `${r.name} : valider le cycle (${bossName(front)})` : undefined}>
                {r.k === nR ? <><b>Thèse d’exercice</b><em>{r.name}</em></>
                  : <><b>{r.name}</b>{r.subtitle ? <em>{r.subtitle}</em> : null}</>}
                {gate && r.k === front && <i>⚔ {r.k === nR ? 'Soutenir la thèse' : 'Valider le cycle'}</i>}
                {r.k < front && <i>✦ {r.k === nR ? 'Docteur' : 'Cycle validé'}</i>}
              </button>
            </span>
          ))}
        </div>

        {news && news2 && (
          <>
            {news2.visible && <span className="uv-shoot" style={{ left: news2.x - 190, top: news2.y - 150 }} aria-hidden="true" />}
            <span className="uv-news uv-ui" role="status"><i aria-hidden="true">✦</i><b>{news.pseudo}</b> vient de franchir l’anneau « {ringTitle(ringOf(news.ring))} »</span>
          </>
        )}
        {lift && liftOn && (
          <div className="uv-toast uv-ui" role="status">
            <span className="uv-k">{bossName(prevK).toUpperCase()} · VAINCU</span>
            <b>Le brouillard se lève sur l’anneau « {ringTitle(ringOf(lift))} »</b>
            <span>{ringOf(lift).n} projets découverts{fogK ? ` · une nouvelle brume apparaît plus loin` : ''} · ton noyau continue de brûler</span>
          </div>
        )}

        <LensBar lens={lens} open={lensOpen} setOpen={setLensOpen} setLens={setLens} ues={data.ues.filter((u) => !u.hidden)} U={U} inLens={inLens} front={front} stOf={stOf} />
        {isAdmin && (
          <div className="uv-top uv-ui">
            <button type="button" className={`uv-admin ${reveal ? 'on' : ''}`} onClick={() => setReveal((r) => !r)}>{reveal ? 'Remettre la brume' : 'Bocal : voir sans brume'}</button>
            <button type="button" className={`uv-admin ${fakes ? 'on' : ''}`} onClick={() => setFakes((f) => !f)}>{fakes ? 'Retirer les étudiants fictifs' : 'Étudiants fictifs'}</button>
            <a className="uv-admin" href="/bocal/univers">Constructeur →</a>
          </div>
        )}



        {cur && !panel && cardAt && (
          <aside ref={cardRef} className={`uv-card near ${cardAt.side}`} key={cur.id} aria-live="polite" style={{ left: cardAt.left, top: cardAt.top, ['--mc' as string]: curMat?.color ?? cur.color }}><div className="uv-ci">
            <button type="button" className="x" onClick={() => { setSel(null); frameRing(Math.min(nR, realFront)); }} aria-label="Fermer et revenir à la vue du cycle">×</button>
            <span className="uv-k">{cur.ues.length ? `${cur.ues.map((id) => ueInfo[id]).filter(Boolean).map((u) => `${u.code} · S${u.semester ?? 3}`).join(' + ')} · ${YEAR_OF[ueInfo[cur.ues[0]]?.semester ?? 3]}` : ringTitle(ringOf(cur.k)).toUpperCase()}</span>
            <h2>{cur.title}</h2>
            <span className="mat">{cur.center ? 'Projet de départ' : curMat?.name ?? ''}</span>
            <NodeBody n={cur} st={stOf(cur.id)} p={progress[cur.id]} count={data.counts[cur.id] ?? 0} locked={isLocked(cur)}
              blockers={[...needsOf(cur), ...(gateOn && cur.k === 1 && !cur.center && !needsOf(cur).length ? [U.center!.id] : [])].filter((p) => U.byId[p] && stOf(p) !== 'ref').map((p) => U.byId[p])}
              core={cur.k === 1 && realFront > 1} start={cur.center} here={peerInfo.peers.filter((x) => x.item === cur.id && x.ring <= front)} />
          </div></aside>
        )}

        {panel?.kind === 'gate' && frontRing && (
          <aside className="uv-card wide" aria-live="polite"><div className="uv-ci">
            <button type="button" className="x" onClick={() => setPanel(null)} aria-label="Fermer">×</button>
            <span className="uv-k">PROJET DE CYCLE · {frontRing.name.toUpperCase()}</span>
            <h2>{bossName(front)}</h2>
            <GateBody ring={frontRing} next={U.rings.find((r) => r.k > front && !r.empty)} nodes={frontNodes} stOf={stOf} info={info} onPick={pick} />
          </div></aside>
        )}

        {lvK && (
          <aside className="uv-card wide" aria-live="polite"><div className="uv-ci">
            <button type="button" className="x" onClick={() => setPanel(null)} aria-label="Fermer">×</button>
            <span className="uv-k">LONGUE-VUE · {ringOf(lvK).name.toUpperCase()}{ringOf(lvK).subtitle ? ` · ${ringOf(lvK).subtitle}` : ''}</span>
            <h2>{lvK === fogK ? 'Ce qui t’attend dans la brume' : 'Loin dans la brume'}</h2>
            <LongueVue k={lvK} near={lvK === fogK} U={U} info={info} front={front} onGate={() => setPanel({ kind: 'gate' })} />
          </div></aside>
        )}
      </div>
    </div>
  );
}

/* ---------- la lentille des repères de la fac ---------- */
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const dateFr = (d: string) => { const [y, m, j] = d.split('-').map(Number); return `${j} ${MONTHS[(m || 1) - 1]}${y !== new Date().getFullYear() ? ` ${y}` : ''}`; };
function lensLabel(l: Lens, ues: UniUE[]) {
  if (!l) return 'aucun';
  if (l.kind === 'year') return l.v;
  if (l.kind === 'sem') return `S${l.v} · ${YEAR_OF[l.v]}`;
  const u = ues.find((x) => x.id === l.v);
  return u ? `${u.code} · ${u.title}` : 'UE';
}
function LensBar({ lens, open, setOpen, setLens, ues, U, inLens, front, stOf }: {
  lens: Lens; open: boolean; setOpen: (b: boolean) => void; setLens: (l: Lens) => void; ues: UniUE[]; U: U; inLens: Set<string> | null; front: number; stOf: (id: string) => St;
}) {
  const sems = [...new Set(ues.map((u) => u.semester ?? 3))].sort((a, b) => a - b);
  const years = [...new Set(sems.map((k) => YEAR_OF[k]))];
  const nodes = inLens ? U.nodes.filter((n) => inLens.has(n.id)) : [];
  const seen = nodes.filter((n) => n.k <= front);
  const fog = nodes.length - seen.length;
  const nova = seen.filter((n) => stOf(n.id) === 'ref').length;
  const exam = lens?.kind === 'ue' ? ues.find((u) => u.id === lens.v)?.exam_date : null;
  return (
    <div className="uv-lens uv-ui">
      <div className="lrow">
        <button type="button" className={`pick ${lens ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="k">REPÈRE</span><span className="v">{lensLabel(lens, ues)}</span><span aria-hidden="true">▾</span>
        </button>
        {lens && <button type="button" className="clr" onClick={() => setLens(null)} aria-label="Retirer le repère">×</button>}
      </div>
      {lens && (
        <span className="sum"><b>{nodes.length}</b> projet{nodes.length > 1 ? 's' : ''}{seen.length ? ` · ${nova} en Nova` : ''}{fog > 0 ? ` · ${fog} dans la brume` : ''}{exam ? ` · partiel le ${dateFr(exam)}` : ''}</span>
      )}
      {open && (
        <div className="menu" role="menu">
          {years.map((y) => (
            <div key={y} className="grp">
              <button type="button" className={`yr ${lens?.kind === 'year' && lens.v === y ? 'on' : ''}`} onClick={() => setLens({ kind: 'year', v: y })}>{y}</button>
              {sems.filter((k) => YEAR_OF[k] === y).map((k) => (
                <div key={k} className="sem">
                  <button type="button" className={`s ${lens?.kind === 'sem' && lens.v === k ? 'on' : ''}`} onClick={() => setLens({ kind: 'sem', v: k })}>S{k}</button>
                  <div className="ues">
                    {ues.filter((u) => (u.semester ?? 3) === k).map((u) => (
                      <button key={u.id} type="button" className={lens?.kind === 'ue' && lens.v === u.id ? 'on' : ''} onClick={() => setLens({ kind: 'ue', v: u.id })} title={u.title}>
                        <b>{u.code}</b> {u.title}{u.exam_date ? <em> · {dateFr(u.exam_date)}</em> : null}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function prevContent(U: U, k: number) {
  for (let j = k - 1; j >= 1; j--) if (!U.rings[j - 1].empty) return j;
  return Math.max(1, k - 1);
}

/** Rayon de l'orbite des étudiants d'un anneau : sur sa ligne (au-delà du dernier : près de la thèse). */
function orbitR(U: U, k: number) { return k > U.rings.length ? U.R + 100 : U.rings[k - 1].r1; }

/** Position à l'écran de l'avatar d'un étudiant (pour viser l'étoile filante). */
function peerScreen(U: U, info: UniInfo, n: UniInfo['recent'][number], v: View) {
  const peer = info.peers.find((p) => p.pseudo === n.pseudo);
  const k = peer?.ring ?? n.ring + 1;
  const r = orbitR(U, k);
  const a = ((hash(n.pseudo) % 360) * Math.PI) / 180;
  return { x: v.tx + Math.cos(a) * r * v.s, y: v.ty + Math.sin(a) * r * v.s, visible: !!peer };
}

/* ---------- anneaux et chemins (SVG, coordonnées du monde) ---------- */
const WorldSvg = memo(function WorldSvg({ U, front, ready, fogK, lift, sw, lit, isLocked, stOf, lens }: {
  U: U; front: number; ready: boolean; fogK: number | null; lift: number | null; sw: number; lit: Set<string>; isLocked: (n: UNode) => boolean; stOf: (id: string) => St; lens: Set<string> | null;
}) {
  const R = U.R + 340;
  return (
    <svg className="uv-svg" viewBox={`${-R} ${-R} ${2 * R} ${2 * R}`} style={{ left: -R, top: -R, width: 2 * R, height: 2 * R }} aria-hidden="true">
      {front <= U.rings.length && front > 1 && !U.rings[front - 1].empty && (() => { const r = U.rings[front - 1]; return <circle cx="0" cy="0" r={(r.r0 + r.r1) / 2} fill="none" stroke="rgba(55,138,221,.06)" strokeWidth={r.r1 - r.r0} />; })()}
      {U.rings.map((r) => {
        const cls = r.k < front ? 'done' : r.k === front ? (ready ? 'cur' : 'dim') : r.k === fogK ? 'fog' : 'far';
        const dash = cls === 'fog' || cls === 'dim' ? `${6 * sw} ${8 * sw}` : cls === 'far' ? `${1.5 * sw} ${9 * sw}` : undefined;
        const w = (cls === 'cur' ? 2.6 : cls === 'dim' ? 2 : cls === 'done' ? 2.4 : cls === 'fog' ? 2 : 1.6) * sw;
        // halo : un second trait large et pâle (pas de filtre : un filtre sur un si grand cercle fait sauter l'affichage)
        return (
          <g key={r.k}>
            {cls !== 'far' && cls !== 'fog' && cls !== 'dim' && <circle className={`uv-halo ${cls}`} cx="0" cy="0" r={r.r1} fill="none" strokeWidth={w * 5} />}
            <circle className={`uv-ring ${cls}`} cx="0" cy="0" r={r.r1} fill="none" strokeDasharray={dash} strokeWidth={w} />
          </g>
        );
      })}
      {U.links.filter((l) => U.byId[l.to].k <= front && U.byId[l.from].k <= front).map((l) => {
        const n = U.byId[l.to];
        const dead = isLocked(n);
        const on = stOf(l.to) !== 'none';
        return (
          <g key={l.id} className={`uv-lk ${dead ? 'dead' : 'acc'} ${on ? 'on' : ''} ${l.cross ? 'cross' : ''} ${l.trail ? 'trail' : ''} ${lens && lens.has(l.from) && lens.has(l.to) ? 'inlens' : ''} ${lit.has(l.id) ? 'lit' : ''} ${lift === n.k ? 'rvl' : ''}`}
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
    const mid = (r.r0 + r.r1) / 2, th = Math.max(160, r.r1 - r.r0);
    const n = Math.max(dense ? 20 : 10, Math.round((2 * Math.PI * mid) / (dense ? 150 : 280)));
    for (let i = 0; i < n; i++) {
      const h = hash(`${k}-${i}`);
      const a = (2 * Math.PI * i) / n + ((h % 100) / 100) * 0.2;
      const rr = mid + (((h >> 8) % 100) / 100 - 0.5) * th * 0.5;
      const d = Math.min(th, 420) * (dense ? 1.4 : 1.7) * (0.8 + ((h >> 16) % 40) / 100);
      const top = Math.abs(((a + Math.PI / 2 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);   // distance au haut de l'anneau
      out.push(<span key={`f${k}-${i}`} className={`uv-fog ${dense ? '' : 'thin'} ${cls}`} style={{ left: rd(Math.cos(a) * rr), top: rd(Math.sin(a) * rr), width: rd(d), height: rd(d), ['--dl' as string]: `${rd(1.1 + (Math.PI - top) * 0.5)}s` }} />);
    }
  };
  if (lift) {
    blobs(lift, true, 'lift');
    for (const n of U.nodes) if (n.k === lift) out.push(<span key={`g${n.id}`} className="uv-sil gone" style={{ left: n.x, top: n.y, ['--c' as string]: n.color, ['--dl' as string]: `${rd(1.9 + Math.abs(n.a + Math.PI / 2) * 0.9)}s` }} />);
  }
  if (fogK) {
    blobs(fogK, true, lift ? 'newfog' : '');
    for (const n of U.nodes) {
      if (n.k !== fogK || n.beacon) continue;
      out.push(<button key={`s${n.id}`} type="button" className={`uv-sil ${lift ? 'newfog' : ''}`} style={{ left: n.x, top: n.y, ['--c' as string]: n.color }} onClick={() => onOpen(fogK)} aria-label="Un projet dans la brume : sortir la longue-vue" />);
    }
    const r = U.rings[fogK - 1];
    out.push(<span key="lvb" className="uv-pin" style={{ left: rd(Math.cos(-1.22) * ((r.r0 + r.r1) / 2)), top: rd(Math.sin(-1.22) * ((r.r0 + r.r1) / 2)) }}><button type="button" className="uv-lvhint" onClick={() => onOpen(fogK)}>🔭 Longue-vue</button></span>);
  }
  for (const r of U.rings) if (r.k > front && r.k !== fogK && !r.empty) blobs(r.k, false, '');
  for (const n of U.nodes) {
    if (!n.beacon || n.k <= front) continue;
    out.push(
      <button key={`p${n.id}`} type="button" className="uv-pin uv-phare" style={{ left: n.x, top: n.y }} onClick={() => onOpen(n.k)} aria-label={`Phare : ${n.title}`}>
        <i /><b>{n.name.toUpperCase()} · {U.rings[n.k - 1].name.toUpperCase()}</b>
      </button>,
    );
  }
  return <>{out}</>;
});

/* ---------- les astres découverts ---------- */
const Orbs = memo(function Orbs({ U, front, lift, hover, sel, progress, counts, isLocked, stOf, lens, onHover, onPick }: {
  U: U; front: number; lift: number | null; hover: string | null; sel: string | null; progress: Record<string, ItemProgress>; counts: Record<string, number>; lens: Set<string> | null;
  isLocked: (n: UNode) => boolean; stOf: (id: string) => St; onHover: (id: string | null) => void; onPick: (n: UNode) => void;
}) {
  return (
    <>
      {U.nodes.filter((n) => n.k <= front).map((n) => {
        const st = stOf(n.id), p = progress[n.id], locked = isLocked(n);
        const blocker = needsOf(n).map((x) => U.byId[x]).find((x) => x && stOf(x.id) !== 'ref');
        const tip = locked ? `Verrouillé · valide d’abord « ${blocker?.name ?? 'le projet précédent'} »` : st !== 'none' ? `${ST_LABEL[st]} · ${p?.pct ?? 0} %${p?.pale ? ' · il pâlit' : ''}` : 'Éteint';
        const wmax = Math.max(...n.name.split(/\s+/).map((w) => w.length));
        const long = wmax >= 12;
        // le nom le plus grand possible : selon le mot le plus long (l'astre fait 78 px)
        const fs = wmax <= 4 ? 20 : wmax <= 6 ? 18 : wmax <= 8 ? 16 : 14.5;   // au-delà, le mot se coupe (césure)
        const c = counts[n.id] ?? 0;
        const mat = U.branches.find((b) => b.key === n.branch);
        return (
          <button key={n.id} type="button"
            className={`uv-nd ${st} ${n.center ? 'center' : ''} ${p?.pale ? 'pale' : ''} ${locked ? 'locked' : 'acc'} ${hover === n.id ? 'hot' : ''} ${sel === n.id ? 'sel' : ''} ${lift === n.k ? 'rv' : ''} ${lens?.has(n.id) ? 'inlens' : ''}`}
            style={{ left: n.x, top: n.y, ['--t' as string]: n.center ? 1 : n.tier === 3 ? 2 : n.tier === 2 ? 1.5 : 1, ['--c' as string]: n.color, ['--p' as string]: p?.pct ?? 0, ['--d' as string]: `${rd(Math.min(2.6, 0.25 + n.r / 1500))}s`,
                     ['--dl' as string]: `${rd(2 + Math.abs(n.a + Math.PI / 2) * 0.9)}s`, ['--fl' as string]: `${rd(-(n.r % 7))}s` }}
            onMouseEnter={locked ? undefined : () => onHover(n.id)} onMouseLeave={locked ? undefined : () => onHover(null)}
            onFocus={locked ? undefined : () => onHover(n.id)} onBlur={locked ? undefined : () => onHover(null)}
            onClick={(e) => { e.stopPropagation(); if (!locked) onPick(n); }}
            aria-disabled={locked || undefined} tabIndex={locked ? -1 : undefined} aria-label={`${n.title}, ${tip}${c ? `, ${c} inscrits` : ''}`}>
            {st === 'app' && !locked && <span className="pr" />}
            <span className="orb"><span className={`nm ${long ? 'sm' : ''}`} lang="fr" style={n.center ? undefined : { fontSize: fs }}>{n.name}</span></span>
            <span className="tip" style={{ ['--mc' as string]: mat?.color ?? n.color }}><span className="tc">
              <b>{n.title}</b>
              {mat && !n.center ? <span className="mat">{mat.name}</span> : <span className="mat">Projet de départ</span>}
              {st !== 'none' && <span className="st">{tip}</span>}
            </span></span>
          </button>
        );
      })}
    </>
  );
});

/* ---------- les autres étudiants, en orbite lente sur l'anneau où ils se trouvent (la brume cache les autres) ---------- */

const Peers = memo(function Peers({ U, info, front, sel }: { U: U; info: UniInfo; front: number; sel: string | null }) {
  const list = (info.peers ?? []).filter((p) => p.ring <= front);
  // qui travaille sur quel astre (seulement les astres qu'on voit)
  const onNode: Record<string, string[]> = {};
  for (const p of list) { const n = p.item ? U.byId[p.item] : null; if (n && n.k <= front) (onNode[n.id] ??= []).push(p.pseudo); }
  const out: React.ReactNode[] = [];
  for (const p of list) {
    const col = PEER_COLORS[hash(p.pseudo + '#') % PEER_COLORS.length];
    const n = p.item ? U.byId[p.item] : null;
    const at = n && n.k <= front ? n : null;
    const where = at ? `travaille sur ${at.title}` : p.ring > U.rings.length ? 'univers traversé' : U.rings[p.ring - 1].name;
    // autour d'un astre : un petit hexagone, sans nom (les pseudos s'affichent quand on ouvre l'astre)
    const mini = !!at && at.id !== sel;
    const avatar = (
      <a className={`uv-peer ${mini ? 'mini' : ''}`} href={`/profil/${encodeURIComponent(p.pseudo)}`} style={{ ['--pc' as string]: col }}
        aria-label={`Voir le profil de ${p.pseudo} (${where})`}>
        <i>{p.pseudo.slice(0, 2).toUpperCase()}</i>
        <span className="pk"><b>{p.pseudo}</b><em>Niv. {levelOf(p.xp ?? 0).level}</em></span>
      </a>
    );
    if (at) {
      // en orbite autour de l'astre sur lequel il travaille, réparti avec les autres
      const mates = onNode[at.id];
      const idx = mates.indexOf(p.pseudo);
      const r = rd((at.center ? 90 : 42 * (TIER_SCALE[at.tier] ?? 1)) + (mini ? 12 : 28));
      const per = 40;
      const deg = (idx * 360) / mates.length + (hash(at.id) % 360);
      out.push(
        <span key={p.pseudo} className="uv-orbit on" style={{ left: at.x, top: at.y, ['--per' as string]: `${per}s`, ['--del' as string]: `${rd(-(deg / 360) * per)}s` }}>
          <span className="uv-peerpos" style={{ left: r }}>{avatar}</span>
        </span>,
      );
    } else {
      // connecté mais posé nulle part : il déambule lentement dans son anneau
      const ring = p.ring <= U.rings.length ? U.rings[p.ring - 1] : null;
      const lo = ring ? ring.r0 + 70 : U.R + 60, hi = ring ? Math.max(lo + 40, ring.r1 - 70) : U.R + 220;
      const h = hash(p.pseudo);
      const ra = rd(lo + (h % 1000) / 1000 * (hi - lo)), rb = rd(lo + ((h >> 10) % 1000) / 1000 * (hi - lo));
      const per = 700 + (h % 500);                       // un tour en 12 à 20 minutes
      const deg = h % 360;
      out.push(
        <span key={p.pseudo} className="uv-orbit" style={{ ['--per' as string]: `${per}s`, ['--del' as string]: `${rd(-(deg / 360) * per)}s`, ['--dir' as string]: h % 2 ? 'reverse' : 'normal' }}>
          <span className="uv-peerpos wander" style={{ left: ra, ['--dx' as string]: `${rd(rb - ra)}px`, ['--wp' as string]: `${45 + (h % 50)}s` }}>{avatar}</span>
        </span>,
      );
    }
  }
  return <>{out}</>;
});

/* ---------- contenus des panneaux ---------- */
function NodeBody({ n, st, p, count, locked, blockers, core, start, here }: { n: UNode; st: St; p?: ItemProgress; count: number; locked: boolean; blockers: UNode[]; core: boolean; start: boolean; here: UniInfo['peers'] }) {
  const pct = p?.pct ?? 0;
  const [all, setAll] = useState(false);
  const hx = (x: UniInfo['peers'][number]) => (
    <a key={x.pseudo} href={`/profil/${encodeURIComponent(x.pseudo)}`} className="hx" title={`${x.pseudo} · niveau ${levelOf(x.xp ?? 0).level}`}
      style={{ ['--pc' as string]: PEER_COLORS[hash(x.pseudo + '#') % PEER_COLORS.length] }}>{x.pseudo.slice(0, 2).toUpperCase()}</a>
  );
  return (
    <>
      <div className="nrow">
        <span className="ring" style={{ ['--p' as string]: pct }}><b>{pct}<small>%</small></b></span>
        <div className="meta">
          <span className={`chip ${st}`}>{ST_LABEL[st]}</span>
          {n.teacher && <span className="dim">{n.teacher}</span>}
          <span className="hint">{st === 'none' ? '' : p?.pale ? 'Il pâlit : reviens le réviser' : st === 'app' ? `Éclat à ${p?.bright ?? 60} %` : st === 'cor' ? `Nova à ${p?.master ?? 85} %` : 'Validé'}</span>
        </div>
      </div>
      <div className="who">
        <span className="wl"><b>{count}</b> inscrit{count > 1 ? 's' : ''}</span>
        <span className="wl now">{here.length > 0 && <i className="live" aria-hidden="true" />}<b>{here.length}</b> en ce moment</span>
        {here.length > 0 && (
          <span className="hxs">
            {(all ? here : here.slice(0, 5)).map(hx)}
            {!all && here.length > 5 && <button type="button" className="hx more" onClick={() => setAll(true)} aria-label={`Voir les ${here.length} étudiants`}>+{here.length - 5}</button>}
          </span>
        )}
      </div>
      {start && <p className="msg core">Le projet de départ : toutes les branches de l’odontologie partent d’ici. Allume-le en Nova pour les ouvrir.</p>}
      {core && !start && <p className="msg core">Un astre du noyau : la base de ta pratique. Garde-le en Nova en le révisant de temps en temps.</p>}
      {locked
        ? <p className="msg">Verrouillé : valide d’abord {blockers.length ? blockers.map((b) => `« ${b.title} »`).join(', ') : 'le projet précédent'} (en Nova) pour ouvrir ce projet.</p>
        : <a href={`/cours/${n.id}`} className="uv-launch"><span className="in" aria-hidden="true" /><span className="sheen" aria-hidden="true" /><span className="tx">{p ? 'Reprendre le projet' : 'Voir le projet'}</span><span className="chev" aria-hidden="true"><i>›</i><i>›</i><i>›</i></span></a>}
    </>
  );
}

function GateBody({ ring, next, nodes, stOf, info, onPick }: { ring: URing; next?: URing; nodes: UNode[]; stOf: (id: string) => St; info: UniInfo; onPick: (n: UNode) => void }) {
  const left = nodes.filter((n) => stOf(n.id) !== 'ref');
  const done = nodes.length - left.length;
  const boss = info.boss && info.boss.ring === ring.k ? info.boss : null;
  const def = info.rings.find((r) => r.ring === ring.k);
  const pass = def?.pass ?? 70, direct = def?.direct ?? 80, xp = def?.xp ?? 500;
  const wait = boss?.direct_wait ?? 0;
  const h = Math.ceil(wait / 3600);
  const where = next ? `l’anneau « ${next.name} »` : 'la fin de l’univers';
  return (
    <>
      <div className="gbar"><span style={{ width: `${nodes.length ? (100 * done) / nodes.length : 0}%` }} /></div>
      <span className="small"><b>{done}/{nodes.length}</b> projets en Nova{boss?.ready ? ` · ${boss.questions} QCM dans l’arène` : ''}</span>
      {left.length > 0 && (
        <ul className="left">
          {left.slice(0, 7).map((n) => (
            <li key={n.id}><button type="button" onClick={() => onPick(n)}><i style={{ background: n.color }} /><span>{n.title}</span><em>{ST_LABEL[stOf(n.id)]}</em></button></li>
          ))}
          {left.length > 7 && <li className="more">et {left.length - 7} autre{left.length - 7 > 1 ? 's' : ''}</li>}
        </ul>
      )}
      {!boss?.ready ? (
        <p className="msg">Ce boss se prépare : il lui faut au moins 5 QCM. En attendant, {where} s’ouvre dès que tous les projets sont en Nova.</p>
      ) : boss.gold ? (
        <>
          <p className="msg">Tous tes projets brillent en Nova. Le boss garde {where} : {def?.questions ?? 20} QCM pris dans tout l’anneau, {pass} % pour passer, +{xp} XP.</p>
          <a className="go boss" href={`/holygraph/boss/${ring.k}`}>⚔ Affronter le boss →</a>
        </>
      ) : (
        <>
          <p className="msg">Valide les {left.length} projet{left.length > 1 ? 's' : ''} restant{left.length > 1 ? 's' : ''} pour affronter le boss dans les règles ({pass} %) et ouvrir {where}.
            Tu arrives en cours de route ? Le défi direct t’ouvre l’anneau d’un coup, mais il faut {direct} % et tu n’as qu’un essai par jour.</p>
          {wait > 0
            ? <span className="go off">Défi direct : prochain essai dans {h} h</span>
            : <a className="go ghost" href={`/holygraph/boss/${ring.k}?direct=1`}>Tenter le défi direct ({direct} %) →</a>}
        </>
      )}
      {boss?.last && <span className="small dim">Dernier combat : {boss.last.score} % {boss.last.won ? '· gagné' : '· perdu'}{boss.last.direct ? ' (défi direct)' : ''}</span>}
    </>
  );
}

function LongueVue({ k, near, U, info, front, onGate }: { k: number; near: boolean; U: U; info: UniInfo; front: number; onGate: () => void }) {
  const st = info.stats?.find((s) => s.ring === k);
  const ring = U.rings[k - 1];
  const ues = U.labels.filter((l) => l.k === k);
  const beacons = U.nodes.filter((n) => n.k === k && n.beacon);
  const nThere = info.counts?.[String(k)] ?? 0;
  const frontRing = front <= U.rings.length ? U.rings[front - 1] : null;
  return (
    <>
      <div className="kv">
        <div><b>{st?.items ?? ring.n}</b><span>projets</span></div>
        <div><b>{ues.length}</b><span>UE</span></div>
        <div><b>{(st?.xp ?? 0).toLocaleString('fr-FR')}</b><span>XP à gagner</span></div>
      </div>
      {near && ues.length > 0 && <div className="chips">{ues.map((s) => <span key={s.id}>{s.code} · {s.title}</span>)}</div>}
      {beacons.length > 0 && (
        <>
          <span className="uv-k">PHARE{beacons.length > 1 ? 'S' : ''}</span>
          {beacons.map((b) => <span key={b.id} className="small">✦ <b>{b.title}</b> brille à travers la brume.</span>)}
        </>
      )}
      <span className="uv-k">ILS Y SONT DÉJÀ</span>
      <span className="small dim">{nThere > 0 ? `${nThere} étudiant${nThere > 1 ? 's' : ''}, cachés par la brume.` : 'Personne pour l’instant : sois le premier à lever la brume.'}</span>
      <div className="sep" />
      {frontRing && (
        <>
          <span className="small dim">{near
            ? `Pour dissiper la brume : vaincs le boss de l’anneau « ${frontRing.name} »${info.boss?.gold ? '' : ', après avoir validé tous ses projets (ou en défi direct)'}.`
            : 'Il faudra d’abord franchir les anneaux qui t’en séparent.'}</span>
          <button type="button" className="go" onClick={onGate}>Voir la porte · {frontRing.name} →</button>
        </>
      )}
    </>
  );
}

const CSS = `
.uv-wrap{display:flex;flex-direction:column}
.uv-head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
.uv-head h1{margin:4px 0 0;font-size:26px;letter-spacing:-.01em}
.uv-k{font:700 10.5px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.uv-stats{display:flex;gap:22px;flex-wrap:wrap;font-size:13px;color:#9DBDDC}
.uv-stats b{color:#FFFFFF;font-size:17px;margin-right:4px}
.uv-stats .warn{color:#F5C77E}
main:has(.uv-wrap){max-width:none!important;padding:0!important;gap:0!important}
.uv-view{--mx:0;--my:0;position:relative;height:calc(100dvh / var(--z,1) - 65px);min-height:520px;overflow:hidden;overscroll-behavior:none;contain:paint;background:radial-gradient(ellipse at 50% 50%,#0C2742 0%,#07192D 55%,#05121F 100%);font-family:Inter,system-ui,sans-serif;color:#FFFFFF;user-select:none;cursor:grab;touch-action:none}
.uv-view.dragging{cursor:grabbing}
.uv-nebula{position:absolute;inset:-60px;pointer-events:none;background:radial-gradient(ellipse 40% 30% at 22% 30%,rgba(55,138,221,.10),transparent 70%),radial-gradient(ellipse 35% 28% at 82% 70%,rgba(139,133,240,.07),transparent 70%)}
.uv-world{position:absolute;left:0;top:0;width:0;height:0;transform-origin:0 0}
.uv-world.moving{will-change:transform}
.uv-world.anim{transition:transform .9s cubic-bezier(.65,0,.25,1)}
.uv-svg{position:absolute;overflow:visible;pointer-events:none}
.uv-ring{stroke:#1E3A5C}
.uv-ring.done{stroke:#EF9F27}
.uv-ring.cur{stroke:#5AA2E8}
.uv-ring.dim{stroke:rgba(176,194,214,.75)}
.uv-ring.fog{stroke:rgba(176,194,214,.75)}
.uv-halo{stroke-opacity:.16}
.uv-halo.done{stroke:#EF9F27;stroke-opacity:.28}.uv-halo.cur{stroke:#378ADD;stroke-opacity:.3}
.uv-halo.dim{stroke:#B0C2D6;stroke-opacity:.1}.uv-halo.fog{stroke:#B0C2D6;stroke-opacity:.1}
.uv-ring.far{stroke:rgba(150,168,190,.65)}
.uv-lk .base{stroke:#24609A;transition:stroke .3s,opacity .3s}
.uv-lk.acc .base{stroke:color-mix(in srgb,var(--c,#378ADD) 60%,#1B3E63);opacity:.95}
.uv-lk.dead .base{stroke:#6E737B;opacity:.9}
.uv-lk .flow{stroke:#85B7EB;opacity:0}
.uv-lk.on.acc .flow{opacity:.35}
.uv-lk.cross.acc .base{stroke:color-mix(in srgb,var(--c,#378ADD) 45%,#F5C77E)}
.uv-lk.lit .base{stroke:var(--c,#85B7EB);filter:drop-shadow(0 0 5px var(--c,#378ADD))}
.uv-lk.lit .flow{opacity:1;stroke:color-mix(in srgb,var(--c,#85B7EB) 40%,#FFFFFF);animation:uvflow 2.4s linear infinite}
.has-focus .uv-lk:not(.lit){opacity:.35}
@keyframes uvflow{to{stroke-dashoffset:-140}}
/* le cœur */
.uv-core{position:absolute;left:0;top:0;width:220px;height:220px;margin:-110px 0 0 -110px;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;background:radial-gradient(circle at 40% 35%,#FFFBEA,#FFD27A 35%,#EF9F27 65%,#9A5A0E 92%);box-shadow:0 0 36px rgba(255,190,90,calc(.35 + .6 * var(--burn,.5)));color:#3A2405;pointer-events:none;filter:saturate(calc(.55 + .45 * var(--burn,.5)));animation:uvburn 5s ease-in-out infinite}
.uv-core .k{font:700 12px 'JetBrains Mono',monospace;letter-spacing:.2em}
.uv-core b{font:700 52px 'JetBrains Mono',monospace;line-height:1}.uv-core b small{font-size:22px}
.uv-core span{font:700 13px Inter,sans-serif;letter-spacing:.04em}
@keyframes uvburn{50%{transform:scale(1.04)}}
.uv-nd{scale:var(--t,1)}
.uv-nd .tip{scale:calc(1 / var(--t,1))}
.uv-nd.center{width:180px;height:180px;margin:-90px 0 0 -90px;z-index:2}
.uv-nd.center .orb{width:160px;height:160px}
.uv-nd.center .nm{width:130px;font-size:17px;-webkit-line-clamp:4}
.uv-nd.center .pr{width:184px;height:184px;-webkit-mask:radial-gradient(circle,transparent 88px,#000 89px);mask:radial-gradient(circle,transparent 88px,#000 89px)}
.far .uv-nd.center .nm{opacity:1}
.uv-nd.center .tip{bottom:190px}
.uv-bl{position:absolute;left:0;top:0;transform:translate(-50%,-50%);font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;text-transform:uppercase;white-space:nowrap;color:color-mix(in srgb,var(--c) 70%,#FFFFFF);padding:2px 8px;border-radius:999px;background:rgba(5,18,31,.8);pointer-events:none}
.uv-lk.trail .base{stroke-width:calc(1.6px * var(--sw,1));opacity:.75}
.uv-lens{position:absolute;left:16px;top:14px;display:flex;flex-direction:column;align-items:flex-start;gap:6px;max-width:min(560px,calc(100% - 300px))}
.uv-lens .lrow{display:flex;gap:6px}
.uv-lens .pick{display:flex;align-items:center;gap:8px;min-height:36px;padding:0 12px;border-radius:999px;border:none;background:rgba(7,25,45,.82);box-shadow:inset 0 0 0 1px #24486E;color:#CFE3F7;font:600 13px Inter,sans-serif;cursor:pointer;max-width:100%}
.uv-lens .pick .k{font:700 9.5px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#6F8FB0}
.uv-lens .pick .v{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.uv-lens .pick:hover{box-shadow:inset 0 0 0 1px #85B7EB;color:#FFFFFF}
.uv-lens .pick.on{background:#FFFFFF;color:#0B2540;box-shadow:0 0 24px rgba(255,255,255,.25)}.uv-lens .pick.on .k{color:#378ADD}
.uv-lens .clr{width:36px;height:36px;border-radius:50%;border:none;background:rgba(7,25,45,.82);box-shadow:inset 0 0 0 1px #24486E;color:#CFE3F7;font-size:18px;cursor:pointer}
.uv-lens .sum{padding:4px 12px;border-radius:999px;background:rgba(7,25,45,.82);font-size:12.5px;color:#9DBDDC}
.uv-lens .sum b{color:#FFFFFF}
.uv-lens .menu{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:8px;background:rgba(11,37,64,.97);box-shadow:0 0 0 1px #24486E,0 20px 40px rgba(0,0,0,.5);max-height:60vh;overflow:auto;min-width:320px}
.uv-lens .grp{display:flex;flex-direction:column;gap:4px}
.uv-lens .menu button{border:none;background:transparent;color:#CFE3F7;font:500 13px Inter,sans-serif;text-align:left;cursor:pointer;border-radius:4px;padding:5px 8px}
.uv-lens .menu button:hover{background:#17375A;color:#FFFFFF}
.uv-lens .menu button.on{background:#FFFFFF;color:#0B2540}
.uv-lens .yr{font:700 11px 'JetBrains Mono',monospace!important;letter-spacing:.14em;color:#85B7EB!important}
.uv-lens .yr.on{color:#0B2540!important}
.uv-lens .sem{display:grid;grid-template-columns:44px 1fr;gap:4px;align-items:start}
.uv-lens .s{font:700 12px 'JetBrains Mono',monospace!important}
.uv-lens .ues{display:flex;flex-direction:column}
.uv-lens .ues b{font:700 11px 'JetBrains Mono',monospace;color:#85B7EB;margin-right:4px}.uv-lens .ues button.on b{color:#378ADD}
.uv-lens .ues em{font-style:normal;color:#F5C77E;font-size:12px}
.lensed .uv-nd:not(.inlens){opacity:.1;filter:grayscale(1)}
.lensed .uv-nd.inlens .orb{outline:2px solid rgba(255,255,255,.85);outline-offset:5px}
.lensed .uv-lk:not(.inlens){opacity:.06}
.lensed .uv-bl{opacity:.35}
/* étiquettes des anneaux et des UE (taille constante à l'écran) */
.uv-pin{position:absolute;width:0;height:0;transform:scale(var(--inv));transform-origin:0 0}
.uv-rlab{position:absolute;left:0;top:0;border:none;font-family:inherit;cursor:pointer;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:1px;white-space:nowrap;padding:5px 14px 6px;isolation:isolate;--bc:#24486E;--bg:rgba(5,18,31,.9);background:var(--bc);clip-path:polygon(0 0,calc(100% - 9px) 0,100% 9px,100% 100%,9px 100%,0 calc(100% - 9px));color:#6F8FB0}
.uv-rlab::before{content:"";position:absolute;inset:1px;z-index:-1;background:var(--bg);clip-path:polygon(0 0,calc(100% - 8.6px) 0,100% 8.6px,100% 100%,8.6px 100%,0 calc(100% - 8.6px))}
.uv-rlab:hover{--bc:#85B7EB;color:#FFFFFF}
.uv-rlab b{font:700 11px 'JetBrains Mono',monospace;letter-spacing:.14em;text-transform:uppercase}
.uv-rlab em{font-style:normal;font-size:10.5px;opacity:.85}
.uv-rlab i{font:700 10px 'JetBrains Mono',monospace;font-style:normal;letter-spacing:.06em;margin-top:3px;padding:2px 8px;clip-path:polygon(5px 0,100% 0,100% calc(100% - 5px),calc(100% - 5px) 100%,0 100%,0 5px);background:rgba(239,159,39,.16);color:#F5C77E}
.uv-rlab.boss{--bc:#EF9F27}
.uv-rlab.boss:hover{--bc:#FFFFFF}
.uv-rlab.boss.awake::after{content:"";position:absolute;inset:0;z-index:-1;background:#EF9F27;opacity:0;animation:uvbossl 2.2s ease-in-out infinite}.uv-rlab.boss.awake i{background:#EF9F27;color:#3A2405}
.uv-rlab.done i{background:transparent;padding:0}
.uv-rlab.done{color:#F5C77E;--bc:rgba(239,159,39,.7)}.uv-rlab.cur{color:#FFFFFF;--bg:#185FA5;--bc:#378ADD}.uv-rlab.fog{color:#C9D6E3;--bc:#5B6F86}.uv-rlab.far{color:#A9B7C6;--bc:#46586D}
.uv-rlab.dim{color:#C9D6E3;--bg:rgba(5,18,31,.9);--bc:#5B6F86}
.uv-rlab.dim{cursor:default;pointer-events:none}
.uv-rlab.dim i{background:rgba(133,160,190,.12);color:#8EA2B8}
.uv-uel{position:absolute;left:0;top:0;transform:translate(-50%,-50%);font:700 10px 'JetBrains Mono',monospace;letter-spacing:.08em;text-transform:uppercase;color:#9DBDDC!important;white-space:nowrap;padding:3px 9px;border-radius:999px;background:rgba(7,25,45,.85);box-shadow:inset 0 0 0 1px #24486E;text-decoration:none}
.uv-uel:hover{color:#FFFFFF!important;box-shadow:inset 0 0 0 1px #85B7EB}
/* les astres */
.uv-nd{position:absolute;width:88px;height:88px;margin:-44px 0 0 -44px;padding:0;border:none;background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-family:Inter,sans-serif;outline:none;transition:opacity .35s}
.uv-nd .orb{position:relative;width:78px;height:78px;border-radius:50%;display:flex;align-items:center;justify-content:center;transition:transform .35s cubic-bezier(.3,1.6,.5,1),box-shadow .3s;animation:uvfloat 6s ease-in-out infinite;animation-delay:var(--fl)}
.uv-nd.none .orb{background:radial-gradient(circle at 35% 30%,#2A4D74,#10304F 75%);box-shadow:inset 0 0 0 1px #24486E}
.uv-nd.app .orb{background:radial-gradient(circle at 35% 30%,#85B7EB,#378ADD 50%,#0C447C);box-shadow:0 0 14px rgba(55,138,221,.55)}
.uv-nd.cor .orb{background:radial-gradient(circle at 35% 30%,#FFFFFF,#85B7EB 55%,#378ADD);box-shadow:0 0 22px rgba(133,183,235,.8)}
.uv-nd.ref .orb{background:radial-gradient(circle at 35% 30%,#FFF3C4,#EF9F27 55%,#8A5A0B);box-shadow:0 0 24px rgba(239,159,39,.8)}
.uv-nd .nm{width:76px;text-align:center;font:700 13px/1.12 Inter,sans-serif;letter-spacing:-.01em;hyphens:auto;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;color:#FFFFFF;pointer-events:none;transition:opacity .25s}
.uv-nd .nm.sm{font-size:11px}
.uv-nd.center .nm.sm{font-size:15px}
.uv-nd.none .nm{color:#E6F1FB}.uv-nd.cor .nm{color:#0B2540;font-weight:700}.uv-nd.ref .nm{color:#3A2405;font-weight:700}
.uv-nd.acc .orb::before{content:"";position:absolute;inset:-4px;border-radius:50%;box-shadow:0 0 0 2px var(--c,#85B7EB),0 0 16px color-mix(in srgb,var(--c,#85B7EB) 70%,transparent);opacity:.85;pointer-events:none;transition:opacity .3s}
.uv-nd.acc.hot .orb::before{opacity:1;box-shadow:0 0 0 2.5px var(--c,#85B7EB),0 0 26px var(--c,#85B7EB)}
.uv-nd.locked{cursor:default}
.uv-nd.locked .orb{filter:grayscale(1) brightness(.78);box-shadow:inset 0 0 0 1px #24486E}
.uv-nd.locked .orb::before{content:"";position:absolute;inset:-4px;border-radius:50%;box-shadow:0 0 0 2px #C4CFDB;pointer-events:none}
.uv-nd.locked .nm{color:#FFFFFF}
.uv-nd.locked .tip{display:none}
.uv-nd.pale .orb{filter:saturate(.45) brightness(.7)}
.uv-nd .pr{position:absolute;width:90px;height:90px;border-radius:50%;background:conic-gradient(#85B7EB calc(var(--p) * 1%),rgba(133,183,235,.14) 0);-webkit-mask:radial-gradient(circle,transparent 42px,#000 43px);mask:radial-gradient(circle,transparent 42px,#000 43px)}
.uv-nd.hot{z-index:4}
.uv-nd.acc .orb::after{content:"";position:absolute;inset:-2px;border-radius:50%;border:2px solid var(--c,#85B7EB);opacity:0;pointer-events:none}
.uv-nd.acc.center .orb::after{border-color:#F5C77E}
.uv-nd.acc.hot .orb::after{animation:uvripple 1.6s ease-out infinite;will-change:transform,opacity}
@keyframes uvripple{0%{opacity:.9;transform:scale(1)}100%{opacity:0;transform:scale(2.4)}}
.uv-nd.hot .orb{transform:scale(1.14)}
.uv-nd.hot.none .nm,.uv-nd.hot.app .nm{color:#FFFFFF}
.uv-nd .tip{position:absolute;bottom:98px;left:50%;transform:translate(-50%,6px) scale(var(--inv));transform-origin:50% 100%;display:block;width:max-content;max-width:250px;opacity:0;pointer-events:none;transition:opacity .2s;z-index:3;filter:drop-shadow(0 0 10px color-mix(in srgb,var(--mc,#85B7EB) 45%,transparent)) drop-shadow(0 8px 16px rgba(0,0,0,.5))}
.uv-nd .tc{position:relative;isolation:isolate;display:flex;flex-direction:column;gap:3px;align-items:flex-start;text-align:left;line-height:1.3;padding:8px 18px 9px 13px;color:#FFFFFF;background:linear-gradient(135deg,color-mix(in srgb,var(--mc,#85B7EB) 85%,#FFFFFF),rgba(36,72,110,.9) 45%,rgba(36,72,110,.9) 60%,var(--mc,#85B7EB));clip-path:polygon(0 0,calc(100% - 11px) 0,100% 11px,100% 100%,11px 100%,0 calc(100% - 11px))}
.uv-nd .tc::before{content:"";position:absolute;inset:1px;z-index:-2;clip-path:polygon(0 0,calc(100% - 10.6px) 0,100% 10.6px,100% 100%,10.6px 100%,0 calc(100% - 10.6px));background:radial-gradient(120% 160% at 0% 120%,color-mix(in srgb,var(--mc,#378ADD) 30%,transparent),transparent 60%),linear-gradient(180deg,rgba(16,48,79,.97),rgba(6,22,39,.97))}
.uv-nd .tip b{font:700 14px Inter,sans-serif;color:#FFFFFF}
.uv-nd .tip .mat{font:700 11px 'JetBrains Mono',monospace;letter-spacing:.12em;text-transform:uppercase;color:color-mix(in srgb,var(--mc) 80%,#FFFFFF);text-shadow:0 0 10px color-mix(in srgb,var(--mc) 70%,transparent)}
.uv-nd .tip .st{font:600 10px 'JetBrains Mono',monospace;color:#85B7EB;opacity:.85}
.uv-nd .tc::after{content:"";position:absolute;inset:1px;z-index:-1;clip-path:inherit;pointer-events:none;background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--mc) 22%,transparent) 50%,transparent);background-size:200% 100%;animation:uvbeam 2.6s linear infinite}
.uv-nd .tip::after{content:"";position:absolute;left:50%;top:100%;width:2px;height:16px;margin-left:-1px;pointer-events:none;background:linear-gradient(var(--mc),transparent);box-shadow:0 0 8px var(--mc)}
@keyframes uvbeam{from{background-position:100% 0}to{background-position:-100% 0}}
.uv-nd.hot .tip{opacity:1}
.uv-nd.sel .tip{opacity:0}
.uv-nd.sel .orb{box-shadow:0 0 0 3px #FFFFFF,0 0 30px rgba(255,255,255,.6)}
.has-focus .uv-nd:not(.hot):not(.sel){opacity:.5}
@keyframes uvfloat{0%,100%{translate:0 0}50%{translate:0 -3px}}
.far .uv-nd .nm{opacity:0}
.far .uv-nd .orb{animation:none}
.far .uv-nd .pr{display:none}
.far .uv-nd .tip{bottom:70px}
/* la porte */
@keyframes uvbossl{50%{opacity:.35}}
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
@keyframes uvtw{50%{transform:scale(1.35);opacity:.8}}
/* les autres étudiants : une orbite très lente */
.uv-orbit{position:absolute;left:0;top:0;width:0;height:0;will-change:transform;animation:uvspin var(--per) linear infinite;animation-direction:var(--dir,normal);animation-delay:var(--del);pointer-events:none}
.uv-peerpos{position:absolute;top:0;width:0;height:0}
.uv-peer.mini{translate:-50% -8px;transform-origin:50% 8px}
.uv-peer.mini i{width:18px;height:16px;font-size:0}
.uv-peer.mini i::before{inset:2px}
.uv-peer.mini:hover i{transform:scale(1.5)}
.uv-peerpos.wander{animation:uvwander var(--wp,60s) ease-in-out infinite alternate}
@keyframes uvwander{to{transform:translateX(var(--dx,0px))}}
.uv-orbit.on{z-index:5}
.uv-peer{position:absolute;left:0;top:0;display:flex;flex-direction:column;align-items:center;gap:3px;translate:-50% -17px;transform-origin:50% 17px;animation:uvcounter var(--per) linear infinite;animation-direction:var(--dir,normal);animation-delay:var(--del)}
.uv-peer i{position:relative;isolation:isolate;flex:none;width:40px;height:35px;display:flex;align-items:center;justify-content:center;font:800 13px Inter,sans-serif;font-style:normal;color:#0B2540;background:#E6F1FB;clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%)}
.uv-peer i::before{content:"";position:absolute;inset:2px;z-index:-1;background:var(--pc,#85B7EB);clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%)}
.uv-peer{pointer-events:auto;cursor:pointer;text-decoration:none}
.uv-peer i{transition:transform .25s cubic-bezier(.3,1.6,.5,1)}
.uv-peer:hover,.uv-peer:focus-visible{z-index:6;animation-play-state:paused;filter:drop-shadow(0 0 8px var(--pc,#85B7EB))}
.uv-orbit:has(.uv-peer:hover),.uv-orbit:has(.uv-peer:focus-visible){animation-play-state:paused;z-index:6}
.uv-peer:hover i,.uv-peer:focus-visible i{transform:scale(1.3)}
.uv-peer:hover .pk,.uv-peer:focus-visible .pk{opacity:1;transform:translateX(-50%) scale(var(--inv))}
.uv-peer:focus-visible{outline:none}
.uv-peer .pk{position:absolute;top:100%;left:50%;margin-top:4px;transform-origin:50% 0;transform:translate(-50%,-3px) scale(var(--inv));opacity:0;transition:opacity .2s,transform .2s;pointer-events:none;
  display:flex;flex-direction:column;align-items:center;gap:0;white-space:nowrap;text-align:center;text-shadow:0 0 6px #07192D,0 0 10px #07192D,0 0 14px #07192D}
.uv-peer .pk b{font:700 11.5px Inter,sans-serif;color:#FFFFFF}
.uv-peer .pk em{font:700 9.5px 'JetBrains Mono',monospace;font-style:normal;letter-spacing:.06em;color:color-mix(in srgb,var(--pc,#85B7EB) 75%,#FFFFFF)}
@keyframes uvspin{to{transform:rotate(360deg)}}
@keyframes uvcounter{from{rotate:0deg}to{rotate:-360deg}}
/* étoile filante et nouvelles */
.uv-shoot{position:absolute;width:200px;height:2px;border-radius:2px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.95));transform-origin:100% 50%;transform:rotate(38deg);box-shadow:0 0 10px #FFFFFF;pointer-events:none;animation:uvshoot 1.4s cubic-bezier(.3,.6,.4,1) both}
.uv-shoot::after{content:"";position:absolute;right:-3px;top:-3px;width:8px;height:8px;border-radius:50%;background:#FFFFFF;box-shadow:0 0 14px #FFFFFF,0 0 30px #85B7EB}
@keyframes uvshoot{0%{opacity:0;translate:-120px -100px}20%{opacity:1}80%{opacity:1}100%{opacity:0;translate:0 0}}
.uv-news{position:absolute;left:50%;bottom:72px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;padding:8px 16px;border-radius:999px;background:rgba(7,25,45,.92);box-shadow:inset 0 0 0 1px #24486E;font-size:13px;color:#CFE3F7;white-space:nowrap;z-index:7;animation:uvin .5s ease both}
.uv-news i{font-style:normal;color:#FFD08A}.uv-news b{color:#FFFFFF}
@keyframes uvin{from{opacity:0;transform:translate(-50%,-8px)}to{opacity:1;transform:translate(-50%,0)}}
/* interface */
.uv-ui{z-index:6}
.uv-top{position:absolute;right:16px;top:14px;display:flex;align-items:flex-start;gap:8px;pointer-events:none}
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
.uv-admin{display:inline-flex;align-items:center;text-decoration:none}
.uv-admin.on{background:#EF9F27;color:#3A2405;border-style:solid}
.uv-rail{position:absolute;left:16px;top:66px;display:flex;flex-direction:column;gap:2px;padding:10px;border-radius:6px;background:rgba(7,25,45,.88);box-shadow:inset 0 0 0 1px #24486E;max-height:calc(100% - 140px);overflow:auto}
.uv-rail .uv-k{font-size:9.5px;padding:0 6px 6px}
.uv-rail button{display:flex;align-items:center;gap:10px;min-height:30px;padding:0 8px;border:none;border-radius:4px;background:transparent;color:#6F8FB0;font:600 12px Inter,sans-serif;text-align:left;cursor:pointer;white-space:nowrap}
.uv-rail button{flex-direction:column;align-items:flex-start;gap:0;min-height:42px;padding:4px 10px}
.uv-rail button span{font:700 12.5px Inter,sans-serif}
.uv-rail button em{font-style:normal;font-size:11px;opacity:.85}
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
.uv-card{position:absolute;right:16px;top:64px;z-index:8;width:320px;max-height:calc(100% - 150px);display:flex;padding:1.5px;isolation:isolate;cursor:default;
  background:linear-gradient(135deg,color-mix(in srgb,var(--mc,#85B7EB) 75%,#24486E),#24486E 40%,#24486E 62%,color-mix(in srgb,var(--mc,#378ADD) 85%,#24486E));
  clip-path:polygon(0 0,calc(100% - 24px) 0,100% 24px,100% 100%,24px 100%,0 calc(100% - 24px));filter:drop-shadow(0 20px 40px rgba(0,0,0,.55));animation:uvcard .45s cubic-bezier(.2,.8,.2,1) both;--dx:16px}
.uv-ci{position:relative;flex:1;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#24486E transparent;display:flex;flex-direction:column;gap:12px;padding:20px 22px 22px;
  clip-path:polygon(0 0,calc(100% - 23.4px) 0,100% 23.4px,100% 100%,23.4px 100%,0 calc(100% - 23.4px));
  background:radial-gradient(140% 90% at 0% 110%,color-mix(in srgb,var(--mc,#378ADD) 22%,transparent),transparent 55%),repeating-linear-gradient(0deg,rgba(133,183,235,.035) 0 1px,transparent 1px 4px),linear-gradient(180deg,rgba(14,44,74,.97),rgba(6,22,39,.98))}
.uv-card.near{right:auto;width:320px;max-height:none;transform:translateY(-50%);animation:uvnear .4s .15s cubic-bezier(.2,.8,.2,1) both}
.uv-card.near.l{--dx:-16px}
@keyframes uvnear{from{opacity:0;translate:var(--dx) 0}to{opacity:1;translate:0 0}}
.uv-card .mat{margin-top:-6px;font:700 11px 'JetBrains Mono',monospace;letter-spacing:.14em;text-transform:uppercase;color:color-mix(in srgb,var(--mc,#85B7EB) 80%,#FFFFFF);text-shadow:0 0 10px color-mix(in srgb,var(--mc,#85B7EB) 70%,transparent)}
.uv-launch{all:unset;box-sizing:border-box;position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;gap:14px;min-height:54px;padding:0 20px;cursor:pointer;isolation:isolate;
  clip-path:polygon(15px 0,100% 0,100% calc(100% - 15px),calc(100% - 15px) 100%,0 100%,0 15px);background:linear-gradient(120deg,#85B7EB,#378ADD 45%,#85B7EB);
  font:700 12.5px 'JetBrains Mono',monospace;letter-spacing:.18em;text-transform:uppercase;color:#EAF4FF!important;text-shadow:0 0 12px rgba(133,183,235,.8);transition:filter .25s,transform .2s}
.uv-launch .in{position:absolute;inset:1.5px;z-index:-1;clip-path:polygon(14px 0,100% 0,100% calc(100% - 14px),calc(100% - 14px) 100%,0 100%,0 14px);
  background:radial-gradient(120% 140% at 50% 120%,rgba(55,138,221,.55),rgba(10,34,60,.96) 60%),repeating-linear-gradient(0deg,rgba(133,183,235,.06) 0 1px,transparent 1px 4px)}
.uv-launch .sheen{position:absolute;inset:0;z-index:-1;background:linear-gradient(100deg,transparent 30%,rgba(255,255,255,.28) 50%,transparent 70%);transform:translateX(-120%);animation:uvsheen 3.6s ease-in-out infinite}
@keyframes uvsheen{0%,55%{transform:translateX(-120%)}100%{transform:translateX(120%)}}
.uv-launch .chev{display:inline-flex;gap:1px;font-size:18px;letter-spacing:0}
.uv-launch .chev i{font-style:normal;opacity:.25;animation:uvchev 1.4s infinite}
.uv-launch .chev i:nth-child(2){animation-delay:.18s}.uv-launch .chev i:nth-child(3){animation-delay:.36s}
@keyframes uvchev{40%{opacity:1;color:#FFFFFF}}
.uv-launch:hover{filter:brightness(1.2) drop-shadow(0 0 14px rgba(133,183,235,.55));transform:translateY(-1px)}
.uv-launch:focus-visible{outline:2px solid #FFFFFF;outline-offset:3px}
.uv-card.wide{width:350px}
@keyframes uvcard{from{opacity:0;translate:16px 0}to{opacity:1;translate:0 0}}
.uv-card .x{position:absolute;right:10px;top:8px;width:32px;height:32px;border:none;background:transparent;color:#9DBDDC;font-size:22px;line-height:1;cursor:pointer;border-radius:4px}
.uv-card .x:hover{color:#FFFFFF;background:#17375A}
.uv-card h2{margin:0;padding-right:28px;font-size:21px;line-height:1.2;letter-spacing:-.01em}
.uv-card .nrow{display:flex;align-items:center;gap:16px}
.uv-card .ring{flex:none;width:72px;height:72px;border-radius:36px;background:conic-gradient(#85B7EB calc(var(--p) * 1%),#17375A 0);display:flex;align-items:center;justify-content:center;position:relative}
.uv-card .ring::before{content:"";position:absolute;inset:6px;border-radius:50%;background:#0B2540}
.uv-card .ring b{position:relative;font:700 20px 'JetBrains Mono',monospace}.uv-card .ring small{font-size:11px;color:#9DBDDC;margin-left:1px}
.uv-card .meta{display:flex;flex-direction:column;gap:6px;font-size:13px;color:#CFE3F7}
.uv-card .chip{align-self:flex-start;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;background:#17375A;color:#CFE3F7}
.uv-card .chip.app{background:#378ADD;color:#FFFFFF}.uv-card .chip.cor{background:#85B7EB;color:#0B2540}.uv-card .chip.ref{background:#EF9F27;color:#0B2540}
.uv-card .hint,.uv-card .dim{font-size:11.5px;color:#7F9DBB}
.uv-card .small{font-size:12.5px;color:#CFE3F7;line-height:1.45}
.uv-card .small.dim{color:#9DBDDC}
.uv-card .msg.core{background:rgba(239,159,39,.12);color:#F5C77E}
.uv-card .msg{margin:0;padding:12px 14px;border-radius:0;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,10px 100%,0 calc(100% - 10px));background:#10304F;color:#CFE3F7;font-size:13px;line-height:1.5}
.uv-card .go{min-height:46px;border-radius:0;clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px);border:none;background:#FFFFFF;color:#0B2540!important;font:700 14px Inter,sans-serif;display:flex;align-items:center;justify-content:center;text-decoration:none;cursor:pointer}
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
.uv-card .who{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:10px 0;border-top:1px solid rgba(36,72,110,.7);border-bottom:1px solid rgba(36,72,110,.7)}
.uv-card .wl{display:flex;align-items:center;gap:5px;font-size:12.5px;color:#9DBDDC}.uv-card .wl b{font:700 13px 'JetBrains Mono',monospace;color:#FFFFFF}
.uv-card .wl .live{width:7px;height:7px;border-radius:50%;background:#3FCF8E;box-shadow:0 0 8px #3FCF8E}
.uv-card .hxs{display:flex;flex-wrap:wrap;align-items:center;gap:3px;margin-left:-4px}
.uv-card .hx{position:relative;isolation:isolate;width:30px;height:26px;display:flex;align-items:center;justify-content:center;font:800 9.5px Inter,sans-serif;color:#0B2540!important;text-decoration:none;background:#E6F1FB;border:none;padding:0;cursor:pointer;clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%);transition:transform .2s}
.uv-card .hx::before{content:"";position:absolute;inset:1.5px;z-index:-1;background:var(--pc,#85B7EB);clip-path:inherit}
.uv-card .hx:hover{transform:scale(1.15)}
.uv-card .hx.more{--pc:#17375A;color:#CFE3F7!important;font:700 10px 'JetBrains Mono',monospace;background:#24486E}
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
.uv-toast{position:absolute;right:16px;top:64px;z-index:9;display:flex;flex-direction:column;gap:4px;padding:16px 20px;border-radius:8px;background:rgba(11,37,64,.96);box-shadow:inset 0 0 0 1px #378ADD,0 0 30px rgba(55,138,221,.45);max-width:340px;font-size:12.5px;color:#9DBDDC;animation:uvtoast .5s ease 3.8s both}
.uv-toast b{font-size:20px;color:#FFFFFF}
@keyframes uvtoast{from{opacity:0;transform:translateY(-10px)}to{opacity:1;transform:none}}
@media (max-width:900px){.uv-rail,.uv-legend{display:none}.uv-find{width:auto;flex:1}.uv-crumb{display:none}.uv-card{left:12px;right:12px;width:auto!important}.uv-card.near{left:12px!important;top:auto!important;bottom:12px;transform:none}}
@media (prefers-reduced-motion: reduce){.uv-view *,.uv-view *::before,.uv-view *::after{animation:none!important;transition:none!important}.uv-nd.rv,.uv-lk.rvl{opacity:1}.uv-fog.newfog,.uv-sil.newfog{opacity:.85}}
`;
