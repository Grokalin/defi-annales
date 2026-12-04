'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Starfield from './Starfield';
import { useMouseVars } from './useMouseVars';
import { type Graph, type ItemType } from '@/lib/hg-layout';

/* ---------- données de démonstration (UE1) ---------- */
type Status = 'none' | 'app' | 'cor' | 'ref';
type Course = { id: string; name: string; mod: string; x: number; y: number; st: Status; pct: number; tot: number };

const W = 1320, H = 880;
const HUB = { x: 686, y: 440 };
const MODS: Record<string, { label: string; x: number; y: number }> = {
  sys: { label: 'Pathologies de systèmes', x: 965, y: 440 },
  or: { label: 'Orales & cervico-faciales', x: 457, y: 275 },
  acp: { label: 'Approche centrée patient', x: 406, y: 495 },
  nut: { label: 'Nutrition', x: 483, y: 616 },
  ed: { label: 'ED UE1-3A1', x: 711, y: 671 },
};
const COURSES: Course[] = [
  { id: 'neuro', name: 'Neurologie', mod: 'sys', x: 1105, y: 123, st: 'none', pct: 0, tot: 30 },
  { id: 'gastro', name: 'Gastro-entérologie', mod: 'sys', x: 1149, y: 202, st: 'app', pct: 45, tot: 47 },
  { id: 'pneumo', name: 'Pneumologie', mod: 'sys', x: 1181, y: 282, st: 'none', pct: 0, tot: 25 },
  { id: 'nephro', name: 'Néphrologie', mod: 'sys', x: 1200, y: 361, st: 'none', pct: 0, tot: 22 },
  { id: 'endo', name: 'Endocrinologie', mod: 'sys', x: 1207, y: 440, st: 'none', pct: 0, tot: 35 },
  { id: 'psy', name: 'Psychiatrie', mod: 'sys', x: 1200, y: 519, st: 'none', pct: 0, tot: 18 },
  { id: 'hemato', name: 'Hématologie', mod: 'sys', x: 1181, y: 598, st: 'app', pct: 10, tot: 40 },
  { id: 'circ', name: 'Appareil circulatoire', mod: 'sys', x: 1149, y: 678, st: 'none', pct: 0, tot: 38 },
  { id: 'loco', name: 'Appareil locomoteur', mod: 'sys', x: 1105, y: 757, st: 'none', pct: 0, tot: 20 },
  { id: 'adeno', name: 'Adénopathies', mod: 'or', x: 298, y: 369, st: 'cor', pct: 78, tot: 24 },
  { id: 'cell', name: 'Cellulites', mod: 'or', x: 133, y: 330, st: 'ref', pct: 92, tot: 31 },
  { id: 'infg', name: 'Infections générales', mod: 'or', x: 241, y: 193, st: 'app', pct: 20, tot: 40 },
  { id: 'lesions', name: 'Lésions maxillo-mandibulaires', mod: 'or', x: 419, y: 105, st: 'app', pct: 20, tot: 45 },
  { id: 'orl', name: 'Cours ORL', mod: 'or', x: 419, y: 193, st: 'app', pct: 60, tot: 28 },
  { id: 'cyto', name: 'Cyto-histopathologie', mod: 'or', x: 660, y: 88, st: 'none', pct: 0, tot: 20 },
  { id: 'glandes', name: 'Glandes salivaires', mod: 'or', x: 686, y: 187, st: 'app', pct: 30, tot: 33 },
  { id: 'calgary', name: 'Guide Calgary-Cambridge', mod: 'acp', x: 165, y: 517, st: 'none', pct: 0, tot: 12 },
  { id: 'comm', name: 'Communication · Pr Vital', mod: 'acp', x: 165, y: 616, st: 'none', pct: 0, tot: 15 },
  { id: 'nutri', name: 'Nutrition et santé orale', mod: 'nut', x: 305, y: 737, st: 'none', pct: 0, tot: 18 },
  { id: 'ed1', name: 'Pathologies médicales 1', mod: 'ed', x: 572, y: 776, st: 'app', pct: 15, tot: 30 },
  { id: 'ed2', name: 'Pathologies médicales 2', mod: 'ed', x: 864, y: 803, st: 'none', pct: 0, tot: 30 },
];
const CHAINS: [string, string][] = [['adeno', 'cell'], ['cell', 'infg'], ['ed1', 'ed2']];
const ST_LABEL: Record<Status, string> = { none: 'Pas commencé', app: 'Apprenant', cor: 'Correcteur', ref: 'Référent' };
/* Holy graph réel : les états de l'astre viennent de la maîtrise du cours (cor = brillant, ref = maîtrisé) */
const ST_DATA: Record<Status, string> = { none: 'Éteint', app: 'Lueur', cor: 'Éclat', ref: 'Nova' };
const FROM_STATE: Record<string, Status> = { none: 'none', app: 'app', bri: 'cor', gold: 'ref' };
export type ItemProgress = { pct: number; state: 'none' | 'app' | 'bri' | 'gold'; pale?: boolean; bright?: number; master?: number };

type Link = { id: string; x1: number; y1: number; x2: number; y2: number; kind: 'hub' | 'mod' | 'chain'; on: boolean; d: number; dur?: number; color?: string; acc?: boolean };
const byId = Object.fromEntries(COURSES.map((c) => [c.id, c]));
const chainParent = Object.fromEntries(CHAINS.map(([a, b]) => [b, a]));

function buildLinks(): Link[] {
  const L: Link[] = [];
  Object.entries(MODS).forEach(([id, m], i) => L.push({ id: `h_${id}`, x1: HUB.x, y1: HUB.y, x2: m.x, y2: m.y, kind: 'hub', on: true, d: 0.12 + i * 0.04 }));
  COURSES.forEach((c, i) => {
    if (chainParent[c.id]) return;
    const m = MODS[c.mod];
    L.push({ id: `m_${c.id}`, x1: m.x, y1: m.y, x2: c.x, y2: c.y, kind: 'mod', on: c.st !== 'none', d: 0.3 + i * 0.015 });
  });
  CHAINS.forEach(([a, b], i) => L.push({ id: `c_${a}_${b}`, x1: byId[a].x, y1: byId[a].y, x2: byId[b].x, y2: byId[b].y, kind: 'chain', on: true, d: 0.6 + i * 0.08 }));
  return L;
}
function pathOf(id: string) {
  const chain = [id];
  while (chainParent[chain[chain.length - 1]]) chain.push(chainParent[chain[chain.length - 1]]);
  const root = chain[chain.length - 1];
  const out = new Set([`h_${byId[id].mod}`, `m_${root}`]);
  for (let i = chain.length - 1; i > 0; i--) out.add(`c_${chain[i]}_${chain[i - 1]}`);
  return out;
}

/* ---------- modèle commun : démonstration ou UE publiée par le bocal ---------- */
type CNode = Course & { title?: string; parent?: string | null; locked?: boolean; type: ItemType; color?: string; teacher?: string | null; pale?: boolean; bright?: number; master?: number };
type CMod = { id: string; label: string; x: number; y: number; color?: string };
type Box = { x: number; y: number; w: number; h: number };
type Model = { code: string; title: string; pct: number; box: Box; hub: { x: number; y: number }; mods: CMod[]; nodes: CNode[]; links: Link[]; byId: Record<string, CNode>; path: (id: string) => Set<string> };
export type ConstellationData = { code: string; title: string; graph: Graph; progress?: Record<string, ItemProgress>; counts?: Record<string, number>; locked?: string[] | null };

function demoModel(): Model {
  const nodes = COURSES.map((c) => ({ ...c, type: 'cm' as ItemType }));
  return {
    code: 'UE1', title: 'Le patient', pct: 28, box: { x: 0, y: 0, w: W, h: H }, hub: HUB,
    mods: Object.entries(MODS).map(([id, m]) => ({ id, label: m.label, x: m.x, y: m.y })),
    nodes, links: buildLinks(), byId: Object.fromEntries(nodes.map((n) => [n.id, n])), path: pathOf,
  };
}
function graphModel(d: ConstellationData): Model {
  const g = d.graph;
  const nodes: CNode[] = g.nodes.map((n) => {
    const p = d.progress?.[n.id];
    return { id: n.id, name: n.name, title: n.title ?? n.name, parent: n.parent ?? null, mod: n.mod, x: n.x, y: n.y, st: FROM_STATE[p?.state ?? 'none'] ?? 'none', pct: p?.pct ?? 0, tot: 0,
             type: n.type, color: n.color, teacher: n.teacher, pale: !!p?.pale, bright: p?.bright, master: p?.master };
  });
  // un projet qui fait suite à un autre reste verrouillé tant que le précédent n'est pas validé (en Nova)
  const stOf = Object.fromEntries(nodes.map((n) => [n.id, n.st]));
  // la liste vient du serveur (même règle que le blocage des projets) ; sinon on la déduit des états
  const lockedSet = d.locked ? new Set(d.locked) : null;
  for (const n of nodes) n.locked = lockedSet ? lockedSet.has(n.id) : !!n.parent && stOf[n.parent] !== 'ref';
  const started = new Set(nodes.filter((n) => n.st !== 'none').map((n) => n.id));
  const links: Link[] = g.links.map((l, i) => {
    const target = l.id.slice(2);
    // chemin disponible : il mène à au moins un astre ouvert
    const acc = l.kind === 'hub' ? nodes.some((n) => n.mod === target && !n.locked) : !nodes.find((n) => n.id === target)?.locked;
    // apparition : chaque chemin se trace juste avant l'astre (ou le losange) qu'il rejoint, du centre vers l'extérieur
    // le trait part de l'astre de départ quand il apparaît et atteint l'astre d'arrivée au moment où celui-ci éclot
    const from = Math.hypot(l.x1 - g.hub.x, l.y1 - g.hub.y), to = Math.hypot(l.x2 - g.hub.x, l.y2 - g.hub.y);
    return { ...l, acc, on: l.kind === 'hub' || started.has(target), d: 0.3 + from / INTRO_SPEED, dur: Math.max(0.25, (to - from) / INTRO_SPEED) };
  });
  const pct = nodes.length ? Math.round(nodes.reduce((a, n) => a + n.pct, 0) / nodes.length) : 0;
  return {
    code: d.code, title: d.title, pct, box: g.box ?? { x: 0, y: 0, w: W, h: H }, hub: g.hub, mods: g.mods, nodes, links,
    byId: Object.fromEntries(nodes.map((n) => [n.id, n])), path: (id) => new Set(g.paths[id] ?? []),
  };
}

const INTRO_SPEED = 620;   // px par seconde : vitesse d'expansion de l'apparition
const DUST = Array.from({ length: 26 }, (_, i) => ({ x: (i * 397) % 100, y: (i * 233 + 17) % 100, s: 1 + ((i * 7) % 3), d: (i * 1.37) % 9 }));

export default function Constellation({ data }: { data?: ConstellationData }) {
  const view = useRef<HTMLDivElement>(null);
  useMouseVars(view, 0.05);
  // plus jamais la démo : sans holy graph publié, rien ne s'affiche
  const model = useMemo(() => (data ? graphModel(data) : demoModel()), [data]);
  const { links, byId, hub: HUBP, box: BX } = model;
  const LX = (x: number) => `${((x - BX.x) / BX.w) * 100}%`, LY = (y: number) => `${((y - BX.y) / BX.h) * 100}%`;
  const K = W / BX.w;   // le cadre a été agrandi : les astres rapetissent d'autant
  const [hover, setHover] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [warp, setWarp] = useState(0);
  // 'pre' : rien n'est encore visible (pendant le chargement de la page) ; 'on' : l'apparition se joue ; 'off' : fini
  const [intro, setIntro] = useState<'pre' | 'on' | 'off'>('pre');

  useEffect(() => {
    // on attend que la page soit prête (deux images) pour que l'animation ne se joue pas pendant le chargement
    let t: ReturnType<typeof setTimeout> | undefined;
    const r = requestAnimationFrame(() => requestAnimationFrame(() => { setIntro('on'); t = setTimeout(() => setIntro('off'), 3400); }));
    return () => { cancelAnimationFrame(r); if (t) clearTimeout(t); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSel(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const focus = sel ?? hover;
  const lit = useMemo(() => (focus && byId[focus] ? model.path(focus) : new Set<string>()), [focus, model, byId]);
  const litMod = focus && byId[focus] ? byId[focus].mod : null;
  const cur = sel ? byId[sel] ?? null : null;

  const pick = (id: string) => {
    if (sel === id) return;
    setSel(id);
    setWarp((w) => w + 1);
  };

  const S = 1.85;
  const worldStyle = cur
    ? { transform: `translate(${50 - S * ((cur.x - BX.x) / BX.w) * 100}%, ${50 - S * ((cur.y - BX.y) / BX.h) * 100}%) scale(${S})` }
    : undefined;

  if (!data) return null;
  return (
    <div className="hg-scroll">
      <style>{CSS}</style>
      <div ref={view} className={`hg-view ${data ? 'named' : ''} ${intro === 'pre' ? 'pre' : intro === 'on' ? 'intro' : ''} ${focus ? 'has-focus' : ''} ${sel ? 'zoomed' : ''}`}
        onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('hg-world')) setSel(null); }}>
        <div className="hg-nebula" aria-hidden="true" />
        <Starfield speed={0.45} count={750} boost={warp} />
        <div className="hg-tilt">
          <div className="hg-world" style={{ ...worldStyle, ['--k' as string]: K }} onClick={(e) => { if (e.target === e.currentTarget) setSel(null); }}>
            <svg className="hg-orbits" viewBox={`${BX.x} ${BX.y} ${BX.w} ${BX.h}`} aria-hidden="true">
              <g className="r1"><ellipse cx={HUBP.x} cy={HUBP.y} rx="590" ry="400" fill="none" stroke="#13355A" strokeDasharray="2 8" /></g>
              <g className="r2"><ellipse cx={HUBP.x} cy={HUBP.y} rx="290" ry="200" fill="none" stroke="#13355A" strokeDasharray="1 6" /><circle cx={HUBP.x + 290} cy={HUBP.y} r="3" fill="#378ADD" /></g>
            </svg>
            <svg className="hg-links" viewBox={`${BX.x} ${BX.y} ${BX.w} ${BX.h}`} aria-hidden="true">
              {links.map((l) => (
                <g key={l.id} className={`lk ${l.kind} ${l.on ? 'on' : ''} ${l.acc === false ? 'dead' : l.acc ? 'acc' : ''} ${lit.has(l.id) ? 'lit' : ''}`} style={{ ['--d' as string]: `${l.d}s`, ['--dur' as string]: `${l.dur ?? 0.45}s`, ...(l.color ? { ['--c' as string]: l.color } : {}) }}>
                  <line className="base" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} pathLength={1} />
                  <line className="flow" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
                </g>
              ))}
            </svg>

            <div className="hg-hub" style={{ left: LX(HUBP.x), top: LY(HUBP.y) }} aria-hidden="true">
              <svg className="ring" viewBox="0 0 150 150"><circle cx="75" cy="75" r="72" fill="none" stroke="#378ADD" strokeWidth="1.5" strokeDasharray="3 7" /><circle cx="75" cy="3" r="4" fill="#85B7EB" /></svg>
              <svg className="prog" viewBox="0 0 150 150"><circle cx="75" cy="75" r="62" fill="none" stroke="#17375A" strokeWidth="5" />{model.pct > 0 && <circle cx="75" cy="75" r="62" fill="none" stroke="#85B7EB" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(Math.min(100, model.pct) / 100) * 389.6} 389.6`} transform="rotate(-90 75 75)" style={{ transition: 'stroke-dasharray .8s ease' }} />}</svg>
              <span className="k">{model.code}</span><span className="n">{model.title}</span><span className="p">{model.pct} % maîtrisé</span>
            </div>

            {model.mods.map((m, i) => (
              <div key={m.id} className={`hg-mod ${litMod === m.id ? 'lit' : ''}`} style={{ left: LX(m.x), top: LY(m.y), ['--d' as string]: data ? `${0.3 + Math.hypot(m.x - HUBP.x, m.y - HUBP.y) / INTRO_SPEED}s` : `${0.2 + i * 0.04}s`, ...(m.color ? { ['--c' as string]: m.color } : {}) }} aria-hidden="true">
                <span className="dia" />
              </div>
            ))}

            {model.nodes.map((c) => {
              const dist = Math.hypot(c.x - HUBP.x, c.y - HUBP.y);
              const tip = c.locked ? `Verrouillé · valide d'abord « ${byId[c.parent as string]?.name ?? 'le projet précédent'} »`
                : data ? (c.st !== 'none' ? `${ST_DATA[c.st]} · ${c.pct} %` : 'Éteint') : ST_LABEL[c.st] + (c.st !== 'none' ? ` · ${c.pct} %` : '');
              return (
                <button key={c.id} type="button"
                  className={`hg-nd ${c.st} t-${c.type} ${c.pale ? 'pale' : ''} ${c.locked ? 'locked' : data ? 'acc' : ''} ${focus === c.id ? 'hot' : ''} ${sel === c.id ? 'sel' : ''}`}
                  style={{ left: LX(c.x), top: LY(c.y), ...(c.color ? { ['--c' as string]: c.color } : {}), ['--d' as string]: data ? `${0.3 + dist / INTRO_SPEED}s` : `${0.3 + dist / 1800}s`, ['--p' as string]: c.pct, ['--fl' as string]: `${-(dist % 7)}s` }}
                  onMouseEnter={c.locked ? undefined : () => setHover(c.id)} onMouseLeave={c.locked ? undefined : () => setHover(null)}
                  onFocus={c.locked ? undefined : () => setHover(c.id)} onBlur={c.locked ? undefined : () => setHover(null)}
                  onClick={(e) => { e.stopPropagation(); if (!c.locked) pick(c.id); }}
                  aria-disabled={c.locked || undefined} tabIndex={c.locked ? -1 : undefined}
                  aria-label={`${c.title ?? c.name}, ${tip}`} aria-pressed={sel === c.id}>
                  {c.st === 'app' && !c.locked && <span className="pr" />}
                  {data
                    ? <span className="orb"><span className={`nm ${Math.max(...c.name.split(/\s+/).map((w) => w.length)) >= 12 ? 'sm' : ''}`} lang="fr">{c.name}</span></span>
                    : <><span className="orb" /><span className="nm">{c.name}</span></>}
                  {data ? <span className="tip"><b>{c.title ?? c.name}</b><span>{tip}</span></span> : <span className="tip">{tip}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <div className="hg-dust" aria-hidden="true">
          {DUST.map((p, i) => <i key={i} style={{ left: `${p.x}%`, top: `${p.y}%`, width: p.s, height: p.s, animationDelay: `${-p.d}s` }} />)}
        </div>

        {cur && (
          <aside className="hg-card" key={cur.id} aria-live="polite">
            <button type="button" className="x" onClick={() => setSel(null)} aria-label="Revenir à la constellation">×</button>
            {!data && <span className="mod">{(model.mods.find((m) => m.id === cur.mod)?.label ?? '').toUpperCase()}</span>}
            <h2>{cur.title ?? cur.name}</h2>
            <div className="row">
              <span className="ring" style={{ ['--p' as string]: cur.pct }}><b>{cur.pct}<small>%</small></b></span>
              <div className="meta">
                <span className={`chip ${cur.st}`}>{(data ? ST_DATA : ST_LABEL)[cur.st]}</span>
                {cur.tot > 0 && <span>{Math.round((cur.pct * cur.tot) / 100)} / {cur.tot} questions maîtrisées</span>}
                {!data && cur.teacher && <span>{cur.teacher}</span>}
                {data && (data.counts?.[cur.id] ?? 0) > 0 && <span>{data.counts![cur.id]} inscrit{data.counts![cur.id] > 1 ? 's' : ''}</span>}
                <span className="hint">{!data ? 'Correcteur à 70 %' : cur.st === 'none' ? '' : cur.pale ? 'Il pâlit : reviens le réviser' : cur.st === 'app' ? `Éclat à ${cur.bright ?? 60} %` : cur.st === 'cor' ? `Nova à ${cur.master ?? 85} %` : 'Correction par un pair · bientôt'}</span>
              </div>
            </div>
            {cur.locked
              ? <p className="lockmsg">Verrouillé : valide d&apos;abord « {byId[cur.parent as string]?.title ?? byId[cur.parent as string]?.name ?? 'le projet précédent'} » (en Nova) pour ouvrir ce projet.</p>
              : data
              ? (data.progress?.[cur.id]
                ? <a href={`/cours/${cur.id}`} className="go">Reprendre le projet →</a>
                : <a href={`/cours/${cur.id}`} className="go">Voir le projet →</a>)
              : <a href="#" data-soon="1" className="go">{cur.st === 'none' ? 'Commencer ce cours' : 'Ouvrir le cours'} →</a>}
          </aside>
        )}

      </div>
    </div>
  );
}

const CSS = `
.hg-nd.locked{cursor:default}
/* astres ouverts : un anneau et un léger halo dans la couleur de la matière */
.hg-nd.acc .orb::before{content:"";position:absolute;inset:-4px;border-radius:50%;box-shadow:0 0 0 2px var(--c,#85B7EB),0 0 16px color-mix(in srgb,var(--c,#85B7EB) 70%,transparent);opacity:.85;pointer-events:none;transition:opacity .3s}
.hg-nd.acc.hot .orb::before{opacity:1;box-shadow:0 0 0 2.5px var(--c,#85B7EB),0 0 26px var(--c,#85B7EB)}
.has-focus .hg-nd.acc:not(.hot) .orb::before{opacity:.35}
/* chemins : disponibles (teintés de la matière) ou menant à un astre verrouillé (éteints) */
.lk.acc .base{stroke:color-mix(in srgb,var(--c,#378ADD) 60%,#1B3E63);stroke-width:2.6;opacity:.95}
.hg-links .lk.dead .base{stroke:#6E737B;stroke-width:2.4;opacity:.9}
.hg-links .lk.dead .flow{opacity:0!important;animation:none}
.hg-nd.locked .tip{display:none}
.hg-nd.locked .orb{filter:grayscale(1) brightness(.72);box-shadow:inset 0 0 0 1px #24486E!important}
.hg-nd.locked .nm,.named .hg-nd.locked .orb .nm{color:#6F8FB0}
.hg-card .lockmsg{margin:0;padding:12px 14px;border-radius:6px;background:#10304F;color:#CFE3F7;font-size:13px;line-height:1.45}
.hg-nd.pale .orb{filter:saturate(.45) brightness(.7)}
.hg-scroll{overflow-x:auto;padding:24px}
.hg-view{--mx:0;--my:0;position:relative;width:100%;min-width:980px;aspect-ratio:1320/880;overflow:hidden;background:radial-gradient(ellipse at 52% 50%,#0C2742 0%,#07192D 55%,#05121F 100%);clip-path:polygon(0 0,calc(100% - 26px) 0,100% 26px,100% 100%,26px 100%,0 calc(100% - 26px));font-family:Inter,system-ui,sans-serif;color:#FFFFFF;user-select:none}
.hg-nebula{position:absolute;inset:-60px;pointer-events:none;background:radial-gradient(ellipse 40% 30% at 22% 30%,rgba(55,138,221,.10),transparent 70%),radial-gradient(ellipse 35% 28% at 82% 70%,rgba(139,133,240,.07),transparent 70%),radial-gradient(ellipse 30% 22% at 70% 18%,rgba(133,183,235,.06),transparent 70%);transform:translate3d(calc(var(--mx) * -40px),calc(var(--my) * -40px),0)}
.hg-tilt{position:absolute;inset:0;perspective:1600px;transform-style:preserve-3d}
.hg-world{position:absolute;inset:0;transform-origin:0 0;transition:transform 1.1s cubic-bezier(.65,0,.25,1);will-change:transform}
.hg-tilt{transform:rotateX(calc(var(--my) * -7deg)) rotateY(calc(var(--mx) * 9deg))}
.hg-orbits,.hg-links{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.hg-orbits .r1,.hg-orbits .r2{transform-origin:${686}px ${440}px}
.hg-orbits .r1{animation:hgspin 300s linear infinite}.hg-orbits .r2{animation:hgspin 200s linear infinite reverse}
@keyframes hgspin{to{transform:rotate(360deg)}}
.lk .base{stroke:#1B3E63;stroke-width:2;stroke-dasharray:1 2;stroke-dashoffset:0;transition:stroke .3s,stroke-width .3s,opacity .3s}
.lk.on .base{stroke:#24609A;stroke-width:2.2}
.lk .flow{stroke:#85B7EB;stroke-width:1.8;stroke-dasharray:3 9;opacity:0;transition:opacity .3s}
.lk.on .flow{opacity:.35;animation:hgflow 16s linear infinite}
.lk.lit .base{stroke:var(--c,#85B7EB);stroke-width:3.6;filter:drop-shadow(0 0 5px var(--c,#378ADD))}
.lk.lit .flow{opacity:1;stroke:color-mix(in srgb,var(--c,#85B7EB) 40%,#FFFFFF);stroke-width:2;stroke-dasharray:4 10;animation:hgflow 2.4s linear infinite}
.has-focus .lk:not(.lit){opacity:.35}
@keyframes hgflow{to{stroke-dashoffset:-140}}
.hg-hub{position:absolute;width:150px;height:150px;transform:translate(-50%,-50%) scale(var(--k,1));border-radius:75px;background:radial-gradient(circle at 40% 35%,#17375A,#0B2540 70%);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;box-shadow:0 0 50px rgba(55,138,221,.35),inset 0 0 30px rgba(55,138,221,.15)}
.hg-hub svg{position:absolute;inset:0;width:150px;height:150px}
.hg-hub .ring{animation:hgspin 60s linear infinite}
.hg-hub .k{position:relative;font:700 11px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.hg-hub .n{position:relative;font-size:16px;font-weight:700}.hg-hub .p{position:relative;font-size:12px;color:#CFE3F7}
.hg-mod{position:absolute;transform:translate(-50%,-50%) scale(var(--k,1));display:flex;flex-direction:column;align-items:center;pointer-events:none}
.hg-mod .dia{width:12px;height:12px;transform:rotate(45deg);background:#06182B;border:2px solid #378ADD;transition:background .3s,box-shadow .3s}
.hg-mod .lab{position:absolute;top:16px;font:700 9.5px 'JetBrains Mono',monospace;letter-spacing:.1em;text-transform:uppercase;color:#6F8FB0;white-space:nowrap;transition:color .3s}
.hg-mod.lit .dia{background:#378ADD;box-shadow:0 0 16px #378ADD}
.hg-mod.lit .lab{color:#CFE3F7}
.hg-nd{position:absolute;width:50px;height:50px;transform:translate(-50%,-50%) scale(var(--k,1));padding:0;border:none;background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-family:Inter,sans-serif;outline:none;transition:opacity .35s}
.hg-nd .orb{position:relative;width:30px;height:30px;border-radius:15px;transition:transform .35s cubic-bezier(.3,1.6,.5,1),box-shadow .3s;animation:hgfloat 6s ease-in-out infinite;animation-delay:var(--fl)}
.hg-nd.none .orb{background:radial-gradient(circle at 35% 30%,#2A4D74,#10304F 75%);box-shadow:inset 0 0 0 1px #24486E}
.hg-nd.app .orb{background:radial-gradient(circle at 35% 30%,#85B7EB,#378ADD 50%,#0C447C);box-shadow:0 0 14px rgba(55,138,221,.55)}
.hg-nd.cor .orb{background:radial-gradient(circle at 35% 30%,#FFFFFF,#85B7EB 55%,#378ADD);box-shadow:0 0 22px rgba(133,183,235,.8);animation:hgfloat 6s ease-in-out infinite var(--fl),hgglowb 4s ease-in-out infinite}
.hg-nd.ref .orb{background:radial-gradient(circle at 35% 30%,#FFF3C4,#EF9F27 55%,#8A5A0B);box-shadow:0 0 24px rgba(239,159,39,.8);animation:hgfloat 6s ease-in-out infinite var(--fl),hgglowg 4s ease-in-out infinite}
@keyframes hgglowb{50%{box-shadow:0 0 36px rgba(133,183,235,1)}}
@keyframes hgglowg{50%{box-shadow:0 0 38px rgba(239,159,39,1)}}
@keyframes hgfloat{0%,100%{translate:0 0}50%{translate:0 -3px}}
.hg-nd.t-tp .orb{border-radius:7px}
.hg-nd.t-ed .orb{border-radius:3px;clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%);width:34px;height:34px}
.hg-nd.t-el .orb{background:#06182B!important;box-shadow:inset 0 0 0 4px #85B7EB,0 0 14px rgba(55,138,221,.55)!important}
.lk.hub .base{stroke:var(--c,#24609A)}
.hg-mod .dia{border-color:var(--c,#378ADD)!important}
.hg-view .hg-mod .lab{color:var(--c,#6F8FB0)}
.hg-nd .pr{position:absolute;width:44px;height:44px;border-radius:22px;background:conic-gradient(#85B7EB calc(var(--p) * 1%),rgba(133,183,235,.14) 0);-webkit-mask:radial-gradient(circle,transparent 18px,#000 19px);mask:radial-gradient(circle,transparent 18px,#000 19px);transition:transform .35s}
.hg-nd .nm{position:absolute;top:46px;left:50%;transform:translateX(-50%);font-size:11.5px;font-weight:600;white-space:nowrap;color:#CFE3F7;text-shadow:0 0 4px #06182B,0 0 8px #06182B,0 0 12px #06182B;transition:color .25s}
.hg-nd.none .nm{color:#7F9DBB}
.hg-nd .tip{position:absolute;bottom:54px;left:50%;transform:translate(-50%,6px);font:700 11px 'JetBrains Mono',monospace;white-space:nowrap;padding:5px 9px;border-radius:4px;background:#FFFFFF;color:#0B2540;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;z-index:3}
.hg-nd::after{content:"";position:absolute;width:30px;height:30px;border-radius:50%;border:2px solid #85B7EB;opacity:0;pointer-events:none}
.hg-nd.hot{z-index:4}
.hg-nd.hot .orb{transform:scale(1.4);box-shadow:0 0 34px rgba(133,183,235,1)}
.hg-nd.ref.hot .orb{box-shadow:0 0 40px rgba(239,159,39,1)}
.hg-nd.hot .pr{transform:scale(1.25)}
.hg-nd.hot .nm{color:#FFFFFF;font-weight:700}
.hg-nd.hot .tip{opacity:1;transform:translate(-50%,0)}
.hg-nd.hot::after{animation:hgripple 1.6s ease-out infinite}
@keyframes hgripple{0%{opacity:.9;transform:scale(1)}100%{opacity:0;transform:scale(3.2)}}
.has-focus .hg-nd:not(.hot){opacity:.42}
.has-focus .hg-mod:not(.lit) .lab{opacity:.5}
.zoomed .hg-nd.sel .tip{opacity:0}
.hg-dust{position:absolute;inset:-30px;pointer-events:none;transform:translate3d(calc(var(--mx) * 60px),calc(var(--my) * 60px),0)}
.hg-dust i{position:absolute;border-radius:50%;background:#CFE3F7;opacity:.5;filter:blur(.4px);animation:hgdust 9s ease-in-out infinite}
@keyframes hgdust{0%,100%{opacity:.15;translate:0 0}50%{opacity:.7;translate:6px -10px}}
.hg-card{position:absolute;left:calc(50% + 120px);top:50%;width:300px;transform:translateY(-50%);padding:22px;background:rgba(11,37,64,.86);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);clip-path:polygon(0 0,calc(100% - 20px) 0,100% 20px,100% 100%,20px 100%,0 calc(100% - 20px));display:flex;flex-direction:column;gap:12px;z-index:6;animation:hgcard .6s .55s cubic-bezier(.2,.8,.2,1) both}
@keyframes hgcard{from{opacity:0;transform:translate(16px,-50%)}to{opacity:1;transform:translate(0,-50%)}}
.hg-card .x{position:absolute;right:12px;top:10px;width:32px;height:32px;border:none;background:transparent;color:#9DBDDC;font-size:22px;line-height:1;cursor:pointer;border-radius:4px}
.hg-card .x:hover{color:#FFFFFF;background:#17375A}
.hg-card .mod{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;color:#85B7EB;padding-right:30px}
.hg-card h2{margin:0;font-size:22px;line-height:1.2;font-weight:700;letter-spacing:-.01em}
.hg-card .row{display:flex;align-items:center;gap:16px}
.hg-card .ring{flex:none;width:72px;height:72px;border-radius:36px;background:conic-gradient(#85B7EB calc(var(--p) * 1%),#17375A 0);display:flex;align-items:center;justify-content:center;position:relative}
.hg-card .ring::before{content:"";position:absolute;inset:6px;border-radius:50%;background:#0B2540}
.hg-card .ring b{position:relative;font:700 20px 'JetBrains Mono',monospace}.hg-card .ring small{font-size:11px;color:#9DBDDC;margin-left:1px}
.hg-card .meta{display:flex;flex-direction:column;gap:6px;font-size:13px;color:#CFE3F7}
.hg-card .chip{align-self:flex-start;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;background:#17375A;color:#CFE3F7}
.hg-card .chip.app{background:#378ADD;color:#FFFFFF}.hg-card .chip.cor{background:#85B7EB;color:#0B2540}.hg-card .chip.ref{background:#EF9F27;color:#0B2540}
.hg-card .hint{font-size:11px;color:#7F9DBB}
.hg-card .go{margin-top:4px;min-height:46px;border-radius:6px;background:#FFFFFF;color:#0B2540;font-weight:700;font-size:14px;display:flex;align-items:center;justify-content:center;text-decoration:none}
.hg-card .go:hover{background:#CFE3F7;color:#0B2540}
.hg-hud{position:absolute;left:28px;bottom:22px;display:flex;flex-wrap:wrap;align-items:center;gap:18px;font-size:12px;color:#9DBDDC;pointer-events:none;z-index:5}
.hg-hud span{display:flex;align-items:center;gap:8px}
.hg-hud .lg{width:12px;height:12px;border-radius:6px;display:inline-block}
.hg-hud .lg.app{background:radial-gradient(circle at 35% 30%,#85B7EB,#378ADD 50%,#0C447C);box-shadow:0 0 0 2px #06182B,0 0 0 3px #85B7EB}
.hg-hud .lg.cor{background:radial-gradient(circle at 35% 30%,#FFFFFF,#85B7EB 55%,#378ADD);box-shadow:0 0 8px rgba(133,183,235,.8)}
.hg-hud .lg.ref{background:radial-gradient(circle at 35% 30%,#FFF3C4,#EF9F27 55%,#8A5A0B);box-shadow:0 0 8px rgba(239,159,39,.8)}
.hg-hud .hint{font:600 11px 'JetBrains Mono',monospace;letter-spacing:.04em;color:#6F8FB0;margin-left:8px}
/* entrée en scène */
.pre .hg-hub,.pre .hg-mod,.pre .hg-nd,.pre .lk{opacity:0}
.intro .hg-hub{animation:hghub .55s cubic-bezier(.2,1.4,.4,1) both}
@keyframes hghub{from{opacity:0;transform:translate(-50%,-50%) scale(calc(var(--k,1) * .2))}to{opacity:1;transform:translate(-50%,-50%) scale(var(--k,1))}}
.intro .lk .base{stroke-dasharray:1 2;stroke-dashoffset:1;animation:hgdraw var(--dur,.45s) linear both;animation-delay:var(--d)}
@keyframes hgdraw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
.intro .lk .flow{opacity:0!important}
.intro .hg-mod{animation:hgpop .4s cubic-bezier(.2,1.6,.4,1) both;animation-delay:var(--d)}
.intro .hg-nd{animation:hgpop .42s cubic-bezier(.2,1.6,.4,1) both;animation-delay:var(--d)}
@keyframes hgpop{from{opacity:0;transform:translate(-50%,-50%) scale(calc(var(--k,1) * .1))}to{opacity:1;transform:translate(-50%,-50%) scale(var(--k,1))}}
.intro .hg-nd .nm,.intro .hg-mod .lab{animation:hgfade .4s ease both;animation-delay:calc(var(--d) + .15s)}
@keyframes hgfade{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion: reduce){.hg-view *,.hg-view *::before,.hg-view *::after{animation:none!important;transition:none!important}.hg-tilt,.hg-nebula,.hg-dust{transform:none!important}}
/* Holy graph réel : le nom du projet vit dans l'astre, il ne croise jamais le chemin illuminé */
.named .hg-nd{width:88px;height:88px}
.named .hg-nd .orb,.named .hg-nd.t-tp .orb,.named .hg-nd.t-ed .orb,.named .hg-nd.t-el .orb{width:78px;height:78px;border-radius:50%;clip-path:none;display:flex;align-items:center;justify-content:center}
.named .hg-nd.t-el .orb{background:radial-gradient(circle at 35% 30%,#2A4D74,#10304F 75%)!important;box-shadow:inset 0 0 0 1px #24486E!important}
.named .hg-nd.app.t-el .orb{background:radial-gradient(circle at 35% 30%,#85B7EB,#378ADD 50%,#0C447C)!important;box-shadow:0 0 14px rgba(55,138,221,.55)!important}
.named .hg-nd .orb .nm{position:static;transform:none;width:68px;white-space:normal;text-align:center;font:600 9.5px/1.18 Inter,sans-serif;letter-spacing:-.01em;hyphens:auto;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;text-shadow:none;color:#FFFFFF;pointer-events:none}
.named .hg-nd .orb .nm.sm{font-size:8.6px}
.named .hg-nd.none .orb .nm{color:#9DBDDC}
.named .hg-nd.cor .orb .nm{color:#0B2540;font-weight:700}
.named .hg-nd.ref .orb .nm{color:#3A2405;font-weight:700}
.named .hg-nd.hot .orb{transform:scale(1.14)}
.named .hg-nd.hot .orb .nm{color:inherit}
.named .hg-nd.hot.none .orb .nm,.named .hg-nd.hot.app .orb .nm{color:#FFFFFF}
.named .hg-nd .pr{width:90px;height:90px;border-radius:50%;-webkit-mask:radial-gradient(circle,transparent 42px,#000 43px);mask:radial-gradient(circle,transparent 42px,#000 43px)}
.named .hg-nd.hot .pr{transform:scale(1.12)}
.named .hg-nd::after{width:78px;height:78px}
.named .hg-nd .tip{bottom:96px;display:flex;flex-direction:column;gap:2px;align-items:center;white-space:normal;width:max-content;max-width:240px;text-align:center;line-height:1.3}
.named .hg-nd .tip b{font:700 12px Inter,sans-serif}.named .hg-nd .tip span{font:700 10px 'JetBrains Mono',monospace;color:#24486E}
.named.intro .hg-nd .nm{animation:none}
`;
