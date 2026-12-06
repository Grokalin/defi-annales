'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { notifyCorr } from '@/lib/notify';

type Notion = { id: string; theme: string | null; question: string; points: string[]; source: string | null; slide: number | null; note_id: string | null };
type Mark = { m: 'g' | 'a' | 'r'; pts: number[] };
type Person = { pseudo: string; name: string | null; bocal?: boolean; hidden?: boolean; reveal_at?: string };
type State = {
  id: string; role: 'corrector' | 'student' | 'admin'; status: 'requested' | 'booked' | 'live' | 'done' | 'cancelled';
  slot_at: string | null; started_at: string | null; finished_at: string | null; now: string; n: number; cur: number;
  passed: boolean | null; reviewed: boolean; k: number; anon?: boolean;
  item: { id: string; title: string }; student: Person; corrector: Person | null;
  tally: { g: number; a: number; r: number };
  marks: Record<string, Mark> | null; grid: Notion[] | null; current: { theme: string | null; question: string } | null;
  comment: string | null;
  review: { rigor: number; clarity: number; respect: number; punctuality: number; tags: string[]; comment: string } | null;
};

const MARKS: [Mark['m'], string][] = [['g', 'Expliqué'], ['a', 'Approximatif'], ['r', 'Absent']];
const CRIT: [keyof Omit<NonNullable<State['review']>, 'tags' | 'comment'>, string, string][] = [
  ['rigor', 'Rigueur', 'A suivi la grille, sans souffler la réponse, et a coché ce que tu as vraiment dit.'],
  ['clarity', 'Clarté des explications', 'Après la question, t’a expliqué ce qui manquait de façon compréhensible.'],
  ['respect', 'Respect et bienveillance', 'Échange cordial, pas de moquerie, rythme adapté.'],
  ['punctuality', 'Ponctualité', 'Était là au moment prévu et a pris le temps nécessaire.'],
];
const TAGS = ['Exemples cliniques', 'A montré la diapo', 'Schéma', 'Moyen mnémotechnique', 'Questions de relance', 'Patient', 'Exigeant'];
const ini = (p: Person | null) => (p ? ((p.name ?? '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 2) || (p.pseudo ?? '?').slice(0, 2)).toUpperCase() : '?');
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const nm = (p: Person | null | undefined, f: string) => (!p || p.hidden || !p.pseudo ? f : p.pseudo);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : 'dès que possible');
const pl = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;
const mmss = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

/** Une correction par un pair : l'écran du correcteur (grille), celui du corrigé (la question en cours), puis l'évaluation. */
export default function CorrectionRoom({ id }: { id: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [s, setS] = useState<State | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [pts, setPts] = useState<Record<number, number[]>>({});
  const [comment, setComment] = useState('');
  const [skew, setSkew] = useState(0);
  const [tick, setTick] = useState(0);
  const [rv, setRv] = useState<{ rigor: number; clarity: number; respect: number; punctuality: number }>({ rigor: 0, clarity: 0, respect: 0, punctuality: 0 });
  const [tags, setTags] = useState<string[]>([]);
  const [rvText, setRvText] = useState('');
  const seeded = useRef(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('corr_state', { p_id: id });
    if (error) { setErr(/corr_state|schema cache/i.test(error.message) ? 'Les corrections arrivent : lance 0044_corrections.sql dans Supabase.' : error.message); return; }
    const d = data as State;
    setSkew(new Date(d.now).getTime() - Date.now());
    setS(d);
    if (!seeded.current && d.marks) {
      seeded.current = true;
      setPts(Object.fromEntries(Object.entries(d.marks).map(([k, v]) => [Number(k), v.pts ?? []])));
      if (d.comment) setComment(d.comment);
    }
  }, [supabase, id]);
  useEffect(() => {
    load();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 2500);
    const c = window.setInterval(() => setTick((x) => x + 1), 1000);
    return () => { window.clearInterval(t); window.clearInterval(c); };
  }, [load]);

  const act = async (fn: string, args: Record<string, unknown>, ok?: string) => {
    setBusy(true); setNote('');
    const { error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) { setNote(error.message); return false; }
    if (ok) setNote(ok);
    await load();
    return true;
  };

  if (err) return <Shell><section className="cr-pn"><p className="cr-warn">{err}</p><a className="cr-ghost" href="/holygraph">← Retour</a></section></Shell>;
  if (!s) return <Shell><section className="cr-pn"><p className="cr-dim">Ouverture de la correction…</p></section></Shell>;

  const back = `/cours/${s.item.id}`;
  const corrector = s.role === 'corrector';
  const other = corrector ? s.student : s.corrector;
  const elapsed = s.started_at ? Date.now() + skew - new Date(s.started_at).getTime() : 0;
  void tick;
  const head = (
    <header className="cr-bar">
      <span className="cr-hx">{ini(other)}</span>
      <div>
        <span className="cr-k">{corrector ? 'TU CORRIGES' : s.role === 'admin' ? 'CORRECTION' : 'TA CORRECTION'} · {s.k <= 3 ? `CORRECTION ${s.k} SUR 3` : 'CORRECTION SUPPLÉMENTAIRE'}</span>
        <h1>{corrector ? `${nm(s.student, 'Étudiant mystère')} · ${s.item.title}` : `${s.item.title}${s.corrector ? ` · avec ${nm(s.corrector, 'un correcteur mystère')}${s.corrector.bocal && !s.corrector.hidden ? ' (Bocal)' : ''}` : ''}`}</h1>
        <span className="cr-s">{s.status === 'live' ? (corrector ? `Grille de ${s.n} notions · l’étudiant répond de tête, sans support` : 'Réponds de tête, à voix haute. Ton correcteur coche ce que tu dis.') : s.status === 'done' ? `Terminée ${s.finished_at ? `le ${new Date(s.finished_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : ''}` : `Prévue ${when(s.slot_at)}`}</span>
      </div>
      {s.status === 'live' && <div className="cr-timer"><b>{mmss(elapsed)}</b><span>SUR 15 MIN</span>
        {elapsed > 2 * 3600_000 && s.role !== 'admin' && <button type="button" className="cr-ghost" disabled={busy}
          onClick={() => { if (window.confirm('L’oral est abandonné ? La correction est annulée et le point de l’étudiant lui est rendu.')) act('corr_cancel', { p_id: s.id }); }}>Oral abandonné : annuler</button>}</div>}
      <a className="cr-x" href={back} aria-label="Retour au projet">✕</a>
    </header>
  );

  /* ------------------------- avant l'oral ------------------------- */
  if (s.status === 'requested' || s.status === 'booked' || s.status === 'cancelled') {
    // révélation 15 min avant : plus d'annulation ; 30 min après l'heure sans démarrage : absence
    const tSlot = s.slot_at ? new Date(s.slot_at).getTime() : 0;
    const nowS = Date.now() + skew;
    const lock: 'open' | 'revealed' | 'late' = !s.anon || !s.slot_at || nowS < tSlot - 15 * 60000 ? 'open'
      : nowS <= tSlot + 30 * 60000 ? 'revealed' : 'late';
    return (
      <Shell>{head}
        <section className="cr-pn cr-wait">
          {s.status === 'cancelled' ? <><h2>Correction annulée</h2><a className="cr-go" href={back}>RETOUR AU PROJET</a></>
            : s.status === 'requested' ? (
              <>
                <h2>En attente d’un correcteur</h2>
                <p className="cr-dim">Ta demande est visible par les étudiants qui ont réussi l’épreuve machine de ce projet, et par le Bocal. Tu es disponible {when(s.slot_at)}.</p>
                {s.role === 'student' && <button type="button" className="cr-ghost" disabled={busy} onClick={() => act('corr_cancel', { p_id: s.id }, 'Demande annulée : ton point de correction t’est rendu.')}>Annuler ma demande (point rendu)</button>}
              </>
            ) : corrector ? (
              <>
                <h2>Tu corriges {nm(s.student, 'un étudiant mystère')}</h2>
                {s.student.hidden && s.student.reveal_at && <p className="cr-reveal">Révélé à <b>{hhmm(s.student.reveal_at)}</b>, 15 minutes avant l’oral. Garde cette page ouverte.</p>}
                <p className="cr-dim">Retrouvez-vous en vrai ou en appel, {when(s.slot_at)}. Quand vous êtes prêts, lance la correction : 12 notions au plus sont tirées dans la grille du projet, et {nm(s.student, 'l’étudiant')} voit chaque question au moment où tu la choisis.</p>
                <div className="cr-row">
                  <button type="button" className="cr-go" disabled={busy || (!!s.slot_at && Date.now() + skew < new Date(s.slot_at).getTime())} onClick={() => act('corr_start', { p_id: s.id })}>{s.slot_at && Date.now() + skew < new Date(s.slot_at).getTime() ? `LA GRILLE S’OUVRE À ${hhmm(s.slot_at)}` : 'LANCER LA CORRECTION ›'}</button>
                  {lock === 'open' && (
                  <button type="button" className="cr-ghost" disabled={busy} onClick={async () => {
                      if (!window.confirm('Te retirer de cette correction ? Un autre correcteur disponible prendra ta place, sinon elle retournera dans la file.')) return;
                      setBusy(true);
                      const { data, error } = await supabase.rpc('corr_cancel', { p_id: s.id });
                      setBusy(false);
                      if (error) { setNote(error.message); return; }
                      if ((data as { done?: string } | null)?.done === 'reassigned') notifyCorr(s.id, 'booked');
                      window.location.href = back;
                    }}>Me retirer</button>
                  )}
                  {lock === 'late' && <button type="button" className="cr-ghost" disabled={busy} onClick={() => {
                    if (!window.confirm('L’étudiant n’est pas venu ? La correction est annulée et il perd son point.')) return;
                    act('corr_cancel', { p_id: s.id }, 'Absence constatée : la correction est annulée.');
                  }}>L’étudiant n’est pas venu</button>}
                </div>
                {lock === 'revealed' && <p className="cr-dim">Les identités sont révélées : la correction ne peut plus être annulée.</p>}
              </>
            ) : (
              <>
                <h2>{s.corrector?.hidden ? 'Ta correction est réservée' : `${nm(s.corrector, 'Ton correcteur')} va te corriger`}</h2>
                {s.corrector?.hidden && s.corrector.reveal_at && <p className="cr-reveal">Ton correcteur sera révélé à <b>{hhmm(s.corrector.reveal_at)}</b>, 15 minutes avant l’oral.</p>}
                <p className="cr-dim">Rendez-vous {when(s.slot_at)}, en vrai ou en appel. Garde cette page ouverte : la première question s’affichera dès que ton correcteur lancera la correction.</p>
                {s.role === 'student' && lock === 'revealed' && <p className="cr-dim">Les identités sont révélées : la correction ne peut plus être annulée.</p>}
                {s.role === 'student' && lock === 'late' && <button type="button" className="cr-ghost" disabled={busy} onClick={() => {
                  if (!window.confirm('Ton correcteur n’est pas venu ? La correction est annulée et ton point t’est rendu.')) return;
                  act('corr_cancel', { p_id: s.id }, 'Absence constatée : ton point t’est rendu.');
                }}>Mon correcteur n’est pas venu (point rendu)</button>}
                {s.role === 'student' && lock === 'open' && (() => {
                  const keep = !s.anon;
                  return <button type="button" className="cr-ghost" disabled={busy} onClick={() => {
                    if (!keep && !window.confirm('Annuler cette correction réservée ? Tu perds ton point de correction, et ton correcteur ne gagne rien.')) return;
                    act('corr_cancel', { p_id: s.id }, keep ? 'Correction annulée : ton point t’est rendu.' : 'Correction annulée : ton point est perdu.');
                  }}>{keep ? 'Annuler (point rendu)' : 'Annuler (tu perds ton point)'}</button>;
                })()}
              </>
            )}
          {note && <p className="cr-warn">{note}</p>}
        </section>
      </Shell>
    );
  }

  /* ------------------------- pendant l'oral : le corrigé ------------------------- */
  if (s.status === 'live' && !corrector) {
    const done = s.tally.g + s.tally.a + s.tally.r;
    return (
      <Shell>{head}
        <section className="cr-pn cr-stage">
          <span className="cr-k">NOTION {Math.min(s.cur + 1, s.n)} SUR {s.n}{s.current?.theme ? ` · ${s.current.theme.toUpperCase()}` : ''}</span>
          <h2 className="cr-q">{s.current?.question ?? 'Ton correcteur prépare la question suivante…'}</h2>
          <p className="cr-dim">Explique avec tes mots, sans support. Ton correcteur ne te souffle rien avant que tu aies fini ; ensuite il t’explique ce qui manquait.</p>
          <div className="cr-prog" aria-label={`${done} notions notées sur ${s.n}`}><i style={{ width: `${(done / Math.max(1, s.n)) * 100}%` }} /></div>
          <span className="cr-dim small">{done} notion{done > 1 ? 's' : ''} notée{done > 1 ? 's' : ''} sur {s.n} · tu verras le détail à la fin</span>
        </section>
      </Shell>
    );
  }

  /* ------------------------- pendant l'oral : le correcteur ------------------------- */
  if (s.status === 'live' && corrector && s.grid) {
    const marks = s.marks ?? {};
    const done = Object.keys(marks).length;
    const ok = s.tally.g + s.tally.a;
    const pass = ok * 100 >= 80 * s.n;
    const toggle = (i: number, p: number) => setPts((o) => { const cur = o[i] ?? []; return { ...o, [i]: cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p].sort() }; });
    let lastTheme: string | null | undefined;
    return (
      <Shell>{head}
        <div className="cr-grid">
          <div className="cr-col">
            {s.grid.map((n, i) => {
              const m = marks[String(i)];
              const showTheme = n.theme !== lastTheme; lastTheme = n.theme;
              const open = s.cur === i || !m;
              return (
                <div key={n.id}>
                  {showTheme && n.theme && <div className="cr-theme">{n.theme.toUpperCase()}</div>}
                  <article className={`cr-nt ${s.cur === i ? 'on' : ''} ${m ? 'done' : ''}`}>
                    <button type="button" className="cr-ntq" onClick={() => { if (s.cur !== i) act('corr_focus', { p_id: s.id, p_idx: i }); }} aria-label={`Poser la question ${i + 1}`}>
                      <span className="i">{i + 1}</span><b>{n.question}</b>{s.cur === i && <em>À L’ÉCRAN</em>}
                    </button>
                    {open && (
                      <div className="cr-exp">
                        {n.points.map((p, k) => (
                          <label key={k}><input type="checkbox" checked={(pts[i] ?? []).includes(k)} onChange={() => toggle(i, k)} /><span>{p}</span></label>
                        ))}
                        {(n.source || n.slide) && <span className="cr-src">Source : {n.source ?? ''}{n.slide && !(n.source ?? '').includes(String(n.slide)) ? ` · page ${n.slide}` : ''}</span>}
                      </div>
                    )}
                    <div className="cr-tri" role="group" aria-label="Note de la notion">
                      {MARKS.map(([k, l]) => (
                        <button key={k} type="button" className={`${k} ${m?.m === k ? 'on' : ''}`} aria-pressed={m?.m === k} disabled={busy}
                          onClick={() => act('corr_mark', { p_id: s.id, p_idx: i, p_mark: m?.m === k ? null : k, p_pts: pts[i] ?? [] })}>{l}</button>
                      ))}
                    </div>
                  </article>
                </div>
              );
            })}
          </div>
          <aside className="cr-col cr-side">
            <section className="cr-pn"><span className="cr-k v">COMMENT CORRIGER</span>
              <ol className="cr-cons">
                <li>Clique sur une question : elle s’affiche chez {s.student.pseudo}. Lis-la telle quelle, sans indice.</li>
                <li>Coche les points attendus vraiment dits.</li>
                <li>Tous les points : « Expliqué ». Une partie : « Approximatif ». Rien ou faux : « Absent ».</li>
                <li>Ensuite seulement, explique ce qui manquait : c’est là que vous apprenez le plus, tous les deux.</li>
              </ol>
            </section>
            <section className="cr-pn"><span className="cr-k">OÙ VOUS EN ÊTES · {done} / {s.n}</span>
              <div className="cr-tally"><div className="g"><b>{s.tally.g}</b><span>EXPLIQUÉES</span></div><div className="a"><b>{s.tally.a}</b><span>APPROX.</span></div><div className="r"><b>{s.tally.r}</b><span>ABSENTES</span></div></div>
              <span className="cr-dim small">Les notions approximatives ou absentes partiront dans la révision du jour de {s.student.pseudo}.</span>
            </section>
            <section className="cr-pn"><span className="cr-k">TON COMMENTAIRE · OBLIGATOIRE</span>
              <textarea className="cr-txt" rows={5} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Ce qui était solide, ce qu’il doit revoir, un conseil…" aria-label="Ton commentaire" />
              <div className={`cr-verdict ${done < s.n ? '' : pass ? 'ok' : 'ko'}`}><b>{done < s.n ? `ENCORE ${s.n - done}` : pass ? 'RÉUSSIE' : 'À REFAIRE'}</b><span>Réussie à partir de 80 % de notions expliquées ou approximatives.</span></div>
              <button type="button" className="cr-go" disabled={busy || done < s.n || comment.trim().length < 20}
                onClick={async () => { if (window.confirm('Valider la correction ? Le résultat ne pourra plus être modifié.')) { if (await act('corr_finish', { p_id: s.id, p_comment: comment })) notifyCorr(s.id, 'finished'); } }}>VALIDER LA CORRECTION</button>
              {comment.trim().length < 20 && done >= s.n && <span className="cr-dim small">Encore {20 - comment.trim().length} caractères de commentaire.</span>}
            </section>
            {note && <p className="cr-warn">{note}</p>}
          </aside>
        </div>
      </Shell>
    );
  }

  /* ------------------------- après l'oral ------------------------- */
  const result = (
    <section className={`cr-pn cr-res ${s.passed ? 'ok' : 'ko'}`}>
      <span className="cr-k">{s.passed ? 'CORRECTION RÉUSSIE' : 'CORRECTION À REFAIRE'}</span>
      <h2>{pl(s.tally.g, 'expliquée')} · {pl(s.tally.a, 'approximative')} · {pl(s.tally.r, 'absente')}</h2>
      {s.comment && <blockquote>« {s.comment} »<cite>{s.corrector?.pseudo}</cite></blockquote>}
      {!corrector && <p className="cr-dim">{s.passed ? 'Elle compte pour ta Nova dès que tu as évalué ton correcteur.' : 'Elle ne compte pas : tu pourras en redemander une à partir de demain, avec un autre correcteur.'} Les notions approximatives ou absentes sont dans ta révision du jour.</p>}
      {corrector && <p className="cr-dim">Merci : tu gagnes 1 point de correction et 15 XP. {s.reviewed ? '' : `${s.student.pseudo} doit maintenant t’évaluer.`}</p>}
    </section>
  );
  const detail = s.grid && s.marks ? (
    <section className="cr-pn"><span className="cr-k">LE DÉTAIL, NOTION PAR NOTION</span>
      <ul className="cr-detail">{s.grid.map((n, i) => {
        const m = s.marks![String(i)];
        return (
          <li key={n.id} className={m?.m ?? ''}><span className="tag">{m?.m === 'g' ? 'EXPLIQUÉ' : m?.m === 'a' ? 'APPROX.' : 'ABSENT'}</span>
            <div><b>{n.question}</b><ul>{n.points.map((p, k) => <li key={k} className={(m?.pts ?? []).includes(k) ? 'y' : ''}>{p}</li>)}</ul>
              {(n.source || n.slide) && <span className="cr-src">{n.source ?? ''}{n.slide && !(n.source ?? '').includes(String(n.slide)) ? ` · page ${n.slide}` : ''}</span>}</div></li>
        );
      })}</ul>
    </section>
  ) : null;

  if (s.role === 'student' && !s.reviewed) {
    const full = rv.rigor && rv.clarity && rv.respect && rv.punctuality && rvText.trim().length >= 20;
    return (
      <Shell>{head}
        <div className="cr-grid">
          <div className="cr-col">
            {result}
            <section className="cr-pn"><span className="cr-k v">ÉVALUE TON CORRECTEUR · OBLIGATOIRE POUR QUE LA CORRECTION COMPTE</span>
              <p className="cr-dim">On évalue la façon de corriger, pas la note reçue : ton résultat est déjà verrouillé.</p>
              {CRIT.map(([k, l, d]) => (
                <div key={k} className="cr-crit"><div><b>{l}</b><span>{d}</span></div>
                  <div className="cr-stars" role="radiogroup" aria-label={l}>{[1, 2, 3, 4].map((n) => (
                    <button key={n} type="button" role="radio" aria-checked={rv[k] === n} className={rv[k] >= n ? 'on' : ''} onClick={() => setRv((o) => ({ ...o, [k]: n }))}>{n}</button>
                  ))}</div></div>
              ))}
              <span className="cr-k">CE QUI T’A LE PLUS AIDÉ</span>
              <div className="cr-tags">{TAGS.map((t) => <button key={t} type="button" aria-pressed={tags.includes(t)} className={tags.includes(t) ? 'on' : ''} onClick={() => setTags((o) => (o.includes(t) ? o.filter((x) => x !== t) : [...o, t]))}>{t}</button>)}</div>
            </section>
            {detail}
          </div>
          <aside className="cr-col cr-side">
            <section className="cr-pn"><span className="cr-k v">TON AVIS · PUBLIC SUR LE PROFIL DE {s.corrector?.pseudo.toUpperCase()}</span>
              <textarea className="cr-txt" rows={6} value={rvText} onChange={(e) => setRvText(e.target.value)} placeholder="Factuel et constructif : ce qui t’a aidé, ce qui pourrait être mieux." aria-label="Ton avis" />
              <span className="cr-dim small">Au moins 20 caractères. Ton pseudo apparaît avec ton avis, sans réponse possible ; un avis insultant peut être signalé et masqué par le Bocal.{s.corrector && <> <a href={`/profil/${encodeURIComponent(s.corrector.pseudo)}?onglet=correcteur`} target="_blank" rel="noreferrer">Voir son profil de correcteur</a></>}</span>
              <button type="button" className="cr-go" disabled={busy || !full}
                onClick={async () => { if (await act('corr_review', { p_id: s.id, p_rigor: rv.rigor, p_clarity: rv.clarity, p_respect: rv.respect, p_punctuality: rv.punctuality, p_tags: tags, p_comment: rvText })) notifyCorr(s.id, 'reviewed'); }}>VALIDER MON AVIS</button>
              {!full && <span className="cr-dim small">Note les 4 critères et écris ton avis pour valider.</span>}
            </section>
            {note && <p className="cr-warn">{note}</p>}
          </aside>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>{head}
      <div className="cr-grid">
        <div className="cr-col">{result}{detail}</div>
        <aside className="cr-col cr-side">
          {s.review && (
            <section className="cr-pn"><span className="cr-k v">{corrector ? 'CE QUE ' + s.student.pseudo.toUpperCase() + ' A PENSÉ DE TA CORRECTION' : 'TON AVIS SUR TON CORRECTEUR'}</span>
              <div className="cr-mini">{CRIT.map(([k, l]) => <span key={k}>{l} <b>{s.review![k]}/4</b></span>)}</div>
              {s.review.tags.length > 0 && <div className="cr-tags ro">{s.review.tags.map((t) => <span key={t}>{t}</span>)}</div>}
              <p className="cr-quote">« {s.review.comment} »</p>
            </section>
          )}
          <a className="cr-go" href={back}>RETOUR AU PROJET</a>
          {note && <p className="cr-warn">{note}</p>}
        </aside>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="cr"><style>{CSS}</style>{children}</div>;
}

const CSS = `
.cr{max-width:1320px;margin:0 auto;padding:24px 28px 60px;display:flex;flex-direction:column;gap:16px;color:#EAF3FC;font-family:Inter,sans-serif}
.cr-k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#85B7EB}.cr-k.v{color:#C9B3F5}
.cr-dim{margin:0;font-size:14px;line-height:1.55;color:#9DBDDC}.cr-dim.small{font-size:12px}
.cr-warn{margin:0;color:#F5C77E;font-size:13.5px}
.cr-pn{display:flex;flex-direction:column;gap:12px;padding:18px 20px;background:rgba(11,37,64,.9);box-shadow:inset 0 0 0 1px #17375A;clip-path:polygon(0 0,calc(100% - 16px) 0,100% 16px,100% 100%,16px 100%,0 calc(100% - 16px))}
.cr-pn h2{margin:0;font:700 22px 'Space Grotesk',Inter,sans-serif}
.cr-bar{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:18px;align-items:center;padding:16px 20px;background:linear-gradient(90deg,rgba(159,122,234,.22),rgba(11,37,64,.92) 60%);box-shadow:inset 0 0 0 1px rgba(159,122,234,.55);clip-path:polygon(0 0,calc(100% - 18px) 0,100% 18px,100% 100%,18px 100%,0 calc(100% - 18px))}
.cr-bar h1{margin:2px 0 0;font:700 22px 'Space Grotesk',Inter,sans-serif}.cr-s{font-size:13px;color:#CFE3F7}
.cr-hx{width:56px;height:50px;clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%);display:flex;align-items:center;justify-content:center;background:linear-gradient(160deg,#EF9F27,#BA7517);font:700 18px 'Space Grotesk',Inter,sans-serif;color:#FFFFFF}
.cr-timer{display:flex;flex-direction:column;align-items:flex-end}.cr-timer b{font:700 28px 'JetBrains Mono',monospace}.cr-timer span{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#C9B3F5}
.cr-x{width:40px;height:40px;display:flex;align-items:center;justify-content:center;border:1px solid #24486E;color:#CFE3F7;text-decoration:none}.cr-x:hover{border-color:#85B7EB;color:#FFFFFF}
.cr-go{align-self:flex-start;min-height:52px;padding:0 26px;border:none;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:10px;background:linear-gradient(180deg,#FFFFFF,#CFE3F7);color:#0B2540;font:700 12.5px 'JetBrains Mono',monospace;letter-spacing:.14em;clip-path:polygon(14px 0,100% 0,calc(100% - 14px) 100%,0 100%);text-decoration:none}
.cr-side .cr-go{align-self:stretch}.cr a.cr-go{color:#0B2540}
.cr-go:disabled{background:#17375A;color:#6F8FB0;cursor:default}.cr-go:focus-visible,.cr-ghost:focus-visible{outline:2px solid #FFFFFF;outline-offset:2px}
.cr-ghost{align-self:flex-start;min-height:44px;padding:0 18px;background:transparent;border:1px solid #24486E;color:#CFE3F7;cursor:pointer;font:600 13px Inter,sans-serif;text-decoration:none;display:inline-flex;align-items:center}
.cr-ghost:hover{border-color:#85B7EB;color:#FFFFFF}
.cr-reveal{margin:0;padding:10px 14px;background:rgba(159,122,234,.14);box-shadow:inset 0 0 0 1px rgba(159,122,234,.5);font-size:14px;color:#EAF3FC}.cr-reveal b{font-family:'JetBrains Mono',monospace}
.cr-row{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
.cr-wait{max-width:760px}
.cr-stage{align-items:flex-start;padding:34px 36px;gap:16px}
.cr-q{font:700 32px/1.25 'Space Grotesk',Inter,sans-serif!important;max-width:900px}
.cr-prog{width:100%;max-width:520px;height:8px;background:#17375A}.cr-prog i{display:block;height:100%;background:#9F7AEA;transition:width .4s}
.cr-grid{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:18px;align-items:start}
.cr-col{display:flex;flex-direction:column;gap:12px;min-width:0}
.cr-side{position:sticky;top:16px}
.cr-theme{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB;margin:8px 0 6px}
.cr-nt{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 14px;align-items:start;padding:12px 14px;background:rgba(11,37,64,.88);box-shadow:inset 0 0 0 1px #17375A}
.cr-nt.on{box-shadow:inset 0 0 0 1px rgba(250,199,117,.6),0 0 24px rgba(239,159,39,.08);background:rgba(17,48,80,.95)}
.cr-ntq{all:unset;cursor:pointer;display:flex;gap:10px;align-items:baseline}.cr-ntq:focus-visible{outline:2px solid #FFFFFF}
.cr-ntq .i{font:700 11px 'JetBrains Mono',monospace;color:#6F8FB0}.cr-ntq b{font:600 15.5px 'Space Grotesk',Inter,sans-serif}
.cr-ntq em{font-style:normal;font:700 9.5px 'JetBrains Mono',monospace;letter-spacing:.1em;padding:3px 7px;background:#FAC775;color:#0B2540;white-space:nowrap}
.cr-nt.done:not(.on) .cr-ntq b{color:#CFE3F7;font-weight:500}
.cr-exp{grid-column:1;display:flex;flex-direction:column;gap:6px;padding-left:22px}
.cr-exp label{display:flex;gap:9px;align-items:flex-start;font-size:13.5px;line-height:1.45;color:#CFE3F7;cursor:pointer}
.cr-exp input{margin-top:2px;width:16px;height:16px;accent-color:#3FCF8E}
.cr-src{font:500 11.5px 'JetBrains Mono',monospace;color:#7F9DBD}
.cr-tri{grid-column:2;grid-row:1 / span 2;display:flex;gap:6px}
.cr-tri button{min-width:90px;min-height:36px;padding:0 10px;background:transparent;border:1px solid #24486E;color:#9DBDDC;font:700 11.5px Inter,sans-serif;cursor:pointer}
.cr-tri button:hover:not(:disabled){border-color:#85B7EB;color:#FFFFFF}.cr-tri button:focus-visible{outline:2px solid #FFFFFF}
.cr-tri .g.on{background:#3FCF8E;border-color:#3FCF8E;color:#04261A}.cr-tri .a.on{background:#EF9F27;border-color:#EF9F27;color:#2A1600}.cr-tri .r.on{background:#E24B4A;border-color:#E24B4A;color:#FFFFFF}
.cr-cons{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:8px;font-size:13px;line-height:1.5;color:#CFE3F7}
.cr-tally{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.cr-tally div{display:flex;flex-direction:column;align-items:center;padding:10px 4px;background:rgba(6,24,43,.55)}
.cr-tally b{font:700 22px 'JetBrains Mono',monospace}.cr-tally span{font:700 9.5px 'JetBrains Mono',monospace;letter-spacing:.08em;color:#9DBDDC}
.cr-tally .g b{color:#7FD3A8}.cr-tally .a b{color:#FAC775}.cr-tally .r b{color:#F09595}
.cr-txt{width:100%;box-sizing:border-box;padding:10px 12px;background:#06182B;border:1px solid #24486E;color:#EAF3FC;font:500 14px/1.5 Inter,sans-serif;resize:vertical}
.cr-txt:focus{outline:none;border-color:#85B7EB}
.cr-verdict{display:flex;align-items:center;gap:12px;padding:10px 12px;background:rgba(55,138,221,.1);box-shadow:inset 0 0 0 1px rgba(133,183,235,.35);font-size:12.5px;color:#CFE3F7}
.cr-verdict b{font:700 12px 'JetBrains Mono',monospace;white-space:nowrap;color:#85B7EB}
.cr-verdict.ok{background:rgba(63,207,142,.12);box-shadow:inset 0 0 0 1px rgba(63,207,142,.5)}.cr-verdict.ok b{color:#7FD3A8}
.cr-verdict.ko{background:rgba(226,75,74,.12);box-shadow:inset 0 0 0 1px rgba(226,75,74,.5)}.cr-verdict.ko b{color:#F09595}
.cr-res.ok{box-shadow:inset 0 0 0 1px rgba(63,207,142,.55);background:linear-gradient(160deg,rgba(63,207,142,.14),rgba(11,37,64,.92))}
.cr-res.ok .cr-k{color:#7FD3A8}.cr-res.ko .cr-k{color:#F09595}
.cr-res blockquote{margin:0;padding:10px 14px;border-left:3px solid #9F7AEA;font-style:italic;color:#EAF3FC;font-size:14px;line-height:1.5}
.cr-res cite{display:block;margin-top:4px;font-style:normal;font-size:12px;color:#C9B3F5}
.cr-detail{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.cr-detail>li{display:grid;grid-template-columns:86px minmax(0,1fr);gap:12px;padding:10px 0;border-bottom:1px solid #17375A}
.cr-detail .tag{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.08em;padding:4px 6px;text-align:center;align-self:start}
.cr-detail .g .tag{background:#3FCF8E;color:#04261A}.cr-detail .a .tag{background:#EF9F27;color:#2A1600}.cr-detail .r .tag{background:#E24B4A;color:#FFFFFF}
.cr-detail b{font-size:14px}.cr-detail ul{margin:6px 0;padding-left:18px;font-size:13px;color:#9DBDDC}.cr-detail ul li.y{color:#EAF3FC}.cr-detail ul li.y::marker{content:'✓  ';color:#3FCF8E}
.cr-crit{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:14px;align-items:center;padding:12px 14px;background:rgba(6,24,43,.55)}
.cr-crit b{font:600 15px 'Space Grotesk',Inter,sans-serif}.cr-crit span{display:block;font-size:12.5px;color:#9DBDDC;margin-top:2px}
.cr-stars{display:flex;gap:6px}.cr-stars button{width:40px;height:40px;background:transparent;border:1px solid #24486E;color:#6F8FB0;font:700 13px 'JetBrains Mono',monospace;cursor:pointer}
.cr-stars button.on{background:#9F7AEA;border-color:#9F7AEA;color:#FFFFFF}.cr-stars button:focus-visible{outline:2px solid #FFFFFF}
.cr-tags{display:flex;flex-wrap:wrap;gap:8px}
.cr-tags button,.cr-tags span{font:600 12.5px Inter,sans-serif;padding:7px 12px;background:transparent;border:1px solid #24486E;color:#CFE3F7;cursor:pointer}
.cr-tags button.on,.cr-tags.ro span{border-color:#9F7AEA;background:rgba(159,122,234,.2);color:#FFFFFF}.cr-tags.ro span{cursor:default}
.cr-mini{display:flex;flex-direction:column;gap:4px;font-size:13px;color:#CFE3F7}.cr-mini b{color:#C9B3F5;font-family:'JetBrains Mono',monospace}
.cr-quote{margin:0;font-size:14px;line-height:1.5;font-style:italic}
@media (max-width:1000px){.cr-grid{grid-template-columns:1fr}.cr-side{position:static}.cr-nt{grid-template-columns:1fr}.cr-tri{grid-column:1;grid-row:auto}}
`;
