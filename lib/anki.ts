/* Lecture d'un deck Anki (.apkg) dans le navigateur : decks, notes, et conversion en QCM.
   Formats reconnus : « Internat · Restitution » (div.opt / div.opt.ok, qcm-st, qcm-th) et questions écrites en clair
   (« A. … », « Réponse : A, C »). Les cartes sans propositions (fiches de cours) sont ignorées. */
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

/** Ouvre un .apkg et en extrait les decks et les QCM. */
export async function readApkg(file: File): Promise<AnkiResult> {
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
  try {
    // decks et champs des types de note : tables séparées (Anki récent) ou JSON dans la table col (ancien format)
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
    const notes = rows(db, 'select n.id as id, n.mid as mid, n.tags as tags, n.flds as flds, min(c.did) as did from notes n left join cards c on c.nid = n.id group by n.id order by n.id');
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
