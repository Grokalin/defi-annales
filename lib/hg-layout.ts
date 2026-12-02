/* Disposition automatique d'un holy graph à partir de la structure d'une UE.
   Une branche par matière autour du centre ; les éléments d'une matière en éventail ;
   les suites (« fait suite à ») s'éloignent du centre dans le prolongement de leur parent. */

export type ItemType = 'cm' | 'tp' | 'ed' | 'el';
export type Subject = { id: string; name: string; color: string };
export type Item = { id: string; subject_id: string; type: ItemType; title: string; parent_id: string | null; teacher?: string | null };

export type GMod = { id: string; label: string; color: string; x: number; y: number };
export type GNode = { id: string; name: string; mod: string; type: ItemType; color: string; x: number; y: number; teacher?: string | null };
export type GLink = { id: string; x1: number; y1: number; x2: number; y2: number; kind: 'hub' | 'mod' | 'chain'; color: string };
export type Graph = { w: number; h: number; hub: { x: number; y: number }; mods: GMod[]; nodes: GNode[]; links: GLink[]; paths: Record<string, string[]> };

export const TYPE_LABEL: Record<ItemType, string> = { cm: 'Cours', tp: 'TP', ed: 'ED', el: 'E-learning' };
export const SUBJECT_COLORS = ['#378ADD', '#8B85F0', '#3FCF8E', '#EF9F27', '#F09595', '#5DCAE5', '#E8C547', '#C792EA'];

export function layoutGraph(subjects: Subject[], items: Item[], w = 1320, h = 880): Graph {
  const cx = w / 2, cy = h / 2;
  const sx = w / h > 1.2 ? 1.32 : 1;          // on étire à l'horizontale sur les écrans larges
  const base = Math.min(w, h);
  const R1 = base * 0.19, R2 = base * 0.34, STEP = base * 0.1;
  const P = (a: number, r: number) => ({ x: cx + Math.cos(a) * r * sx, y: cy + Math.sin(a) * r });

  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  // une suite n'est valable que dans la même matière et sans boucle
  const parentOf = (i: Item) => {
    const p = i.parent_id ? byId[i.parent_id] : undefined;
    return p && p.subject_id === i.subject_id ? p : undefined;
  };
  const children: Record<string, Item[]> = {};
  const roots: Record<string, Item[]> = {};
  for (const it of items) {
    let p = parentOf(it), guard = 0, loop = false;
    while (p && guard++ < 200) { if (p.id === it.id) { loop = true; break; } p = parentOf(p); }
    const par = loop ? undefined : parentOf(it);
    if (par) (children[par.id] ??= []).push(it);
    else (roots[it.subject_id] ??= []).push(it);
  }

  const mods: GMod[] = [], nodes: GNode[] = [], links: GLink[] = [];
  const paths: Record<string, string[]> = {};
  const weights = subjects.map((s) => Math.max(2, (roots[s.id] ?? []).length + 0.6));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;

  subjects.forEach((s, si) => {
    const span = (2 * Math.PI * weights[si]) / total;
    const ang = -Math.PI / 2 + ((acc + weights[si] / 2) / total) * 2 * Math.PI;
    acc += weights[si];
    const m = P(ang, R1);
    mods.push({ id: s.id, label: s.name, color: s.color, x: m.x, y: m.y });
    const hubLink = `h_${s.id}`;
    links.push({ id: hubLink, x1: cx, y1: cy, x2: m.x, y2: m.y, kind: 'hub', color: s.color });
    const rs = roots[s.id] ?? [];
    const k = rs.length;
    const spread = Math.min(span * 0.8, (22 * Math.PI / 180) * k);
    rs.forEach((root, i) => {
      const a = ang + (k === 1 ? 0 : (i / (k - 1) - 0.5) * spread);
      const place = (it: Item, depth: number, a2: number, from: { x: number; y: number }, path: string[], fromNode: boolean) => {
        const p = P(a2, R2 + depth * STEP);
        nodes.push({ id: it.id, name: it.title, mod: s.id, type: it.type, color: s.color, x: p.x, y: p.y, teacher: it.teacher });
        const lid = fromNode ? `c_${it.id}` : `m_${it.id}`;
        links.push({ id: lid, x1: from.x, y1: from.y, x2: p.x, y2: p.y, kind: fromNode ? 'chain' : 'mod', color: s.color });
        const myPath = [...path, lid];
        paths[it.id] = myPath;
        const kids = children[it.id] ?? [];
        kids.forEach((c, ci) => place(c, depth + 1, a2 + (kids.length === 1 ? 0 : (ci - (kids.length - 1) / 2) * 0.12), p, myPath, true));
      };
      place(root, 0, a, m, [hubLink], false);
    });
  });
  return { w, h, hub: { x: cx, y: cy }, mods, nodes, links, paths };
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
    if (t || (indented && out.subjects.length)) {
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
