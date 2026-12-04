/* Disposition automatique d'un holy graph à partir de la structure d'une UE.
   Une branche par matière autour du centre ; les éléments d'une matière en éventail ;
   les suites (« fait suite à ») s'éloignent du centre dans le prolongement de leur parent. */

export type ItemType = 'cm' | 'tp' | 'ed' | 'el';
export type Subject = { id: string; name: string; color: string };
/** star_name : nom affiché dans l'astre (plus court que le titre) ; vide = le titre. */
export type Item = { id: string; subject_id: string; type: ItemType; title: string; parent_id: string | null; teacher?: string | null; star_name?: string | null };

export type GMod = { id: string; label: string; color: string; x: number; y: number };
export type GNode = { id: string; name: string; title?: string; parent?: string | null; mod: string; type: ItemType; color: string; x: number; y: number; teacher?: string | null };
export type GLink = { id: string; x1: number; y1: number; x2: number; y2: number; kind: 'hub' | 'mod' | 'chain'; color: string };
/** box : cadre à afficher (le monde 1320 × 880, agrandi si des astres ont été placés au-delà ; mêmes proportions). */
export type Box = { x: number; y: number; w: number; h: number };
export type Graph = { w: number; h: number; box: Box; hub: { x: number; y: number }; mods: GMod[]; nodes: GNode[]; links: GLink[]; paths: Record<string, string[]> };

export const TYPE_LABEL: Record<ItemType, string> = { cm: 'Cours', tp: 'TP', ed: 'ED', el: 'E-learning' };
export const SUBJECT_COLORS = ['#378ADD', '#8B85F0', '#3FCF8E', '#EF9F27', '#F09595', '#5DCAE5', '#E8C547', '#C792EA'];

/* Disposition choisie dans le constructeur : un modèle, une variante, et les astres placés à la main. */
export type Preset = 'rosace' | 'galaxie' | 'carte';
export type Pt = { x: number; y: number };
export type Layout = { preset?: Preset; seed?: number; pos?: Record<string, Pt> };
export const PRESETS: { id: Preset; label: string; hint: string }[] = [
  { id: 'rosace', label: 'Rosace', hint: 'Les matières en couronne, les cours en éventail' },
  { id: 'galaxie', label: 'Galaxie', hint: 'Chaque matière est un bras en spirale' },
  { id: 'carte', label: 'Carte mentale', hint: 'Les matières à gauche et à droite, les cours en colonnes' },
];

/** Générateur pseudo-aléatoire reproductible : une même variante donne toujours le même graphe. */
function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function layoutGraph(subjects: Subject[], items: Item[], layout: Layout = {}, w = 1320, h = 880): Graph {
  const cx = w / 2, cy = h / 2;
  const sx = w / h > 1.2 ? 1.32 : 1;          // on étire à l'horizontale sur les écrans larges
  const base = Math.min(w, h);
  const R1 = base * 0.19, R2 = base * 0.34, STEP = base * 0.1;
  const P = (a: number, r: number) => ({ x: cx + Math.cos(a) * r * sx, y: cy + Math.sin(a) * r });
  const seed = layout.seed ?? 0;
  const rand = rng(seed || 7);
  const preset: Preset = layout.preset ?? 'rosace';

  /* structure : racines et suites, sans boucle et sans suite d'une autre matière */
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const parentOf = (i: Item) => {
    const p = i.parent_id ? byId[i.parent_id] : undefined;
    return p && p.subject_id === i.subject_id ? p : undefined;
  };
  const children: Record<string, Item[]> = {};
  const roots: Record<string, Item[]> = {};
  const par: Record<string, string | undefined> = {};
  for (const it of items) {
    let p = parentOf(it), guard = 0, loop = false;
    while (p && guard++ < 200) { if (p.id === it.id) { loop = true; break; } p = parentOf(p); }
    const pp = loop ? undefined : parentOf(it);
    par[it.id] = pp?.id;
    if (pp) (children[pp.id] ??= []).push(it);
    else (roots[it.subject_id] ??= []).push(it);
  }
  /** éléments d'une matière dans l'ordre de l'arbre, avec leur profondeur */
  const flat = (sid: string) => {
    const out: { it: Item; depth: number }[] = [];
    const walk = (it: Item, d: number) => { out.push({ it, depth: d }); (children[it.id] ?? []).forEach((c) => walk(c, d + 1)); };
    (roots[sid] ?? []).forEach((r) => walk(r, 0));
    return out;
  };

  const modPos: Record<string, Pt> = {};
  const nodePos: Record<string, Pt> = {};
  const armFrom: Record<string, string> = {};   // galaxie : chaque cours se rattache au précédent du bras

  if (preset === 'galaxie') {
    const n = Math.max(1, subjects.length);
    const rot = seed ? rand() * Math.PI * 2 : 0;
    const dir = seed ? (rand() < 0.5 ? -1 : 1) : 1;
    const r0 = R1 * 0.8, maxR = base * 0.47;
    // l'angle ne dépend que du rayon : tous les bras s'enroulent pareil et ne se croisent jamais
    const twist = (seed ? 1.2 + rand() * 0.8 : 1.6) * dir;
    const theta = (a0: number, r: number) => a0 + twist * (r - r0) / (maxR - r0);
    subjects.forEach((s, si) => {
      const a0 = -Math.PI / 2 + rot + (si * 2 * Math.PI) / n;
      modPos[s.id] = P(a0, r0);
      const f = flat(s.id), m = Math.max(1, f.length);
      const dr = Math.min(STEP * 0.85, (maxR - r0) / m);
      let prev: string | null = null;
      f.forEach(({ it, depth }, k) => {
        const r = r0 + dr * (k + 1);
        nodePos[it.id] = P(theta(a0, r), r);
        if (depth === 0 && prev) armFrom[it.id] = prev;
        prev = it.id;
      });
    });
  } else if (preset === 'carte') {
    // chaque matière va du côté (gauche/droite) le moins rempli ; une ligne par élément
    const order = subjects.map((s) => s.id);
    if (seed) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const sides: { L: string[]; R: string[] } = { L: [], R: [] };
    const rows = (sid: string) => Math.max(1, flat(sid).length);
    const load = { L: 0, R: 0 };
    order.forEach((sid) => { const k = load.R <= load.L ? 'R' : 'L'; sides[k].push(sid); load[k] += rows(sid) + 1; });
    (['L', 'R'] as const).forEach((side) => {
      const sg = side === 'L' ? -1 : 1;
      const total = sides[side].reduce((a, sid) => a + rows(sid), 0) + Math.max(0, sides[side].length - 1);
      const rowH = Math.min(64, (h - 110) / Math.max(1, total));
      let y = cy - ((total - 1) * rowH) / 2;
      sides[side].forEach((sid) => {
        const f = flat(sid);
        const ys: number[] = [];
        if (!f.length) ys.push(y);
        f.forEach(({ it, depth }) => { nodePos[it.id] = { x: cx + sg * (w * 0.3 + depth * w * 0.045), y }; ys.push(y); y += rowH; });
        if (!f.length) y += rowH;
        modPos[sid] = { x: cx + sg * w * 0.16, y: ys.reduce((a, b) => a + b, 0) / ys.length };
        y += rowH;
      });
    });
  } else {
    const weights = subjects.map((s) => Math.max(2, (roots[s.id] ?? []).length + 0.6));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const rot = seed ? rand() * Math.PI * 2 : 0;
    let acc = 0;
    subjects.forEach((s, si) => {
      const span = (2 * Math.PI * weights[si]) / total;
      const ang = -Math.PI / 2 + rot + ((acc + weights[si] / 2) / total) * 2 * Math.PI;
      acc += weights[si];
      const rf = seed ? 0.9 + rand() * 0.2 : 1;
      modPos[s.id] = P(ang, R1 * rf);
      const rs = roots[s.id] ?? [];
      const k = rs.length;
      const spread = Math.min(span * 0.8, (22 * Math.PI / 180) * k) * (seed ? 0.8 + rand() * 0.35 : 1);
      rs.forEach((root, i) => {
        const a = ang + (k === 1 ? 0 : (i / (k - 1) - 0.5) * spread);
        const place = (it: Item, depth: number, a2: number) => {
          nodePos[it.id] = P(a2, R2 * rf + depth * STEP);
          const kids = children[it.id] ?? [];
          kids.forEach((c, ci) => place(c, depth + 1, a2 + (kids.length === 1 ? 0 : (ci - (kids.length - 1) / 2) * 0.12)));
        };
        place(root, 0, a);
      });
    });
  }

  // une variante donne aussi un léger flottement, plus organique
  if (seed) for (const id of Object.keys(nodePos)) { nodePos[id] = { x: nodePos[id].x + (rand() - 0.5) * 22, y: nodePos[id].y + (rand() - 0.5) * 22 }; }
  // placements à la main
  const M = 36;
  const clamp = (p: Pt) => ({ x: Math.max(M, Math.min(w - M, p.x)), y: Math.max(M, Math.min(h - M, p.y)) });
  // à la main, on peut sortir du cadre de départ (jusqu'à 60 % de plus de chaque côté) : le cadre s'agrandit
  const EXT = 0.6;
  const clampFree = (p: Pt) => ({ x: Math.max(M - w * EXT, Math.min(w * (1 + EXT) - M, p.x)), y: Math.max(M - h * EXT, Math.min(h * (1 + EXT) - M, p.y)) });
  for (const id of Object.keys(modPos)) modPos[id] = clamp(modPos[id]);
  for (const id of Object.keys(nodePos)) nodePos[id] = clamp(nodePos[id]);
  for (const [id, p] of Object.entries(layout.pos ?? {})) {
    if (modPos[id]) modPos[id] = clampFree(p); else if (nodePos[id]) nodePos[id] = clampFree(p);
  }
  let x0 = 0, y0 = 0, x1 = w, y1 = h;
  const PAD = 54;   // un astre (rayon 39) et son halo
  for (const q of [...Object.values(nodePos), ...Object.values(modPos)]) {
    if (q.x < M) x0 = Math.min(x0, q.x - PAD);
    if (q.x > w - M) x1 = Math.max(x1, q.x + PAD);
    if (q.y < M) y0 = Math.min(y0, q.y - PAD);
    if (q.y > h - M) y1 = Math.max(y1, q.y + PAD);
  }
  {
    const bw = x1 - x0, bh = y1 - y0, a = w / h;
    if (bw / bh > a) { const nh = bw / a; y0 -= (nh - bh) / 2; y1 = y0 + nh; } else { const nw = bh * a; x0 -= (nw - bw) / 2; x1 = x0 + nw; }
  }
  const box: Box = { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };

  /* liens et chemins à partir des positions finales */
  const mods: GMod[] = subjects.map((s) => ({ id: s.id, label: s.name, color: s.color, ...modPos[s.id] }));
  const colorOf = Object.fromEntries(subjects.map((s) => [s.id, s.color]));
  const nodes: GNode[] = [], links: GLink[] = [];
  const paths: Record<string, string[]> = {};
  for (const s of subjects) links.push({ id: `h_${s.id}`, x1: cx, y1: cy, x2: modPos[s.id].x, y2: modPos[s.id].y, kind: 'hub', color: s.color });
  const visit = (it: Item, path: string[]) => {
    const p = nodePos[it.id];
    const c = colorOf[it.subject_id];
    nodes.push({ id: it.id, name: it.star_name?.trim() || it.title, title: it.title, parent: (par[it.id] as string | undefined) ?? null, mod: it.subject_id, type: it.type, color: c, x: p.x, y: p.y, teacher: it.teacher });
    const arm = !par[it.id] ? armFrom[it.id] : undefined;
    const from = par[it.id] ? nodePos[par[it.id] as string] : arm ? nodePos[arm] : modPos[it.subject_id];
    const lid = par[it.id] ? `c_${it.id}` : `m_${it.id}`;
    links.push({ id: lid, x1: from.x, y1: from.y, x2: p.x, y2: p.y, kind: par[it.id] ? 'chain' : 'mod', color: c });
    paths[it.id] = [...(arm && paths[arm] ? paths[arm] : path), lid];
    (children[it.id] ?? []).forEach((k) => visit(k, paths[it.id]));
  };
  for (const s of subjects) (roots[s.id] ?? []).forEach((r) => visit(r, [`h_${s.id}`]));
  return { w, h, box, hub: { x: cx, y: cy }, mods, nodes, links, paths };
}

/* Lecture du plan collé (Moodle ou programme) : une ligne par matière, puis une ligne par élément.
   CM, TP, ED, E-learning (ou EL) en début de ligne donnent le type ; l'enseignant après un tiret. */
export type ParsedItem = { type: ItemType; title: string; teacher: string | null; suite: boolean; keep: boolean };
export type ParsedSubject = { name: string; items: ParsedItem[] };
export type ParsedPlan = { code: string | null; title: string | null; subjects: ParsedSubject[] };

const TYPE_RX = /^(cm|cours|tp|td|ed|e-?learning|el)\b[\s:.-]*/i;
export function parsePlan(text: string): ParsedPlan {
  const out: ParsedPlan = { code: null, title: null, subjects: [] };
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\t/g, '  ')).filter((l) => l.trim());
  for (const raw of lines) {
    const line = raw.trim();
    const ue = line.match(/^(UE\s*\d+[A-Z]?)\s*[–—:-]\s*(.+)$/i);
    if (ue && !out.code && !out.subjects.length) { out.code = ue[1].replace(/\s+/g, '').toUpperCase(); out.title = ue[2].trim(); continue; }
    const t = line.match(TYPE_RX);
    const indented = /^\s{2,}/.test(raw) || /^[-•*]\s/.test(line);
    const bare = !!t && !line.replace(TYPE_RX, '').trim() && !indented;
    if ((t && !bare) || (indented && out.subjects.length)) {
      const k = t ? t[1].toLowerCase() : 'cm';
      const type: ItemType = k.startsWith('tp') ? 'tp' : k === 'ed' || k === 'td' ? 'ed' : k.startsWith('e') ? 'el' : 'cm';
      let rest = line.replace(/^[-•*]\s*/, '').replace(TYPE_RX, '').trim();
      let teacher: string | null = null;
      const m = rest.match(/^(.*?)\s+[–—-]\s+((?:Pr|Dr|Pre|Mme|M\.)\.?\s.+)$/);
      if (m) { rest = m[1].trim(); teacher = m[2].trim(); }
      if (!out.subjects.length) out.subjects.push({ name: 'Matière', items: [] });
      out.subjects[out.subjects.length - 1].items.push({ type, title: rest || 'Sans titre', teacher, suite: false, keep: true });
    } else {
      out.subjects.push({ name: line.replace(/^#+\s*/, ''), items: [] });
    }
  }
  return out;
}
