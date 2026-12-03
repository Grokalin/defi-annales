'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { LETTERS, plain, type AnnaleRow, type Opt } from '@/lib/cours';
import { CARD_CSS, CARD_FONTS, CARD_STYLES, styleOf, type CardStyle } from '../cours/cardStyles';

export type Draft = { id: string; item_id: string; title: string; file_name: string | null; style: string; created_at: string };
type DQ = {
  id: string; kind: 'annale' | 'entrainement'; annale_id: string | null; position: number; stem: string; options: Opt[]; correct: string[];
  correction: string | null; trap: string | null; theme: string | null; slide: number | null; exam_session: string | null; created_at: string; updated_at: string;
};
const COLS = 'id,kind,annale_id,position,stem,options,correct,correction,trap,theme,slide,exam_session,created_at,updated_at';

/** Ce qui empêche un QCM d'être publié, ou '' s'il est prêt. */
export function issueOf(q: Pick<DQ, 'stem' | 'options' | 'correct'>) {
  if (!q.stem.trim()) return 'Énoncé vide';
  if (q.options.length < 2) return 'Moins de 2 propositions';
  const filled = q.options.filter((o) => o.text.trim()).length;
  if (filled < q.options.length) return `${filled} proposition${filled > 1 ? 's' : ''} remplie${filled > 1 ? 's' : ''} sur ${q.options.length}`;
  if (!q.correct.length) return 'Aucune bonne réponse cochée';
  return '';
}

/** Relecture d'un deck importé avant de le publier sur l'intra : liste, édition, aperçu dans le style choisi. */
export default function DeckDraft({ draft, annales, themes, onPatchDraft, onPublished, onDeleted }: {
  draft: Draft; annales: AnnaleRow[]; themes: string[];
  onPatchDraft: (p: Partial<Draft>) => void; onPublished: (n: number) => void; onDeleted: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [qs, setQs] = useState<DQ[] | null>(null);
  const [err, setErr] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'fix' | 'mod'>('all');
  const [corr, setCorr] = useState(false);
  const [busy, setBusy] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [edited, setEdited] = useState<Set<string>>(new Set());
  const timers = useRef<Record<string, { t: ReturnType<typeof setTimeout>; patch: Record<string, unknown> }>>({});

  useEffect(() => {
    supabase.from('questions').select(COLS).eq('draft_id', draft.id).order('kind').order('position').order('created_at').then(({ data, error }) => {
      if (error) { setErr(error.message); return; }
      const list = (data as DQ[]).map((x) => ({ ...x, options: Array.isArray(x.options) ? x.options : [], correct: x.correct ?? [] }));
      setQs(list);
      setSel(list.find((x) => issueOf(x))?.id ?? list[0]?.id ?? null);
      setEdited(new Set(list.filter((x) => new Date(x.updated_at).getTime() - new Date(x.created_at).getTime() > 1500).map((x) => x.id)));
    });
  }, [supabase, draft.id]);

  const save = useCallback(async (id: string, patch: Record<string, unknown>) => {
    const { error } = await supabase.from('questions').update(patch).eq('id', id);
    if (error) setErr(error.message);
  }, [supabase]);
  const queue = useCallback((id: string, patch: Record<string, unknown>, delay = 500) => {
    const prev = timers.current[id];
    if (prev) clearTimeout(prev.t); else setBusy((n) => n + 1);
    const merged = { ...(prev?.patch ?? {}), ...patch };
    timers.current[id] = { patch: merged, t: setTimeout(async () => { delete timers.current[id]; await save(id, merged); setBusy((n) => n - 1); }, delay) };
  }, [save]);
  const flush = useCallback(async () => {
    const all = Object.entries(timers.current);
    timers.current = {};
    all.forEach(([, v]) => clearTimeout(v.t));
    await Promise.all(all.map(async ([id, v]) => { await save(id, v.patch); setBusy((n) => n - 1); }));
  }, [save]);
  useEffect(() => () => { Object.entries(timers.current).forEach(([id, v]) => { clearTimeout(v.t); save(id, v.patch); }); }, [save]);

  const patch = (id: string, p: Partial<DQ>, delay?: number) => {
    setQs((l) => l && l.map((q) => (q.id === id ? { ...q, ...p } : q)));
    setEdited((s) => new Set(s).add(id));
    queue(id, p as Record<string, unknown>, delay);
  };

  if (err) return <p className="bc-warn">{/draft_id|cours_drafts|schema cache/i.test(err) ? 'Lance la migration 0018_entrainement.sql dans Supabase › SQL Editor.' : err}</p>;
  if (!qs) return <p className="bc-dim">Ouverture du brouillon…</p>;

  const style = styleOf(draft.style);
  const bad = qs.filter((q) => issueOf(q));
  const shown = qs.filter((q) => filter === 'all' || (filter === 'fix' ? issueOf(q) : edited.has(q.id)));
  const cur = qs.find((q) => q.id === sel) ?? null;
  const idx = cur ? qs.indexOf(cur) : -1;
  const nAnn = qs.filter((q) => q.kind === 'annale').length;

  const setOpts = (q: DQ, options: Opt[], correct = q.correct) => {
    const map: Record<string, string> = {};
    const re = options.map((o, i) => { map[o.letter] = LETTERS[i]; return { letter: LETTERS[i], text: o.text }; });
    patch(q.id, { options: re, correct: correct.map((c) => map[c]).filter(Boolean).sort() });
  };
  const remove = async (q: DQ) => {
    clearTimeout(timers.current[q.id]?.t);
    if (timers.current[q.id]) { delete timers.current[q.id]; setBusy((n) => n - 1); }
    const { error } = await supabase.from('questions').delete().eq('id', q.id);
    if (error) { setErr(error.message); return; }
    const rest = qs.filter((x) => x.id !== q.id);
    setQs(rest);
    setSel(rest[Math.min(idx, rest.length - 1)]?.id ?? null);
  };
  const publish = async () => {
    setPublishing(true);
    await flush();
    const { data, error } = await supabase.rpc('bocal_publish_draft', { p_draft: draft.id });
    setPublishing(false);
    if (error) { setErr(error.message); return; }
    onPublished((data as { published: number }).published);
  };
  const del = async () => {
    Object.values(timers.current).forEach((v) => clearTimeout(v.t));
    timers.current = {};
    const { error } = await supabase.from('cours_drafts').delete().eq('id', draft.id);
    if (error) { setErr(error.message); return; }
    onDeleted();
  };

  return (
    <div className="dd">
      <style>{CARD_FONTS}</style>
      <style>{CARD_CSS}</style>
      <style>{CSS}</style>
      <div className="dd-bar">
        <span className="dd-chip">BROUILLON</span>
        <input className="dd-title" value={draft.title} aria-label="Nom du deck" onChange={(e) => onPatchDraft({ title: e.target.value })} />
        <span className="bc-dim small">{draft.file_name ? `importé de ${draft.file_name} · ` : ''}{qs.length} QCM{nAnn ? ` dont ${nAnn} d'annale` : ''}</span>
        <span className="dd-acts">
        <span className={`dd-info ${bad.length ? 'warn' : ''}`}>{busy ? 'Enregistrement…' : bad.length ? `${bad.length} QCM à corriger avant publication` : `${qs.length} QCM prêts`}</span>
        {confirmDel ? (
          <span className="dd-confirm">Supprimer le brouillon et ses {qs.length} QCM ?<button type="button" className="bc-mini" onClick={() => setConfirmDel(false)}>Non</button><button type="button" className="bc-mini danger" onClick={del}>Oui, supprimer</button></span>
        ) : <button type="button" className="bc-mini" onClick={() => setConfirmDel(true)}>Supprimer le brouillon</button>}
        <button type="button" className="bc-btn" disabled={!!bad.length || !qs.length || publishing} onClick={publish}>{publishing ? 'Publication…' : `Publier sur l’intra · ${qs.length} QCM`}</button>
        </span>
      </div>

      <div className="dd-grid">
        <aside className="n-card dd-list">
          <div className="dd-flt">
            {([['all', `Tous · ${qs.length}`], ['fix', `À corriger · ${bad.length}`], ['mod', `Modifiés · ${edited.size}`]] as const).map(([id, l]) => (
              <button key={id} type="button" className={filter === id ? 'on' : ''} onClick={() => setFilter(id)}>{l}</button>
            ))}
          </div>
          {!shown.length && <p className="bc-dim small">{filter === 'fix' ? 'Rien à corriger.' : 'Aucun QCM.'}</p>}
          <ul>
            {shown.map((q) => {
              const is = issueOf(q);
              return (
                <li key={q.id}>
                  <button type="button" className={q.id === sel ? 'on' : ''} onClick={() => setSel(q.id)}>
                    <span className="n">{String(qs.indexOf(q) + 1).padStart(3, '0')}</span>
                    <span className="t"><b>{plain(q.stem) || <i>Énoncé vide</i>}</b>
                      <span className="m">{q.kind === 'annale' ? <em className="ann">ANNALE {q.exam_session ?? ''}</em> : null}{q.theme && <em>{q.theme.toUpperCase()}</em>}<span className={is ? 'bad' : 'ok'}>{is || (edited.has(q.id) ? 'Modifié · prêt' : 'Prêt')}</span></span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {cur ? (
          <section className="n-card dd-ed" key={cur.id}>
            <div className="dd-eh"><span className="k">QCM {String(idx + 1).padStart(3, '0')}{cur.theme ? ` · ${cur.theme.toUpperCase()}` : ''}</span>
              <span className={`dd-org ${edited.has(cur.id) ? 'mod' : ''}`}>{edited.has(cur.id) ? 'MODIFIÉ' : 'ANKI · NON MODIFIÉ'}</span>
              <span className="dd-nav"><button type="button" className="bc-mini" disabled={idx <= 0} onClick={() => setSel(qs[idx - 1].id)} aria-label="QCM précédent">←</button><button type="button" className="bc-mini" disabled={idx >= qs.length - 1} onClick={() => setSel(qs[idx + 1].id)} aria-label="QCM suivant">→</button></span>
            </div>
            {issueOf(cur) && <p className="dd-alert">⚠ {issueOf(cur)}</p>}
            <label className="dd-f"><span>Énoncé</span><textarea className="bc-input" rows={3} value={cur.stem} onChange={(e) => patch(cur.id, { stem: e.target.value })} /></label>
            <div className="dd-f"><span>Propositions · V / F pour la réponse</span>
              <ul className="dd-props">
                {cur.options.map((o, i) => {
                  const ok = cur.correct.includes(o.letter);
                  return (
                    <li key={i} className={`${ok ? 'ok' : ''} ${o.text.trim() ? '' : 'empty'}`}>
                      <span className="L">{o.letter.toUpperCase()}</span>
                      <input className="bc-input" value={o.text} placeholder="Proposition manquante" aria-label={`Proposition ${o.letter.toUpperCase()}`}
                        onChange={(e) => setOpts(cur, cur.options.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} />
                      <button type="button" className={`vf ${ok ? 'v' : ''}`} aria-pressed={ok} aria-label={`${o.letter.toUpperCase()} ${ok ? 'juste' : 'fausse'}`}
                        onClick={() => patch(cur.id, { correct: ok ? cur.correct.filter((c) => c !== o.letter) : [...cur.correct, o.letter].sort() }, 0)}>{ok ? 'V' : 'F'}</button>
                      <button type="button" className="x" aria-label={`Retirer ${o.letter.toUpperCase()}`} onClick={() => setOpts(cur, cur.options.filter((_, k) => k !== i), cur.correct.filter((c) => c !== o.letter))}>×</button>
                    </li>
                  );
                })}
              </ul>
              {cur.options.length < 6 && <button type="button" className="ca-link" onClick={() => setOpts(cur, [...cur.options, { letter: LETTERS[cur.options.length], text: '' }])}>+ Proposition</button>}
            </div>
            <label className="dd-f"><span>Correction</span><textarea className="bc-input" rows={2} value={cur.correction ?? ''} onChange={(e) => patch(cur.id, { correction: e.target.value || null })} /></label>
            <div className="dd-two">
              <label className="dd-f"><span>Thème</span>
                <input className="bc-input" list="dd-themes" value={cur.theme ?? ''} placeholder="ex. Épilepsie" onChange={(e) => patch(cur.id, { theme: e.target.value || null })} />
                <datalist id="dd-themes">{themes.map((t) => <option key={t} value={t} />)}</datalist>
              </label>
              <label className="dd-f"><span>Diapo de référence (Holodex)</span><input className="bc-input" type="number" min={1} value={cur.slide ?? ''} placeholder="ex. 23" onChange={(e) => patch(cur.id, { slide: e.target.value ? Math.max(1, parseInt(e.target.value, 10) || 1) : null })} /></label>
            </div>
            <div className="dd-two">
              <div className="dd-f"><span>Origine</span>
                <span className="dd-seg">
                  <button type="button" className={cur.kind === 'entrainement' ? 'on' : ''} onClick={() => patch(cur.id, { kind: 'entrainement', annale_id: null, exam_session: null }, 0)}>QCM d&apos;entraînement</button>
                  <button type="button" className={cur.kind === 'annale' ? 'on' : ''} disabled={!annales.length} onClick={() => annales[0] && patch(cur.id, { kind: 'annale', annale_id: cur.annale_id ?? annales[0].id, exam_session: annales.find((a) => a.id === (cur.annale_id ?? annales[0].id))?.year ?? null }, 0)}>Annale</button>
                </span>
              </div>
              {cur.kind === 'annale' && (
                <label className="dd-f"><span>Année</span>
                  <select className="bc-input" value={cur.annale_id ?? ''} onChange={(e) => patch(cur.id, { annale_id: e.target.value, exam_session: annales.find((a) => a.id === e.target.value)?.year ?? null }, 0)}>
                    {annales.map((a) => <option key={a.id} value={a.id}>{a.year} · {a.label}</option>)}
                  </select>
                </label>
              )}
            </div>
            <div className="dd-foot"><button type="button" className="bc-mini danger" onClick={() => remove(cur)}>Retirer du deck</button><span className="bc-dim small">{busy ? 'Enregistrement…' : 'Enregistré automatiquement'}</span></div>
          </section>
        ) : <section className="n-card dd-ed"><p className="bc-dim">Ce brouillon est vide.</p></section>}

        <aside className="n-card dd-prev">
          <div className="dd-ph"><span className="k">APERÇU ÉTUDIANT</span><button type="button" className={`dd-corr ${corr ? 'on' : ''}`} aria-pressed={corr} onClick={() => setCorr((c) => !c)}>Corrigé</button></div>
          <div className="dd-styles" role="radiogroup" aria-label="Style des QCM">
            {CARD_STYLES.map((c) => (
              <button key={c.id} type="button" role="radio" aria-checked={style === c.id} className={style === c.id ? 'on' : ''} title={c.hint} onClick={() => onPatchDraft({ style: c.id as CardStyle })}>
                <span className={`swc swc-${c.id}`}>Aa</span><b>{c.label.toUpperCase()}</b>
              </button>
            ))}
          </div>
          {cur && (
            <div className={`qc t-${style} dd-sheet`}>
              <span className="deco" aria-hidden="true" />
              <span className="dd-qk">{cur.kind === 'annale' ? `ANNALE ${cur.exam_session ?? ''}` : 'QCM'}</span>
              <p className="stem">{cur.stem || 'Énoncé vide'}</p>
              <ul className="opts">
                {cur.options.map((o) => {
                  const ok = cur.correct.includes(o.letter);
                  return <li key={o.letter}><span className={`opt ${o.text.trim() ? '' : 'empty'} ${corr ? (ok ? 'ok' : 'dim') : ''}`}><span className="L">{o.letter.toUpperCase()}</span><span>{o.text || 'proposition manquante'}</span><span className="mk">{corr && ok ? '✓' : ''}</span></span></li>;
                })}
              </ul>
              {corr && cur.correction && <p className="corr">{cur.correction}</p>}
            </div>
          )}
          <span className="bc-dim small">Le style s&apos;applique à tout le projet à la publication.</span>
        </aside>
      </div>
    </div>
  );
}

const CSS = `
.dd{display:flex;flex-direction:column;gap:14px}
.dd .small{font-size:12px}
.dd .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.dd-bar{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.dd-chip{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;padding:5px 9px;border-radius:4px;background:#24486E;color:#CFE3F7}
.dd-title{all:unset;font:700 18px Inter,sans-serif;color:#FFFFFF;min-width:180px;max-width:360px;border-bottom:1px dashed transparent}
.dd-title:hover,.dd-title:focus{border-bottom-color:#24486E}
.dd-acts{margin-left:auto;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.dd-info{font:700 12px 'JetBrains Mono',monospace;color:#3FCF8E}.dd-info.warn{color:#EF9F27}
.dd-confirm{display:flex;align-items:center;gap:8px;font-size:13px;color:#F5B5B5}
.bc-mini.danger{color:#F09595;border-color:rgba(240,149,149,.4)}
.dd-grid{display:grid;grid-template-columns:300px minmax(0,1fr) 380px;gap:14px;align-items:start}
.dd-list{padding:14px!important;gap:10px!important;max-height:calc(100vh - 220px);overflow:auto}
.dd-flt{display:flex;gap:6px;flex-wrap:wrap}
.dd-flt button{all:unset;cursor:pointer;min-height:30px;padding:0 12px;border-radius:999px;border:1px solid #24486E;color:#9DBDDC;font:600 12px Inter,sans-serif;display:inline-flex;align-items:center}
.dd-flt button.on{background:#FFFFFF;border-color:#FFFFFF;color:#0B2540}
.dd-list ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:3px}
.dd-list li button{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:grid;grid-template-columns:30px minmax(0,1fr);gap:8px;padding:9px 10px;border-radius:8px}
.dd-list li button:hover{background:#10304F}.dd-list li button.on{background:#17375A;box-shadow:inset 3px 0 0 #85B7EB}
.dd-list li button:focus-visible{outline:2px solid #85B7EB}
.dd-list .n{font:700 11px 'JetBrains Mono',monospace;color:#6F8FB0;padding-top:2px}
.dd-list .t{display:flex;flex-direction:column;gap:5px;min-width:0}
.dd-list .t b{font-size:13px;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dd-list .m{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:11px}
.dd-list .m em{font:700 10px 'JetBrains Mono',monospace;font-style:normal;color:#85B7EB}.dd-list .m em.ann{color:#EF9F27}
.dd-list .m .ok{color:#7FD3A8}.dd-list .m .bad{color:#EF9F27}
.dd-ed{gap:14px!important}
.dd-eh{display:flex;align-items:center;gap:10px}
.dd-org{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;padding:4px 8px;border-radius:4px;background:#17375A;color:#9DBDDC}.dd-org.mod{background:rgba(239,159,39,.15);color:#F5C77E}
.dd-nav{margin-left:auto;display:flex;gap:6px}
.dd .bc-btn:disabled{opacity:.35;cursor:default}
.dd-alert{margin:0;padding:10px 14px;border-radius:8px;background:rgba(239,159,39,.12);color:#F5C77E;font-size:13px;font-weight:600}
.dd-f{display:flex;flex-direction:column;gap:6px}
.dd-f>span:first-child{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#9DBDDC;text-transform:uppercase}
.dd-f textarea{resize:vertical;font:500 14px/1.5 Inter,sans-serif}
.dd-props{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.dd-props li{display:grid;grid-template-columns:30px minmax(0,1fr) 44px 28px;gap:8px;align-items:center}
.dd-props .L{width:30px;height:30px;display:flex;align-items:center;justify-content:center;border-radius:6px;font:700 12px 'JetBrains Mono',monospace;background:#17375A;color:#CFE3F7}
.dd-props li.ok .L{background:#3FCF8E;color:#0B2540}
.dd-props li.empty input{border-color:#EF9F27;border-style:dashed}
.dd-props .vf{height:34px;border-radius:8px;border:1px solid #24486E;background:transparent;font:700 13px 'JetBrains Mono',monospace;color:#6F8FB0;cursor:pointer}
.dd-props .vf.v{background:#3FCF8E;border-color:#3FCF8E;color:#0B2540}
.dd-props .x{all:unset;cursor:pointer;text-align:center;color:#6F8FB0;font-size:18px}.dd-props .x:hover{color:#F09595}
.dd-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px}
.dd-seg{display:inline-flex;padding:3px;border-radius:999px;background:#06182B;align-self:flex-start}
.dd-seg button{all:unset;cursor:pointer;white-space:nowrap;min-height:30px;padding:0 14px;border-radius:999px;color:#9DBDDC;font:600 12px Inter,sans-serif;display:inline-flex;align-items:center}
.dd-seg button.on{background:#FFFFFF;color:#0B2540}.dd-seg button:disabled{opacity:.4;cursor:default}
.dd-foot{display:flex;align-items:center;justify-content:space-between;padding-top:10px;border-top:1px solid #17375A}
.dd-prev{gap:12px!important;position:sticky;top:16px}
.dd-ph{display:flex;align-items:center;justify-content:space-between}
.dd-corr{all:unset;cursor:pointer;min-height:28px;padding:0 12px;border-radius:999px;border:1px solid #24486E;color:#9DBDDC;font:600 12px Inter,sans-serif;display:inline-flex;align-items:center}
.dd-corr.on{background:#3FCF8E;border-color:#3FCF8E;color:#0B2540}
.dd-styles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.dd-styles button{all:unset;cursor:pointer;display:flex;flex-direction:column;gap:4px;padding:5px;border:1.5px solid #17375A;border-radius:6px}
.dd-styles button.on{border-color:#FFFFFF}.dd-styles button:focus-visible{outline:2px solid #85B7EB}
.dd-styles b{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.08em;color:#CFE3F7}
.swc{height:26px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;border-radius:3px}
.swc-suture{background:linear-gradient(160deg,#1A416A,#0B2540);color:#85B7EB}
.swc-nephron{background:radial-gradient(ellipse at 85% 0%,#127066,#082E2B);color:#3FCF8E}
.swc-papier{background:#F5EFE0;color:#B4442C;font-family:Fraunces,Georgia,serif}
.swc-neon{background:#0A0614;color:#FF4FD8;text-shadow:0 0 8px #FF4FD8}
.dd-sheet{padding:28px 22px 22px}
.qc.dd-sheet.t-papier{padding-left:50px!important}
.qc.dd-sheet{--qf:600 17px/1.4 'Space Grotesk',Inter,sans-serif;--bf:500 13px/1.45 Inter,sans-serif}
.qc.dd-sheet.t-nephron{--qf:500 17px/1.4 Inter,sans-serif}
.qc.dd-sheet.t-papier{--qf:500 18px/1.4 Fraunces,Georgia,serif;--bf:400 14px/1.5 Fraunces,Georgia,serif}
.dd-sheet .opt{padding:8px 10px;grid-template-columns:24px minmax(0,1fr) 16px;cursor:default}
.dd-sheet .opt .L{width:22px;height:22px;font-size:11px}
.dd-sheet .stem{margin-bottom:14px}
.dd-qk{position:relative;display:inline-block;margin-bottom:10px;font:700 9px 'JetBrains Mono',monospace;letter-spacing:.12em;padding:4px 8px;background:var(--acc);color:#0B0B12}
@media (max-width:1200px){.dd-grid{grid-template-columns:260px minmax(0,1fr)}.dd-prev{grid-column:1/-1;position:static}}
`;
