'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Graph, ItemType } from '@/lib/hg-layout';

export type DragPhase = 'start' | 'move' | 'end';
type Grab = { kind: 'node' | 'mod'; id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean; pid: number };
type Pan = { sx: number; sy: number; vx: number; vy: number; pid: number };
type View = { x: number; y: number; w: number; h: number };

const ORB = 39;           // rayon d'un astre, comme sur le vrai holy graph (78 px pour 1320 de large)
const HUB_R = 75;
const MAX_ZOOM = 5;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Aperçu SVG d'un holy graph : constructeur du bocal (astres nommés, zoom) et miniatures. */
export default function HGPreview({ graph, code, title, selected, selectedMod, onSelect, onSelectMod, onDrag, labels = true, hubLabel = true, zoomable = false }: {
  graph: Graph; code?: string; title?: string; selected?: string | null; selectedMod?: string | null; onSelect?: (id: string) => void; onSelectMod?: (id: string) => void;
  /** glisser un astre (node) ou le losange d'une matière (mod) ; x, y dans le repère du graphe */
  onDrag?: (kind: 'node' | 'mod', id: string, x: number, y: number, phase: DragPhase) => void;
  labels?: boolean; hubLabel?: boolean; zoomable?: boolean;
}) {
  const { hub } = graph;
  const B = graph.box ?? { x: 0, y: 0, w: graph.w, h: graph.h };
  const svg = useRef<SVGSVGElement>(null);
  // le cadre « tout voir » prend la forme de la zone d'affichage : pas de bandes vides, le graphe reste centré
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = svg.current;
    if (!el || !zoomable) return;
    const ro = new ResizeObserver(([e]) => { const r = e.contentRect; if (r.width > 0 && r.height > 0) setBox({ w: r.width, h: r.height }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [zoomable]);
  const base: View = { x: B.x - 60, y: B.y, w: B.w + 120, h: B.h };
  const frozen = useRef<View | null>(null);   // pendant un glisser, le cadre ne bouge pas
  const fullLive: View = (() => {
    if (!zoomable || !box) return base;
    // cadre autour des astres, avec de la place tout autour pour en glisser plus loin
    const R = 170;
    const pts = [...graph.nodes.map((n) => ({ x: n.x, y: n.y, r: ORB + R })), ...graph.mods.map((m) => ({ x: m.x, y: m.y, r: R })), { x: hub.x, y: hub.y, r: HUB_R + R }];
    const x0 = Math.min(...pts.map((q) => q.x - q.r)), x1 = Math.max(...pts.map((q) => q.x + q.r));
    const y0 = Math.min(...pts.map((q) => q.y - q.r)), y1 = Math.max(...pts.map((q) => q.y + q.r));
    const c = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const a = box.w / box.h, b = c.w / c.h;
    return a > b ? { x: c.x - (c.h * a - c.w) / 2, y: c.y, w: c.h * a, h: c.h } : { x: c.x, y: c.y - (c.w / a - c.h) / 2, w: c.w, h: c.w / a };
  })();
  const grab = useRef<Grab | null>(null);
  const pan = useRef<Pan | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const full = frozen.current ?? fullLive;
  const [vbRaw, setVb] = useState<View | null>(null);   // null = tout voir
  const vb = vbRaw ?? full;
  const zoom = full.w / vb.w;

  /* ---------- zoom ---------- */
  const fit = useCallback((v: View): View => {
    const ww = clamp(v.w, full.w / MAX_ZOOM, full.w), hh = (ww * full.h) / full.w;
    return { w: ww, h: hh, x: clamp(v.x, full.x, full.x + full.w - ww), y: clamp(v.y, full.y, full.y + full.h - hh) };
  }, [full.w, full.h, full.x, full.y]);
  const zoomAt = useCallback((factor: number, px?: number, py?: number) => {
    setVb((cur) => {
      const v = cur ?? full;
      const cx = px ?? v.x + v.w / 2, cy = py ?? v.y + v.h / 2;
      const nw = clamp(v.w / factor, full.w / MAX_ZOOM, full.w), r = nw / v.w;
      return nw >= full.w - 0.5 ? null : fit({ w: nw, h: (nw * full.h) / full.w, x: cx - (cx - v.x) * r, y: cy - (cy - v.y) * r });
    });
  }, [fit, full]);
  const toLocal = (cx: number, cy: number) => {
    const m = svg.current?.getScreenCTM();
    if (!svg.current || !m) return { x: 0, y: 0 };
    const p = svg.current.createSVGPoint(); p.x = cx; p.y = cy;
    const r = p.matrixTransform(m.inverse());
    return { x: r.x, y: r.y };
  };
  // molette : Ctrl / ⌘ (ou pincement du pavé tactile) zoome sous le curseur ; une fois zoomé, la molette déplace la vue
  useEffect(() => {
    const el = svg.current;
    if (!el || !zoomable) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const p = toLocal(e.clientX, e.clientY);
        zoomAt(Math.exp(-e.deltaY * 0.0025), p.x, p.y);
      } else if (zoom > 1.01) {
        e.preventDefault();
        const r = el.getBoundingClientRect(), s = vb.w / r.width;
        setVb((v) => (v ? fit({ ...v, x: v.x + (e.shiftKey ? e.deltaY : e.deltaX) * s, y: v.y + (e.shiftKey ? 0 : e.deltaY) * s }) : v));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomable, zoomAt, zoom, vb.w, fit]);
  useEffect(() => {
    if (!zoomable) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAt(1.3); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomAt(1 / 1.3); }
      else if (e.key === '0') { e.preventDefault(); setVb(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---------- glisser un astre, déplacer la vue ---------- */
  const down = (kind: 'node' | 'mod', id: string, x: number, y: number) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const p = toLocal(e.clientX, e.clientY);
    grab.current = { kind, id, dx: x - p.x, dy: y - p.y, sx: e.clientX, sy: e.clientY, moved: false, pid: e.pointerId };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const bgDown = (e: React.PointerEvent) => {
    if (!zoomable || e.button !== 0 || zoom <= 1.01) return;
    pan.current = { sx: e.clientX, sy: e.clientY, vx: vb.x, vy: vb.y, pid: e.pointerId };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setPanning(true);
  };
  const move = (e: React.PointerEvent) => {
    const pn = pan.current;
    if (pn && pn.pid === e.pointerId) {
      const r = svg.current!.getBoundingClientRect(), s = vb.w / r.width;
      setVb((v) => (v ? fit({ ...v, x: pn.vx - (e.clientX - pn.sx) * s, y: pn.vy - (e.clientY - pn.sy) * s }) : v));
      return;
    }
    const g = grab.current;
    if (!g || !onDrag || g.pid !== e.pointerId) return;
    if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 4) return;
    const p = toLocal(e.clientX, e.clientY);
    if (!g.moved) { g.moved = true; frozen.current = full; setDragging(g.id); onDrag(g.kind, g.id, p.x + g.dx, p.y + g.dy, 'start'); }
    onDrag(g.kind, g.id, p.x + g.dx, p.y + g.dy, 'move');
  };
  const up = (e: React.PointerEvent) => {
    if (pan.current?.pid === e.pointerId) { pan.current = null; setPanning(false); return; }
    const g = grab.current;
    grab.current = null;
    if (!g || g.pid !== e.pointerId) return;
    if (g.moved && onDrag) {
      const p = toLocal(e.clientX, e.clientY);
      frozen.current = null;
      onDrag(g.kind, g.id, p.x + g.dx, p.y + g.dy, 'end'); setDragging(null); return;
    }
    if (g.kind === 'node') onSelect?.(g.id); else onSelectMod?.(g.id);
  };
  const interactive = !!(onSelect || onDrag);
  const cursor = (id: string) => (onDrag ? (dragging === id ? 'grabbing' : 'grab') : interactive ? 'pointer' : 'default');

  /* ---------- miniature (sans noms) ---------- */
  if (!labels) {
    const r = 9;
    const nodeShape = (t: ItemType, x: number, y: number, c: string) => {
      if (t === 'tp') return <rect x={x - r} y={y - r} width={2 * r} height={2 * r} rx={3} fill={c} />;
      if (t === 'ed') return <rect x={x - r * 0.85} y={y - r * 0.85} width={1.7 * r} height={1.7 * r} rx={2} transform={`rotate(45 ${x} ${y})`} fill={c} />;
      if (t === 'el') return <circle cx={x} cy={y} r={r - 1.5} fill="#06182B" stroke={c} strokeWidth={3.5} />;
      return <circle cx={x} cy={y} r={r} fill={c} />;
    };
    return (
      <svg viewBox={`${base.x} ${base.y} ${base.w} ${base.h}`} width="100%" height="100%" role="img" aria-label={`Holy graph ${code ?? ''}`} style={{ display: 'block', userSelect: 'none' }}>
        {graph.links.map((l) => <line key={l.id} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={l.kind === 'chain' ? '#FFFFFF' : l.color} strokeOpacity={l.kind === 'chain' ? 0.85 : l.kind === 'hub' ? 0.55 : 0.45} strokeWidth={l.kind === 'chain' ? 2 : 1.4} />)}
        <circle cx={hub.x} cy={hub.y} r={36} fill="#0B2540" stroke="#378ADD" strokeWidth={1.5} strokeDasharray="3 6" />
        <circle cx={hub.x} cy={hub.y} r={28} fill="#10304F" />
        {graph.mods.map((m) => <rect key={m.id} x={m.x - 7} y={m.y - 7} width={14} height={14} transform={`rotate(45 ${m.x} ${m.y})`} fill="#06182B" stroke={m.color} strokeWidth={2.2} />)}
        {graph.nodes.map((n) => <g key={n.id}>{nodeShape(n.type, n.x, n.y, n.color)}</g>)}
      </svg>
    );
  }

  /* ---------- constructeur : rendu du vrai holy graph ---------- */
  const shorten = (x1: number, y1: number, x2: number, y2: number, d: number) => {
    const L = Math.hypot(x2 - x1, y2 - y1) || 1;
    return { x2: x2 - ((x2 - x1) / L) * d, y2: y2 - ((y2 - y1) / L) * d };
  };
  return (
    <div className={`hgp ${zoomable ? 'zoomable' : ''}`}>
      <style>{CSS}</style>
      <svg ref={svg} viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} width="100%" height="100%" role="img" aria-label={`Holy graph ${code ?? ''}`}
        style={{ display: 'block', touchAction: interactive ? 'none' : undefined, userSelect: 'none', cursor: panning ? 'grabbing' : zoom > 1.01 ? 'grab' : 'default' }}
        onPointerDown={bgDown} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <defs>
          <radialGradient id="hgp-off" cx="35%" cy="30%" r="75%"><stop offset="0" stopColor="#2A4D74" /><stop offset="1" stopColor="#10304F" /></radialGradient>
          <radialGradient id="hgp-hub" cx="40%" cy="35%" r="70%"><stop offset="0" stopColor="#17375A" /><stop offset="1" stopColor="#0B2540" /></radialGradient>
          <filter id="hgp-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="10" /></filter>
          <marker id="hgp-ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#FFFFFF" /></marker>
        </defs>
        <rect x={full.x - full.w} y={full.y - full.h} width={full.w * 3} height={full.h * 3} fill="transparent" />
        {zoomable && (
          <g pointerEvents="none">
            <rect x={B.x} y={B.y} width={B.w} height={B.h} rx={18} fill="rgba(6,24,43,.35)" stroke="#24486E" strokeDasharray="6 8" />
            <text x={B.x + 14} y={B.y + 22} fill="#4F6F90" style={{ font: "700 10px 'JetBrains Mono', monospace", letterSpacing: '.12em' }}>CADRE VU PAR LES ÉTUDIANTS · S&apos;AGRANDIT SI TU PLACES UN ASTRE AU-DELÀ</text>
          </g>
        )}
        <ellipse cx={hub.x} cy={hub.y} rx="590" ry="400" fill="none" stroke="#13355A" strokeDasharray="2 8" pointerEvents="none" />
        <ellipse cx={hub.x} cy={hub.y} rx="290" ry="200" fill="none" stroke="#13355A" strokeDasharray="1 6" pointerEvents="none" />
        <g pointerEvents="none">
          {graph.links.map((l) => {
            if (l.kind === 'chain') {
              const e = shorten(l.x1, l.y1, l.x2, l.y2, ORB + 3);
              return <line key={l.id} x1={l.x1} y1={l.y1} x2={e.x2} y2={e.y2} stroke="#FFFFFF" strokeOpacity={0.85} strokeWidth={2} markerEnd="url(#hgp-ar)" />;
            }
            return <line key={l.id} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={l.kind === 'hub' ? l.color : '#24609A'} strokeOpacity={l.kind === 'hub' ? 0.7 : 0.9} strokeWidth={1.5} />;
          })}
        </g>

        <g pointerEvents="none">
          <circle cx={hub.x} cy={hub.y} r={HUB_R + 6} fill="#378ADD" opacity={0.18} filter="url(#hgp-glow)" />
          <circle cx={hub.x} cy={hub.y} r={HUB_R} fill="url(#hgp-hub)" />
          <circle cx={hub.x} cy={hub.y} r={HUB_R - 3} fill="none" stroke="#378ADD" strokeWidth={1.5} strokeDasharray="3 7" />
          <circle cx={hub.x} cy={hub.y} r={62} fill="none" stroke="#17375A" strokeWidth={5} />
          {hubLabel && (
            <foreignObject x={hub.x - 56} y={hub.y - 40} width={112} height={80}>
              <div className="hgp-hub"><span className="k">{code}</span><span className="n">{title}</span><span className="p">0 % maîtrisé</span></div>
            </foreignObject>
          )}
        </g>

        {graph.mods.map((m) => {
          const on = selectedMod === m.id;
          return (
            <g key={m.id} onPointerDown={interactive ? down('mod', m.id, m.x, m.y) : undefined} style={{ cursor: cursor(m.id) }}>
              {interactive && <circle cx={m.x} cy={m.y} r={16} fill="transparent" />}
              {(dragging === m.id || on) && <circle cx={m.x} cy={m.y} r={18} fill="none" stroke={m.color} strokeOpacity={0.7} strokeDasharray="3 4" />}
              <rect x={m.x - 6} y={m.y - 6} width={12} height={12} transform={`rotate(45 ${m.x} ${m.y})`} fill={on ? m.color : '#06182B'} stroke={m.color} strokeWidth={2} />
              {on && <text x={m.x} y={m.y + 30} textAnchor="middle" fill={m.color} style={{ font: "700 10px 'JetBrains Mono', monospace", letterSpacing: '.1em', textTransform: 'uppercase', paintOrder: 'stroke', stroke: '#07192D', strokeWidth: 4 }}>{m.label}</text>}
              <title>{m.label}</title>
            </g>
          );
        })}

        {graph.nodes.map((n) => {
          const sel = selected === n.id;
          const long = Math.max(0, ...n.name.split(/\s+/).map((x) => x.length)) >= 12;
          return (
            <g key={n.id} onPointerDown={interactive ? down('node', n.id, n.x, n.y) : undefined} style={{ cursor: cursor(n.id) }}>
              {sel && <circle cx={n.x} cy={n.y} r={ORB + 10} fill={n.color} opacity={0.35} filter="url(#hgp-glow)" />}
              <circle cx={n.x} cy={n.y} r={ORB} fill={n.type === 'el' ? '#06182B' : 'url(#hgp-off)'} stroke={sel ? '#FFFFFF' : n.color} strokeOpacity={sel ? 1 : 0.75} strokeWidth={sel ? 3 : n.type === 'el' ? 4 : 1.5} />
              {sel && <circle cx={n.x} cy={n.y} r={ORB + 7} fill="none" stroke={n.color} strokeOpacity={0.7} strokeWidth={1.5} strokeDasharray="4 4" />}
              <foreignObject x={n.x - 34} y={n.y - 34} width={68} height={68} pointerEvents="none">
                <div className={`hgp-nm ${long ? 'sm' : ''} ${sel ? 'on' : ''}`} lang="fr"><span>{n.name}</span></div>
              </foreignObject>
              <title>{n.title && n.title !== n.name ? `${n.title} (astre : ${n.name})` : n.name}</title>
            </g>
          );
        })}
      </svg>
      {zoomable && (
        <div className="hgp-zoom" role="group" aria-label="Zoom">
          <button type="button" onClick={() => zoomAt(1 / 1.3)} disabled={zoom <= 1.01} aria-label="Dézoomer">−</button>
          <button type="button" className="pct" onClick={() => setVb(null)} title="Tout voir (0)">{Math.round(zoom * 100)} %</button>
          <button type="button" onClick={() => zoomAt(1.3)} disabled={zoom >= MAX_ZOOM - 0.01} aria-label="Zoomer">+</button>
        </div>
      )}
    </div>
  );
}

const CSS = `
.hgp{position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center}
.ued-canvas>.hgp{position:absolute;inset:0}
.hgp-nm{width:68px;height:68px;display:flex;align-items:center;justify-content:center;text-align:center}
.hgp-nm span{font:600 9.5px/1.18 Inter,sans-serif;letter-spacing:-.01em;color:#9DBDDC;hyphens:auto;-webkit-hyphens:auto;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.hgp-nm.sm span{font-size:8.6px}
.hgp-nm.on span{color:#FFFFFF;font-weight:700}
.hgp-hub{width:112px;height:80px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;text-align:center;color:#FFFFFF;font-family:Inter,sans-serif}
.hgp-hub .k{font:700 11px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.hgp-hub .n{font-size:14px;font-weight:700;line-height:1.15;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.hgp-hub .p{font-size:11px;color:#CFE3F7}
.hgp-zoom{position:absolute;right:10px;bottom:10px;display:flex;align-items:center;gap:2px;padding:3px;border-radius:999px;background:rgba(6,24,43,.88);box-shadow:0 0 0 1px #24486E}
.hgp-zoom button{all:unset;cursor:pointer;min-width:30px;height:30px;border-radius:999px;display:flex;align-items:center;justify-content:center;font:700 16px Inter,sans-serif;color:#CFE3F7}
.hgp-zoom button.pct{min-width:58px;font:700 11px 'JetBrains Mono',monospace}
.hgp-zoom button:hover:not(:disabled){background:#17375A;color:#FFFFFF}
.hgp-zoom button:disabled{opacity:.35;cursor:default}
.hgp-zoom button:focus-visible{outline:2px solid #85B7EB}
`;
