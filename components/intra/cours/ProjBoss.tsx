'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

type Opt = { letter: string; text: string };
type BossState = {
  id: string; item: { id: string; title: string }; n: number; cur: number; per_q: number; pass: number; left: number | null;
  finished: boolean; passed: boolean | null; weak: string[]; next_at: string | null;
  question: { stem: string; theme: string | null; options: Opt[] } | null;
};
type Info = { passed: boolean; live: string | null; next_at: string | null; n: number; per_q: number; pass: number; wait_h: number; tries: number };

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, s) % 60).padStart(2, '0')}`;

/** Le boss du projet : l'épreuve machine, sans correction ni note. */
export default function ProjBoss({ itemId, title }: { itemId: string; title: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [info, setInfo] = useState<Info | null>(null);
  const [s, setS] = useState<BossState | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const deadline = useRef(0);
  const sent = useRef(-1);

  const apply = useCallback((d: BossState) => {
    setS(d); setPicked([]);
    if (d.left != null) { deadline.current = Date.now() + d.left * 1000; setLeft(d.left); }
  }, []);

  useEffect(() => {
    supabase.rpc('proj_campaign', { p_item: itemId }).then(({ data, error }) => {
      if (error) { setErr(/proj_boss|schema cache/i.test(error.message) ? 'Le boss arrive : lance 0046_boss_projet.sql dans Supabase.' : error.message); return; }
      const b = (data as { boss?: Info }).boss;
      if (!b) { setErr('Le boss arrive : lance 0046_boss_projet.sql dans Supabase.'); return; }
      setInfo(b);
      if (b.live) supabase.rpc('proj_boss_state', { p_id: b.live }).then(({ data: st }) => { if (st) apply(st as BossState); });
    });
  }, [supabase, itemId, apply]);

  const send = useCallback(async (sel: string[]) => {
    if (!s || s.finished || sent.current === s.cur) return;
    sent.current = s.cur; setBusy(true);
    const { data, error } = await supabase.rpc('proj_boss_answer', { p_id: s.id, p_idx: s.cur, p_selected: sel });
    setBusy(false);
    if (error) { setErr(error.message); sent.current = -1; return; }
    apply(data as BossState);
  }, [s, supabase, apply]);

  // le chrono : à zéro, la question part sans réponse
  useEffect(() => {
    if (!s || s.finished) return;
    const t = window.setInterval(() => {
      const l = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000));
      setLeft(l);
      if (l <= 0) send(picked);
    }, 250);
    return () => window.clearInterval(t);
  }, [s, send, picked]);

  const start = async () => {
    setBusy(true); setErr('');
    const { data, error } = await supabase.rpc('proj_boss_start', { p_item: itemId });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    sent.current = -1; apply(data as BossState);
  };

  const back = `/cours/${itemId}`;
  const head = (
    <header className="pb-bar">
      <span className="pb-hx" aria-hidden="true">✦</span>
      <div><span className="pb-k">LE BOSS · ÉPREUVE MACHINE</span><h1>{s?.item.title ?? title}</h1></div>
      {s && !s.finished && <div className={`pb-timer ${left <= 15 ? 'hot' : ''}`} role="timer" aria-label={`${left} secondes`}><b>{mmss(left)}</b><span>QUESTION {s.cur + 1} / {s.n}</span></div>}
      <a className="pb-x" href={back} aria-label="Retour au projet">✕</a>
    </header>
  );

  /* ---------- fin ---------- */
  if (s?.finished) return (
    <div className="pb"><style>{CSS}</style>{head}
      <section className={`pb-pn pb-end ${s.passed ? 'win' : 'ko'}`}>
        <span className="pb-big" aria-hidden="true">{s.passed ? '✦' : '◇'}</span>
        <h2>{s.passed ? 'Boss vaincu' : 'Pas encore'}</h2>
        {s.passed ? (
          <p>La machine te laisse passer. Dernière marche : 3 corrections orales par tes pairs, sans support. Quand elles sont réussies, le projet est validé et ton astre passe en Nova.</p>
        ) : (
          <>
            <p>Le boss tient encore. Les questions ratées sont dans ta révision du jour, mélangées aux autres : retravaille-les avec leur correction.{s.next_at ? <> Prochaine tentative à partir de <b>{when(s.next_at)}</b>.</> : null}</p>
            {s.weak.length > 0 && <div className="pb-weak"><span className="pb-k">THÈMES À RETRAVAILLER</span><div>{s.weak.map((w) => <span key={w}>{w}</span>)}</div></div>}
          </>
        )}
        <a className="pb-go" href={s.passed ? `${back}#etape-corrections` : `/cours/${itemId}/session?mode=revoir`}>{s.passed ? 'DEMANDER MES CORRECTIONS ›' : 'RÉVISER MAINTENANT ›'}</a>
        <a className="pb-ghost" href={back}>Retour au projet</a>
      </section>
    </div>
  );

  /* ---------- combat ---------- */
  if (s?.question) {
    const q = s.question;
    const toggle = (l: string) => setPicked((o) => (o.includes(l) ? o.filter((x) => x !== l) : [...o, l].sort()));
    return (
      <div className="pb"><style>{CSS}</style>{head}
        <div className="pb-track" aria-hidden="true">{Array.from({ length: s.n }, (_, k) => <i key={k} className={k < s.cur ? 'd' : k === s.cur ? 'c' : ''} />)}</div>
        <div className="pb-clock" aria-hidden="true"><i style={{ width: `${(left / s.per_q) * 100}%` }} className={left <= 15 ? 'hot' : ''} /></div>
        <section className="pb-pn pb-q">
          {q.theme && <span className="pb-k">{q.theme.toUpperCase()}</span>}
          <p className="pb-stem">{q.stem}</p>
          <span className="pb-dim">Une ou plusieurs réponses justes. Pas de retour en arrière.</span>
          <div className="pb-opts" role="group" aria-label="Propositions">
            {q.options.map((o) => (
              <button key={o.letter} type="button" className={picked.includes(o.letter) ? 'on' : ''} aria-pressed={picked.includes(o.letter)} onClick={() => toggle(o.letter)} disabled={busy}>
                <span className="l">{o.letter.toUpperCase()}</span><span className="t">{o.text}</span>
              </button>
            ))}
          </div>
          <div className="pb-row">
            <button type="button" className="pb-go" disabled={busy || !picked.length} onClick={() => send(picked)}>{s.cur + 1 < s.n ? 'VALIDER ET CONTINUER ›' : 'VALIDER ET TERMINER ›'}</button>
            <button type="button" className="pb-ghost" disabled={busy} onClick={() => { if (window.confirm('Passer cette question ? Elle comptera comme ratée.')) send([]); }}>Je ne sais pas</button>
          </div>
        </section>
        {err && <p className="pb-warn">{err}</p>}
      </div>
    );
  }

  /* ---------- avant le combat ---------- */
  return (
    <div className="pb"><style>{CSS}</style>{head}
      <section className="pb-pn pb-intro">
        <h2>Prêt à affronter le boss ?</h2>
        <ul className="pb-rules">
          <li><b>{info?.n ?? 20} questions</b> tirées au hasard dans les QCM et les annales du projet.</li>
          <li><b>{mmss(info?.per_q ?? 90)} par question</b>, sans retour en arrière. À zéro, la question part sans réponse.</li>
          <li><b>Ni correction ni note</b> : à la fin, seulement « vaincu » ou « pas encore », et les thèmes à retravailler.</li>
          <li>Il faut <b>{info?.pass ?? 80} %</b> de bonnes réponses. Une tentative par {info?.wait_h ?? 24} h.</li>
          <li>Fermer la page ne met pas le chrono en pause.</li>
        </ul>
        {err && <p className="pb-warn">{err}</p>}
        {info?.passed ? <a className="pb-go" href={`${back}#etape-corrections`}>BOSS DÉJÀ VAINCU · CORRECTIONS ›</a>
          : info?.next_at ? <p className="pb-warn">Prochaine tentative à partir de {when(info.next_at)}.</p>
          : <button type="button" className="pb-go" disabled={busy || !info} onClick={start}>LANCER LE COMBAT ›</button>}
      </section>
    </div>
  );
}

const CSS = `
.pb{max-width:980px;margin:0 auto;padding:24px 28px 60px;display:flex;flex-direction:column;gap:16px;color:#EAF3FC;font-family:Inter,sans-serif}
.pb-k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#FAC775}
.pb-dim{font-size:12.5px;color:#9DBDDC}
.pb-warn{margin:0;color:#F5C77E;font-size:13.5px}
.pb-pn{display:flex;flex-direction:column;gap:14px;padding:22px 24px;background:rgba(11,37,64,.92);box-shadow:inset 0 0 0 1px #17375A;clip-path:polygon(0 0,calc(100% - 16px) 0,100% 16px,100% 100%,16px 100%,0 calc(100% - 16px))}
.pb-pn h2{margin:0;font:700 26px 'Space Grotesk',Inter,sans-serif}
.pb-bar{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:18px;align-items:center;padding:16px 20px;background:linear-gradient(90deg,rgba(239,159,39,.24),rgba(11,37,64,.92) 60%);box-shadow:inset 0 0 0 1px rgba(250,199,117,.5);clip-path:polygon(0 0,calc(100% - 18px) 0,100% 18px,100% 100%,18px 100%,0 calc(100% - 18px))}
.pb-bar h1{margin:2px 0 0;font:700 22px 'Space Grotesk',Inter,sans-serif}
.pb-hx{width:56px;height:50px;clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%);display:flex;align-items:center;justify-content:center;background:linear-gradient(160deg,#FAC775,#BA7517);font-size:24px;color:#3A2405}
.pb-timer{display:flex;flex-direction:column;align-items:flex-end}.pb-timer b{font:700 30px 'JetBrains Mono',monospace}.pb-timer span{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#FAC775}
.pb-timer.hot b{color:#F09595}
.pb-x{width:40px;height:40px;display:flex;align-items:center;justify-content:center;border:1px solid #24486E;color:#CFE3F7!important;text-decoration:none}
.pb-track{display:flex;gap:4px}.pb-track i{flex:1;height:6px;background:#17375A}.pb-track i.d{background:#85B7EB}.pb-track i.c{background:#FAC775}
.pb-clock{height:4px;background:#17375A}.pb-clock i{display:block;height:100%;background:#FAC775;transition:width .25s linear}.pb-clock i.hot{background:#E24B4A}
.pb-stem{margin:0;font:600 20px/1.45 'Space Grotesk',Inter,sans-serif;white-space:pre-line}
.pb-stem img,.pb-opts img{max-width:100%;height:auto}
.pb-opts{display:flex;flex-direction:column;gap:8px}
.pb-opts button{display:grid;grid-template-columns:34px minmax(0,1fr);gap:12px;align-items:center;text-align:left;padding:12px 14px;min-height:52px;background:rgba(6,24,43,.6);border:1px solid #24486E;color:#EAF3FC;font:500 15px/1.45 Inter,sans-serif;cursor:pointer}
.pb-opts button:hover:not(:disabled){border-color:#85B7EB}
.pb-opts button:focus-visible{outline:2px solid #FFFFFF;outline-offset:2px}
.pb-opts button.on{border-color:#FAC775;background:rgba(239,159,39,.16)}
.pb-opts .l{width:30px;height:30px;display:flex;align-items:center;justify-content:center;border:1px solid #24486E;font:700 13px 'JetBrains Mono',monospace;color:#CFE3F7}
.pb-opts button.on .l{background:#FAC775;border-color:#FAC775;color:#3A2405}
.pb-row{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
.pb-go{align-self:flex-start;min-height:52px;padding:0 26px;border:none;cursor:pointer;display:inline-flex;align-items:center;background:linear-gradient(180deg,#FFFFFF,#CFE3F7);color:#0B2540!important;font:700 12.5px 'JetBrains Mono',monospace;letter-spacing:.14em;clip-path:polygon(14px 0,100% 0,calc(100% - 14px) 100%,0 100%);text-decoration:none}
.pb-go:disabled{background:#17375A;color:#6F8FB0!important;cursor:default}
.pb-go:focus-visible,.pb-ghost:focus-visible{outline:2px solid #FFFFFF;outline-offset:2px}
.pb-ghost{align-self:flex-start;min-height:44px;padding:0 18px;background:transparent;border:1px solid #24486E;color:#CFE3F7!important;cursor:pointer;font:600 13px Inter,sans-serif;text-decoration:none;display:inline-flex;align-items:center}
.pb-rules{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:8px;font-size:14.5px;line-height:1.5;color:#CFE3F7}.pb-rules b{color:#FFFFFF}
.pb-end{align-items:center;text-align:center;padding:40px 32px}
.pb-end p{margin:0;max-width:620px;font-size:15px;line-height:1.6;color:#CFE3F7}.pb-end .pb-go,.pb-end .pb-ghost{align-self:center}
.pb-big{font-size:64px;line-height:1}
.pb-end.win{box-shadow:inset 0 0 0 1px rgba(250,199,117,.6);background:radial-gradient(circle at 50% 0,rgba(239,159,39,.22),rgba(11,37,64,.94) 60%)}.pb-end.win .pb-big{color:#FAC775;text-shadow:0 0 30px rgba(250,199,117,.7)}
.pb-end.ko .pb-big{color:#85B7EB}
.pb-weak{display:flex;flex-direction:column;gap:8px;align-items:center}.pb-weak div{display:flex;gap:6px;flex-wrap:wrap;justify-content:center}
.pb-weak div span{font:600 12.5px Inter,sans-serif;padding:6px 10px;border:1px solid rgba(133,183,235,.5);background:rgba(55,138,221,.14)}
`;
