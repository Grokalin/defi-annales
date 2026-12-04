'use client';
import { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { SubjectRow, UERow } from '@/lib/ue';

/** Onglet « Projets » du bocal : tous les projets de l'univers, avec une recherche, pour ouvrir vite la page d'un projet. */
type Row = { id: string; ue_id: string; subject_id: string; title: string; star_name: string | null; visible: boolean; extra_ues?: string[]; requires?: string[]; parent_id: string | null; questions?: { count: number }[] };
const keyOf = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export default function ProjetsList() {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [ues, setUes] = useState<UERow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [placed, setPlaced] = useState<Set<string>>(new Set());
  const [center, setCenter] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [where, setWhere] = useState<'tous' | 'univers' | 'tiroir'>('tous');
  const [err, setErr] = useState('');

  useEffect(() => {
    (async () => {
      const cols = 'id,ue_id,subject_id,title,star_name,visible,extra_ues,requires,parent_id';
      const [i, u, s, h] = await Promise.all([
        supabase.from('ue_items').select(`${cols},questions(count)`).order('title').then(async (r) => (r.error ? supabase.from('ue_items').select(cols).order('title') : r)),
        supabase.from('ues').select('*'),
        supabase.from('ue_subjects').select('id,ue_id,name,color,position'),
        supabase.from('hg_universe').select('draft').eq('id', 1).maybeSingle(),
      ]);
      const e = i.error ?? u.error ?? s.error;
      if (e) { setErr(e.message); return; }
      setRows(i.data as unknown as Row[]); setUes(u.data as UERow[]); setSubjects(s.data as SubjectRow[]);
      const d = (h.data as { draft?: { pos?: Record<string, unknown>; center?: string | null } } | null)?.draft;
      setPlaced(new Set(Object.keys(d?.pos ?? {}))); setCenter(d?.center ?? null);
    })();
  }, [supabase]);

  const ueById = Object.fromEntries(ues.map((u) => [u.id, u]));
  const subById = Object.fromEntries(subjects.map((s) => [s.id, s]));
  const inUni = (r: Row) => placed.has(r.id) || r.id === center;
  const t = keyOf(q.trim());
  const shown = (rows ?? []).filter((r) => {
    if (where === 'univers' && !inUni(r)) return false;
    if (where === 'tiroir' && inUni(r)) return false;
    if (!t) return true;
    const u = ueById[r.ue_id];
    return keyOf(`${r.title} ${r.star_name ?? ''} ${subById[r.subject_id]?.name ?? ''} ${u && !u.hidden ? `${u.code} ${u.title}` : ''}`).includes(t);
  });
  const nUni = (rows ?? []).filter(inUni).length;

  return (
    <>
      <style>{CSS}</style>
      <section className="n-card bc-panel pl">
        <div className="pl-top">
          <label className="pl-search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un projet, une matière, une UE…" aria-label="Chercher un projet" />
          </label>
          <div className="bc-seg" role="group" aria-label="Filtrer">
            {([['tous', `Tous · ${rows?.length ?? 0}`], ['univers', `Dans l’univers · ${nUni}`], ['tiroir', `Dans le tiroir · ${(rows?.length ?? 0) - nUni}`]] as const).map(([k, l]) => (
              <button key={k} type="button" className={where === k ? 'on' : ''} onClick={() => setWhere(k)}>{l}</button>
            ))}
          </div>
          <a className="bc-btn pl-uni" href="/bocal/univers">Ouvrir le constructeur de l’univers →</a>
        </div>
        {err && <p className="bc-warn">Détail : {err}</p>}
        {!rows && !err && <p className="bc-dim">Chargement des projets…</p>}
        {rows && !rows.length && <p className="bc-dim">Aucun projet pour l’instant. Crée-les dans le constructeur de l’univers (double-clic dans l’univers) ou importe un plan Moodle.</p>}
        {rows && rows.length > 0 && (
          <div className="pl-list" role="list">
            {shown.map((r) => {
              const u = ueById[r.ue_id], sub = subById[r.subject_id];
              const tags = [u && !u.hidden ? `${u.code} · S${u.semester ?? 3}` : null, ...(r.extra_ues ?? []).map((id) => ueById[id]?.code)].filter(Boolean);
              const nq = r.questions?.[0]?.count;
              return (
                <a key={r.id} href={`/bocal/cours/${r.id}`} className={`pl-row ${r.visible ? '' : 'off'}`} role="listitem">
                  <i style={{ background: sub?.color ?? '#378ADD' }} aria-hidden="true" />
                  <span className="t"><b>{r.title}</b>{r.id === center && <em className="c">projet de départ</em>}<small>{sub?.name ?? 'Sans matière'}{tags.length ? ` · ${tags.join(' + ')}` : ''}</small></span>
                  {typeof nq === 'number' && <span className="n">{nq} QCM</span>}
                  <span className={`w ${inUni(r) ? 'in' : ''}`}>{inUni(r) ? 'Dans l’univers' : 'Tiroir'}</span>
                  <span className="go">Paramétrer →</span>
                </a>
              );
            })}
            {!shown.length && <p className="bc-dim">Aucun projet ne correspond.</p>}
          </div>
        )}
      </section>
    </>
  );
}

const CSS = `
.pl{gap:14px!important}
.pl-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pl-search{flex:1;min-width:260px;display:flex;align-items:center;gap:10px;min-height:42px;padding:0 12px;border-radius:6px;background:rgba(6,24,43,.8);box-shadow:inset 0 0 0 1px #24486E;color:#85B7EB}
.pl-search:focus-within{box-shadow:inset 0 0 0 1px #85B7EB}
.pl-search input{flex:1;min-width:0;border:none;background:transparent;color:#FFFFFF;font:14px Inter,sans-serif;outline:none}
.pl-uni{text-decoration:none;display:inline-flex;align-items:center}
.pl-list{display:flex;flex-direction:column;gap:4px}
.pl-row{display:flex;align-items:center;gap:12px;min-height:52px;padding:6px 14px;border-radius:8px;background:#10304F;color:#FFFFFF!important;text-decoration:none}
.pl-row:hover{background:#17375A}
.pl-row.off{opacity:.55}
.pl-row i{width:12px;height:12px;border-radius:50%;flex:none}
.pl-row .t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.pl-row .t b{font-size:14px;font-weight:600}
.pl-row .t small{font-size:12px;color:#9DBDDC}
.pl-row .t .c{font-style:normal;font:700 9.5px 'JetBrains Mono',monospace;letter-spacing:.1em;text-transform:uppercase;color:#F5C77E}
.pl-row .n{font:700 11px 'JetBrains Mono',monospace;color:#9DBDDC}
.pl-row .w{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.08em;text-transform:uppercase;padding:3px 8px;border-radius:4px;background:#17375A;color:#9DBDDC}
.pl-row .w.in{background:rgba(63,207,142,.15);color:#7FD3A8}
.pl-row .go{font:600 13px Inter,sans-serif;color:#85B7EB}
.pl-row:hover .go{color:#FFFFFF}
`;
