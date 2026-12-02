'use client';
import { useRef, useState } from 'react';
import type { Graph, ItemType } from '@/lib/hg-layout';

export type DragPhase = 'start' | 'move' | 'end';
type Grab = { kind: 'node' | 'mod'; id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean; pid: number };

/** Aperçu SVG d'un holy graph (constructeur du bocal et miniatures). */
export default function HGPreview({ graph, code, title, selected, onSelect, onSelectMod, onDrag, labels = true, hubLabel = true }: {
  graph: Graph; code?: string; title?: string; selected?: string | null; onSelect?: (id: string) => void; onSelectMod?: (id: string) => void;
  /** glisser un astre (node) ou le losange d'une matière (mod) ; x, y dans le repère du graphe */
  onDrag?: (kind: 'node' | 'mod', id: string, x: number, y: number, phase: DragPhase) => void;
  labels?: boolean; hubLabel?: boolean;
}) {
  const { w, h, hub } = graph;
  const svg = useRef<SVGSVGElement>(null);
  const grab = useRef<Grab | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const toLocal = (e: React.PointerEvent) => {
    const m = svg.current?.getScreenCTM();
    if (!svg.current || !m) return { x: 0, y: 0 };
    const p = svg.current.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
    const r = p.matrixTransform(m.inverse());
    return { x: r.x, y: r.y };
  };
  const down = (kind: 'node' | 'mod', id: string, x: number, y: number) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const p = toLocal(e);
    grab.current = { kind, id, dx: x - p.x, dy: y - p.y, sx: e.clientX, sy: e.clientY, moved: false, pid: e.pointerId };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g || !onDrag || g.pid !== e.pointerId) return;
    if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 4) return;
    const p = toLocal(e);
    if (!g.moved) { g.moved = true; setDragging(g.id); onDrag(g.kind, g.id, p.x + g.dx, p.y + g.dy, 'start'); }
    onDrag(g.kind, g.id, p.x + g.dx, p.y + g.dy, 'move');
  };
  const up = (e: React.PointerEvent) => {
    const g = grab.current;
    grab.current = null;
    if (!g || g.pid !== e.pointerId) return;
    if (g.moved && onDrag) { const p = toLocal(e); onDrag(g.kind, g.id, p.x + g.dx, p.y + g.dy, 'end'); setDragging(null); return; }
    if (g.kind === 'node') onSelect?.(g.id); else onSelectMod?.(g.id);
  };
  const interactive = !!(onSelect || onDrag);
  const r = labels ? 11 : 9;
  const nodeShape = (t: ItemType, x: number, y: number, c: string) => {
    if (t === 'tp') return <rect x={x - r} y={y - r} width={2 * r} height={2 * r} rx={3} fill={c} />;
    if (t === 'ed') return <rect x={x - r * 0.85} y={y - r * 0.85} width={1.7 * r} height={1.7 * r} rx={2} transform={`rotate(45 ${x} ${y})`} fill={c} />;
    if (t === 'el') return <circle cx={x} cy={y} r={r - 1.5} fill="#06182B" stroke={c} strokeWidth={3.5} />;
    return <circle cx={x} cy={y} r={r} fill={c} />;
  };
  return (
    <svg ref={svg} viewBox={`-60 0 ${w + 120} ${h}`} width="100%" height="100%" role="img" aria-label={`Holy graph ${code ?? ''}`}
      style={{ display: 'block', touchAction: interactive ? 'none' : undefined, userSelect: 'none' }} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <defs>
        <filter id="hgp-gl" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="2.6" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        <marker id="hgp-ar" viewBox="0 0 10 10" refX="20" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#FFFFFF" /></marker>
      </defs>
      {graph.links.map((l) => (
        <line key={l.id} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2}
          stroke={l.kind === 'chain' ? '#FFFFFF' : l.color} strokeOpacity={l.kind === 'chain' ? 0.85 : l.kind === 'hub' ? 0.55 : 0.45}
          strokeWidth={l.kind === 'chain' ? 2 : 1.4} markerEnd={l.kind === 'chain' && labels ? 'url(#hgp-ar)' : undefined} />
      ))}
      <circle cx={hub.x} cy={hub.y} r={labels ? 54 : 36} fill="#0B2540" stroke="#378ADD" strokeWidth={1.5} strokeDasharray="3 6" />
      <circle cx={hub.x} cy={hub.y} r={labels ? 46 : 28} fill="#10304F" />
      {hubLabel && labels && (
        <>
          <text x={hub.x} y={hub.y - 4} textAnchor="middle" style={{ font: "700 12px 'JetBrains Mono', monospace", letterSpacing: '.14em' }} fill="#85B7EB">{code}</text>
          <text x={hub.x} y={hub.y + 14} textAnchor="middle" style={{ font: '700 14px Inter, sans-serif' }} fill="#FFFFFF">{(title ?? '').length > 16 ? `${(title ?? '').slice(0, 15)}…` : title}</text>
        </>
      )}
      {graph.mods.map((m) => (
        <g key={m.id} onPointerDown={interactive ? down('mod', m.id, m.x, m.y) : undefined}
          style={{ cursor: onDrag ? (dragging === m.id ? 'grabbing' : 'grab') : interactive ? 'pointer' : 'default' }}>
          {interactive && <circle cx={m.x} cy={m.y} r={18} fill="transparent" />}
          {dragging === m.id && <circle cx={m.x} cy={m.y} r={20} fill="none" stroke={m.color} strokeOpacity={0.6} strokeDasharray="3 4" />}
          <rect x={m.x - 7} y={m.y - 7} width={14} height={14} transform={`rotate(45 ${m.x} ${m.y})`} fill="#06182B" stroke={m.color} strokeWidth={2.2} />
          {labels && <text x={m.x} y={m.y + 26} textAnchor="middle" fill={m.color} style={{ font: "700 11px 'JetBrains Mono', monospace", letterSpacing: '.08em' }}>{m.label.toUpperCase()}</text>}
        </g>
      ))}
      {graph.nodes.map((n) => {
        const sel = selected === n.id;
        const right = n.x > hub.x + 40, left = n.x < hub.x - 40;
        return (
          <g key={n.id} onPointerDown={interactive ? down('node', n.id, n.x, n.y) : undefined}
            style={{ cursor: onDrag ? (dragging === n.id ? 'grabbing' : 'grab') : interactive ? 'pointer' : 'default' }}>
            {sel && <><circle cx={n.x} cy={n.y} r={r + 9} fill="none" stroke="#FFFFFF" strokeWidth={2} /><circle cx={n.x} cy={n.y} r={r + 16} fill="none" stroke={n.color} strokeOpacity={0.4} /></>}
            <g filter="url(#hgp-gl)">{nodeShape(n.type, n.x, n.y, n.color)}</g>
            {interactive && <circle cx={n.x} cy={n.y} r={r + 8} fill="transparent" />}
            {labels && (
              <text x={n.x + (right ? 17 : left ? -17 : 0)} y={n.y + (right || left ? 4 : n.y > hub.y ? 27 : -18)} textAnchor={right ? 'start' : left ? 'end' : 'middle'}
                fill={sel ? '#FFFFFF' : '#CFE3F7'} style={{ font: `${sel ? 700 : 600} 13px Inter, sans-serif`, paintOrder: 'stroke', stroke: '#07192D', strokeWidth: 4 }}>
                {n.name.length > 30 ? `${n.name.slice(0, 29)}…` : n.name}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
