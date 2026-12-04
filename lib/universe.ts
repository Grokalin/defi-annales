/* Holy graph unique : l'univers du cursus.
   Chaque semestre (S1 à S12) est un anneau autour du centre ; ses UE se partagent l'anneau en secteurs,
   ses projets s'y rangent en arbre (un projet qui fait suite à un autre s'éloigne du centre).
   Un semestre vide reste un anneau fin, pour que la structure du cursus soit toujours la même. */

import type { ItemType } from './hg-layout';
import type { PublishedUE } from './ue';

export type UniUE = PublishedUE & { semester?: number | null };

export type UNode = {
  id: string; name: string; title: string; k: number; ue: string; mod: string; color: string; type: ItemType;
  x: number; y: number; a: number; r: number; parent: string | null; depth: number; beacon: boolean; teacher?: string | null;
};
export type USector = { id: string; code: string; title: string; a0: number; a1: number };
export type URing = { k: number; r0: number; r1: number; empty: boolean; sectors: USector[]; n: number };
export type ULink = { id: string; from: string; to: string; x1: number; y1: number; x2: number; y2: number; color: string };
export type Universe = { core: number; rings: URing[]; nodes: UNode[]; links: ULink[]; R: number; byId: Record<string, UNode> };

export const CYCLE: Record<number, string> = { 1: '1re année', 2: '1re année', 3: 'DFGSO2', 4: 'DFGSO2', 5: 'DFGSO3', 6: 'DFGSO3', 7: 'DFASO1', 8: 'DFASO1', 9: 'DFASO2', 10: 'DFASO2', 11: '6e année', 12: '6e année' };

const ORB = 78;          // diamètre d'un astre (unités du monde)
const STEP = 96;         // d'une rangée à la suivante, vers l'extérieur
const SLOT = 104;        // largeur d'un astre le long de l'anneau
const PAD = 34;          // marge de chaque côté de la bande
const EMPTY = 44;        // épaisseur d'un anneau sans projet
const GAP = 12;          // entre deux anneaux
const CORE = 110;        // rayon du cœur
const UE_GAP = 1;        // espace entre deux UE (en largeurs d'astre)
const SUB_GAP = 0.35;    // entre deux matières

type T = { id: string; name: string; title: string; type: ItemType; color: string; mod: string; ue: string; beacon: boolean; teacher?: string | null; kids: T[]; depth: number; leaves: number; parent: string | null; c0?: number; c1?: number; lane?: number };

export function layoutUniverse(ues: UniUE[]): Universe {
  const rings: URing[] = [];
  const nodes: UNode[] = [];
  const links: ULink[] = [];
  let rin = CORE + GAP + 8;

  for (let k = 1; k <= 12; k++) {
    const mine = ues.filter((u) => (u.semester ?? 5) === k && u.snapshot?.items?.length);
    // arbre de chaque matière, dans l'ordre du bocal
    const seq: ({ gap: number } | { root: T })[] = [];
    const sectors: { id: string; code: string; title: string; from: number; to: number }[] = [];
    const all: T[] = [];
    for (const u of mine) {
      const s = u.snapshot!;
      const subs = s.subjects ?? [];
      const items = (s.items ?? []).filter((i) => subs.some((m) => m.id === i.subject_id));
      const byId = Object.fromEntries(items.map((i) => [i.id, i]));
      const tn: Record<string, T> = {};
      for (const i of items) {
        const sub = subs.find((m) => m.id === i.subject_id)!;
        tn[i.id] = { id: i.id, name: i.star_name?.trim() || i.title, title: i.title, type: i.type, color: sub.color, mod: sub.id, ue: u.id,
                     beacon: !!(i as { beacon?: boolean }).beacon, teacher: i.teacher, kids: [], depth: 0, leaves: 1, parent: null };
      }
      // suites : même matière, sans boucle
      const parentOf = (id: string) => { const p = byId[id]?.parent_id; return p && byId[p] && byId[p].subject_id === byId[id].subject_id ? p : null; };
      for (const i of items) {
        let p = parentOf(i.id), guard = 0, loop = false;
        while (p && guard++ < 200) { if (p === i.id) { loop = true; break; } p = parentOf(p); }
        const pp = loop ? null : parentOf(i.id);
        if (pp) { tn[i.id].parent = pp; tn[pp].kids.push(tn[i.id]); }
      }
      sectors.push({ id: u.id, code: u.code, title: u.title, from: seq.length, to: 0 });
      seq.push({ gap: UE_GAP / 2 });
      subs.forEach((sub, si) => {
        const roots = items.filter((i) => i.subject_id === sub.id && !tn[i.id].parent).map((i) => tn[i.id]);
        if (!roots.length) return;
        if (si > 0 && seq.length && !('gap' in seq[seq.length - 1])) seq.push({ gap: SUB_GAP });
        for (const r of roots) seq.push({ root: r });
      });
      seq.push({ gap: UE_GAP / 2 });
      sectors[sectors.length - 1].to = seq.length;
      all.push(...Object.values(tn));
    }

    if (!all.length) {
      rings.push({ k, r0: rin, r1: rin + EMPTY, empty: true, sectors: [], n: 0 });
      rin += EMPTY + GAP;
      continue;
    }

    // feuilles et profondeur
    const walk = (t: T, d: number): number => { t.depth = d; t.leaves = t.kids.length ? t.kids.reduce((a, c) => a + walk(c, d + 1), 0) : 1; return t.leaves; };
    let total = 0;
    for (const e of seq) total += 'gap' in e ? e.gap : walk(e.root, 0);

    // rangées décalées quand l'anneau est trop serré (jusqu'à 3), puis on l'élargit
    const inner = (r: number) => r + PAD + ORB / 2;
    let lanes = 1;
    while (lanes < 3 && (total * SLOT) / lanes > 2 * Math.PI * inner(rin)) lanes++;
    let r0 = rin;
    if ((total * SLOT) / lanes > 2 * Math.PI * inner(r0)) r0 = (total * SLOT) / lanes / (2 * Math.PI) - PAD - ORB / 2;

    // positions le long de l'anneau : un départ juste après le haut (la porte du semestre est en haut, entre deux UE)
    let cur = 0, leaf = 0;
    const place = (t: T) => {
      if (!t.kids.length) { t.c0 = t.c1 = cur + 0.5; t.lane = leaf % lanes; cur += 1; leaf += 1; return; }
      const first = leaf;
      t.kids.forEach(place);
      t.c0 = t.kids[0].c0; t.c1 = t.kids[t.kids.length - 1].c1; t.lane = first % lanes;
    };
    const sectorAt: number[] = [];
    seq.forEach((e, i) => { sectorAt[i] = cur; if ('gap' in e) cur += e.gap; else place(e.root); });
    sectorAt[seq.length] = cur;
    const ang = (c: number) => -Math.PI / 2 + (c / total) * 2 * Math.PI;
    // rangée de départ : la profondeur (suites) plus le décalage ; puis on écarte vers l'extérieur ce qui se chevauche
    const base = r0 + PAD + ORB / 2;
    const placedHere: { x: number; y: number }[] = [];
    let maxR = base;
    const order = [...all].sort((p, q) => p.depth - q.depth || (p.lane ?? 0) - (q.lane ?? 0) || (p.c0 ?? 0) - (q.c0 ?? 0));
    const ringNodes: UNode[] = [];
    for (const t of order) {
      const a = ang(((t.c0 ?? 0) + (t.c1 ?? 0)) / 2);
      const parentR = t.parent ? ringNodes.find((m) => m.id === t.parent)?.r ?? base : 0;
      let r = Math.max(base + ((t.lane ?? 0) + t.depth) * STEP, t.parent ? parentR + STEP : 0);
      for (let guard = 0; guard < 40 && placedHere.some((p) => Math.hypot(p.x - Math.cos(a) * r, p.y - Math.sin(a) * r) < ORB + 10); guard++) r += STEP / 2;
      placedHere.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
      maxR = Math.max(maxR, r);
      ringNodes.push({ id: t.id, name: t.name, title: t.title, k, ue: t.ue, mod: t.mod, color: t.color, type: t.type, x: rd(Math.cos(a) * r), y: rd(Math.sin(a) * r), a, r: rd(r),
                       parent: t.parent, depth: t.depth, beacon: t.beacon, teacher: t.teacher });
    }
    nodes.push(...ringNodes);
    const r1 = maxR + ORB / 2 + PAD;
    rings.push({ k, r0: rd(r0), r1: rd(r1), empty: false, n: all.length, sectors: sectors.map((s) => ({ id: s.id, code: s.code, title: s.title, a0: ang(sectorAt[s.from]), a1: ang(sectorAt[s.to]) })) });
    rin = r1 + GAP;
  }

  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    if (!n.parent || !byId[n.parent]) continue;
    const p = byId[n.parent];
    links.push({ id: `c_${n.id}`, from: p.id, to: n.id, x1: p.x, y1: p.y, x2: n.x, y2: n.y, color: n.color });
  }
  return { core: CORE, rings, nodes, links, R: rings[rings.length - 1].r1, byId };
}

/** Les chemins qui mènent à un astre (ses prédécesseurs). */
export function pathTo(u: Universe, id: string): Set<string> {
  const out = new Set<string>();
  let n = u.byId[id], guard = 0;
  while (n?.parent && guard++ < 50) { out.add(`c_${n.id}`); n = u.byId[n.parent]; }
  return out;
}

/** Données renvoyées par my_universe() (migration 0026). */
export type UniInfo = {
  front: number;
  me: string | null;
  clears: { semester: number; via: 'boss' | 'direct' | 'auto'; at: string }[];
  settings: { semester: number; name: string | null; questions: number; pass: number; direct: number; xp: number }[];
  sems: { semester: number; items: number; questions: number; xp: number }[];
  boss: { semester: number; ready: boolean; questions: number; gold: boolean; direct_wait: number; last: { score: number; won: boolean; direct: boolean; at: string } | null } | null;
  peers: { pseudo: string; semester: number }[];
  counts: Record<string, number>;
  recent: { pseudo: string; semester: number; at: string }[];
};

/** Arrondi au dixième : le rendu serveur et le navigateur écrivent alors les mêmes nombres. */
export const rd = (v: number) => Math.round(v * 10) / 10;

/** Petit hachage stable (angle de départ d'un avatar, couleur). */
export function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export const PEER_COLORS = ['#8B85F0', '#3FCF8E', '#F09595', '#5DCAE5', '#E8C547', '#85B7EB', '#C792EA', '#EF9F27'];
