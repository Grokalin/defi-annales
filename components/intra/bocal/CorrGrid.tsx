'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { plain } from '@/lib/fchtml';

type Notion = {
  id: string; item_id: string; position: number; theme: string | null; question: string; points: string[];
  source: string | null; slide: number | null; note_id: string | null; active: boolean; created_at: string;
};
type Fc = { id: string; front: string; back: string; theme: string | null; source: string | null; slide: number | null; position: number };
const COLS = 'id,item_id,position,theme,question,points,source,slide,note_id,active,created_at';

/** Le texte d'un verso, ligne par ligne (balises retirées, retours à la ligne gardés). */
function lines(html: string) {
  const t = (html || '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|li|tr|h\d)>/gi, '\n').replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
  return t.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
/**
 * Les points attendus d'une flashcard : ses lignes « - », « + », « • » ou numérotées
 * (les titres « # » sont laissés de côté) ; à défaut, ses lignes, et au pire tout le verso.
 */
export function pointsOf(back: string) {
  const ls = lines(back).filter((l) => !/^#/.test(l));
  const bullets = ls.filter((l) => /^([-+•*–]|\d+[.)])\s*/.test(l)).map((l) => l.replace(/^([-+•*–]+|\d+[.)])\s*/, '').replace(/\*\*/g, ''));
  const pick = (bullets.length >= 2 ? bullets : ls.map((l) => l.replace(/\*\*/g, ''))).filter((l) => l.length > 1);
  return (pick.length ? pick : [plain(back)]).map((l) => (l.length > 220 ? `${l.slice(0, 217)}…` : l)).slice(0, 8);
}

/** Bocal · la grille de notions d'un projet, pour les corrections par les pairs. */
export default function CorrGrid({ supabase, itemId, onCount, onError }: {
  supabase: SupabaseClient; itemId: string; onCount: (n: number) => void; onError: (m: string) => void;
}) {
  const [list, setList] = useState<Notion[] | null>(null);
  const [fcs, setFcs] = useState<Fc[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const load = useCallback(async () => {
    const [g, f] = await Promise.all([
      supabase.from('corr_grids').select(COLS).eq('item_id', itemId).order('position').order('created_at'),
      supabase.from('fc_notes').select('id,front,back,theme,source,slide,position').eq('item_id', itemId).eq('status', 'validee').order('position'),
    ]);
    if (g.error) { onError(/corr_grids|schema cache|does not exist/i.test(g.error.message) ? 'Lance 0044_corrections.sql dans Supabase › SQL Editor.' : g.error.message); setList([]); return; }
    setList((g.data ?? []) as Notion[]);
    setFcs((f.data ?? []) as Fc[]);
  }, [supabase, itemId, onError]);
  useEffect(() => { load(); }, [load]);
  const active = (list ?? []).filter((n) => n.active).length;
  useEffect(() => { if (list) onCount(active); }, [list, active, onCount]);

  const used = useMemo(() => new Set((list ?? []).map((n) => n.note_id).filter(Boolean)), [list]);
  const fresh = fcs.filter((f) => !used.has(f.id));

  const propose = async () => {
    if (!fresh.length) return;
    setBusy(true);
    const start = (list ?? []).length;
    const rows = fresh.map((f, i) => ({
      item_id: itemId, position: start + i, theme: f.theme, question: plain(f.front).slice(0, 400) || 'Question',
      points: pointsOf(f.back), source: f.source, slide: f.slide, note_id: f.id, active: true,
    }));
    for (let i = 0; i < rows.length; i += 100) {
      const { error } = await supabase.from('corr_grids').insert(rows.slice(i, i + 100));
      if (error) { setBusy(false); onError(error.message); return; }
    }
    setBusy(false);
    setNote(`${rows.length} notion${rows.length > 1 ? 's' : ''} ajoutée${rows.length > 1 ? 's' : ''} depuis les flashcards. Relis les points attendus, puis désactive celles qui ne se prêtent pas à l’oral.`);
    load();
  };
  const add = async () => {
    const { data, error } = await supabase.from('corr_grids').insert({ item_id: itemId, position: (list ?? []).length, question: 'Nouvelle question', points: ['Point attendu'] }).select(COLS).single();
    if (error) { onError(error.message); return; }
    setList((l) => [...(l ?? []), data as Notion]);
    setSel((data as Notion).id);
  };
  const patch = (id: string, p: Partial<Notion>) => {
    setList((l) => (l ?? []).map((n) => (n.id === id ? { ...n, ...p } : n)));
    clearTimeout(timers.current[id]);
    timers.current[id] = setTimeout(async () => {
      const { error } = await supabase.from('corr_grids').update(p).eq('id', id);
      if (error) onError(error.message);
    }, 500);
  };
  const remove = async (id: string) => {
    if (!window.confirm('Supprimer cette notion de la grille ?')) return;
    const { error } = await supabase.from('corr_grids').delete().eq('id', id);
    if (error) { onError(error.message); return; }
    setList((l) => (l ?? []).filter((n) => n.id !== id));
    setSel(null);
  };

  if (!list) return <p className="bc-dim">Chargement de la grille…</p>;
  const cur = list.find((n) => n.id === sel) ?? null;
  return (
    <div className="cg2">
      <style>{CSS}</style>
      <div className="cg2-intro">
        <div>
          <b>Grille de correction par les pairs</b>
          <p className="bc-dim">Chaque correction tire au hasard 12 notions actives (d’abord celles que l’étudiant n’a pas encore eues). Le correcteur lit la question, puis coche les points attendus que l’étudiant a dits. Il faut au moins 3 notions actives pour ouvrir les corrections ; 15 à 30, c’est mieux.</p>
        </div>
        <div className="cg2-act">
          <span className="cg2-n"><b>{active}</b> active{active > 1 ? 's' : ''}{list.length > active ? ` · ${list.length - active} désactivée${list.length - active > 1 ? 's' : ''}` : ''}</span>
          <button type="button" className="bc-btn" disabled={busy || !fresh.length} onClick={propose}
            title={fresh.length ? undefined : 'Toutes les flashcards en ligne sont déjà dans la grille'}>
            {busy ? 'Ajout…' : `Proposer depuis les flashcards${fresh.length ? ` (${fresh.length})` : ''}`}
          </button>
          <button type="button" className="bc-mini" onClick={add}>+ Notion à la main</button>
        </div>
      </div>
      {note && <p className="cg2-note" role="status">{note} <button type="button" className="bc-mini" onClick={() => setNote('')}>OK</button></p>}
      {!list.length ? (
        <p className="bc-dim">Aucune notion pour l’instant. {fcs.length ? 'Pars des flashcards en ligne : chaque carte devient une question, ses lignes « - » et « + » deviennent les points attendus.' : 'Mets d’abord des flashcards en ligne, ou ajoute des notions à la main.'}</p>
      ) : (
        <div className="cg2-body">
          <ul className="cg2-list">
            {list.map((n, i) => (
              <li key={n.id}>
                <button type="button" className={`${cur?.id === n.id ? 'on' : ''} ${n.active ? '' : 'off'}`} onClick={() => setSel(n.id)}>
                  <span className="i">{i + 1}</span>
                  <span className="t"><b>{n.question}</b><span>{n.theme ? `${n.theme} · ` : ''}{n.points.length} point{n.points.length > 1 ? 's' : ''}{n.note_id ? ' · flashcard' : ''}{n.active ? '' : ' · désactivée'}</span></span>
                </button>
              </li>
            ))}
          </ul>
          {cur ? (
            <section className="cg2-ed" key={cur.id}>
              <label>Question posée à l’oral
                <textarea className="bc-input" rows={2} value={cur.question} onChange={(e) => patch(cur.id, { question: e.target.value })} /></label>
              <label>Points attendus · un par ligne
                <textarea className="bc-input" rows={Math.max(4, cur.points.length + 1)} value={cur.points.join('\n')}
                  onChange={(e) => patch(cur.id, { points: e.target.value.split('\n').map((l) => l.trim()).filter(Boolean) })} /></label>
              <div className="cg2-row">
                <label>Thème<input className="bc-input" value={cur.theme ?? ''} onChange={(e) => patch(cur.id, { theme: e.target.value || null })} /></label>
                <label>Page du cours<input className="bc-input" type="number" min={1} value={cur.slide ?? ''} onChange={(e) => patch(cur.id, { slide: e.target.value ? Number(e.target.value) : null })} /></label>
              </div>
              <label>Source<input className="bc-input" value={cur.source ?? ''} onChange={(e) => patch(cur.id, { source: e.target.value || null })} /></label>
              <div className="cg2-row end">
                <label className="cg2-chk"><input type="checkbox" checked={cur.active} onChange={(e) => patch(cur.id, { active: e.target.checked })} /> Active (peut être tirée)</label>
                <span className="sp" />
                <button type="button" className="bc-mini" onClick={() => remove(cur.id)}>Supprimer</button>
              </div>
              {cur.note_id && <p className="bc-dim small">Notée « approximative » ou « absente », cette notion remet sa flashcard dans la révision du jour de l’étudiant corrigé.</p>}
            </section>
          ) : <p className="bc-dim cg2-pick">Choisis une notion pour relire sa question et ses points attendus.</p>}
        </div>
      )}
    </div>
  );
}

const CSS = `
.cg2{display:flex;flex-direction:column;gap:14px}
.cg2-intro{display:flex;gap:20px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
.cg2-intro>div:first-child{max-width:720px}.cg2-intro p{margin:4px 0 0}
.cg2-act{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cg2-n{font-size:13px;color:#9DBDDC}.cg2-n b{color:#FFFFFF;font-family:'JetBrains Mono',monospace}
.cg2-note{margin:0;padding:10px 14px;background:rgba(63,207,142,.1);box-shadow:inset 0 0 0 1px rgba(63,207,142,.45);font-size:13px;color:#EAF3FC}
.cg2-body{display:grid;grid-template-columns:minmax(0,380px) minmax(0,1fr);gap:16px;align-items:start}
.cg2-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;max-height:70vh;overflow:auto}
.cg2-list button{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:grid;grid-template-columns:28px minmax(0,1fr);gap:8px;align-items:start;padding:9px 10px;background:rgba(11,37,64,.7);box-shadow:inset 0 0 0 1px #17375A}
.cg2-list button:hover{box-shadow:inset 0 0 0 1px #3B6A9A}.cg2-list button.on{box-shadow:inset 0 0 0 1px #85B7EB;background:rgba(55,138,221,.14)}
.cg2-list button.off{opacity:.5}.cg2-list button:focus-visible{outline:2px solid #FFFFFF}
.cg2-list .i{font:700 11px 'JetBrains Mono',monospace;color:#6F8FB0;padding-top:2px}
.cg2-list .t{display:flex;flex-direction:column;gap:2px;min-width:0}.cg2-list b{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.cg2-list .t span{font-size:11.5px;color:#9DBDDC}
.cg2-ed{display:flex;flex-direction:column;gap:12px;padding:16px;background:rgba(11,37,64,.85);box-shadow:inset 0 0 0 1px #17375A}
.cg2-ed label{display:flex;flex-direction:column;gap:6px;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#85B7EB;text-transform:uppercase}
.cg2-ed textarea,.cg2-ed input:not([type=checkbox]){font:500 14px Inter,sans-serif;letter-spacing:0;text-transform:none}
.cg2-row{display:grid;grid-template-columns:minmax(0,1fr) 140px;gap:12px}.cg2-row.end{display:flex;align-items:center}
.cg2-row .sp{flex:1}
.cg2-ed .cg2-chk{flex-direction:row;align-items:center;gap:8px;font:600 13px Inter,sans-serif;letter-spacing:0;text-transform:none;color:#CFE3F7}
.cg2-pick{padding:20px}
@media (max-width:900px){.cg2-body{grid-template-columns:1fr}}
`;
