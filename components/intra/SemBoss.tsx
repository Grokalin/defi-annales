'use client';
import { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { UniInfo } from '@/lib/universe';

/* Le boss d'un anneau (ex. passage en externat) : un combat de QCM pris dans tous les projets de l'anneau.
   Chaque bonne réponse lui retire de la vie ; passé le seuil, l'anneau est franchi et le brouillard se lève. */

type Opt = { letter: string; text: string };
type Q = { id: string; kind: string; stem: string; options: Opt[]; single: boolean; project: string; color: string };
type Start = { session: string; ring: number; ring_name: string; direct: boolean; name: string; pass: number; xp: number; questions: Q[] };
type Ans = { errors: number; correct: string[]; correction: string | null; trap: string | null; hits: number; answered: number; total: number };
type Fin = { won: boolean; score: number; pass: number; xp: number; ring: number; front: number; front_name: string | null; hits?: number; total?: number };

export default function SemBoss({ sem, direct }: { sem: number; direct: boolean }) {   // sem : numéro de l'anneau
  const supabase = useMemo(() => createClient(), []);
  const [info, setInfo] = useState<UniInfo | null>(null);
  const [err, setErr] = useState('');
  const [s, setS] = useState<Start | null>(null);
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [ans, setAns] = useState<Ans | null>(null);
  const [hits, setHits] = useState(0);
  const [busy, setBusy] = useState(false);
  const [fin, setFin] = useState<Fin | null>(null);
  const [hit, setHit] = useState(0);

  useEffect(() => {
    supabase.rpc('my_universe').then(({ data, error }) => { if (error) setErr(error.message); else setInfo(data as UniInfo); });
  }, [supabase]);

  const set = info?.rings?.find((x) => x.ring === sem);
  const ringName = s?.ring_name ?? set?.name ?? `anneau ${sem}`;
  const name = s?.name ?? (set?.boss || `Gardien · ${ringName}`);
  const pass = s?.pass ?? (direct ? set?.direct ?? 80 : set?.pass ?? 70);
  const total = s?.questions.length ?? set?.questions ?? 20;
  const need = Math.max(1, Math.ceil((pass / 100) * total));
  const hp = Math.max(0, 1 - hits / need);
  const q = s?.questions[i];

  const start = async () => {
    setBusy(true); setErr('');
    const { data, error } = await supabase.rpc('ring_boss_start', { p_ring: sem, p_direct: direct });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    const d = data as Start;
    setS({ ...d, questions: (d.questions ?? []).map((x) => ({ ...x, options: (x.options ?? []).filter((o) => o.text?.trim()) })) });
  };
  const answer = async () => {
    if (!s || !q || busy) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('ring_boss_answer', { p_session: s.session, p_question: q.id, p_selected: picked });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    const a = data as Ans;
    setAns(a);
    if (Number(a.hits) > hits) setHit((h) => h + 1);
    setHits(Number(a.hits));
  };
  const finish = async () => {
    if (!s) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('ring_boss_finish', { p_session: s.session });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setFin(data as Fin);
  };
  const next = () => {
    if (!s) return;
    if (i + 1 >= s.questions.length) { finish(); return; }
    setI(i + 1); setPicked([]); setAns(null);
  };
  const toggle = (l: string) => {
    if (ans || !q) return;
    setPicked((p) => (q.single ? [l] : p.includes(l) ? p.filter((x) => x !== l) : [...p, l]));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!s || fin || (e.target as HTMLElement)?.closest?.('input, textarea')) return;
      if (e.key === 'Enter') { e.preventDefault(); if (ans) next(); else if (picked.length) answer(); }
      const k = e.key.toLowerCase();
      if (!ans && q?.options.some((o) => o.letter === k)) toggle(k);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const msg = (e: string) =>
    /un essai par jour/i.test(e) ? 'Défi direct : un seul essai par jour. Reviens demain, le boss t’attendra.'
      : /ne garde pas/i.test(e) ? 'Ce boss ne garde pas ton anneau : retourne à l’univers pour trouver le tien.'
      : /prépare/i.test(e) ? 'Ce boss se prépare : le bocal doit encore lui donner des QCM.'
      : /valide d'abord/i.test(e) ? 'Valide d’abord tous les projets de l’anneau, ou tente le défi direct depuis la porte.'
      : /PGRST|schema cache|could not find/i.test(e) ? 'Les boss d’anneau arrivent : le bocal doit encore lancer la migration 0027_univers_anneaux.sql.'
      : `Oups : ${e}`;

  return (
    <div className="sb">
      <style>{CSS}</style>
      <a className="sb-back" href="/holygraph">← L’univers</a>

      {/* l'arène */}
      <div className={`sb-arena ${s && !fin ? 'fight' : ''} ${fin ? (fin.won ? 'won' : 'lost') : ''}`}>
        <div className="sb-boss" key={hit} aria-hidden="true"><i /><span /></div>
        <div className="sb-bar" role="img" aria-label={`Vie du boss : ${Math.round(hp * 100)} %`}><span style={{ width: `${hp * 100}%` }} /></div>
        <span className="sb-k">{direct ? 'DÉFI DIRECT · ' : ''}BOSS · {ringName.toUpperCase()}</span>
        <h1>{name}</h1>
      </div>

      {err && <p className="sb-err">{msg(err)}</p>}

      {!s && !fin && !err && (
        <section className="sb-card intro">
          <div className="kv">
            <div><b>{set?.questions ?? 20}</b><span>QCM de tout l’anneau</span></div>
            <div><b>{pass} %</b><span>pour le vaincre</span></div>
            <div><b>+{set?.xp ?? 500}</b><span>XP</span></div>
          </div>
          <p>{direct
            ? 'Défi direct : tu n’as pas encore validé tous les projets de l’anneau. Si tu gagnes, l’anneau suivant s’ouvre quand même. Un seul essai par jour.'
            : 'Tu as allumé tous les astres de l’anneau. Chaque bonne réponse lui retire de la vie ; une réponse à une erreur près compte pour moitié.'}</p>
          <p className="dim">Quitter en cours de combat compte comme une défaite.</p>
          <button type="button" className="go" onClick={start} disabled={busy || !info}>{busy ? 'Le boss se lève…' : '⚔ Commencer le combat'}</button>
        </section>
      )}

      {s && q && !fin && (
        <section className="sb-card">
          <div className="sb-meta">
            <span className="proj"><i style={{ background: q.color }} />{q.project}</span>
            <span>{i + 1} / {s.questions.length}</span>
          </div>
          <div className="sb-prog"><span style={{ width: `${(100 * (i + (ans ? 1 : 0))) / s.questions.length}%` }} /></div>
          <p className="stem">{q.stem}</p>
          <div className="opts" role={q.single ? 'radiogroup' : 'group'}>
            {q.options.map((o) => {
              const sel = picked.includes(o.letter);
              const ok = ans?.correct.includes(o.letter);
              const cls = ans ? (ok ? 'ok' : sel ? 'ko' : 'off') : sel ? 'sel' : '';
              return (
                <button key={o.letter} type="button" className={`opt ${cls}`} onClick={() => toggle(o.letter)} aria-pressed={sel} disabled={!!ans}>
                  <b>{o.letter.toUpperCase()}</b><span>{o.text}</span>
                </button>
              );
            })}
          </div>
          {ans && (
            <div className={`res ${ans.errors === 0 ? 'y' : ans.errors === 1 ? 'h' : 'n'}`}>
              <b>{ans.errors === 0 ? 'Touché !' : ans.errors === 1 ? 'Éraflure : à une erreur près' : 'Raté'}</b>
              {ans.correction && <p>{ans.correction}</p>}
              {ans.trap && <p className="trap">{ans.trap}</p>}
            </div>
          )}
          <div className="acts">
            <button type="button" className="ghost" onClick={finish} disabled={busy}>Abandonner</button>
            {ans
              ? <button type="button" className="go" onClick={next} disabled={busy}>{i + 1 >= s.questions.length ? 'Fin du combat' : 'Question suivante'} →</button>
              : <button type="button" className="go" onClick={answer} disabled={busy || !picked.length}>Valider</button>}
          </div>
        </section>
      )}

      {fin && (
        <section className={`sb-card end ${fin.won ? 'won' : 'lost'}`}>
          <span className="sb-k">{fin.won ? 'BOSS VAINCU' : 'LE BOSS TIENT BON'}</span>
          <h2>{fin.won ? `L’anneau « ${ringName} » est franchi` : `${fin.score} % · il fallait ${fin.pass} %`}</h2>
          <div className="kv">
            <div><b>{fin.score} %</b><span>score</span></div>
            <div><b>{fin.pass} %</b><span>seuil</span></div>
            <div><b>+{fin.xp}</b><span>XP</span></div>
          </div>
          {fin.won ? (
            <>
              <p>{fin.front <= 6 && fin.front_name ? `Le brouillard se lève sur l’anneau « ${fin.front_name} ». De nouveaux astres t’attendent, et ton noyau continue de brûler.` : 'Tu as traversé tout l’univers. Il ne reste que la thèse.'}</p>
              <a className="go" href={fin.front <= 6 ? `/holygraph?leve=${fin.front}` : '/holygraph'}>Voir le brouillard se lever →</a>
            </>
          ) : (
            <>
              <p>{direct ? 'Le défi direct se retente demain. D’ici là, chaque projet validé te rapproche du combat dans les règles.' : 'Revois les projets où tu as hésité, puis reviens : le combat se retente quand tu veux.'}</p>
              <div className="acts">
                <a className="ghost" href="/holygraph">Retour à l’univers</a>
                {!direct && <a className="go" href={`/holygraph/boss/${sem}`}>Rejouer le combat</a>}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

const CSS = `
.sb{display:flex;flex-direction:column;align-items:center;gap:18px;color:#FFFFFF;font-family:Inter,system-ui,sans-serif;padding-bottom:30px}
.sb-back{align-self:flex-start;font:600 13px Inter,sans-serif;color:#85B7EB;text-decoration:none}
.sb-back:hover{color:#FFFFFF}
.sb-arena{display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center}
.sb-arena h1{margin:0;font-size:28px;letter-spacing:-.01em}
.sb-k{font:700 10.5px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#F5C77E}
.sb-boss{position:relative;width:130px;height:130px;display:flex;align-items:center;justify-content:center}
.sb-boss i{position:absolute;inset:18px;transform:rotate(45deg);background:radial-gradient(circle at 40% 35%,#FFE7A8,#EF9F27 45%,#8A3B0B 90%);box-shadow:0 0 40px rgba(239,159,39,.7),0 0 100px rgba(226,75,74,.35);animation:sbpulse 3s ease-in-out infinite}
.sb-boss span{position:absolute;inset:0;border-radius:50%;border:1.5px dashed rgba(245,199,126,.5);animation:sbspin 24s linear infinite}
.fight .sb-boss i{animation:sbpulse 3s ease-in-out infinite,sbhit .45s ease}
.won .sb-boss i{animation:sbdie 1.6s ease both}
@keyframes sbpulse{50%{box-shadow:0 0 60px rgba(239,159,39,1),0 0 120px rgba(226,75,74,.5)}}
@keyframes sbspin{to{transform:rotate(360deg)}}
@keyframes sbhit{0%{filter:brightness(2.4)}30%{translate:-6px 0}60%{translate:5px 0}100%{filter:none;translate:0 0}}
@keyframes sbdie{0%{opacity:1}40%{filter:brightness(2.5);transform:rotate(45deg) scale(1.25)}100%{opacity:0;transform:rotate(45deg) scale(.2)}}
.sb-bar{width:320px;max-width:80vw;height:10px;border-radius:5px;background:#10304F;overflow:hidden;box-shadow:inset 0 0 0 1px #24486E}
.sb-bar span{display:block;height:100%;background:linear-gradient(90deg,#E24B4A,#EF9F27);transition:width .6s cubic-bezier(.3,1.4,.5,1)}
.sb-err{margin:0;max-width:640px;padding:14px 16px;border-radius:8px;background:rgba(226,75,74,.12);border:1px solid rgba(226,75,74,.4);color:#F5C4B3;font-size:14px;line-height:1.5}
.sb-card{width:100%;max-width:720px;display:flex;flex-direction:column;gap:14px;padding:24px;border-radius:8px;background:rgba(11,37,64,.86);box-shadow:0 0 0 1px #24486E;clip-path:polygon(0 0,calc(100% - 22px) 0,100% 22px,100% 100%,22px 100%,0 calc(100% - 22px))}
.sb-card p{margin:0;font-size:14px;line-height:1.55;color:#CFE3F7}
.sb-card .dim{color:#7F9DBB;font-size:12.5px}
.sb-card h2{margin:0;font-size:24px}
.sb-card .kv{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.sb-card .kv div{display:flex;flex-direction:column;gap:2px;padding:12px 14px;border-radius:6px;background:#10304F}
.sb-card .kv b{font-size:20px}.sb-card .kv span{font-size:12px;color:#9DBDDC}
.sb-card .go,.sb-card .ghost{min-height:46px;padding:0 20px;border-radius:6px;border:none;font:700 14px Inter,sans-serif;display:inline-flex;align-items:center;justify-content:center;text-decoration:none;cursor:pointer}
.sb-card .go{background:#EF9F27;color:#3A2405}
.sb-card .go:hover{background:#F5C77E}
.sb-card .go:disabled{opacity:.5;cursor:default}
.sb-card .ghost{background:transparent;color:#CFE3F7;box-shadow:inset 0 0 0 1px #24486E}
.sb-card .ghost:hover{color:#FFFFFF;box-shadow:inset 0 0 0 1px #85B7EB}
.sb-card .acts{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
.sb-meta{display:flex;justify-content:space-between;font:700 11px 'JetBrains Mono',monospace;letter-spacing:.06em;color:#9DBDDC}
.sb-meta .proj{display:flex;align-items:center;gap:8px;text-transform:uppercase}
.sb-meta .proj i{width:9px;height:9px;border-radius:50%}
.sb-prog{height:4px;border-radius:2px;background:#06182B;overflow:hidden}.sb-prog span{display:block;height:100%;background:#378ADD;transition:width .4s}
.sb-card .stem{font-size:17px;line-height:1.5;color:#FFFFFF;white-space:pre-wrap}
.sb-card .opts{display:flex;flex-direction:column;gap:8px}
.sb-card .opt{display:flex;align-items:flex-start;gap:12px;min-height:48px;padding:12px 14px;border-radius:6px;border:none;background:#10304F;color:#FFFFFF;font:500 14.5px/1.45 Inter,sans-serif;text-align:left;cursor:pointer;box-shadow:inset 0 0 0 1px #17375A;transition:background .15s,box-shadow .15s}
.sb-card .opt b{flex:none;width:24px;height:24px;border-radius:5px;display:flex;align-items:center;justify-content:center;background:#17375A;font:700 12px 'JetBrains Mono',monospace}
.sb-card .opt:hover:not(:disabled){box-shadow:inset 0 0 0 1px #85B7EB}
.sb-card .opt.sel{box-shadow:inset 0 0 0 2px #85B7EB;background:#17375A}.sb-card .opt.sel b{background:#85B7EB;color:#0B2540}
.sb-card .opt.ok{box-shadow:inset 0 0 0 2px #3FCF8E;background:rgba(63,207,142,.12)}.sb-card .opt.ok b{background:#3FCF8E;color:#0B2540}
.sb-card .opt.ko{box-shadow:inset 0 0 0 2px #E24B4A;background:rgba(226,75,74,.12)}.sb-card .opt.ko b{background:#E24B4A}
.sb-card .opt.off{opacity:.55}
.sb-card .opt:disabled{cursor:default}
.sb-card .res{display:flex;flex-direction:column;gap:6px;padding:12px 14px;border-radius:6px;background:#10304F}
.sb-card .res.y b{color:#7FD3A8}.sb-card .res.h b{color:#F5C77E}.sb-card .res.n b{color:#F09595}
.sb-card .res .trap{color:#F5C77E}
.sb-card.end.won{box-shadow:0 0 0 1px #EF9F27,0 0 40px rgba(239,159,39,.35)}
`;
