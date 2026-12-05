/* Holy graph unique : l'univers du cursus, par cycles.
   Au centre, le noyau : le premier cycle (DFGSO2 + DFGSO3). Autour, un anneau par cycle (externat, 6e année…).
   Le bocal place chaque projet où il veut dans le constructeur de l'univers ; un projet pas encore placé
   se range tout seul dans son anneau, par UE. Les projets s'enchaînent (« fait suite à », « débloqué par »),
   même d'une UE à l'autre. */

import type { ItemType } from './hg-layout';
import type { PublishedUE } from './ue';

export type UniUE = PublishedUE & { ring?: number | null; semester?: number | null; exam_date?: string | null; hidden?: boolean };

/** Années de la fac, par semestre. */
/** Années du cursus d'odontologie, par semestre : S1 = premier semestre de DFGSO2. */
export const YEAR_OF: Record<number, string> = { 1: 'DFGSO2', 2: 'DFGSO2', 3: 'DFGSO3', 4: 'DFGSO3', 5: 'DFASO1', 6: 'DFASO1', 7: 'DFASO2', 8: 'DFASO2', 9: '6e année', 10: '6e année' };
export type RingDef = { ring: number; name: string; subtitle: string | null; radius: number; boss?: string | null; questions?: number; pass?: number; direct?: number; xp?: number };
export type Pt = { x: number; y: number };
/** center : le projet de départ, au centre ; gate : il ouvre les premiers projets de chaque branche */
export type UniLayout = { pos?: Record<string, Pt>; labels?: Record<string, Pt>; center?: string | null; gate?: boolean };

export type UNode = {
  id: string; name: string; title: string; k: number; ue: string; mod: string; color: string; type: ItemType; branch: string;
  x: number; y: number; a: number; r: number; parent: string | null; needs: string[]; beacon: boolean; teacher?: string | null; placed: boolean; center: boolean;
  /** repères de la fac : son semestre et toutes ses UE (la sienne, plus celles où il compte aussi) */
  sem: number; ues: string[];
  /** difficulté : 1, 2 ou 3 (l'astre est 1, 1,5 ou 2 fois plus grand) */
  tier: number;
};
export type ULabel = { id: string; code: string; title: string; k: number; x: number; y: number; placed: boolean };
export type UBranch = { key: string; name: string; color: string; x: number; y: number; a: number };
export type URing = RingDef & { k: number; r0: number; r1: number; empty: boolean; n: number };
export type ULink = { id: string; from: string; to: string; x1: number; y1: number; x2: number; y2: number; color: string; cross: boolean; trail: boolean };
export type Universe = { core: number; rings: URing[]; nodes: UNode[]; links: ULink[]; labels: ULabel[]; branches: UBranch[]; center: UNode | null; R: number; byId: Record<string, UNode> };

export const DEFAULT_RINGS: RingDef[] = [
  { ring: 1, name: 'Premier cycle', subtitle: 'DFGSO2 · DFGSO3', radius: 1000 },
  { ring: 2, name: 'Externat', subtitle: 'DFASO1 · DFASO2', radius: 1700 },
  { ring: 3, name: '6e année', subtitle: 'Troisième cycle court', radius: 2300 },
];

const ORB = 78;          // diamètre d'un astre (unités du monde)
const STEP = 100;        // d'un projet au suivant, le long d'une branche
const SLOT = 104;        // largeur d'un astre
const PAD = 40;          // marge de chaque côté d'un anneau
export const CORE = 80;  // rayon de l'astre central (le projet de départ)

/** Arrondi au dixième : le rendu serveur et le navigateur écrivent alors les mêmes nombres. */
export const rd = (v: number) => Math.round(v * 10) / 10;
/** facteur de taille d'un astre selon son tier */
export const TIER_SCALE: Record<number, number> = { 1: 1, 2: 1.5, 3: 2 };
const keyOf = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

type T = { id: string; name: string; title: string; type: ItemType; color: string; mod: string; subName: string; ue: string; k: number; beacon: boolean;
  teacher?: string | null; parent: string | null; needs: string[]; order: number; sem: number; extra: string[]; skip?: boolean; tier: number };

/** Rangement façon holy graph de 42 : le projet de départ au centre, une branche par matière (paro, endo, restauratrice…),
    les projets s'éloignent du centre à mesure qu'ils avancent ; une matière qui n'arrive qu'à l'externat part de l'anneau de l'externat.
    Les positions choisies dans le constructeur remplacent le rangement automatique. */
/** placedOnly : seuls les projets posés dans l'univers (et le projet de départ) ; leur anneau vient de leur position. */
export function layoutUniverse(ues: UniUE[], ringDefs: RingDef[] = DEFAULT_RINGS, layout: UniLayout = {}, opts: { placedOnly?: boolean } = {}): Universe {
  const defs = [...(ringDefs.length ? ringDefs : DEFAULT_RINGS)].sort((a, b) => a.ring - b.ring);
  const nR = defs.length;
  const ringOf = (u: UniUE) => Math.min(nR, Math.max(1, u.ring ?? 1));
  const pos = layout.pos ?? {}, lpos = layout.labels ?? {};

  // tous les projets, dans l'ordre du bocal (anneau, UE, matière, position)
  const all: T[] = [];
  const ueOrder = [...ues].filter((u) => u.snapshot?.items?.length).sort((a, b) => ringOf(a) - ringOf(b));
  for (const u of ueOrder) {
    const s = u.snapshot!;
    const subs = s.subjects ?? [];
    for (const sub of subs) {
      for (const i of (s.items ?? []).filter((x) => x.subject_id === sub.id)) {
        all.push({ id: i.id, name: i.star_name?.trim() || i.title, title: i.title, type: i.type, color: sub.color, mod: sub.id, subName: sub.name, ue: u.id, k: ringOf(u),
                   beacon: !!(i as { beacon?: boolean }).beacon, teacher: i.teacher, parent: i.parent_id ?? null,
                   needs: ((i as { requires?: string[] }).requires ?? []).filter(Boolean), order: all.length,
                   tier: Math.min(3, Math.max(1, Number((i as { tier?: number }).tier) || 1)), sem: u.semester ?? 3, extra: ((i as { extra_ues?: string[] }).extra_ues ?? []).filter((x) => x && x !== u.id) });
      }
    }
  }
  const byT = Object.fromEntries(all.map((t) => [t.id, t]));
  const hiddenUe = new Set(ues.filter((u) => u.hidden).map((u) => u.id));
  const reqs = (t: T) => [...(t.parent ? [t.parent] : []), ...t.needs].filter((x) => byT[x] && x !== t.id);
  // le projet de départ : choisi par le bocal, sinon le premier projet du premier cycle sans prérequis
  const centerT = (layout.center && byT[layout.center]) || (opts.placedOnly ? null : all.find((t) => t.k === 1 && !reqs(t).length) || all.find((t) => t.k === 1)) || null;
  if (opts.placedOnly) {
    // l'anneau d'un projet posé : le premier cercle qui l'englobe ; un projet du tiroir n'est pas dans l'univers
    for (const t of all) {
      const p = pos[t.id];
      if (t === centerT) t.k = 1;
      else if (!p) t.skip = true;
      else { const r = Math.hypot(p.x, p.y); t.k = (defs.findIndex((d) => d.radius >= r) + 1) || nR; }
    }
  }
  // niveau : longueur du plus long chemin de prérequis
  const lvl: Record<string, number> = {};
  const level = (t: T, seen: Set<string> = new Set()): number => {
    if (lvl[t.id] !== undefined) return lvl[t.id];
    if (seen.has(t.id)) return 0;
    seen.add(t.id);
    const v = reqs(t).reduce((m, x) => Math.max(m, level(byT[x], seen) + 1), 0);
    lvl[t.id] = v;
    return v;
  };
  all.forEach((t) => level(t));

  // branches : une par matière (même nom d'une UE à l'autre), réparties autour du centre
  const branchKeys: string[] = [];
  const branchInfo: Record<string, { name: string; color: string }> = {};
  for (const t of all) {
    if (t === centerT || t.skip) continue;
    const key = keyOf(t.subName) || t.mod;
    if (!branchInfo[key]) { branchKeys.push(key); branchInfo[key] = { name: t.subName, color: t.color }; }
  }
  const nB = Math.max(1, branchKeys.length);
  const bAngle = Object.fromEntries(branchKeys.map((k, i) => [k, -Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / nB]));

  const rings: URing[] = [];
  const nodes: UNode[] = [];
  const placedHere: Pt[] = [...Object.values(pos)];
  let rin = CORE + 60;
  const mk = (t: T, x: number, y: number, manual: boolean, center = false): UNode => ({
    id: t.id, name: t.name, title: t.title, k: t.k, ue: t.ue, mod: t.mod, color: t.color, type: t.type, branch: keyOf(t.subName) || t.mod,
    x: rd(x), y: rd(y), a: Math.atan2(y, x), r: rd(Math.hypot(x, y)), parent: t.parent, needs: t.needs, beacon: t.beacon, teacher: t.teacher, placed: manual, center,
    sem: t.sem, ues: [t.ue, ...t.extra].filter((id) => !hiddenUe.has(id)), tier: t.tier });
  if (centerT) nodes.push(mk(centerT, 0, 0, true, true));

  defs.forEach((def, idx) => {
    const k = idx + 1;
    const mine = all.filter((t) => t.k === k && t !== centerT && !t.skip);
    const r0 = rin;
    let r1 = Math.max(def.radius, r0 + 200);
    let maxR = 0;
    const base = r0 + PAD + ORB / 2;
    for (const key of branchKeys) {
      const list = mine.filter((t) => (keyOf(t.subName) || t.mod) === key).sort((a, b) => lvl[a.id] - lvl[b.id] || a.order - b.order);
      // les projets d'une branche s'étalent sur la largeur de l'anneau
      const step = Math.max(STEP, Math.min(240, (def.radius - PAD - ORB / 2 - base) / Math.max(1, list.length - 0.5)));
      list.forEach((t, i) => {
        const manual = pos[t.id];
        if (manual) { nodes.push(mk(t, manual.x, manual.y, true)); return; }
        let r = base + (i + 0.5) * step;
        const zig = list.length > 1 ? (i % 2 ? 1 : -1) * 0.42 : 0;
        let a = bAngle[key];
        for (let g = 0; g < 40; g++) {
          a = bAngle[key] + (zig * SLOT) / r;
          if (!placedHere.some((p) => Math.hypot(p.x - Math.cos(a) * r, p.y - Math.sin(a) * r) < ORB + 12)) break;
          r += STEP / 2;
        }
        placedHere.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
        maxR = Math.max(maxR, r);
        nodes.push(mk(t, Math.cos(a) * r, Math.sin(a) * r, false));
      });
    }
    if (maxR) r1 = Math.max(r1, maxR + ORB / 2 + PAD);
    rings.push({ ...def, k, r0: rd(r0), r1: rd(r1), empty: !mine.length && !(k === 1 && centerT), n: mine.length + (k === 1 && centerT ? 1 : 0) });
    rin = r1;
  });

  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const center = centerT ? byId[centerT.id] : null;

  // chemins : les prérequis, puis le tracé des branches (du centre vers le premier projet, puis de proche en proche)
  const links: ULink[] = [];
  const add = (from: string, to: string, id: string, trail: boolean) => {
    const p = byId[from], n = byId[to];
    if (!p || !n || from === to) return;
    links.push({ id, from, to, x1: p.x, y1: p.y, x2: n.x, y2: n.y, color: n.color, cross: p.ue !== n.ue && !trail, trail });
  };
  for (const n of nodes) {
    if (n.parent) add(n.parent, n.id, `c_${n.id}`, false);
    for (const r of n.needs) if (r !== n.parent) add(r, n.id, `r_${r}_${n.id}`, false);
  }
  const hasIn = new Set(links.map((l) => l.to));
  // tracé des branches : seulement pour le rangement automatique (posés à la main, seuls les liens du bocal comptent)
  if (!opts.placedOnly) for (const key of branchKeys) {
    const list = nodes.filter((n) => !n.center && n.branch === key).sort((a, b) => a.r - b.r);
    let prev: UNode | null = null;
    for (const n of list) {
      if (!hasIn.has(n.id)) {
        if (prev) add(prev.id, n.id, `t_${n.id}`, true);
        else if (center && n.k === 1) add(center.id, n.id, `t_${n.id}`, true);
      }
      prev = n;
    }
  }

  // étiquettes : chaque UE (pour le constructeur) et chaque branche (pour les étudiants)
  const labels: ULabel[] = [];
  for (const u of ueOrder) {
    if (u.hidden) continue;
    const mineU = nodes.filter((n) => n.ue === u.id && !n.center);
    if (!mineU.length) continue;
    const cx = mineU.reduce((a, n) => a + n.x, 0) / mineU.length, cy = mineU.reduce((a, n) => a + n.y, 0) / mineU.length;
    const far = Math.max(...mineU.map((n) => n.r));
    const a = Math.atan2(cy, cx);
    const p = lpos[u.id] ?? { x: Math.cos(a) * (far + 110), y: Math.sin(a) * (far + 110) };
    labels.push({ id: u.id, code: u.code, title: u.title, k: ringOf(u), x: rd(p.x), y: rd(p.y), placed: !!lpos[u.id] });
  }
  const branches: UBranch[] = [];
  for (const key of branchKeys) {
    // le nom de la matière, au bout de sa branche dans son premier anneau
    const mineB = nodes.filter((n) => !n.center && n.branch === key);
    if (!mineB.length) continue;
    const k0 = Math.min(...mineB.map((n) => n.k));
    const tip = mineB.filter((n) => n.k === k0).sort((a, b) => b.r - a.r)[0];
    const a = Math.atan2(tip.y, tip.x);
    branches.push({ key, name: branchInfo[key].name, color: branchInfo[key].color, x: rd(tip.x + Math.cos(a) * 66), y: rd(tip.y + Math.sin(a) * 66), a });
  }
  return { core: CORE, rings, nodes, links, labels, branches, center, R: rings[rings.length - 1].r1, byId };
}

/** Les prérequis d'un astre : « fait suite à » puis « débloqué par ». */
export function needsOf(n: UNode) { return [...(n.parent ? [n.parent] : []), ...n.needs.filter((r) => r !== n.parent)]; }

/** Les chemins qui mènent à un astre, de proche en proche. */
export function pathTo(u: Universe, id: string): Set<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length && seen.size < 60) {
    const cur = stack.pop()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const l of u.links) if (l.to === cur) { out.add(l.id); stack.push(l.from); }
  }
  return out;
}

/** Données renvoyées par my_universe() (migration 0027). */
export type UniInfo = {
  version: 2;
  front: number;
  me: string | null;
  layout: UniLayout | null;
  rings: RingDef[];
  clears: { ring: number; via: 'boss' | 'direct' | 'auto'; at: string }[];
  stats: { ring: number; items: number; questions: number; xp: number }[];
  boss: { ring: number; ready: boolean; questions: number; gold: boolean; direct_wait: number; last: { score: number; won: boolean; direct: boolean; at: string } | null } | null;
  peers: { pseudo: string; ring: number; item?: string | null; xp?: number }[];
  counts: Record<string, number>;
  recent: { pseudo: string; ring: number; at: string }[];
};

/** Petit hachage stable (angle de départ d'un avatar, couleur). */
export function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export const PEER_COLORS = ['#8B85F0', '#3FCF8E', '#F09595', '#5DCAE5', '#E8C547', '#85B7EB', '#C792EA', '#EF9F27'];

/** Étudiants fictifs (bouton du bocal sur le holy graph, et leurs pages profil d'aperçu). Rien n'est en base. */
export const DEMO_PEERS: UniInfo['peers'] = [
  { pseudo: 'lmartin', ring: 1, xp: 340 }, { pseudo: 'ckone', ring: 1, xp: 90 }, { pseudo: 'sbenali', ring: 1, xp: 620 }, { pseudo: 'ttran', ring: 1, xp: 1250 },
  { pseudo: 'jdupont', ring: 1, xp: 210 }, { pseudo: 'nrossi', ring: 1, xp: 40 }, { pseudo: 'agarcia', ring: 1, xp: 480 },
  { pseudo: 'mfaure', ring: 2, xp: 2300 }, { pseudo: 'ylambert', ring: 2, xp: 1800 }, { pseudo: 'hnguyen', ring: 3, xp: 4100 },
];
