/* Page du cours : types partagés, niveaux d'XP, lecture d'un sujet d'annale collé. */

export type Opt = { letter: string; text: string };
export type QRow = {
  id: string; item_id: string | null; kind: 'annale' | 'entrainement'; annale_id: string | null; position: number;
  stem: string; options: Opt[]; correct: string[]; single: boolean; correction: string | null; theme: string | null;
  slide: number | null; status: string; ue: string; course_id: string | null; format: string; exam_session: string | null;
  source?: string | null; external_ref?: string | null; trap?: string | null;
};
export type AnnaleRow = { id: string; item_id: string; year: string; label: string; published: boolean; position: number };
export type Block = { key: BlockKey; on: boolean };
export type BlockKey = 'annales' | 'qcm' | 'ressources' | 'revoir' | 'tombe' | 'classement';
export type Settings = {
  item_id: string; blocks: Block[]; themes: string[]; session_size: number; xp_annale: number; xp_qcm: number;
  bright: number; master: number; fade_days: number; welcome: string | null; card_style?: string;
};
export const BLOCKS: Record<BlockKey, { label: string; hint: string }> = {
  annales: { label: 'Annales', hint: 'Les années, les trois façons de jouer' },
  qcm: { label: "QCM d'entraînement", hint: 'Par thème, avant les annales' },
  ressources: { label: 'Holodex', hint: 'CM, ronéos, audio, vidéos, articles' },
  revoir: { label: "À revoir aujourd'hui", hint: 'Révision espacée des questions ratées' },
  tombe: { label: 'Ce qui tombe', hint: 'Thèmes les plus présents dans les annales (calculé)' },
  classement: { label: 'Classement du projet', hint: 'Semaine et depuis le début' },
};
export const DEFAULT_BLOCKS: Block[] = (['annales', 'qcm', 'ressources', 'revoir', 'tombe', 'classement'] as BlockKey[]).map((key) => ({ key, on: true }));
export const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];

/** États de l'astre d'un cours. */
export type Star = 'none' | 'app' | 'bri' | 'gold';
/* Éteint (pas inscrit) → Lueur (inscrit) → Éclat → Nova. La validation par un pair viendra avec le peer to peer. */
export const STAR_LABEL: Record<Star, string> = { none: 'Éteint', app: 'Lueur', bri: 'Éclat', gold: 'Nova' };
export type Mastery = { pct: number; state: Star; seen: number; pale: boolean; bright: number; master: number; ready?: boolean; validated?: boolean };

/** Niveau à partir de l'XP total : le niveau N commence à 50·N·(N−1) XP (0, 100, 300, 600, 1000…). */
export function levelOf(xp: number) {
  let n = 1;
  while (50 * (n + 1) * n <= xp) n++;
  const from = 50 * n * (n - 1), to = 50 * (n + 1) * n;
  return { level: n, pct: Math.floor(((xp - from) / (to - from)) * 100), toNext: to - xp, xp };
}

/** Une question est complète quand elle a au moins deux propositions et une bonne réponse. */
/** Ce qui empêche un QCM d'être mis en ligne, ou '' s'il est prêt. */
export function issueOf(q: { stem: string; options: Opt[]; correct: string[] }) {
  if (!q.stem.trim()) return 'Énoncé vide';
  if (q.options.length < 2) return 'Moins de 2 propositions';
  const filled = q.options.filter((o) => o.text.trim()).length;
  if (filled < q.options.length) return `${filled} proposition${filled > 1 ? 's' : ''} remplie${filled > 1 ? 's' : ''} sur ${q.options.length}`;
  if (!q.correct.length) return 'Aucune bonne réponse cochée';
  return '';
}

export const incomplete = (q: Pick<QRow, 'options' | 'correct' | 'stem'>) =>
  !q.stem.trim() || q.options.filter((o) => o.text.trim()).length < 2 || !q.correct.length;

/* Lecture d'un sujet collé :
   « 1. Énoncé » (ou « Q1 », « Question 1 ») commence une question,
   « A. texte » (ou « A) », « a - ») une proposition,
   « Réponses : A, D » les bonnes réponses, « Correction : … » l'explication. */
export type ParsedQ = { stem: string; options: Opt[]; correct: string[]; correction: string | null };
export function parseSujet(text: string): ParsedQ[] {
  const out: ParsedQ[] = [];
  let cur: ParsedQ | null = null;
  let last: 'stem' | 'opt' | 'corr' = 'stem';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const qm = line.match(/^(?:Q(?:uestion)?\s*)?(\d{1,3})\s*[.)\-:–]\s*(.*)$/i) ?? line.match(/^Q(?:uestion)?\s*(\d{1,3})\s*(.*)$/i);
    const om = line.match(/^([A-Fa-f])\s*[.)\-:–]\s+(.+)$/);
    const am = line.match(/^(?:réponses?|rép\.?|bonnes? réponses?|corrigé)\s*[:\-–]?\s*([A-Fa-f](?:\s*(?:,|;|et|\/|-|\s)\s*[A-Fa-f])*)\s*\.?$/i);
    const cm = line.match(/^(?:correction|explication|justification|commentaire)\s*[:\-–]\s*(.*)$/i);
    if (qm) {
      cur = { stem: qm[2].trim(), options: [], correct: [], correction: null };
      out.push(cur); last = 'stem';
    } else if (!cur) {
      cur = { stem: line, options: [], correct: [], correction: null };
      out.push(cur); last = 'stem';
    } else if (am) {
      cur.correct = Array.from(new Set((am[1].match(/[A-Fa-f]/g) ?? []).map((x) => x.toLowerCase()))).sort();
    } else if (cm) {
      cur.correction = cm[1].trim(); last = 'corr';
    } else if (om) {
      cur.options.push({ letter: om[1].toLowerCase(), text: om[2].trim() }); last = 'opt';
    } else if (last === 'opt' && cur.options.length) {
      cur.options[cur.options.length - 1].text += ` ${line}`;
    } else if (last === 'corr') {
      cur.correction = `${cur.correction ?? ''} ${line}`.trim();
    } else {
      cur.stem = `${cur.stem} ${line}`.trim();
    }
  }
  // lettres renumérotées dans l'ordre (A, B, C…) si le sujet en a sauté
  return out.filter((q) => q.stem || q.options.length).map((q) => {
    const map: Record<string, string> = {};
    const options = q.options.slice(0, 6).map((o, i) => { map[o.letter] = LETTERS[i]; return { letter: LETTERS[i], text: o.text }; });
    return { ...q, options, correct: q.correct.map((c) => map[c]).filter(Boolean) };
  });
}

export const plain = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
export const fmtDuration = (sec: number) => {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};
