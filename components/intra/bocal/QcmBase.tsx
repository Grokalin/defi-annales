'use client';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createClient } from '@/lib/supabase/client';
import { LETTERS, issueOf, plain, type Opt, type QRow } from '@/lib/cours';
import { CARD_CSS, CARD_FONTS, styleOf } from '../cours/cardStyles';
import PdfPage from '../cours/PdfPage';

export type QStat = { n: number; rate: number; picks: Record<string, number> | null };
export type Focus = { nonce: number; status?: Group; theme?: string; sel?: string; slide?: number | null };
export type Group = 'review' | 'live' | 'hidden';
export const groupOf = (s: string): Group => (s === 'validee' ? 'live' : s === 'archivee' ? 'hidden' : 'review');
const GROUPS: [Group, string][] = [['review', 'À relire'], ['live', 'En ligne'], ['hidden', 'Masqués']];
const TOUS = '__tous__';

/** Origine d'un QCM, en un mot. */
export const originOf = (q: QRow) => q.source?.trim() || (q.external_ref?.startsWith('anki:') ? 'Anki' : q.course_id ? 'Banque' : 'Manuel');

/** Base de QCM d'entraînement d'un projet : couverture du CM, statuts, édition, validation, aperçu. */
export default function QcmBase({ qs, themes, style, cm, pages, stats, focus, panel, bankOk, onPatch, onCreate, onRemove, onStatus, onAnki, onPaste, onBank }: {
  qs: QRow[]; themes: string[]; style: string | undefined; cm: { storage_path: string; title: string } | null; pages: number | null;
  stats: Record<string, QStat>; focus: Focus | null; panel: ReactNode | null; bankOk: boolean;
  onPatch: (id: string, p: Partial<QRow>, delay?: number) => void; onCreate: (slide: number | null, theme: string | null) => Promise<string | undefined>;
  onRemove: (id: string) => void; onStatus: (ids: string[], status: string) => void; onAnki: () => void; onPaste: () => void; onBank: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [group, setGroup] = useState<Group>(() => (qs.some((q) => groupOf(q.status) === 'review') ? 'review' : 'live'));
  const [theme, setTheme] = useState(TOUS);
  const [search, setSearch] = useState('');
  const [slide, setSlide] = useState<number | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [cmUrl, setCmUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!focus) return;
    if (focus.status) setGroup(focus.status);
    if (focus.theme !== undefined) setTheme(focus.theme);
    if (focus.slide !== undefined) setSlide(focus.slide);
    if (focus.sel) { setSel(focus.sel); const q = qs.find((x) => x.id === focus.sel); if (q) setGroup(groupOf(q.status)); }
    setSearch('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);
  useEffect(() => {
    if (!cm) return;
    supabase.storage.from('ressources').createSignedUrl(cm.storage_path, 3600).then(({ data }) => setCmUrl(data?.signedUrl ?? null));
  }, [supabase, cm]);
  useEffect(() => setConfirm(false), [sel]);

  // couverture du CM : nombre de QCM (non masqués) par diapo
  const perSlide = useMemo(() => {
    const m: Record<number, number> = {};
    qs.forEach((q) => { if (q.slide && groupOf(q.status) !== 'hidden') m[q.slide] = (m[q.slide] ?? 0) + 1; });
    return m;
  }, [qs]);
  const nSlides = pages ?? Math.max(0, ...qs.map((q) => q.slide ?? 0));
  const holes = Array.from({ length: nSlides }, (_, i) => i + 1).filter((n) => !perSlide[n]).length;

  const count = (g: Group) => qs.filter((q) => groupOf(q.status) === g).length;
  const shown = qs.filter((q) => groupOf(q.status) === group
    && (theme === TOUS || (q.theme?.trim() || 'Général') === theme)
    && (slide === null || q.slide === slide)
    && (!search.trim() || plain(q.stem).toLowerCase().includes(search.trim().toLowerCase())));
  const ready = qs.filter((q) => q.status === 'brouillon' && !issueOf(q));
  const cur = qs.find((q) => q.id === sel && shown.includes(q)) ?? shown[0] ?? null;
  const st = cur ? stats[cur.id] : undefined;
  const issue = cur ? issueOf(cur) : '';
  const g = cur ? groupOf(cur.status) : 'review';

  const setOpts = (q: QRow, options: Opt[], correct = q.correct) => {
    const map: Record<string, string> = {};
    const re = options.map((o, i) => { map[o.letter] = LETTERS[i]; return { letter: LETTERS[i], text: o.text }; });
    onPatch(q.id, { options: re, correct: correct.map((c) => map[c]).filter(Boolean).sort() });
  };
  const create = async () => {
    const id = await onCreate(slide, theme !== TOUS && theme !== 'Général' ? theme : null);
    if (id) { setGroup('review'); setSearch(''); setSel(id); }
  };
  const info = (q: QRow) => {
    const s = stats[q.id];
    const gq = groupOf(q.status);
    if (gq === 'review') { const is = issueOf(q); return q.status === 'signalee' ? { t: 'Signalé par les étudiants', c: 'bad' } : is ? { t: is, c: 'bad' } : { t: 'Prêt à valider', c: 'ok' }; }
    if (gq === 'hidden') return { t: 'Masqué', c: 'dim' };
    if (!s) return { t: 'Pas encore joué', c: 'dim' };
    const sus = s.n >= 10 && s.rate < 25;
    return { t: `${s.rate} % de réussite · ${s.n} rép.${sus ? ' · suspect' : ''}`, c: sus ? 'low' : 'dim' };
  };
  const trap = cur && st?.picks ? Object.entries(st.picks).filter(([l]) => !cur.correct.includes(l)).sort((a, b) => b[1] - a[1])[0] : undefined;

  return (
    <div className="qb">
      <style>{CARD_FONTS}</style>
      <style>{CARD_CSS}</style>
      <style>{CSS}</style>

      {nSlides > 0 && (
        <section className="n-card qb-cov">
          <div className="qb-covh">
            <span className="k">COUVERTURE DU CM{cm ? ` · ${cm.title.toUpperCase()}` : ''} · {nSlides} DIAPOS</span>
            <span className="lg"><span><i className="c0" />aucun QCM</span><span><i className="c1" />1–2</span><span><i className="c3" />3 et plus</span></span>
            <span className="holes">{holes ? <><b>{holes} diapo{holes > 1 ? 's' : ''}</b> sans QCM</> : 'Tout le CM est couvert ✓'}</span>
          </div>
          <div className="qb-cells" style={{ gridTemplateColumns: `repeat(${Math.min(nSlides, 60)}, minmax(0, 1fr))` }}>
            {Array.from({ length: nSlides }, (_, i) => i + 1).map((n) => {
              const c = perSlide[n] ?? 0;
              return <button key={n} type="button" className={`cell ${c === 0 ? 'c0' : c < 3 ? 'c1' : 'c3'} ${slide === n ? 'sel' : ''}`} title={`Diapo ${n} · ${c} QCM`} aria-label={`Diapo ${n}, ${c} QCM`} aria-pressed={slide === n} onClick={() => setSlide(slide === n ? null : n)}>{n}</button>;
            })}
          </div>
          {!pages && <span className="bc-dim small">Ajoute le CM en PDF dans l&apos;Holodex pour voir toutes ses diapos.</span>}
          {slide !== null && (
            <div className="qb-covf">Diapo <b>{slide}</b> · {perSlide[slide] ?? 0} QCM
              <button type="button" className="ca-link" onClick={() => setSlide(null)}>Retirer le filtre</button>
              <button type="button" className="bc-mini pri" onClick={create}>+ QCM sur cette diapo</button>
            </div>
          )}
        </section>
      )}

      <div className="qb-bar">
        <div className="qb-st" role="tablist" aria-label="Statut">
          {GROUPS.map(([id, l]) => (
            <button key={id} type="button" role="tab" aria-selected={group === id} className={`${id} ${group === id ? 'on' : ''}`} onClick={() => setGroup(id)}><i />{l} · {count(id)}</button>
          ))}
        </div>
        <select className="bc-input qb-th" value={theme} onChange={(e) => setTheme(e.target.value)} aria-label="Thème">
          <option value={TOUS}>Tous les thèmes</option>
          {Array.from(new Set([...themes, ...qs.map((q) => q.theme?.trim() || 'Général')])).sort((a, b) => a.localeCompare(b, 'fr')).map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <input className="bc-input qb-search" type="search" placeholder="Chercher un QCM…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Chercher un QCM" />
        <span className="qb-sp" />
        {group === 'review' && ready.length > 0 && <button type="button" className="bc-btn qb-ok" onClick={() => onStatus(ready.map((q) => q.id), 'validee')}>Valider les {ready.length} prêts ✓</button>}
        <button type="button" className="bc-mini" onClick={onAnki}>Importer un deck Anki</button>
        <button type="button" className="bc-mini" onClick={onPaste}>Coller un sujet</button>
        {bankOk && <button type="button" className="bc-mini" onClick={onBank}>Depuis la banque</button>}
        <button type="button" className="bc-btn" onClick={create}>+ Nouveau QCM</button>
      </div>

      {panel ? <section className="n-card qb-panel">{panel}</section> : (
        <div className="qb-grid">
          <aside className="n-card qb-list">
            {!shown.length && <p className="bc-dim small">{group === 'review' ? 'Rien à relire. Importe un deck ou crée un QCM.' : group === 'live' ? 'Aucun QCM en ligne ici.' : 'Aucun QCM masqué.'}</p>}
            <ul>
              {shown.map((q) => {
                const i = info(q);
                return (
                  <li key={q.id}><button type="button" className={cur?.id === q.id ? 'on' : ''} onClick={() => setSel(q.id)}>
                    <span className={`dot ${groupOf(q.status)} ${q.status === 'signalee' ? 'flag' : ''}`} aria-hidden="true" />
                    <span className="tx"><b>{plain(q.stem) || <i>Énoncé à écrire</i>}</b>
                      <span className="mt">{q.theme && <em className="th">{q.theme.toUpperCase()}</em>}<em className="org">{originOf(q)}</em><em className="sl">{q.slide ? `D${q.slide}` : 'sans diapo'}</em><span className={i.c}>{i.t}</span></span>
                    </span>
                  </button></li>
                );
              })}
            </ul>
          </aside>

          {cur ? (
            <section className="n-card qb-ed" key={cur.id}>
              <div className="qb-sbar">
                <span className={`badge ${g}`}>{g === 'review' ? (cur.status === 'signalee' ? 'SIGNALÉ' : 'À RELIRE') : g === 'live' ? 'EN LIGNE' : 'MASQUÉ'}</span>
                <span className="bc-dim small">{g === 'review' ? 'Invisible pour les étudiants tant que tu ne valides pas' : g === 'live' ? 'Joué par les étudiants inscrits' : 'Retiré du jeu, historique conservé'}</span>
                <span className="qb-sp" />
                {g === 'review' && <button type="button" className="bc-btn qb-ok" disabled={!!issue} onClick={() => onStatus([cur.id], 'validee')}>Valider · mettre en ligne ✓</button>}
                {g === 'live' && <button type="button" className="bc-mini" onClick={() => onStatus([cur.id], 'archivee')}>Masquer</button>}
                {g === 'hidden' && <button type="button" className="bc-mini" disabled={!!issue} onClick={() => onStatus([cur.id], 'validee')}>Remettre en ligne</button>}
              </div>
              {issue && <p className="qb-alert">⚠ {issue}</p>}
              {g !== 'review' && st && <div className="qb-stat"><span><b>{st.rate} %</b> de réussite</span><span><b>{st.n}</b> réponse{st.n > 1 ? 's' : ''}</span>{trap && trap[1] > 0 && <span>Piège le plus coché : <b>{trap[0].toUpperCase()} ({trap[1]} %)</b></span>}</div>}
              <label className="qb-f"><span>Énoncé</span><textarea className="bc-input" rows={3} value={cur.stem} placeholder="Écris l'énoncé…" autoFocus={!cur.stem} onChange={(e) => onPatch(cur.id, { stem: e.target.value })} /></label>
              <div className="qb-f"><span>Propositions · V / F pour la réponse</span>
                <ul className="qb-props">
                  {cur.options.map((o, i) => {
                    const ok = cur.correct.includes(o.letter);
                    const pct = st?.picks?.[o.letter];
                    return (
                      <li key={i} className={`${ok ? 'ok' : ''} ${o.text.trim() ? '' : 'empty'} ${!ok && pct != null && pct >= 30 ? 'pk' : ''}`}>
                        <span className="L">{o.letter.toUpperCase()}</span>
                        <input className="bc-input" value={o.text} placeholder="Proposition manquante" aria-label={`Proposition ${o.letter.toUpperCase()}`}
                          onChange={(e) => setOpts(cur, cur.options.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} />
                        <button type="button" className={`vf ${ok ? 'v' : ''}`} aria-pressed={ok} aria-label={`${o.letter.toUpperCase()} ${ok ? 'juste' : 'fausse'}`}
                          onClick={() => onPatch(cur.id, { correct: ok ? cur.correct.filter((c) => c !== o.letter) : [...cur.correct, o.letter].sort() }, 0)}>{ok ? 'V' : 'F'}</button>
                        <span className="pct" title="Part de la promo qui coche cette proposition">{pct != null && g !== 'review' ? `${pct} %` : ''}</span>
                        <button type="button" className="x" aria-label={`Retirer ${o.letter.toUpperCase()}`} onClick={() => setOpts(cur, cur.options.filter((_, k) => k !== i), cur.correct.filter((c) => c !== o.letter))}>×</button>
                      </li>
                    );
                  })}
                </ul>
                {cur.options.length < 6 && <button type="button" className="ca-link" onClick={() => setOpts(cur, [...cur.options, { letter: LETTERS[cur.options.length], text: '' }])}>+ Proposition</button>}
              </div>
              <label className="qb-f"><span>Correction</span><textarea className="bc-input" rows={2} value={cur.correction ?? ''} placeholder="Pourquoi les propositions sont justes ou fausses…" onChange={(e) => onPatch(cur.id, { correction: e.target.value || null })} /></label>
              <div className="qb-three">
                <label className="qb-f"><span>Thème</span>
                  <input className="bc-input" list="qb-themes" value={cur.theme ?? ''} placeholder="ex. Épilepsie" onChange={(e) => onPatch(cur.id, { theme: e.target.value || null })} />
                  <datalist id="qb-themes">{themes.map((t) => <option key={t} value={t} />)}</datalist>
                </label>
                <label className="qb-f"><span>Diapo du CM</span><input className="bc-input mono" type="number" min={1} value={cur.slide ?? ''} placeholder="ex. 23" onChange={(e) => onPatch(cur.id, { slide: e.target.value ? Math.max(1, parseInt(e.target.value, 10) || 1) : null })} /></label>
                <div className="qb-f"><span>Origine</span><span className="orig">{originOf(cur)}</span></div>
              </div>
              <div className="qb-foot">
                {confirm ? <span className="qb-conf">Supprimer définitivement ce QCM{st ? ` et ses ${st.n} réponses` : ''} ?<button type="button" className="bc-mini" onClick={() => setConfirm(false)}>Non</button><button type="button" className="bc-mini danger" onClick={() => onRemove(cur.id)}>Oui, supprimer</button></span>
                  : <button type="button" className="bc-mini danger" onClick={() => setConfirm(true)}>Supprimer</button>}
                <span className="bc-dim small">{g === 'live' ? 'Les modifications sont en ligne tout de suite' : 'Enregistré automatiquement'}</span>
              </div>
            </section>
          ) : <section className="n-card qb-ed"><p className="bc-dim">Sélectionne ou crée un QCM.</p></section>}

          <aside className="n-card qb-prev">
            <div className="qb-ph"><span className="k">APERÇU ÉTUDIANT</span><span className="bc-dim small">Style du projet : <b className="w">{styleOf(style).replace(/^./, (c) => c.toUpperCase())}</b></span></div>
            {cur && (
              <div className={`qc t-${styleOf(style)} qb-sheet`}>
                <span className="deco" aria-hidden="true" />
                <span className="qk">QCM{cur.theme ? ` · ${cur.theme.toUpperCase()}` : ''}</span>
                {cur.theme && <p className="qth">{cur.theme}</p>}
                <p className="stem">{cur.stem || 'Énoncé à écrire'}</p>
                <ul className="opts">
                  {cur.options.map((o) => {
                    const ok = cur.correct.includes(o.letter);
                    return <li key={o.letter}><span className={`opt ${o.text.trim() ? '' : 'empty'} ${ok ? 'ok' : 'dim'}`}><span className="L">{o.letter.toUpperCase()}</span><span>{o.text || 'proposition manquante'}</span><span className="mk">{ok ? '✓' : ''}</span></span></li>;
                  })}
                </ul>
                {cur.correction && <p className="corr">{cur.correction}</p>}
              </div>
            )}
            {cur?.slide && pages && cur.slide > pages ? <span className="qb-warn">La diapo {cur.slide} n&apos;existe pas : le CM a {pages} pages.</span>
            : cur?.slide && cmUrl ? (
              <>
                <PdfPage key={`${cur.slide}`} url={cmUrl} page={cur.slide} />
                <span className="bc-dim small">Diapo {cur.slide} du CM, pour vérifier le QCM contre le cours.</span>
              </>
            ) : <span className="bc-dim small">{cm ? 'Indique la diapo du CM pour la voir ici.' : 'Ajoute le CM dans l’Holodex pour voir la diapo de référence.'}</span>}
          </aside>
        </div>
      )}
    </div>
  );
}

const CSS = `
.qb{display:flex;flex-direction:column;gap:14px}
.qb .small{font-size:12px}.qb .w{color:#FFFFFF}
.qb .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.qb-cov{gap:10px!important;padding:16px 20px!important}
.qb-covh{display:flex;align-items:center;gap:18px;flex-wrap:wrap}
.qb-covh .lg{display:flex;gap:14px;font-size:12px;color:#9DBDDC}
.qb-covh .lg span{display:flex;align-items:center;gap:6px}.qb-covh .lg i{width:12px;height:12px;border-radius:3px}
.qb-covh .holes{margin-left:auto;font-size:13px;color:#F5C77E}
.qb-cells{display:grid;gap:3px}
.qb-cells .cell{all:unset;box-sizing:border-box;height:28px;border-radius:3px;cursor:pointer;font:700 9px 'JetBrains Mono',monospace;color:transparent;display:flex;align-items:center;justify-content:center}
.qb-cells .cell:hover,.qb-cells .cell:focus-visible{outline:2px solid #FFFFFF;color:#0B2540}
.qb .c0{background:transparent;box-shadow:inset 0 0 0 1.5px rgba(240,149,149,.55)}.qb-cells .cell.c0:hover{color:#F5B5B5}
.qb .c1{background:#24608F}.qb .c3{background:#85B7EB}
.qb-cells .cell.sel{outline:2px solid #EF9F27;color:#0B2540}.qb-cells .cell.c0.sel{color:#F5B5B5}
.qb-covf{display:flex;align-items:center;gap:12px;font-size:13px;color:#CFE3F7}
.bc-mini.pri{background:#FFFFFF;color:#0B2540;border-color:#FFFFFF}
.qb-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.qb-st{display:flex;gap:6px}
.qb-st button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:8px;min-height:36px;padding:0 14px;border-radius:999px;border:1px solid #24486E;color:#9DBDDC;font:600 13px Inter,sans-serif}
.qb-st button i{width:8px;height:8px;border-radius:50%}
.qb-st .review i{background:#EF9F27}.qb-st .live i{background:#3FCF8E}.qb-st .hidden i{background:#6F8FB0}
.qb-st button.on{background:#FFFFFF;border-color:#FFFFFF;color:#0B2540}
.qb-st button:focus-visible{outline:2px solid #85B7EB}
.qb-th{max-width:180px;min-height:36px}.qb-search{width:170px;min-height:36px}
.qb-sp{flex:1}
.bc-btn.qb-ok{background:#3FCF8E;border-color:#3FCF8E;color:#0B2540}
.qb .bc-btn:disabled,.qb .bc-mini:disabled{opacity:.35;cursor:default}
.bc-mini.danger{color:#F09595;border-color:rgba(240,149,149,.4)}
.qb-panel{padding:20px!important}
.qb-grid{display:grid;grid-template-columns:320px minmax(0,1fr) 380px;gap:14px;align-items:start}
.qb-list{padding:10px!important;gap:6px!important;max-height:calc(100vh - 200px);overflow:auto}
.qb-list ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:3px}
.qb-list li button{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:grid;grid-template-columns:12px minmax(0,1fr);gap:10px;padding:10px;border-radius:8px}
.qb-list li button:hover{background:#10304F}.qb-list li button.on{background:#17375A;box-shadow:inset 3px 0 0 #85B7EB}
.qb-list li button:focus-visible{outline:2px solid #85B7EB}
.qb .dot{width:9px;height:9px;border-radius:50%;margin-top:5px}
.qb .dot.review{background:#EF9F27}.qb .dot.live{background:#3FCF8E}.qb .dot.hidden{background:#6F8FB0}.qb .dot.flag{background:#F09595;box-shadow:0 0 0 3px rgba(240,149,149,.25)}
.qb .tx{display:flex;flex-direction:column;gap:5px;min-width:0}
.qb .tx b{font-size:13px;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.qb .mt{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:11px}
.qb .mt em{font:700 9.5px 'JetBrains Mono',monospace;font-style:normal}
.qb .mt .th{color:#85B7EB}.qb .mt .org{color:#9DBDDC;padding:1px 5px;border-radius:3px;background:#10304F}.qb .mt .sl{color:#F09595}
.qb .mt .ok{color:#7FD3A8}.qb .mt .bad{color:#EF9F27}.qb .mt .low{color:#F09595;font-weight:700}.qb .mt .dim{color:#6F8FB0}
.qb-ed{gap:14px!important}
.qb-sbar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid #17375A}
.qb .badge{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;padding:5px 9px;border-radius:4px}
.qb .badge.review{background:rgba(239,159,39,.16);color:#F5C77E}.qb .badge.live{background:rgba(63,207,142,.15);color:#7FD3A8}.qb .badge.hidden{background:#17375A;color:#9DBDDC}
.qb-warn{font-size:12px;color:#F5C77E}
.qb-alert{margin:0;padding:10px 14px;border-radius:8px;background:rgba(239,159,39,.12);color:#F5C77E;font-size:13px;font-weight:600}
.qb-stat{display:flex;gap:18px;flex-wrap:wrap;padding:10px 14px;border-radius:8px;background:#06182B;font-size:13px;color:#9DBDDC}
.qb-stat b{color:#FFFFFF;font-family:'JetBrains Mono',monospace}
.qb-f{display:flex;flex-direction:column;gap:6px}
.qb-f>span:first-child{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#9DBDDC;text-transform:uppercase}
.qb-f textarea{resize:vertical;font:500 14px/1.5 Inter,sans-serif}
.qb .mono{font-family:'JetBrains Mono',monospace}
.qb-props{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.qb-props li{display:grid;grid-template-columns:30px minmax(0,1fr) 44px 44px 24px;gap:8px;align-items:center}
.qb-props .L{width:30px;height:30px;display:flex;align-items:center;justify-content:center;border-radius:6px;font:700 12px 'JetBrains Mono',monospace;background:#17375A;color:#CFE3F7}
.qb-props li.ok .L{background:#3FCF8E;color:#0B2540}
.qb-props li.empty input{border-color:#EF9F27;border-style:dashed}
.qb-props .vf{height:34px;border-radius:8px;border:1px solid #24486E;background:transparent;font:700 13px 'JetBrains Mono',monospace;color:#6F8FB0;cursor:pointer}
.qb-props .vf.v{background:#3FCF8E;border-color:#3FCF8E;color:#0B2540}
.qb-props .pct{font:700 11px 'JetBrains Mono',monospace;color:#6F8FB0;text-align:right}
.qb-props li.pk .pct{color:#F09595}
.qb-props .x{all:unset;cursor:pointer;text-align:center;color:#6F8FB0;font-size:18px}.qb-props .x:hover{color:#F09595}
.qb-three{display:grid;grid-template-columns:minmax(0,1fr) 120px minmax(0,1fr);gap:14px}
.qb .orig{min-height:40px;display:flex;align-items:center;font-size:13px;color:#CFE3F7}
.qb-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:10px;border-top:1px solid #17375A}
.qb-conf{display:flex;align-items:center;gap:8px;font-size:13px;color:#F5B5B5}
.qb-prev{gap:12px!important;position:sticky;top:16px}
.qb-ph{display:flex;align-items:center;justify-content:space-between;gap:8px}
.qc.qb-sheet{padding:28px 22px 20px;--qf:600 16px/1.4 'Space Grotesk',Inter,sans-serif;--bf:500 12.5px/1.45 Inter,sans-serif}
.qc.qb-sheet.t-nephron{--qf:500 16px/1.4 Inter,sans-serif}
.qc.qb-sheet.t-papier{padding-left:50px!important;--qf:500 17px/1.4 Fraunces,Georgia,serif;--bf:400 13.5px/1.5 Fraunces,Georgia,serif}
.qb-sheet .opt{padding:7px 9px;grid-template-columns:22px minmax(0,1fr) 14px;cursor:default}
.qb-sheet .opt .L{width:20px;height:20px;font-size:10px}
.qb-sheet .stem{margin-bottom:12px}
.qc.t-epure.qb-sheet{--qf:700 15px/1.45 -apple-system,'Segoe UI',Roboto,sans-serif;--bf:400 13.5px/1.45 -apple-system,'Segoe UI',Roboto,sans-serif}
.qc.t-epure .qk{display:none}
.qb-sheet .qk{position:relative;display:inline-block;margin-bottom:10px;font:700 9px 'JetBrains Mono',monospace;letter-spacing:.12em;padding:4px 8px;background:var(--acc);color:#0B0B12}
.qb .pp{position:relative;min-height:120px;background:#FFFFFF;box-shadow:0 0 0 2px rgba(133,183,235,.4)}
.qb .pp canvas{display:block;width:100%;height:auto}
.qb .pp.load canvas,.qb .pp.fail canvas{display:none}
.qb .pp .sk{position:absolute;inset:0;background:linear-gradient(100deg,#E8EEF5 30%,#F6F9FC 50%,#E8EEF5 70%);background-size:300% 100%;animation:qbsk 1.4s linear infinite}
@keyframes qbsk{to{background-position:-150% 0}}
.qb .pp p{margin:0;padding:16px;color:#1B2B3C;font-size:12px}
.qb .pp .pg{position:absolute;right:6px;bottom:6px;font:700 10px 'JetBrains Mono',monospace;padding:2px 6px;background:rgba(11,37,64,.85);color:#FFFFFF}
@media (max-width:1250px){.qb-grid{grid-template-columns:280px minmax(0,1fr)}.qb-prev{grid-column:1/-1;position:static}}
`;
