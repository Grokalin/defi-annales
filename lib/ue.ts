import { layoutGraph, type Graph, type Item, type ItemType, type Layout, type Subject } from './hg-layout';

/* Lignes des tables du constructeur d'UE (migration 0011). */
export type UERow = { id: string; code: string; title: string; subtitle: string | null; status: 'draft' | 'published'; position: number; pending: number; published_at: string | null; layout: Layout | null; ring?: number; semester?: number; exam_date?: string | null; hidden?: boolean };
export type SubjectRow = { id: string; ue_id: string; name: string; color: string; position: number };
export type ItemRow = { id: string; ue_id: string; subject_id: string; type: ItemType; title: string; star_name?: string | null; beacon?: boolean; requires?: string[]; extra_ues?: string[]; tier?: number; teacher: string | null; description: string | null; parent_id: string | null; position: number; visible: boolean; course_id: string | null };
export type DocCategory = 'cm' | 'referentiel' | 'roneo' | 'video' | 'article' | 'audio' | 'autre';
export type ResourceRow = { id: string; item_id: string; kind: 'pdf' | 'video' | 'link' | 'audio' | 'file'; title: string; url: string | null; storage_path: string | null; size_bytes: number | null; position: number; category?: DocCategory };

/** Types de documents d'un projet, dans l'ordre d'affichage. */
export const DOC_CATS: { id: DocCategory; label: string; plural: string; short: string; color: string; accept: string }[] = [
  { id: 'cm', label: 'Cours magistral', plural: 'Cours magistral', short: 'CM', color: '#F09595', accept: 'application/pdf,.pdf' },
  { id: 'referentiel', label: 'Référentiel', plural: 'Référentiels', short: 'RÉF', color: '#E8C468', accept: 'application/pdf,.pdf' },
  { id: 'roneo', label: 'Ronéo', plural: 'Ronéos', short: 'RONÉO', color: '#85B7EB', accept: 'application/pdf,.pdf' },
  { id: 'audio', label: 'Audio', plural: 'Audio', short: 'AUDIO', color: '#EF9F27', accept: 'audio/*,.mp3,.m4a,.wav,.ogg' },
  { id: 'video', label: 'Vidéo', plural: 'Vidéos', short: 'VIDÉO', color: '#8B85F0', accept: 'video/mp4,video/webm,.mp4,.webm,.mov' },
  { id: 'article', label: 'Article', plural: 'Articles', short: 'ARTICLE', color: '#3FCF8E', accept: 'application/pdf,.pdf' },
  { id: 'autre', label: 'Autre', plural: 'Autres documents', short: 'DOC', color: '#9DBDDC', accept: '*/*' },
];
export const docCat = (c?: string | null) => DOC_CATS.find((d) => d.id === c) ?? DOC_CATS[DOC_CATS.length - 1];
/** Format de stockage d'un fichier déposé. */
export const kindOfFile = (f: File): ResourceRow['kind'] =>
  /pdf/i.test(f.type) || /\.pdf$/i.test(f.name) ? 'pdf' : f.type.startsWith('audio/') ? 'audio' : f.type.startsWith('video/') ? 'video' : 'file';
export const catOfFile = (f: File): DocCategory => ({ pdf: 'cm', audio: 'audio', video: 'video', file: 'autre', link: 'article' } as const)[kindOfFile(f)];

/** Copie publiée d'une UE, telle que la renvoient published_ues() et bocal_preview_ue(). */
export type Snapshot = {
  layout?: Layout | null;
  subjects: Subject[];
  items: (Item & { description?: string | null; course_id?: string | null; resources?: { kind: string; title: string; url: string | null; storage_path: string | null }[] })[];
};
export type PublishedUE = { id: string; code: string; title: string; subtitle: string | null; snapshot: Snapshot | null };

export const MIGRATION_UE = '0011_ue.sql';

/** Graphe d'une copie publiée (ou d'un brouillon en aperçu). */
export function snapshotGraph(s: Snapshot | null | undefined): Graph {
  const subjects = s?.subjects ?? [];
  const items = (s?.items ?? []).filter((i) => subjects.some((m) => m.id === i.subject_id));
  return layoutGraph(subjects, items, s?.layout ?? {});
}

/** Les éléments d'une matière, dans l'ordre de l'arbre (parent puis ses suites). */
export function treeOrder(items: ItemRow[], subjectId: string): { item: ItemRow; depth: number }[] {
  const mine = items.filter((i) => i.subject_id === subjectId).sort((a, b) => a.position - b.position);
  const ids = new Set(mine.map((i) => i.id));
  const kids: Record<string, ItemRow[]> = {};
  const roots: ItemRow[] = [];
  for (const it of mine) {
    if (it.parent_id && ids.has(it.parent_id) && it.parent_id !== it.id) (kids[it.parent_id] ??= []).push(it);
    else roots.push(it);
  }
  const out: { item: ItemRow; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (it: ItemRow, d: number) => {
    if (seen.has(it.id)) return;
    seen.add(it.id);
    out.push({ item: it, depth: d });
    (kids[it.id] ?? []).forEach((k) => walk(k, d + 1));
  };
  roots.forEach((r) => walk(r, 0));
  mine.forEach((m) => walk(m, 0)); // éléments pris dans une boucle de suites : affichés quand même
  return out;
}

/** Descendants d'un élément (pour ne pas proposer une suite qui créerait une boucle). */
export function descendants(items: ItemRow[], id: string): Set<string> {
  const out = new Set<string>();
  let frontier = [id];
  while (frontier.length) {
    const next: string[] = [];
    for (const f of frontier) for (const i of items) if (i.parent_id === f && !out.has(i.id) && i.id !== id) { out.add(i.id); next.push(i.id); }
    frontier = next;
  }
  return out;
}

export const fileSize = (n: number | null) => (n == null ? '' : n > 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(n / 1e3))} Ko`);
export const safeName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/-+/g, '-').slice(0, 80);
