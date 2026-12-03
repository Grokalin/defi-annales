/* Lecture d'un deck Anki (.apkg) dans le navigateur : decks, notes, et conversion en QCM.
   Formats reconnus : « Internat · Restitution » (div.opt / div.opt.ok, qcm-st, qcm-th) et questions écrites en clair
   (« A. … », « Réponse : A, C »). Les cartes sans propositions (fiches de cours) sont ignorées. */
import type JSZip from 'jszip';
import { LETTERS, parseSujet, type Opt } from './cours';

export type AnkiQ = {
  ref: string; deck: string; kind: 'annale' | 'entrainement'; year: string | null; theme: string | null;
  stem: string; options: Opt[]; correct: string[]; correction: string | null; trap: string | null; images: number;
};
export type AnkiDeck = { name: string; total: number; qcm: number };
export type AnkiResult = { decks: AnkiDeck[]; questions: AnkiQ[]; skipped: number; images: number };

const decode = (s: string) => {
  if (typeof document === 'undefined') return s;
  const t = document.createElement('textarea');
  t.innerHTML = s;
  return t.value;
};
/** Texte lisible d'un fragment HTML : retours à la ligne gardés, balises retirées. */
export function htmlText(h: string) {
  return decode((h || '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|li|tr|h\d)>/gi, '\n').replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
const pick = (names: string[], fields: string[], keys: RegExp) => {
  const i = names.findIndex((n) => keys.test(n));
  return i >= 0 ? fields[i] ?? '' : '';
};
const yearOf = (tags: string[], deck: string) => {
  const t = tags.find((x) => /^annales?[_-]\d{4}[-_]\d{2,4}$/i.test(x));
  // toujours au format long : 2023-24 → 2023-2024
  const full = (a: string, b: string) => `${a}-${b.length === 2 ? a.slice(0, 2) + b : b}`;
  if (t) { const m = t.match(/(\d{4})[-_](\d{2,4})$/)!; return full(m[1], m[2]); }
  const d = deck.match(/(20\d{2})\s*[-–/]\s*(\d{2,4})/);
  return d ? full(d[1], d[2]) : null;
};

/** Transforme une note en QCM, ou null si ce n'est pas un QCM. */
export function noteToQuestion(fieldNames: string[], fields: string[], tags: string[], deck: string, ref: string): AnkiQ | null {
  const front = pick(fieldNames, fields, /^(question|recto|front|avant|énoncé|enonce)/i) || fields[0] || '';
  const back = pick(fieldNames, fields, /^(r[ée]ponse|verso|back|arri[èe]re|correction)/i) || fields[1] || '';
  const trapH = pick(fieldNames, fields, /^pi[èe]ge/i);
  const images = (fields.join(' ').match(/<img\b/gi) ?? []).length;
  const isAnnale = /annale/i.test(deck) || tags.some((t) => /^annale/i.test(t));
  const theme = (front.match(/class="qcm-th"[^>]*>([\s\S]*?)<\/div>/i)?.[1]) ?? null;

  let stem = '', options: Opt[] = [], correct: string[] = [];
  // 1) format « Internat · Restitution » : <div class="opt ok"><span class="l">a</span>texte</div>
  const optRx = /<div class="opt( ok)?"[^>]*>\s*<span class="l">\s*([a-fA-F])\s*<\/span>([\s\S]*?)<\/div>/gi;
  const found = Array.from(front.matchAll(optRx));
  if (found.length >= 2) {
    stem = htmlText(front.match(/class="qcm-st"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? front.slice(0, front.search(/<div class="opt/i)));
    options = found.map((m, i) => ({ letter: LETTERS[i], text: htmlText(m[3]) }));
    correct = found.map((m, i) => (m[1] ? LETTERS[i] : '')).filter(Boolean);
  } else {
    // 2) question écrite en clair : on la relit comme un sujet collé
    const p = parseSujet(htmlText(front))[0];
    if (!p || p.options.length < 2) return null;
    stem = p.stem; options = p.options; correct = p.correct;
  }
  // bonnes réponses au verso (« Réponse : a, c ») si rien n'est coché au recto
  const backText = htmlText(back);
  if (!correct.length) {
    const m = backText.match(/r[ée]ponses?\s*(?:juste|exacte|correcte)?s?\s*[:\-–]\s*([A-Fa-f](?:\s*(?:,|;|et|\/|-|\s)\s*[A-Fa-f])*)/i);
    if (m) correct = Array.from(new Set((m[1].match(/[A-Fa-f]/g) ?? []).map((x) => x.toLowerCase()))).filter((l) => options.some((o) => o.letter === l)).sort();
  }
  const correction = backText.replace(/^\s*r[ée]ponses?\s*[^:\n]*:\s*[A-Fa-f ,;et/-]+\.?\s*$/gim, '').trim() || null;
  return {
    ref: ref, deck, kind: isAnnale ? 'annale' : 'entrainement', year: isAnnale ? yearOf(tags, deck) : null,
    theme: theme ? htmlText(theme) : null, stem, options, correct, correction, trap: trapH ? htmlText(trapH) || null : null, images,
  };
}

type Db = { exec: (sql: string) => { columns: string[]; values: unknown[][] }[]; close: () => void };
const rows = (db: Db, sql: string) => {
  const r = db.exec(sql)[0];
  return r ? r.values.map((v) => Object.fromEntries(r.columns.map((c, i) => [c, v[i]]))) : [];
};
const hasTable = (db: Db, t: string) => rows(db, `select name from sqlite_master where type='table' and name='${t}'`).length > 0;

type Opened = { zip: JSZip; db: Db };
/** Ouvre la collection d'un .apkg (ancien ou nouveau format) en mémoire. */
async function openApkg(file: File): Promise<Opened> {
  const [{ default: JSZip }, initSqlJs] = await Promise.all([
    import('jszip'),
    import('sql.js/dist/sql-wasm-browser.js').then((m) => (m as unknown as { default: (o: object) => Promise<{ Database: new (b: Uint8Array) => Db }> }).default),
  ]);
  const zip = await JSZip.loadAsync(file);
  let bytes: Uint8Array;
  if (zip.file('collection.anki21b')) {
    const { decompress } = await import('fzstd');
    bytes = decompress(await zip.file('collection.anki21b')!.async('uint8array'));
  } else {
    const f = zip.file('collection.anki21') ?? zip.file('collection.anki2');
    if (!f) throw new Error("Ce fichier n'est pas un deck Anki (.apkg).");
    bytes = await f.async('uint8array');
  }
  const SQL = await initSqlJs({ locateFile: () => '/sql-wasm.wasm' });
  let db = new SQL.Database(bytes);
  // Anki récent : colonnes en collation « unicase », inconnue ici (« no query solution »).
  // On retire la collation du schéma de cette copie en mémoire, puis on la rouvre.
  const unicase = rows(db, "select count(*) as n from sqlite_master where sql like '%COLLATE unicase%'")[0];
  if (Number(unicase?.n) > 0) {
    db.exec("PRAGMA writable_schema=ON; UPDATE sqlite_master SET sql = replace(sql, ' COLLATE unicase', '') WHERE sql LIKE '%COLLATE unicase%'; PRAGMA writable_schema=OFF;");
    const fixed = (db as unknown as { export: () => Uint8Array }).export();
    db.close();
    db = new SQL.Database(fixed);
  }
  return { zip, db };
}

/** Noms des decks et des champs de chaque type de note. */
function schemaOf(db: Db) {
  const deckName: Record<string, string> = {};
  const fieldNames: Record<string, string[]> = {};
  if (hasTable(db, 'decks')) {
    for (const d of rows(db, 'select id, name from decks')) deckName[String(d.id)] = String(d.name).split('\x1f').join('::');
    for (const f of rows(db, 'select ntid, ord, name from fields order by ntid, ord')) (fieldNames[String(f.ntid)] ??= [])[Number(f.ord)] = String(f.name);
  } else {
    const col = rows(db, 'select decks, models from col')[0] ?? {};
    for (const d of Object.values(JSON.parse(String(col.decks || '{}')) as Record<string, { id: number; name: string }>)) deckName[String(d.id)] = d.name;
    for (const m of Object.values(JSON.parse(String(col.models || '{}')) as Record<string, { id: number; flds: { name: string; ord: number }[] }>)) {
      fieldNames[String(m.id)] = m.flds.sort((a, b) => a.ord - b.ord).map((f) => f.name);
    }
  }
  return { deckName, fieldNames };
}
const notesOf = (db: Db) => rows(db, 'select n.id as id, n.mid as mid, n.tags as tags, n.flds as flds, min(c.did) as did from notes n left join cards c on c.nid = n.id group by n.id order by n.id');

/** Ouvre un .apkg et en extrait les decks et les QCM. */
export async function readApkg(file: File): Promise<AnkiResult> {
  const { db } = await openApkg(file);
  try {
    const { deckName, fieldNames } = schemaOf(db);
    const notes = notesOf(db);
    const questions: AnkiQ[] = [];
    const count: Record<string, { total: number; qcm: number }> = {};
    let skipped = 0, images = 0;
    for (const n of notes) {
      const deck = deckName[String(n.did)] ?? 'Sans deck';
      const tags = String(n.tags || '').trim().split(/\s+/).filter(Boolean);
      const q = noteToQuestion(fieldNames[String(n.mid)] ?? [], String(n.flds).split('\x1f'), tags, deck, `anki:${n.id}`);
      const c = (count[deck] ??= { total: 0, qcm: 0 });
      c.total++;
      if (q) { questions.push(q); c.qcm++; images += q.images; } else skipped++;
    }
    const decks = Object.entries(count).map(([name, c]) => ({ name, ...c })).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    return { decks, questions, skipped, images };
  } finally {
    db.close();
  }
}

/** Score de ressemblance entre un nom de deck et le titre d'un cours (pour cocher le bon sous-deck d'office). */
export function deckMatches(deck: string, title: string) {
  const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const words = norm(title).split(' ').filter((w) => w.length > 3);
  const d = norm(deck);
  return words.length > 0 && words.every((w) => d.includes(w));
}

/* ---------------- image occlusion ---------------- */
export type IoShape = { x: number; y: number; w: number; h: number; e?: boolean };
export type IoMaskIn = { ord: number; label: string | null; shapes: IoShape[] };
export type AnkiIo = {
  ref: string; deck: string; title: string; note: string | null; mode: 'all' | 'one';
  file: string; blob: Blob | null; masks: IoMaskIn[]; pixels: boolean;
};
export type AnkiIoResult = { decks: { name: string; n: number }[]; images: AnkiIo[]; missing: number };

/** Lit un entier « varint » de protobuf. */
function varint(b: Uint8Array, p: { i: number }) {
  let r = 0, m = 1;
  for (;;) { const x = b[p.i++]; r += (x & 0x7f) * m; if (x < 0x80) return r; m *= 128; }
}
/** Table « media » du nouveau format : protobuf (MediaEntries) compressé en zstd. */
function mediaEntries(b: Uint8Array) {
  const names: Record<string, string> = {};
  const p = { i: 0 };
  let idx = 0;
  while (p.i < b.length) {
    const key = varint(b, p);
    if ((key & 7) !== 2) break;
    const len = varint(b, p), end = p.i + len;
    if (key >> 3 === 1) {
      let name = '', legacy: number | null = null;
      const q = { i: p.i };
      while (q.i < end) {
        const k = varint(b, q), f = k >> 3, w = k & 7;
        if (w === 0) { const v = varint(b, q); if (f === 255) legacy = v; }
        else if (w === 2) { const l = varint(b, q); if (f === 1) name = new TextDecoder().decode(b.subarray(q.i, q.i + l)); q.i += l; }
        else break;
      }
      names[String(legacy ?? idx)] = name;
      idx++;
    }
    p.i = end;
  }
  return names;
}
const isZstd = (b: Uint8Array) => b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd;
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif' };

/** Masques d'un champ « Occlusion » : {{c3::image-occlusion:rect:left=.1:top=.2:width=.3:height=.1:oi=1}} */
export function parseOcclusion(field: string) {
  const byOrd: Record<number, IoShape[]> = {};
  let hideAll = false, pixels = false;
  const rx = /\{\{c(\d+)::image-occlusion:(rect|ellipse|polygon):([^}]*)\}\}/gi;
  for (const m of field.matchAll(rx)) {
    const props: Record<string, string> = {};
    for (const kv of m[3].split(':')) { const i = kv.indexOf('='); if (i > 0) props[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); }
    if (props.oi === '1') hideAll = true;
    let sh: IoShape | null = null;
    if (m[2] === 'polygon' && props.points) {
      const pts = props.points.split(/\s+/).map((xy) => xy.split(',').map(Number)).filter((a) => a.length === 2 && a.every(Number.isFinite));
      if (pts.length) {
        const xs = pts.map((a) => a[0]), ys = pts.map((a) => a[1]);
        sh = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
      }
    } else {
      const n = (k: string) => Number(props[k]);
      if ([n('left'), n('top'), n('width'), n('height')].every(Number.isFinite)) sh = { x: n('left'), y: n('top'), w: n('width'), h: n('height'), ...(m[2] === 'ellipse' ? { e: true } : {}) };
    }
    if (!sh || sh.w <= 0 || sh.h <= 0) continue;
    if (sh.x + sh.w > 1.5 || sh.y + sh.h > 1.5) pixels = true;
    (byOrd[Number(m[1])] ??= []).push(sh);
  }
  const masks: IoMaskIn[] = Object.entries(byOrd).map(([o, shapes]) => ({ ord: Number(o), label: null, shapes })).sort((a, b) => a.ord - b.ord);
  return { masks, mode: (hideAll ? 'all' : 'one') as 'all' | 'one', pixels };
}

/** Ouvre un .apkg et en extrait les notes « Image Occlusion » d'Anki, avec leurs images. */
export async function readIoApkg(file: File): Promise<AnkiIoResult> {
  const { zip, db } = await openApkg(file);
  let notes: Record<string, unknown>[] = [];
  let deckName: Record<string, string> = {}, fieldNames: Record<string, string[]> = {};
  try {
    ({ deckName, fieldNames } = schemaOf(db));
    notes = notesOf(db);
  } finally {
    db.close();
  }
  // correspondance numéro de fichier du zip → nom du média
  let media: Record<string, string> = {};
  const mf = zip.file('media');
  if (mf) {
    let b = await mf.async('uint8array');
    if (isZstd(b)) { const { decompress } = await import('fzstd'); b = decompress(b); media = mediaEntries(b); }
    else { try { media = JSON.parse(new TextDecoder().decode(b)); } catch { media = {}; } }
  }
  const byName: Record<string, string> = Object.fromEntries(Object.entries(media).map(([k, v]) => [v, k]));

  const images: AnkiIo[] = [];
  const count: Record<string, number> = {};
  let missing = 0;
  for (const n of notes) {
    const fields = String(n.flds).split('\x1f');
    const names = fieldNames[String(n.mid)] ?? [];
    const oi = fields.findIndex((f) => /image-occlusion:/i.test(f));
    if (oi < 0) continue;
    const { masks, mode, pixels } = parseOcclusion(fields[oi]);
    if (!masks.length) continue;
    const imgField = fields.find((f, i) => i !== oi && /<img\b/i.test(f)) ?? '';
    const src = decode(imgField.match(/<img[^>]*\bsrc=["']?([^"' >]+)/i)?.[1] ?? '');
    const deck = deckName[String(n.did)] ?? 'Sans deck';
    const header = htmlText(pick(names, fields, /^(header|en-?t[êe]te|titre)/i));
    const extra = htmlText(pick(names, fields, /^(back ?extra|extra|verso|remarques?)/i));
    let blob: Blob | null = null;
    const zipName = byName[src];
    const zf = zipName != null ? zip.file(zipName) : null;
    if (zf) {
      let b = await zf.async('uint8array');
      if (isZstd(b)) { const { decompress } = await import('fzstd'); b = decompress(b); }
      blob = new Blob([b as BlobPart], { type: MIME[src.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream' });
    } else missing++;
    images.push({ ref: `anki:${n.id}`, deck, title: header || src.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ') || 'Image', note: extra || null, mode, file: src, blob, masks, pixels });
    count[deck] = (count[deck] ?? 0) + 1;
  }
  const decks = Object.entries(count).map(([name, c]) => ({ name, n: c })).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  return { decks, images, missing };
}
