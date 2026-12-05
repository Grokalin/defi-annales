'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { STAR_LABEL, levelOf, type Mastery, type Opt } from '@/lib/cours';
import { CARD_CSS, CARD_FONTS, styleOf } from './cardStyles';
import PdfPage from './PdfPage';
import { fileUrl } from '@/lib/upload';
import SuiteLink from './SuiteLink';

type Q = { id: string; kind: 'annale' | 'entrainement'; theme: string | null; stem: string; options: Opt[]; single: boolean; source: string };
type Start = {
  session: string; mode: string; label: string; questions: Q[]; pdf: string | null; pdf_title?: string | null; style?: string;
  item: { id: string; title: string; color: string }; mastery: Mastery;
};
type Answer = {
  errors: number; correct: string[]; correction: string | null; trap: string | null; slide: number | null; xp: number; bonus: number;
  streak: number; already: boolean; promo_missed: number | null; mastery: number; total_xp: number; interval?: number | null;
};
type Finish = {
  answered: number; correct: number; partial: number; best_streak: number; xp: number; total_xp: number;
  lines: { kind: string; xp: number; n: number }[]; mastery_before: number | null; mastery: Mastery;
  rank_before: number | null; rank: number | null; missed: { stem: string; theme: string | null }[]; item: { id: string; title: string };
};
type Log = { stem: string; errors: number; interval: number | null };
const LINE: Record<string, (n: number) => string> = {
  answer: (n) => `${n} réponse${n > 1 ? 's' : ''} récompensée${n > 1 ? 's' : ''}`,
  serie: (n) => (n > 1 ? `${n} séries de 5 bonnes réponses` : 'Série de 5 bonnes réponses'),
  session: () => 'Séance terminée',
  parfait: () => 'Séance parfaite',
};
const ivl = (d: number | null | undefined) => (d == null ? '—' : d <= 0 ? "aujourd'hui" : d === 1 ? 'demain' : `${d} j`);
const short = (s: string, n = 34) => { const t = s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** La salle d'étude : un QCM à la fois, dans le style choisi par le bocal, puis le bilan. */
export default function CoursSession({ itemId, mode, annale, theme }: { itemId: string; mode: string; annale?: string; theme?: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [s, setS] = useState<Start | null>(null);
  const [err, setErr] = useState('');
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [ans, setAns] = useState<Answer | null>(null);
  const [results, setResults] = useState<number[]>([]);
  const [log, setLog] = useState<Log[]>([]);
  const [xp, setXp] = useState(0);
  const [streak, setStreak] = useState(0);
  const [mastery, setMastery] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [fin, setFin] = useState<Finish | null>(null);
  const [pop, setPop] = useState<{ k: number; txt: string } | null>(null);
  const [report, setReport] = useState<'closed' | 'open' | 'sent'>('closed');
  const [msg, setMsg] = useState('');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const started = useRef(false);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    supabase.rpc('cours_start', { p_item: itemId, p_mode: mode, p_annale: annale ?? null, p_theme: theme ?? null }).then(({ data, error }) => {
      if (error) { setErr(error.message); return; }
      const d = data as Start;
      setS({ ...d, questions: d.questions.map((q) => ({ ...q, options: (q.options ?? []).filter((o) => o.text?.trim()) })) });
      setMastery(d.mastery?.pct ?? 0);
    });
  }, [supabase, itemId, mode, annale, theme]);

  const q = s?.questions[idx] ?? null;
  const total = s?.questions.length ?? 0;

  const toggle = useCallback((letter: string) => {
    if (!q || ans) return;
    setPicked((p) => (q.single ? (p.includes(letter) ? [] : [letter]) : p.includes(letter) ? p.filter((x) => x !== letter) : [...p, letter]));
  }, [q, ans]);

  const validate = useCallback(async () => {
    if (!s || !q || ans || sending || !picked.length) return;
    setSending(true);
    const { data, error } = await supabase.rpc('cours_answer', { p_session: s.session, p_question: q.id, p_selected: picked });
    setSending(false);
    if (error) { setErr(error.message); return; }
    const a = data as Answer;
    setAns(a);
    setResults((r) => [...r, a.errors]);
    setLog((l) => [{ stem: short(q.stem), errors: a.errors, interval: a.interval ?? null }, ...l].slice(0, 6));
    setXp((x) => x + a.xp + a.bonus);
    setStreak(a.streak);
    setMastery(a.mastery);
    if (a.xp + a.bonus > 0) setPop({ k: Date.now(), txt: `+${a.xp + a.bonus} XP` });
    window.dispatchEvent(new CustomEvent('xp:update', { detail: levelOf(a.total_xp) }));
  }, [s, q, ans, sending, picked, supabase]);

  const finish = useCallback(async () => {
    if (!s) return;
    const { data, error } = await supabase.rpc('cours_finish', { p_session: s.session });
    if (error) { setErr(error.message); return; }
    const f = data as Finish;
    setFin(f);
    window.dispatchEvent(new CustomEvent('xp:update', { detail: levelOf(f.total_xp) }));
  }, [s, supabase]);

  const next = useCallback(() => {
    if (!ans) return;
    if (idx + 1 >= total) { finish(); return; }
    setIdx((i) => i + 1); setPicked([]); setAns(null); setReport('closed'); setMsg(''); setDrawer(false);
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [ans, idx, total, finish]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (fin || !q) return;
      const t = e.target as HTMLElement;
      if (t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement) return;
      if (e.key === 'Escape' && drawer) { setDrawer(false); return; }
      const k = e.key.toLowerCase();
      const opt = q.options.find((o) => o.letter === k);
      if (opt && !e.metaKey && !e.ctrlKey) { e.preventDefault(); toggle(opt.letter); }
      else if (e.key === 'Enter') { e.preventDefault(); if (ans) next(); else validate(); }
      else if (e.key === 'ArrowRight' && ans) { e.preventDefault(); next(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [q, ans, fin, drawer, toggle, validate, next]);

  const openHolodex = async () => {
    if (!s?.pdf) return;
    if (!pdfUrl) {
      const { url } = await fileUrl(supabase, s.pdf);
      if (!url) return;
      setPdfUrl(url);
    }
    setDrawer(true);
  };
  const sendReport = async () => {
    if (!q || msg.trim().length < 3) return;
    const { error } = await supabase.rpc('report_question', { p_question: q.id, p_message: msg.trim() });
    if (error) { setErr(error.message); return; }
    setReport('sent');
  };
  const quit = () => { if (results.length) finish(); else window.location.href = `/cours/${itemId}`; };

  if (err) {
    return (
      <div className="sr"><style>{CSS}</style>
        <section className="sr-panel sr-msg">
          <p className="sr-warn">{/verrouillé/i.test(err) ? err.replace(/^.*?(Projet verrouillé)/, '$1') + '.' : /brume/i.test(err) ? err.replace(/^.*?(Projet dans la brume)/, '$1') + '.' : /inscris-toi/i.test(err) ? 'Inscris-toi au projet pour jouer : c’est un clic, sur la page du projet.' : /aucune question/i.test(err) ? 'Rien à réviser dans ce mode pour le moment.' : /PGRST|schema cache|could not find|mode inconnu|check constraint/i.test(err) ? 'La salle d’étude arrive : le bocal doit encore lancer la migration 0018_entrainement.sql.' : `Oups : ${err}`}</p>
          <div className="sr-endacts"><SuiteLink itemId={itemId} className="sr-go" /><a className="sr-ghost" href={`/cours/${itemId}`}>← RETOUR AU PROJET</a></div>
        </section>
      </div>
    );
  }
  if (!s) return <div className="sr"><style>{CSS}</style><section className="sr-panel sr-msg"><p className="sr-dim">Préparation de la séance…</p></section></div>;
  if (fin) return <Bilan f={fin} itemId={itemId} again={`/cours/${itemId}/session?mode=${mode}${annale ? `&annale=${annale}` : ''}${theme ? `&theme=${encodeURIComponent(theme)}` : ''}`} />;
  if (!q) return null;

  const style = styleOf(s.style);
  const right = ans?.correct ?? [];
  const optState = (l: string) => {
    if (!ans) return picked.includes(l) ? 'pick' : '';
    const isOk = right.includes(l), was = picked.includes(l);
    return isOk && was ? 'ok' : !isOk && was ? 'bad' : isOk ? 'miss' : 'dim';
  };
  const verdict = !ans ? null : ans.errors === 0 ? { c: 'y', t: 'Parfait' } : ans.errors === 1 ? { c: 'm', t: 'Une erreur' } : { c: 'n', t: `${ans.errors} erreurs` };
  const state = s.mastery.state === 'none' ? 'app' : s.mastery.state;

  return (
    <div className="sr" ref={top}>
      <style>{CARD_FONTS}</style>
      <style>{CSS}</style>
      <style>{CARD_CSS}</style>

      <header className="sr-panel sr-hud">
        <button type="button" className="sr-quit" onClick={quit} aria-label="Terminer la séance">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <div className={`sr-core st-${state}`} aria-hidden="true"><span className="ring" /><span className="ring b" /><span className="orb" /></div>
        <div className="sr-meter">
          <div className="ml"><b>{s.item.title.toUpperCase()} · {s.label.toUpperCase()}</b><span>{Math.min(idx + 1, total)} / {total}</span></div>
          <div className="segs" style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }} role="progressbar" aria-valuenow={results.length} aria-valuemin={0} aria-valuemax={total} aria-label={`${results.length} QCM sur ${total}`}>
            {s.questions.map((x, i) => <i key={x.id} className={i < results.length ? (results[i] === 0 ? 'ok' : results[i] === 1 ? 'mid' : 'ko') : i === idx ? 'now' : ''} />)}
          </div>
        </div>
        <div className="sr-stat fire"><b>×{streak}</b><span>SÉRIE</span></div>
        <div className="sr-stat xp"><b>+{xp}</b><span>XP</span>{pop && <em key={pop.k}>{pop.txt}</em>}</div>
      </header>

      <div className="sr-arena">
        <main className="sr-center">
          <div className="sr-frame" key={q.id}>
            <span className="br tl" /><span className="br tr" /><span className="br bl" /><span className="br bri" />
            <div className="sr-tag">
              <span className={`chip ${q.kind === 'annale' ? 'ann' : 'qcm'}`}>{q.kind === 'annale' ? q.source.replace(/ · SESSION 1$/i, '') : 'QCM'}</span>
              {q.theme && <span className="chip th">{q.theme.toUpperCase()}</span>}
              <span className="chip th">{q.single ? 'UNE SEULE RÉPONSE' : 'PLUSIEURS RÉPONSES'}</span>
            </div>
            <div className={`qc t-${style} sr-sheet`}>
              <span className="deco" aria-hidden="true" />
              {q.theme && <p className="qth">{q.theme}</p>}
              <p className="stem">{q.stem}</p>
              <ul className="opts" role={q.single ? 'radiogroup' : 'group'} aria-label="Propositions">
                {q.options.map((o) => {
                  const st = optState(o.letter);
                  return (
                    <li key={o.letter}>
                      <button type="button" className={`opt ${st}`} disabled={!!ans} role={q.single ? 'radio' : 'checkbox'} aria-checked={picked.includes(o.letter)} onClick={() => toggle(o.letter)}>
                        <span className="L">{o.letter.toUpperCase()}</span><span>{o.text}</span>
                        <span className="mk" aria-hidden="true">{st === 'ok' ? '✓' : st === 'bad' ? '✕' : st === 'miss' ? '!' : ''}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {ans && verdict && (
                <>
                  <div className="res">
                    <b className={verdict.c}>{verdict.t}</b>
                    {s.pdf && <button type="button" className="src" onClick={openHolodex}><i>CM</i>{ans.slide ? `Diapo ${ans.slide}` : 'Holodex'}</button>}
                    {ans.promo_missed != null && <span className="peers">{ans.promo_missed} % de la promo s&apos;est trompée</span>}
                    <span className="nx">{ans.interval == null ? (mode === 'partiel' ? 'HORS PLANNING' : '') : `REVIENT ${ans.interval <= 1 ? 'DEMAIN' : `DANS ${ans.interval} J`}`}</span>
                  </div>
                  {ans.correction && <p className="corr">{ans.correction}</p>}
                  {ans.trap && <p className="corr qtrap"><b>⚠️ Piège :</b> {ans.trap}</p>}
                </>
              )}
            </div>
          </div>

          <div className="sr-acts">
            {!ans
              ? <button type="button" className="sr-go" disabled={!picked.length || sending} onClick={validate}>{sending ? 'CORRECTION…' : 'VALIDER'} <kbd>ENTRÉE</kbd></button>
              : <button type="button" className="sr-go" onClick={next} autoFocus>{idx + 1 >= total ? 'TERMINER LA SÉANCE →' : 'QCM SUIVANT →'}</button>}
          </div>
          {ans && (
            <div className="sr-report">
              {report === 'closed' && <button type="button" onClick={() => setReport('open')}>Signaler une erreur dans ce QCM</button>}
              {report === 'sent' && <span className="ok">Merci, le bocal va vérifier.</span>}
              {report === 'open' && (
                <div className="box">
                  <textarea rows={2} value={msg} autoFocus placeholder="Qu'est-ce qui ne va pas ? (réponse, énoncé, correction…)" onChange={(e) => setMsg(e.target.value)} />
                  <div><button type="button" onClick={() => setReport('closed')}>Annuler</button><button type="button" className="pri" disabled={msg.trim().length < 3} onClick={sendReport}>Envoyer</button></div>
                </div>
              )}
            </div>
          )}
        </main>

        <aside className="sr-side">
          <section className="sr-panel sr-box">
            <span className="k">MAÎTRISE · {STAR_LABEL[s.mastery.state === 'none' && results.length ? 'app' : s.mastery.state].toUpperCase()}</span>
            <div className="sr-mast"><b>{mastery ?? s.mastery.pct} %</b><span className="bar"><span style={{ width: `${mastery ?? s.mastery.pct}%` }} /></span></div>
          </section>
          <section className="sr-panel sr-box">
            <span className="k">DERNIERS QCM</span>
            {!log.length ? <p className="sr-dim small">Tes réponses s&apos;afficheront ici.</p> : (
              <ul className="sr-log">
                {log.map((l, i) => (
                  <li key={i} className={l.errors === 0 ? 'y' : 'n'}><span className="mk">{l.errors === 0 ? '✓' : '✕'}</span><span>{l.stem}</span><em>{ivl(l.interval)}</em></li>
                ))}
              </ul>
            )}
          </section>
          <section className="sr-panel sr-box sr-keys"><span className="k">RACCOURCIS</span><span><kbd>A</kbd>–<kbd>E</kbd> cocher</span><span><kbd>Entrée</kbd> valider puis suivant</span></section>
        </aside>
      </div>

      <aside className={`sr-drawer ${drawer ? 'open' : ''}`} aria-label="Holodex" aria-hidden={!drawer}>
        <div className="dh"><span className="k">HOLODEX · {(s.pdf_title ?? 'Cours magistral').toUpperCase()}</span><button type="button" className="x" onClick={() => setDrawer(false)} aria-label="Fermer l'Holodex" tabIndex={drawer ? 0 : -1}>✕</button></div>
        {drawer && pdfUrl && <PdfPage url={pdfUrl} page={ans?.slide ?? 1} />}
        <p className="sr-dim">{ans?.slide ? <>Diapo <b className="w">{ans.slide}</b>, la référence de ce QCM.</> : 'Pas de diapo précise pour ce QCM : voici le début du cours.'}</p>
        {pdfUrl && <a className="sr-go wide" href={`${pdfUrl}#page=${ans?.slide ?? 1}`} target="_blank" rel="noreferrer" tabIndex={drawer ? 0 : -1}>OUVRIR LE PDF ↗</a>}
        <button type="button" className="sr-ghost" onClick={() => setDrawer(false)} tabIndex={drawer ? 0 : -1}>REVENIR AU QCM</button>
      </aside>
    </div>
  );
}

function Bilan({ f, again, itemId }: { f: Finish; again: string; itemId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [fc, setFc] = useState<{ day: string; n: number }[] | null>(null);
  useEffect(() => { supabase.rpc('cours_forecast', { p_item: itemId }).then(({ data, error }) => { if (!error) setFc(data as { day: string; n: number }[]); }); }, [supabase, itemId]);
  const before = f.mastery_before ?? 0, after = f.mastery.pct;
  const nextAt = f.mastery.state === 'app' || f.mastery.state === 'none' ? f.mastery.bright : f.mastery.state === 'bri' ? f.mastery.master : null;
  const lvNow = levelOf(f.total_xp), lvBefore = levelOf(Math.max(0, f.total_xp - f.xp));
  const max = Math.max(1, ...(fc ?? []).map((d) => d.n));
  const dayName = (iso: string, i: number) => (i === 0 ? 'DEM.' : new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '').toUpperCase());
  return (
    <div className="sr">
      <style>{CSS}</style>
      <div className="sr-end">
        <section className="sr-win">
          <span className="k">SÉANCE TERMINÉE</span>
          <div className={`sr-bigcore st-${f.mastery.state === 'none' ? 'app' : f.mastery.state}`} aria-hidden="true"><span className="ring" /><span className="ring b" /><span className="orb" /><span className="pct">{after} %</span></div>
          <h1>{after > before ? `${f.item.title} s’éclaire` : f.item.title}</h1>
          <p>{after > before ? <>de <b>{before} %</b> à <b>{after} %</b></> : <>maîtrise à <b>{after} %</b></>} · {STAR_LABEL[f.mastery.state]}{nextAt != null && after < nextAt ? <> · encore {nextAt - after} % avant {f.mastery.state === 'bri' ? 'la Nova' : 'l’Éclat'}</> : null}</p>
          <div className="sr-stats"><div><b>{f.answered}</b><span>QCM</span></div><div><b>{f.correct}</b><span>SANS FAUTE</span></div><div><b>+{f.xp}</b><span>XP</span></div></div>
          <div className="sr-endacts"><SuiteLink itemId={itemId} className="sr-go" /><a href={again} className="sr-go">ENCORE UNE SÉANCE</a><a href={`/cours/${itemId}`} className="sr-ghost">RETOUR AU PROJET</a></div>
        </section>
        <div className="sr-eside">
          <section className="sr-panel sr-box">
            <span className="k">PROCHAINES RÉVISIONS</span>
            {!fc ? <p className="sr-dim small">…</p> : fc.every((d) => d.n === 0) ? <p className="sr-dim small">Rien de prévu cette semaine.</p> : (
              <div className="sr-fc">
                {fc.map((d, i) => (
                  <div key={d.day} className={i === 0 ? 'd1' : ''}><b>{d.n}</b><i style={{ height: `${Math.max(4, (d.n / max) * 100)}%` }} /><span>{dayName(d.day, i)}</span></div>
                ))}
              </div>
            )}
          </section>
          <section className="sr-panel sr-box">
            <span className="k">XP</span>
            <ul className="sr-xpl">
              {f.lines.map((l) => <li key={l.kind}><span>{(LINE[l.kind] ?? (() => l.kind))(l.n)}</span><b>+{l.xp}</b></li>)}
              {!f.lines.length && <li><span>QCM déjà comptés aujourd&apos;hui</span><b>+0</b></li>}
              <li className="tot"><span>Total</span><b>+{f.xp} XP</b></li>
            </ul>
            {lvNow.level > lvBefore.level && <p className="sr-up">Niveau {lvNow.level} atteint !</p>}
          </section>
          {f.missed.length > 0 && (
            <section className="sr-panel sr-box">
              <span className="k">RATÉS · REVIENNENT DEMAIN</span>
              <ul className="sr-log">{f.missed.slice(0, 5).map((m, i) => <li key={i} className="n"><span className="mk">✕</span><span>{short(m.stem, 60)}</span><em>{m.theme ?? ''}</em></li>)}</ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

const CSS = `
.sr{position:relative;color:#FFFFFF;font-family:Inter,system-ui,sans-serif;display:flex;flex-direction:column;gap:18px;min-height:calc(100vh - 140px);padding:4px 0 24px;isolation:isolate}
.sr::before{content:"";position:absolute;inset:-24px;z-index:-1;pointer-events:none;background:radial-gradient(ellipse at 44% 52%,rgba(55,138,221,.24),transparent 46%),radial-gradient(ellipse at 50% -10%,rgba(133,183,235,.12),transparent 50%)}
.sr .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#85B7EB}
.sr-dim{margin:0;font-size:13px;color:#9DBDDC;line-height:1.5}.sr-dim.small{font-size:12px}.sr .w{color:#FFFFFF}
.sr-warn{margin:0;font-size:14px;color:#EF9F27}
.sr-panel{position:relative;background:rgba(9,26,46,.88);border:1px solid rgba(133,183,235,.18);clip-path:polygon(0 0,calc(100% - 20px) 0,100% 20px,100% 100%,0 100%)}
.sr-msg{padding:24px;display:flex;flex-direction:column;gap:14px;align-items:flex-start}
kbd{display:inline-block;min-width:18px;padding:2px 6px;border-radius:3px;background:rgba(11,37,64,.14);font:700 9px 'JetBrains Mono',monospace;text-align:center}
.sr-keys kbd{background:#17375A;color:#FFFFFF;font-size:10px}

/* HUD */
.sr-hud{display:flex;align-items:center;gap:20px;padding:14px 22px}
.sr-quit{width:36px;height:36px;border-radius:8px;border:1px solid #24486E;background:transparent;display:flex;align-items:center;justify-content:center;color:#9DBDDC;cursor:pointer;flex:none}
.sr-quit:hover{color:#FFFFFF;border-color:#85B7EB}
.sr-core,.sr-bigcore{position:relative;width:62px;height:62px;flex:none}
.sr-core .orb,.sr-bigcore .orb{position:absolute;inset:8px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#E6F1FC,#85B7EB 40%,#378ADD 70%,#0C447C);animation:srbeat 2.6s ease-in-out infinite}
.st-bri .orb{background:radial-gradient(circle at 35% 30%,#FFFFFF,#CFE3F7 35%,#85B7EB 65%,#378ADD)}
.st-gold .orb{background:radial-gradient(circle at 35% 30%,#FFF3C4,#EF9F27 55%,#8A5A0B);animation-name:srbeatg}
@keyframes srbeat{0%,100%{box-shadow:0 0 22px rgba(55,138,221,.7)}50%{box-shadow:0 0 40px rgba(133,183,235,1),0 0 80px rgba(55,138,221,.35)}}
@keyframes srbeatg{0%,100%{box-shadow:0 0 22px rgba(239,159,39,.7)}50%{box-shadow:0 0 44px rgba(239,159,39,1),0 0 90px rgba(239,159,39,.35)}}
.sr .ring{position:absolute;inset:0;border-radius:50%;border:1.5px dashed rgba(133,183,235,.6);animation:srspin 16s linear infinite}
.sr .ring.b{inset:-7px;border:1px solid rgba(133,183,235,.18);border-top-color:rgba(207,227,247,.95);animation-duration:4s;animation-direction:reverse}
@keyframes srspin{to{transform:rotate(360deg)}}
.sr-meter{flex:1;display:flex;flex-direction:column;gap:8px;min-width:0}
.sr-meter .ml{display:flex;justify-content:space-between;gap:12px;align-items:baseline;font:700 12px 'JetBrains Mono',monospace;letter-spacing:.14em}
.sr-meter .ml b{color:#CFE3F7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sr-meter .ml span{color:#85B7EB;flex:none}
.sr-meter .segs{display:grid;gap:3px}
.sr-meter .segs i{height:14px;border-radius:2px;background:#10263F;transform:skewX(-18deg);transition:background .4s}
.sr-meter .segs i.ok{background:linear-gradient(180deg,#CFE3F7,#378ADD);box-shadow:0 0 8px rgba(55,138,221,.6)}
.sr-meter .segs i.mid{background:linear-gradient(180deg,#F5C77E,#B26F0E)}
.sr-meter .segs i.ko{background:linear-gradient(180deg,#FFB3A8,#C0302E);box-shadow:0 0 8px rgba(226,75,74,.5)}
.sr-meter .segs i.now{background:#FFFFFF;animation:srblink 1.1s ease-in-out infinite}
@keyframes srblink{50%{opacity:.35}}
.sr-stat{position:relative;display:flex;flex-direction:column;align-items:flex-end;gap:2px;flex:none;min-width:54px}
.sr-stat b{font:700 22px 'JetBrains Mono',monospace;line-height:1}
.sr-stat span{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#6F8FB0}
.sr-stat.fire b{color:#FFB347;text-shadow:0 0 14px rgba(255,140,60,.6)}
.sr-stat.xp b{color:#85B7EB}
.sr-stat em{position:absolute;right:0;top:-8px;font:700 14px 'JetBrains Mono',monospace;font-style:normal;color:#FFFFFF;text-shadow:0 0 12px #378ADD;animation:srpop 1.4s ease-out forwards;pointer-events:none;white-space:nowrap}
@keyframes srpop{0%{opacity:0;transform:translateY(10px) scale(.8)}20%{opacity:1;transform:translateY(0) scale(1.15)}100%{opacity:0;transform:translateY(-26px)}}

/* arène */
.sr-arena{display:grid;grid-template-columns:minmax(0,1fr) 280px;gap:22px;align-items:start}
.sr-center{display:flex;flex-direction:column;align-items:center;gap:22px;padding-top:30px}
.sr-frame{position:relative;width:min(820px,100%);animation:srenter .5s cubic-bezier(.2,.8,.2,1) both;filter:drop-shadow(0 0 28px rgba(55,138,221,.26)) drop-shadow(0 30px 40px rgba(0,0,0,.45))}
@keyframes srenter{from{opacity:0;transform:translateY(22px) scale(.97)}}
.sr-frame .br{position:absolute;width:26px;height:26px;border:2px solid #85B7EB;z-index:3;pointer-events:none}
.br.tl{left:-12px;top:-12px;border-right:none;border-bottom:none}.br.tr{right:-12px;top:-12px;border-left:none;border-bottom:none}
.br.bl{left:-12px;bottom:-12px;border-right:none;border-top:none}.br.bri{right:-12px;bottom:-12px;border-left:none;border-top:none}
.sr-tag{position:absolute;z-index:3;top:-44px;left:0;display:flex;gap:8px;flex-wrap:wrap}
.sr .chip{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;padding:5px 10px;white-space:nowrap;clip-path:polygon(6px 0,100% 0,calc(100% - 6px) 100%,0 100%)}
.sr .chip.qcm{background:#378ADD;color:#FFFFFF}.sr .chip.ann{background:#EF9F27;color:#0B2540}.sr .chip.th{background:rgba(9,26,46,.92);color:#9DBDDC}
.sr-sheet{padding:40px 46px 34px}
.sr-acts{width:min(820px,100%);display:flex;justify-content:center}
.sr-go{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:12px;min-height:58px;padding:0 42px;cursor:pointer;font:700 14px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#0B2540;background:linear-gradient(180deg,#FFFFFF,#CFE3F7);clip-path:polygon(14px 0,100% 0,calc(100% - 14px) 100%,0 100%);animation:srglow 2.4s ease-in-out infinite;text-decoration:none}
.sr a.sr-go,.sr a.sr-go:hover{color:#0B2540}.sr a.sr-ghost{color:#CFE3F7}.sr a.sr-ghost:hover{color:#FFFFFF}
.sr-go:hover{filter:brightness(1.05)}.sr-go:focus-visible{outline:2px solid #FFFFFF;outline-offset:3px}
.sr-go[disabled]{opacity:.3;cursor:default;animation:none}
.sr-go.wide{width:100%}
@keyframes srglow{50%{filter:drop-shadow(0 0 14px rgba(133,183,235,.9))}}
.sr-ghost{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:0 26px;border:1px solid #24486E;color:#CFE3F7;font:700 12px 'JetBrains Mono',monospace;letter-spacing:.14em;cursor:pointer;text-decoration:none}
.sr-ghost:hover{border-color:#85B7EB;color:#FFFFFF}.sr-ghost:focus-visible{outline:2px solid #85B7EB}
.sr-report{width:min(820px,100%);display:flex;justify-content:center;font-size:12px}
.sr-report button{all:unset;cursor:pointer;color:#6F8FB0}.sr-report button:hover{color:#FFFFFF}
.sr-report .ok{color:#7FD3A8}
.sr-report .box{width:100%;display:flex;flex-direction:column;gap:8px}
.sr-report textarea{padding:10px 12px;border:1px solid #24486E;background:rgba(6,24,43,.85);color:#FFFFFF;font:14px Inter,sans-serif;resize:vertical;outline:none}
.sr-report .box div{display:flex;gap:14px;justify-content:flex-end}
.sr-report .pri{color:#85B7EB;font-weight:700}

/* côté */
.sr-side{display:flex;flex-direction:column;gap:16px;position:sticky;top:16px}
.sr-box{padding:16px 18px;display:flex;flex-direction:column;gap:12px}
.sr-mast{display:flex;align-items:center;gap:12px}
.sr-mast b{font:700 22px 'JetBrains Mono',monospace;flex:none}
.sr .bar{display:block;flex:1;height:6px;border-radius:3px;background:#06182B;overflow:hidden}
.sr .bar>span{display:block;height:100%;background:linear-gradient(90deg,#185FA5,#85B7EB);transition:width .8s ease}
.sr-log{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.sr-log li{display:grid;grid-template-columns:16px minmax(0,1fr) auto;gap:8px;align-items:center;padding:8px 10px;background:rgba(16,48,79,.55);font-size:12.5px;clip-path:polygon(0 0,calc(100% - 8px) 0,100% 8px,100% 100%,0 100%)}
.sr-log li span:nth-child(2){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sr-log .mk{font-weight:700;text-align:center}.sr-log .y .mk{color:#3FCF8E}.sr-log .n .mk{color:#F09595}
.sr-log li.n{background:rgba(192,48,46,.14)}
.sr-log em{font-style:normal;font:700 10px 'JetBrains Mono',monospace;color:#6F8FB0;white-space:nowrap}
.sr-keys{font-size:12px;color:#9DBDDC;gap:8px!important}

/* Holodex */
.sr-drawer{position:fixed;z-index:60;top:0;right:0;bottom:0;width:min(560px,100vw);padding:24px;box-sizing:border-box;background:rgba(5,16,30,.97);border-left:1px solid rgba(133,183,235,.3);box-shadow:-30px 0 80px rgba(0,0,0,.6);display:flex;flex-direction:column;gap:16px;overflow-y:auto;transform:translateX(105%);transition:transform .45s cubic-bezier(.2,.8,.2,1);visibility:hidden}
.sr-drawer.open{transform:none;visibility:visible}
.sr-drawer .dh{display:flex;align-items:center;gap:10px}
.sr-drawer .dh .k{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sr-drawer .x{margin-left:auto;flex:none;width:36px;height:36px;border:1px solid #24486E;background:transparent;color:#9DBDDC;cursor:pointer}
.pp{position:relative;min-height:260px;background:#FFFFFF;box-shadow:0 0 0 2px rgba(133,183,235,.6),0 0 40px rgba(55,138,221,.45)}
.pp canvas{display:block;width:100%;height:auto}
.pp.load canvas,.pp.fail canvas{display:none}
.pp .sk{position:absolute;inset:0;background:linear-gradient(100deg,#E8EEF5 30%,#F6F9FC 50%,#E8EEF5 70%);background-size:300% 100%;animation:srsk 1.4s linear infinite}
@keyframes srsk{to{background-position:-150% 0}}
.pp p{margin:0;padding:24px;color:#1B2B3C;font-size:13px}
.pp .pg{position:absolute;right:8px;bottom:8px;font:700 10px 'JetBrains Mono',monospace;padding:3px 7px;background:rgba(11,37,64,.85);color:#FFFFFF}

/* bilan */
.sr-end{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:20px;align-items:start;animation:srenter .6s cubic-bezier(.2,.8,.2,1) both}
.sr-win{display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px;padding:26px 30px 34px;background:radial-gradient(ellipse at 50% 32%,rgba(133,183,235,.32),transparent 55%),rgba(9,26,46,.92);clip-path:polygon(0 0,calc(100% - 28px) 0,100% 28px,100% 100%,28px 100%,0 calc(100% - 28px))}
.sr-bigcore{width:210px;height:210px;margin:4px 0}
.sr-bigcore .orb{inset:34px}.sr-bigcore .ring{inset:14px}.sr-bigcore .ring.b{inset:0}
.sr-bigcore .pct{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font:700 26px 'JetBrains Mono',monospace;color:#0B2540}
.sr-win h1{margin:0;font:700 44px 'Space Grotesk',Inter,sans-serif;letter-spacing:-.02em;background:linear-gradient(180deg,#FFFFFF,#85B7EB);-webkit-background-clip:text;background-clip:text;color:transparent}
.sr-win p{margin:0;font-size:16px;color:#CFE3F7}.sr-win p b{color:#FFFFFF}
.sr-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;width:100%;margin-top:8px}
.sr-stats div{padding:12px 8px;background:rgba(6,24,43,.7);display:flex;flex-direction:column;gap:4px;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,0 100%)}
.sr-stats b{font:700 22px 'JetBrains Mono',monospace}.sr-stats span{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#6F8FB0}
.sr-endacts{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:12px}
.sr-eside{display:flex;flex-direction:column;gap:16px}
.sr-fc{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px;align-items:end;height:130px}
.sr-fc div{display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end}
.sr-fc i{width:100%;background:linear-gradient(180deg,#85B7EB,#185FA5);transform:skewX(-8deg)}
.sr-fc .d1 i{background:linear-gradient(180deg,#FFFFFF,#85B7EB);box-shadow:0 0 14px rgba(133,183,235,.7)}
.sr-fc b{font:700 12px 'JetBrains Mono',monospace;color:#CFE3F7}.sr-fc span{font:700 9px 'JetBrains Mono',monospace;color:#6F8FB0;letter-spacing:.1em}
.sr-xpl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.sr-xpl li{display:flex;justify-content:space-between;gap:12px;font-size:14px;color:#CFE3F7}
.sr-xpl b{font:700 14px 'JetBrains Mono',monospace;color:#85B7EB}
.sr-xpl .tot{padding-top:10px;border-top:1px solid #17375A;color:#FFFFFF;font-weight:700}.sr-xpl .tot b{color:#FFFFFF;font-size:18px}
.sr-up{margin:0;font:700 14px Inter,sans-serif;color:#EF9F27}
@media (max-width:1000px){.sr-arena,.sr-end{grid-template-columns:1fr}.sr-side{position:static}.sr-sheet{padding:28px 22px!important}.qc.t-papier{padding-left:60px!important}.sr-hud{flex-wrap:wrap}}
@media (prefers-reduced-motion:reduce){.sr *{animation:none!important;transition:none!important}}
`;
export const SR_CSS = CSS;
