'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { safeHtml } from '@/lib/html';
import type { AnswerResult, PublicQuestion } from '@/lib/types';
import { Arrow } from './ui';

type Kind = 'ok' | 'mid' | 'bad' | 'none';
const SEG: Record<Kind, string> = { ok: '#1D9E75', mid: '#EF9F27', bad: '#D9534F', none: '#94A9BF' };

function kindOf(errors: number | null | undefined): Kind {
  if (errors == null) return 'none';
  return errors === 0 ? 'ok' : errors === 1 ? 'mid' : 'bad';
}

export default function Quiz({ questions, mode, title, initialPoints = 0, closed = false }: {
  questions: PublicQuestion[]; mode: 'defi' | 'libre'; title: string; initialPoints?: number; closed?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const firstTodo = Math.max(0, questions.findIndex((q) => !q.answer));
  const allDone = questions.length > 0 && questions.every((q) => q.answer);
  const [i, setI] = useState(allDone ? questions.length : firstTodo);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [res, setRes] = useState<AnswerResult | null>(null);
  const [hist, setHist] = useState<Kind[]>(questions.map((q) => (q.answer ? kindOf(q.answer.errors) : 'none')));
  const [done, setDone] = useState<boolean[]>(questions.map((q) => !!q.answer));
  const [points, setPoints] = useState(initialPoints);
  const [combo, setCombo] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reporting, setReporting] = useState(false);
  const [report, setReport] = useState('');
  const [reported, setReported] = useState(false);

  if (questions.length === 0) {
    return <Empty title={title} text="Aucune question disponible pour l'instant." />;
  }
  if (i >= questions.length) {
    const perfect = hist.filter((h) => h === 'ok').length;
    return (
      <Empty title={title} text={mode === 'defi'
        ? `Défi terminé : ${perfect} concordance${perfect > 1 ? 's' : ''} parfaite${perfect > 1 ? 's' : ''} sur ${questions.length}, ${points} pts. Reviens demain pour le prochain !`
        : 'Série terminée. Les questions ratées reviendront en priorité la prochaine fois.'}
        cta={<Link className="btn" href="/classement">Voir le classement</Link>} />
    );
  }

  const q = questions[i];
  const anyPicked = Object.values(sel).some(Boolean);
  const isQroc = q.format === 'qroc';

  async function validate() {
    if (busy || res) return;
    if (!isQroc && !anyPicked) return;
    if (mode === 'defi' && closed) { setError('Le défi du jour est clôturé.'); return; }
    setBusy(true); setError('');
    const selected = Object.keys(sel).filter((k) => sel[k]);
    const { data, error } = await supabase.rpc('submit_answer', { p_question: q.id, p_selected: selected, p_mode: mode });
    setBusy(false);
    if (error) { setError(error.message); return; }
    const r = data as AnswerResult;
    const k = kindOf(r.errors);
    setRes(r);
    setPoints((p) => p + (r.points ?? 0));
    setHist((h) => h.map((x, j) => (j === i ? k : x)));
    setDone((d) => d.map((x, j) => (j === i ? true : x)));
    setCombo((c) => (k === 'ok' ? c + 1 : 0));
  }

  function next() {
    let n = i + 1;
    while (n < questions.length && done[n]) n++;
    setI(n); setSel({}); setRes(null); setError(''); setReporting(false); setReport(''); setReported(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function sendReport() {
    if (report.trim().length < 3) return;
    const { error } = await supabase.rpc('report_question', { p_question: q.id, p_message: report.trim() });
    if (!error) { setReported(true); setReporting(false); }
  }

  const k = res ? kindOf(res.errors) : 'none';
  const verdict = {
    ok: { bg: '#E1F5EE', fg: '#0F6E56', icon: '✓', title: 'Concordance parfaite', sub: combo > 1 ? `${combo} parfaites d'affilée` : 'Toutes les bonnes réponses, aucune fausse' },
    mid: { bg: '#FAEEDA', fg: '#8A5A0B', icon: '~', title: 'Presque : 1 discordance', sub: "Regarde l'option qui diffère" },
    bad: { bg: '#FCEBEB', fg: '#A32D2D', icon: '✕', title: `${res?.errors} discordances`, sub: 'Cette question reviendra dans tes révisions' },
    none: { bg: '#E6F1FB', fg: '#185FA5', icon: '?', title: 'Réponse attendue', sub: 'Compare avec ce que tu avais en tête' },
  }[k];

  return (
    <div className="shell">
      <header style={{ padding: '14px 16px 0' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Link href="/" aria-label="Quitter" style={{ width: 44, height: 44, borderRadius: 22, background: '#fff', border: '1px solid var(--line)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </Link>
          <div style={{ flex: 1, textAlign: 'center' }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{title}</div>
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>Question {i + 1} sur {questions.length}</div>
          </div>
          {mode === 'defi'
            ? <span key={points} className={res && res.points > 0 ? 'pop' : ''} style={{ minWidth: 76, textAlign: 'center', padding: '9px 12px', borderRadius: 999, background: 'var(--navy)', color: '#fff', fontWeight: 700, fontSize: 14 }}>{points} pts</span>
            : <span style={{ minWidth: 44 }} />}
        </div>
        <div className="segs" aria-hidden="true" style={{ marginTop: 14 }}>
          {questions.map((_, j) => (
            <span key={j} className="seg" style={{ background: done[j] ? SEG[hist[j]] : j === i ? '#185FA5' : undefined }} />
          ))}
        </div>
      </header>

      <main style={{ padding: '22px 16px 0' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="pill" style={q.kind === 'annale' ? { background: '#FAEEDA', color: '#633806' } : { background: '#EEEDFE', color: '#3C3489' }}>
            {q.kind === 'annale' ? 'Annale' : 'Entraînement'}
          </span>
          {q.theme && <span className="mono-label" style={{ color: 'var(--muted)' }}>{q.theme}</span>}
        </div>
        <h1 style={{ margin: '14px 0 6px', fontSize: 22, fontWeight: 700, lineHeight: 1.32, letterSpacing: '-0.01em' }} dangerouslySetInnerHTML={safeHtml(q.stem)} />
        <p style={{ margin: '0 0 18px', fontSize: 13, color: 'var(--muted)' }}>
          {isQroc ? 'Réponds dans ta tête, puis affiche la réponse' : 'Une ou plusieurs réponses exactes'}
        </p>

        {!isQroc && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {q.options.map((o) => {
              const picked = !!sel[o.letter];
              const good = res?.correct.includes(o.letter);
              let cls = picked ? 'is-sel' : '';
              let tag = '';
              if (res) {
                if (good && picked) { cls = 'is-ok'; tag = 'Juste'; }
                else if (good) { cls = 'is-miss'; tag = 'Oubliée'; }
                else if (picked) { cls = 'is-bad'; tag = 'Fausse'; }
                else cls = 'is-off';
              }
              return (
                <button key={o.letter} type="button" className={`opt ${cls}`} aria-pressed={picked}
                  onClick={() => !res && setSel((s) => ({ ...s, [o.letter]: !s[o.letter] }))}>
                  <span className="lt">{o.letter}</span>
                  <span style={{ flex: 1 }} dangerouslySetInnerHTML={safeHtml(o.text)} />
                  <span className="tag">{tag}</span>
                </button>
              );
            })}
          </div>
        )}
        {error && <p className="hint err" role="alert" style={{ marginTop: 12 }}>{error}</p>}
      </main>

      {!res ? (
        <div style={{ padding: '20px 16px 24px' }}>
          <button className="btn" aria-disabled={!isQroc && !anyPicked} onClick={validate} disabled={busy}>
            {busy ? '…' : isQroc ? 'Afficher la réponse' : anyPicked ? 'Valider' : 'Choisis au moins une réponse'}
          </button>
        </div>
      ) : (
        <section className="sheet" style={{ margin: '20px 12px 24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span className="pop" style={{ flex: 'none', width: 46, height: 46, borderRadius: 23, background: verdict.bg, color: verdict.fg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 700 }}>{verdict.icon}</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 18, color: verdict.fg }}>{verdict.title}</div>
              <div style={{ fontSize: 13, color: 'var(--muted)' }}>{verdict.sub}</div>
            </div>
            {mode === 'defi' && !isQroc && <span className="pop" style={{ fontWeight: 700, fontSize: 20, color: verdict.fg }}>+{res.points}</span>}
          </div>
          {isQroc && res.answer_text && (
            <div style={{ marginTop: 14, background: '#F2F8FE', borderRadius: 14, padding: '12px 14px', fontSize: 15, lineHeight: 1.5 }}
              dangerouslySetInnerHTML={safeHtml(res.answer_text)} />
          )}
          {res.trap && (
            <div className="trap">
              <div className="mono-label" style={{ color: '#B53A27', marginBottom: 4 }}>Piège à éviter</div>
              <span dangerouslySetInnerHTML={safeHtml(res.trap)} />
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, gap: 8 }}>
            <span style={{ fontFamily: 'var(--mono)', fontSize: 12, color: 'var(--muted)' }}>{res.source}</span>
            {reported
              ? <span className="hint">Merci, c&apos;est signalé</span>
              : <button className="link-btn" style={{ color: 'var(--red-ink)', fontSize: 13 }} onClick={() => setReporting((r) => !r)}>Signaler une erreur</button>}
          </div>
          {reporting && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 8 }}>
              <label htmlFor="rep" className="hint">Qu&apos;est-ce qui ne va pas ?</label>
              <textarea id="rep" className="field" rows={3} style={{ padding: 12, minHeight: 80 }} value={report} onChange={(e) => setReport(e.target.value)} />
              <button className="btn btn-ghost" onClick={sendReport}>Envoyer le signalement</button>
            </div>
          )}
          <button className="btn" style={{ marginTop: 6 }} onClick={next}>
            {i + 1 < questions.length ? 'Question suivante' : 'Terminer'} <Arrow />
          </button>
        </section>
      )}
    </div>
  );
}

function Empty({ title, text, cta }: { title: string; text: string; cta?: React.ReactNode }) {
  return (
    <div className="shell"><div className="page" style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 60 }}>
      <h1 style={{ margin: 0, fontSize: 26 }}>{title}</h1>
      <p style={{ margin: 0, fontSize: 16, lineHeight: 1.5, color: '#33475C' }}>{text}</p>
      {cta}
      <Link className="btn btn-ghost" href="/">Retour à l&apos;accueil</Link>
    </div></div>
  );
}
