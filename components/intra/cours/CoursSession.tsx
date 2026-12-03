'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { STAR_LABEL, levelOf, type Mastery, type Opt } from '@/lib/cours';
import { STAR_CSS } from './stars';

type Q = { id: string; kind: 'annale' | 'entrainement'; theme: string | null; stem: string; options: Opt[]; single: boolean; source: string };
type Start = { session: string; mode: string; label: string; questions: Q[]; pdf: string | null; item: { id: string; title: string; color: string }; mastery: Mastery };
type Answer = { errors: number; correct: string[]; correction: string | null; trap: string | null; slide: number | null; xp: number; bonus: number; streak: number; already: boolean; promo_missed: number | null; mastery: number; total_xp: number };
type Finish = {
  answered: number; correct: number; partial: number; best_streak: number; xp: number; total_xp: number;
  lines: { kind: string; xp: number; n: number }[]; mastery_before: number | null; mastery: Mastery;
  rank_before: number | null; rank: number | null; missed: { stem: string; theme: string | null }[]; item: { id: string; title: string };
};
const LINE: Record<string, (n: number) => string> = {
  answer: (n) => `${n} réponse${n > 1 ? 's' : ''} récompensée${n > 1 ? 's' : ''}`,
  serie: (n) => (n > 1 ? `${n} séries de 5 bonnes réponses` : 'Série de 5 bonnes réponses'),
  session: () => 'Session terminée',
  parfait: () => 'Session parfaite',
};

/** Une session de jeu : questions une par une, correction immédiate, XP, puis le bilan. */
export default function CoursSession({ itemId, mode, annale, theme }: { itemId: string; mode: string; annale?: string; theme?: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [s, setS] = useState<Start | null>(null);
  const [err, setErr] = useState('');
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [ans, setAns] = useState<Answer | null>(null);
  const [results, setResults] = useState<number[]>([]);
  const [xp, setXp] = useState(0);
  const [streak, setStreak] = useState(0);
  const [mastery, setMastery] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [fin, setFin] = useState<Finish | null>(null);
  const [pop, setPop] = useState<{ k: number; txt: string } | null>(null);
  const [report, setReport] = useState<'closed' | 'open' | 'sent'>('closed');
  const [msg, setMsg] = useState('');
  const started = useRef(false);
  const qref = useRef<HTMLDivElement>(null);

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
    setIdx((i) => i + 1); setPicked([]); setAns(null); setReport('closed'); setMsg('');
    qref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [ans, idx, total, finish]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (fin || !q) return;
      const t = e.target as HTMLElement;
      if (t instanceof HTMLTextAreaElement || t instanceof HTMLInputElement) return;
      const k = e.key.toLowerCase();
      const opt = q.options.find((o) => o.letter === k);
      if (opt && !e.metaKey && !e.ctrlKey) { e.preventDefault(); toggle(opt.letter); }
      else if (e.key === 'Enter') { e.preventDefault(); if (ans) next(); else validate(); }
      else if (e.key === 'ArrowRight' && ans) { e.preventDefault(); next(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [q, ans, fin, toggle, validate, next]);

  const openSlide = async (slide: number | null) => {
    if (!s?.pdf) return;
    const { data } = await supabase.storage.from('ressources').createSignedUrl(s.pdf, 3600);
    if (data) window.open(`${data.signedUrl}${slide ? `#page=${slide}` : ''}`, '_blank', 'noopener');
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
      <section className="n-card" style={{ padding: 24, gap: 12 }}>
        <style>{CSS}</style>
        <p className="cs-warn">{/inscris-toi/i.test(err) ? 'Inscris-toi au projet pour jouer : c’est un clic, sur la page du projet.' : /aucune question/i.test(err) ? 'Aucune question disponible pour ce mode pour le moment.' : /PGRST|schema cache|could not find/i.test(err) ? 'Le jeu arrive : le bocal doit encore lancer la migration 0013_cours.sql.' : `Oups : ${err}`}</p>
        <a className="cs-btn" href={`/cours/${itemId}`}>← Retour au projet</a>
      </section>
    );
  }
  if (!s) return <section className="n-card" style={{ padding: 24 }}><p style={{ margin: 0, color: '#9DBDDC' }}>Préparation de la session…</p></section>;
  if (fin) return <Bilan f={fin} again={`/cours/${itemId}/session?mode=${mode}${annale ? `&annale=${annale}` : ''}${theme ? `&theme=${encodeURIComponent(theme)}` : ''}`} itemId={itemId} />;
  if (!q) return null;

  const verdict = !ans ? null : ans.errors === 0 ? { cls: 'ok', t: 'Bonne réponse !' } : ans.errors === 1 ? { cls: 'mid', t: 'Presque !' } : { cls: 'bad', t: 'Raté' };
  const right = ans?.correct ?? [];
  const optState = (l: string) => {
    if (!ans) return picked.includes(l) ? 'pick' : '';
    const isOk = right.includes(l), was = picked.includes(l);
    return isOk && was ? 'ok' : !isOk && was ? 'bad' : isOk ? 'miss' : 'dim';
  };
  const detail = ans && ans.errors > 0 ? (() => {
    const found = picked.filter((l) => right.includes(l)).map((l) => l.toUpperCase());
    const wrong = picked.filter((l) => !right.includes(l)).map((l) => l.toUpperCase());
    const miss = right.filter((l) => !picked.includes(l)).map((l) => l.toUpperCase());
    return [found.length && `Tu as trouvé ${found.join(' et ')}`, wrong.length && `coché ${wrong.join(' et ')} à tort`, miss.length && `oublié ${miss.join(' et ')}`].filter(Boolean).join(', ') + '.';
  })() : null;

  return (
    <div className="cs" ref={qref}>
      <style>{STAR_CSS}</style>
      <style>{CSS}</style>
      <div className="n-card cs-hud">
        <button type="button" className="cs-quit" onClick={quit} aria-label="Terminer la session">✕</button>
        <div className="cs-segs" role="progressbar" aria-valuenow={idx + 1} aria-valuemin={1} aria-valuemax={total} aria-label={`Question ${idx + 1} sur ${total}`}>
          {s.questions.map((x, i) => <span key={x.id} className={i < results.length ? (results[i] === 0 ? 'ok' : results[i] === 1 ? 'mid' : 'bad') : i === idx ? 'cur' : ''} />)}
        </div>
        {streak >= 2 && <span className="cs-combo" title="Bonnes réponses d'affilée">🔥 ×{streak}</span>}
        <span className="cs-xp">+{xp} XP{pop && <em key={pop.k}>{pop.txt}</em>}</span>
      </div>

      <div className="cs-wrap">
        <section className="n-card cs-q">
          <div className="cs-meta"><span className={`cs-chip ${q.kind}`}>{q.source}</span>{!q.single && <span className="cs-chip t">PLUSIEURS RÉPONSES</span>}{q.single && <span className="cs-chip t">UNE SEULE RÉPONSE</span>}<span className="n">Question {idx + 1}/{total} · {s.item.title}</span></div>
          <p className="cs-stem">{q.stem}</p>
          <ul className="cs-opts" role={q.single ? 'radiogroup' : 'group'} aria-label="Propositions">
            {q.options.map((o) => {
              const st = optState(o.letter);
              return (
                <li key={o.letter}>
                  <button type="button" className={`cs-opt ${st}`} disabled={!!ans} role={q.single ? 'radio' : 'checkbox'} aria-checked={picked.includes(o.letter)} onClick={() => toggle(o.letter)}>
                    <span className="L">{o.letter.toUpperCase()}</span><span className="t">{o.text}</span>
                    <span className="mk" aria-hidden="true">{st === 'ok' ? '✓' : st === 'bad' ? '✕' : st === 'miss' ? '!' : ''}</span>
                  </button>
                </li>
              );
            })}
          </ul>

          {!ans ? (
            <div className="cs-foot"><span className="cs-dim">{q.single ? 'Une seule bonne réponse.' : 'Coche toutes les bonnes réponses.'} Raccourcis : lettres, puis Entrée.</span>
              <button type="button" className="cs-btn pri big" disabled={!picked.length || sending} onClick={validate}>{sending ? 'Correction…' : 'Valider'}</button></div>
          ) : (
            <>
              <div className={`cs-verdict ${verdict!.cls}`}><b>{verdict!.t}</b>{detail && <span>{detail}</span>}
                <span className="pts">{ans.xp + ans.bonus > 0 ? `+${ans.xp + ans.bonus} XP${ans.bonus ? ' · série !' : ''}` : ans.already ? 'déjà comptée aujourd’hui' : '+0 XP'}</span></div>
              {(ans.correction || ans.trap) && (
                <div className="cs-expl"><span className="k">CORRECTION</span>
                  {ans.correction && <p>{ans.correction}</p>}
                  {ans.trap && <p className="trap"><b>Piège :</b> {ans.trap}</p>}
                </div>
              )}
              <div className="cs-xref">
                {s.pdf && <button type="button" onClick={() => openSlide(ans.slide)}>📄 Diaporama{ans.slide ? ` · diapo ${ans.slide}` : ''}</button>}
                {report === 'closed' && <button type="button" onClick={() => setReport('open')}>Signaler une erreur</button>}
                {report === 'sent' && <span className="ok">Merci, le bocal va vérifier.</span>}
                {ans.promo_missed != null && <span className="peers">{ans.promo_missed} % de la promo s&apos;est trompée</span>}
              </div>
              {report === 'open' && (
                <div className="cs-report">
                  <textarea rows={2} value={msg} autoFocus placeholder="Qu'est-ce qui ne va pas ? (réponse, énoncé, correction…)" onChange={(e) => setMsg(e.target.value)} />
                  <div><button type="button" className="cs-btn sm" onClick={() => setReport('closed')}>Annuler</button><button type="button" className="cs-btn sm pri" disabled={msg.trim().length < 3} onClick={sendReport}>Envoyer</button></div>
                </div>
              )}
              <div className="cs-foot"><span className="cs-dim">{ans.errors > 0 ? 'Elle reviendra dans ta révision de demain.' : ''}</span>
                <button type="button" className="cs-btn pri big" onClick={next} autoFocus>{idx + 1 >= total ? 'Voir mon bilan →' : 'Question suivante →'}</button></div>
            </>
          )}
        </section>
        <aside className="cs-side">
          <div className="n-card cs-star">
            <span className={`star s-${s.mastery.state === 'none' && results.length ? 'app' : s.mastery.state} pulse`} style={{ width: 54, height: 54 }} aria-hidden="true" />
            <b>{s.item.title}</b>
            <span className="cs-dim">{s.mastery.pct} % → <b className="w">{mastery ?? s.mastery.pct} %</b></span>
            <span className="bar"><span style={{ width: `${mastery ?? s.mastery.pct}%` }} /></span>
          </div>
          <div className="n-card cs-keys"><span className="k">RACCOURCIS</span><span><kbd>A</kbd>–<kbd>E</kbd> cocher</span><span><kbd>Entrée</kbd> valider</span><span><kbd>→</kbd> suivante</span></div>
        </aside>
      </div>
    </div>
  );
}

function Bilan({ f, again, itemId }: { f: Finish; again: string; itemId: string }) {
  const before = f.mastery_before ?? 0, after = f.mastery.pct;
  const nextAt = f.mastery.state === 'app' || f.mastery.state === 'none' ? f.mastery.bright : f.mastery.state === 'bri' ? f.mastery.master : null;
  const lvNow = levelOf(f.total_xp), lvBefore = levelOf(Math.max(0, f.total_xp - f.xp));
  const sameLevel = lvNow.level === lvBefore.level;
  const gained = f.rank != null && f.rank_before != null ? f.rank_before - f.rank : null;
  return (
    <div className="cs-bilan">
      <style>{STAR_CSS}</style>
      <style>{CSS}</style>
      <section className="n-card cs-bm">
        <span className="k">SESSION TERMINÉE</span>
        <div className="cs-bstar"><span className="halo" /><span className={`star s-${f.mastery.state} pulse grow`} style={{ width: 110, height: 110 }} aria-hidden="true" /></div>
        <h1>{f.correct} sur {f.answered}</h1>
        <p>Ton astre <b className="w">{f.item.title}</b> {after > before ? <>passe de {before} % à <b className="w">{after} %</b> de maîtrise</> : <>reste à <b className="w">{after} %</b> de maîtrise</>} · <span className="st">{STAR_LABEL[f.mastery.state]}</span></p>
        <div className="cs-trail" aria-hidden="true">
          <span className="from" style={{ width: `${Math.min(before, after)}%` }} />
          {after > before && <span className="gain" style={{ left: `${before}%`, width: `${after - before}%` }} />}
          {nextAt != null && <i style={{ left: `${nextAt}%` }} />}
        </div>
        {nextAt != null && <span className="cs-dim">{f.mastery.state === 'bri' ? 'Nova' : 'Éclat'} à {nextAt} % · encore {Math.max(0, nextAt - after)} %</span>}
        <div className="cs-bact">
          <a href={again} className="cs-btn pri big">Encore une session</a>
          <a href={`/cours/${itemId}`} className="cs-btn big">Retour au projet</a>
          <a href="/holygraph" className="cs-btn big">Holy graph</a>
        </div>
      </section>
      <aside className="cs-bside">
        <section className="n-card cs-card">
          <span className="k">XP GAGNÉS</span>
          <ul className="cs-xpl">
            {f.lines.map((l) => <li key={l.kind}><span>{(LINE[l.kind] ?? (() => l.kind))(l.n)}</span><b>+{l.xp}</b></li>)}
            {!f.lines.length && <li><span>Questions déjà comptées aujourd&apos;hui</span><b>+0</b></li>}
            <li className="tot"><span>Total</span><b>+{f.xp} XP</b></li>
          </ul>
          <div className="cs-lvl">
            <span className="lv">{lvNow.level}</span>
            <span className="bar"><span className="old" style={{ width: `${sameLevel ? lvBefore.pct : 0}%` }} /><span className="new" style={{ left: `${sameLevel ? lvBefore.pct : 0}%`, width: `${Math.max(0, lvNow.pct - (sameLevel ? lvBefore.pct : 0))}%` }} /></span>
            <span className="lv nx">{lvNow.level + 1}</span>
          </div>
          {!sameLevel && <p className="cs-up">Niveau {lvNow.level} atteint !</p>}
        </section>
        {f.missed.length > 0 && (
          <section className="n-card cs-card">
            <span className="k">À REVOIR</span>
            <p className="cs-dim">{f.missed.length} question{f.missed.length > 1 ? 's' : ''} ratée{f.missed.length > 1 ? 's' : ''} reviendr{f.missed.length > 1 ? 'ont' : 'a'} <b className="w">demain</b>, puis de plus en plus espacées quand tu les réussis.</p>
            <ul className="cs-miss">{f.missed.slice(0, 5).map((m, i) => <li key={i}>{m.theme && <span className="tg">{m.theme}</span>}{m.stem}</li>)}</ul>
          </section>
        )}
        {f.rank != null && (
          <section className="n-card cs-card cs-brag">
            <span className="k">CLASSEMENT DU PROJET</span>
            <p className="cs-dim">{gained && gained > 0 ? <>Tu gagnes <b className="w">{gained} place{gained > 1 ? 's' : ''}</b> : </> : <>Tu es </>}<b className="w">{f.rank === 1 ? '1er' : `${f.rank}ᵉ`}</b> cette semaine.{f.best_streak >= 3 ? <> Meilleure série : <b className="w">{f.best_streak}</b> 🔥</> : null}</p>
          </section>
        )}
      </aside>
    </div>
  );
}

const CSS = `
.cs-bilan a.cs-btn,.cs a.cs-btn{color:#CFE3F7}.cs-bilan a.cs-btn:hover,.cs a.cs-btn:hover{color:#FFFFFF}.cs-bilan a.cs-btn.pri,.cs-bilan a.cs-btn.pri:hover{color:#0B2540}

.cs,.cs-bilan{color:#FFFFFF;font-family:Inter,system-ui,sans-serif}
.cs{display:flex;flex-direction:column;gap:18px}
.cs .k,.cs-bilan .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#85B7EB}
.cs-dim{margin:0;font-size:13px;color:#9DBDDC;line-height:1.5}.w{color:#FFFFFF}
.cs-warn{margin:0;font-size:14px;color:#EF9F27}
.cs-btn{min-height:40px;padding:0 16px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;font:600 14px Inter,sans-serif;display:inline-flex;align-items:center;justify-content:center;gap:8px;cursor:pointer;white-space:nowrap;text-decoration:none}
.cs-btn:hover:not(:disabled){border-color:#85B7EB;color:#FFFFFF}
.cs-btn.pri{background:#FFFFFF;border-color:#FFFFFF;color:#0B2540}.cs-btn.pri:hover:not(:disabled){background:#CFE3F7;color:#0B2540}
.cs-btn.big{min-height:50px;padding:0 24px;font-size:15px;font-weight:700}.cs-btn.sm{min-height:32px;padding:0 12px;font-size:12px}
.cs-btn:disabled{opacity:.4;cursor:default}
.cs-hud{flex-direction:row!important;align-items:center;gap:18px!important;padding:14px 22px!important}
.cs-quit{width:34px;height:34px;border-radius:8px;border:1px solid #24486E;background:transparent;color:#9DBDDC;cursor:pointer;flex:none}
.cs-quit:hover{color:#FFFFFF;border-color:#85B7EB}
.cs-segs{flex:1;display:flex;gap:6px}
.cs-segs span{flex:1;height:8px;border-radius:4px;background:#17375A;transition:background .4s}
.cs-segs .ok{background:#3FCF8E}.cs-segs .mid{background:#EF9F27}.cs-segs .bad{background:#F09595}.cs-segs .cur{background:#FFFFFF;box-shadow:0 0 10px rgba(255,255,255,.6)}
.cs-combo{font:700 14px 'JetBrains Mono',monospace;color:#EF9F27;padding:6px 10px;border-radius:6px;background:rgba(239,159,39,.12);animation:csin .3s ease}
.cs-xp{position:relative;font:700 14px 'JetBrains Mono',monospace;color:#85B7EB;min-width:70px;text-align:right}
.cs-xp em{position:absolute;right:0;top:-4px;font-style:normal;color:#FFFFFF;text-shadow:0 0 12px #378ADD;animation:cspop 1.4s ease-out forwards;pointer-events:none;white-space:nowrap}
@keyframes cspop{0%{opacity:0;transform:translateY(10px) scale(.8)}20%{opacity:1;transform:translateY(0) scale(1.15)}100%{opacity:0;transform:translateY(-26px)}}
@keyframes csin{from{transform:scale(.6);opacity:0}}
.cs-wrap{display:grid;grid-template-columns:minmax(0,860px) 260px;gap:18px;justify-content:center;align-items:start}
.cs-q{padding:30px 34px!important;gap:18px!important}
.cs-meta{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.cs-chip{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;padding:4px 8px;border-radius:4px;background:#17375A;color:#CFE3F7}
.cs-chip.annale{background:#EF9F27;color:#0B2540}.cs-chip.entrainement{background:#378ADD;color:#FFFFFF}
.cs-meta .n{margin-left:auto;font-size:12px;color:#9DBDDC}
.cs-stem{margin:0;font-size:19px;line-height:1.55;font-weight:500;white-space:pre-line}
.cs-opts{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.cs-opt{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:grid;grid-template-columns:34px minmax(0,1fr) 28px;gap:14px;align-items:center;padding:13px 16px;border-radius:8px;background:#10304F;border:1.5px solid transparent;font-size:15px;line-height:1.45;transition:border-color .2s,background .2s,opacity .3s}
.cs-opt:hover:not(:disabled){border-color:#24486E}.cs-opt:focus-visible{outline:2px solid #85B7EB}
.cs-opt:disabled{cursor:default}
.cs-opt .L{width:30px;height:30px;border-radius:6px;display:flex;align-items:center;justify-content:center;font:700 13px 'JetBrains Mono',monospace;background:#17375A;color:#CFE3F7;transition:background .2s}
.cs-opt .mk{font:700 16px Inter,sans-serif;text-align:center}
.cs-opt.pick{border-color:#85B7EB;background:#17375A}.cs-opt.pick .L{background:#FFFFFF;color:#0B2540}
.cs-opt.ok{border-color:#3FCF8E;background:rgba(63,207,142,.10)}.cs-opt.ok .L{background:#3FCF8E;color:#0B2540}.cs-opt.ok .mk{color:#3FCF8E}
.cs-opt.bad{border-color:#F09595;background:rgba(240,149,149,.10)}.cs-opt.bad .L{background:#F09595;color:#0B2540}.cs-opt.bad .mk{color:#F09595}
.cs-opt.miss{border-color:#3FCF8E;border-style:dashed}.cs-opt.miss .mk{color:#EF9F27}
.cs-opt.dim{opacity:.55}
.cs-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.cs-verdict{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 16px;border-radius:8px;font-size:14px;animation:csin .25s ease}
.cs-verdict.ok{background:rgba(63,207,142,.12);color:#9BE3C1}.cs-verdict.ok b{color:#3FCF8E}
.cs-verdict.mid{background:rgba(239,159,39,.12);color:#F5C77E}.cs-verdict.mid b{color:#EF9F27}
.cs-verdict.bad{background:rgba(240,149,149,.12);color:#F5B5B5}.cs-verdict.bad b{color:#F09595}
.cs-verdict .pts{margin-left:auto;font:700 14px 'JetBrains Mono',monospace}
.cs-expl{display:flex;flex-direction:column;gap:8px;padding:16px 18px;border-radius:8px;background:#06182B;border-left:3px solid #378ADD}
.cs-expl p{margin:0;font-size:14px;line-height:1.6;color:#CFE3F7;white-space:pre-line}.cs-expl .trap b{color:#EF9F27}
.cs-xref{display:flex;gap:18px;align-items:center;flex-wrap:wrap;font-size:13px}
.cs-xref button{all:unset;cursor:pointer;color:#85B7EB}.cs-xref button:hover{color:#FFFFFF}.cs-xref button:focus-visible{outline:2px solid #85B7EB}
.cs-xref .ok{color:#7FD3A8}.cs-xref .peers{margin-left:auto;font:600 12px 'JetBrains Mono',monospace;color:#6F8FB0}
.cs-report{display:flex;flex-direction:column;gap:8px}
.cs-report textarea{padding:10px 12px;border-radius:6px;border:1px solid #24486E;background:rgba(6,24,43,.8);color:#FFFFFF;font:14px Inter,sans-serif;resize:vertical;outline:none}
.cs-report textarea:focus{border-color:#378ADD}.cs-report div{display:flex;gap:8px;justify-content:flex-end}
.cs-side{display:flex;flex-direction:column;gap:14px;position:sticky;top:16px}
.cs-star{align-items:center;text-align:center;gap:8px!important;padding:24px!important}
.bar{display:block;width:100%;height:6px;border-radius:3px;background:#06182B;overflow:hidden}
.bar>span{display:block;height:100%;background:linear-gradient(90deg,#185FA5,#85B7EB);transition:width .8s ease}
.cs-keys{gap:8px!important;font-size:12px;color:#9DBDDC;padding:16px!important}
kbd{display:inline-block;min-width:20px;padding:2px 6px;border-radius:4px;background:#17375A;border-bottom:2px solid #06182B;font:700 11px 'JetBrains Mono',monospace;color:#FFFFFF;text-align:center}
.cs-bilan{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:18px;align-items:start}
.cs-bm{align-items:center;text-align:center;gap:12px!important;padding:40px!important;background:radial-gradient(ellipse at 50% 30%,#123A63,rgba(11,37,64,.9) 60%)!important}
.cs-bm h1{margin:6px 0 0;font:700 52px 'JetBrains Mono',monospace;letter-spacing:-.02em}
.cs-bm p{margin:0;font-size:16px;color:#CFE3F7}.cs-bm .st{color:#85B7EB;font-weight:600}
.cs-bstar{position:relative;width:240px;height:220px;display:flex;align-items:center;justify-content:center}
.cs-bstar .halo{position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle,rgba(133,183,235,.35),transparent 65%);animation:csbreathe 3.6s ease-in-out infinite}
@keyframes csbreathe{50%{transform:scale(1.12);opacity:.7}}
.star.grow{animation:starpulse 3.2s ease-in-out infinite,csgrow 1.2s cubic-bezier(.2,.8,.2,1.2) both}
@keyframes csgrow{from{transform:scale(.6);filter:brightness(.5)}}
.cs-trail{position:relative;width:min(520px,90%);height:10px;border-radius:5px;background:#06182B;margin-top:8px}
.cs-trail .from{position:absolute;left:0;top:0;bottom:0;border-radius:5px;background:#378ADD}
.cs-trail .gain{position:absolute;top:0;bottom:0;border-radius:0 5px 5px 0;background:#FFFFFF;box-shadow:0 0 12px rgba(255,255,255,.8);animation:csgain 1.4s ease-out both .5s;transform-origin:left}
@keyframes csgain{from{transform:scaleX(0)}}
.cs-trail i{position:absolute;top:-5px;width:3px;height:20px;border-radius:2px;background:#CFE3F7}
.cs-bact{display:flex;gap:10px;margin-top:18px;flex-wrap:wrap;justify-content:center}
.cs-bside{display:flex;flex-direction:column;gap:18px}
.cs-card{padding:20px!important;gap:12px!important}
.cs-xpl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.cs-xpl li{display:flex;justify-content:space-between;gap:12px;font-size:14px;color:#CFE3F7}
.cs-xpl b{font:700 14px 'JetBrains Mono',monospace;color:#85B7EB}
.cs-xpl .tot{padding-top:10px;border-top:1px solid #17375A;color:#FFFFFF;font-weight:700}.cs-xpl .tot b{color:#FFFFFF;font-size:18px}
.cs-lvl{display:flex;align-items:center;gap:10px;margin-top:6px}
.cs-lvl .lv{width:30px;height:30px;display:flex;align-items:center;justify-content:center;font:700 12px 'JetBrains Mono',monospace;background:#378ADD;clip-path:polygon(25% 3%,75% 3%,100% 50%,75% 97%,25% 97%,0 50%);flex:none}
.cs-lvl .lv.nx{background:#24486E;color:#9DBDDC}
.cs-lvl .bar{position:relative;flex:1;height:8px;border-radius:4px}
.cs-lvl .old{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,#185FA5,#85B7EB)}
.cs-lvl .new{position:absolute;top:0;bottom:0;background:#FFFFFF;box-shadow:0 0 10px rgba(255,255,255,.7);animation:csgain 1.4s ease-out both .6s;transform-origin:left}
.cs-up{margin:0;font:700 14px Inter,sans-serif;color:#EF9F27}
.cs-miss{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.cs-miss li{display:flex;gap:10px;align-items:center;padding:10px 12px;border-radius:8px;background:#10304F;font-size:13px;line-height:1.4}
.cs-miss .tg{font:700 10px 'JetBrains Mono',monospace;padding:3px 6px;border-radius:3px;background:#EF9F27;color:#0B2540;white-space:nowrap}
.cs-brag{box-shadow:inset 0 0 0 1px rgba(239,159,39,.35)}
@media (max-width:1000px){.cs-wrap,.cs-bilan{grid-template-columns:1fr}.cs-side{position:static}.cs-q{padding:22px!important}}
@media (prefers-reduced-motion:reduce){.cs-xp em,.cs-trail .gain,.cs-lvl .new,.star.grow,.cs-bstar .halo{animation:none}}
`;
