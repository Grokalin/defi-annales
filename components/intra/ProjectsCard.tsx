'use client';
import { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { STAR_LABEL, type Mastery } from '@/lib/cours';
import { STAR_CSS } from './cours/stars';

type Proj = { id: string; title: string; color: string; ue_code: string; mastery: Mastery; due: number; last_at: string | null };
const MAX = 5;

/** Accueil : les projets auxquels l'étudiant est inscrit, les plus urgents d'abord. */
export default function ProjectsCard() {
  const supabase = useMemo(() => createClient(), []);
  const [list, setList] = useState<Proj[] | null>(null);
  const [off, setOff] = useState(false);

  useEffect(() => {
    supabase.rpc('my_projects').then(({ data, error }) => {
      if (error) { setOff(true); setList([]); return; }
      setList((data as Proj[]) ?? []);
    });
  }, [supabase]);

  const shown = (list ?? []).slice(0, MAX);
  const rest = (list?.length ?? 0) - shown.length;

  return (
    <section className="n-card pj-card">
      <style>{STAR_CSS}</style>
      <style>{CSS}</style>
      <div className="n-ch">
        <h2 className="n-ct">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#85B7EB" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 7l9-4 9 4-9 4z" /><path d="M3 12l9 4 9-4M3 17l9 4 9-4" /></svg>
          Projets en cours
        </h2>
        {list && list.length > 0 && <span className="pj-n">{list.length}</span>}
      </div>
      {!list ? <p className="pj-dim">Chargement…</p> : !list.length ? (
        <div className="pj-empty">
          <p>{off ? 'Les projets arrivent très bientôt.' : 'Aucun projet en cours. Explore le holy graph et inscris-toi à ceux qui t’attirent : aucun prérequis, à ton rythme.'}</p>
          <a href="/holygraph" className="pj-go">Explorer le holy graph →</a>
        </div>
      ) : (
        <ul className="pj-list">
          {shown.map((p) => (
            <li key={p.id}>
              <a href={`/cours/${p.id}`} className="pj-row">
                <span className={`star s-${p.mastery.state === 'none' ? 'app' : p.mastery.state} ${p.mastery.pale ? 'pale' : ''}`} style={{ width: 26, height: 26 }} aria-hidden="true" />
                <span className="pj-t">
                  <b>{p.title}</b>
                  <span>{p.ue_code} · {STAR_LABEL[p.mastery.state === 'none' ? 'app' : p.mastery.state]} · {p.mastery.pct} %{p.mastery.pale ? ' · pâlit' : ''}</span>
                  <span className="pj-bar"><span style={{ width: `${p.mastery.pct}%` }} /></span>
                </span>
                {p.due > 0 ? <span className="pj-due">{p.due} à revoir</span> : <span className="pj-go2">Reprendre</span>}
              </a>
            </li>
          ))}
        </ul>
      )}
      {rest > 0 && <a href="/holygraph" className="pj-more">+ {rest} autre{rest > 1 ? 's' : ''} projet{rest > 1 ? 's' : ''} dans le holy graph</a>}
    </section>
  );
}

const CSS = `
.pj-card{gap:12px}
.pj-n{font:700 11px 'JetBrains Mono',monospace;padding:3px 8px;border-radius:999px;background:#17375A;color:#CFE3F7}
.pj-dim{margin:0;font-size:13px;color:#9DBDDC}
.pj-empty{display:flex;flex-direction:column;gap:12px;align-items:flex-start}
.pj-empty p{margin:0;font-size:13px;line-height:1.5;color:#9DBDDC}
.pj-card a.pj-go{font:600 13px Inter,sans-serif;color:#85B7EB;text-decoration:none}.pj-card a.pj-go:hover{color:#FFFFFF}
.pj-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.pj-card a.pj-row{display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:8px;background:#10304F;color:#FFFFFF;text-decoration:none;transition:background .2s,transform .2s}
.pj-card a.pj-row:hover{background:#17375A;transform:translateX(2px)}
.pj-card a.pj-row:focus-visible{outline:2px solid #85B7EB}
.pj-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.pj-t b{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pj-t>span:not(.pj-bar){font-size:11px;color:#9DBDDC}
.pj-bar{display:block;height:4px;border-radius:2px;background:#06182B;overflow:hidden}
.pj-bar span{display:block;height:100%;background:linear-gradient(90deg,#185FA5,#85B7EB)}
.pj-due{font:700 11px Inter,sans-serif;padding:4px 9px;border-radius:999px;background:rgba(239,159,39,.16);color:#EF9F27;white-space:nowrap}
.pj-go2{font:600 12px Inter,sans-serif;color:#85B7EB;white-space:nowrap}
.pj-card a.pj-more{font-size:12px;color:#85B7EB;text-decoration:none}.pj-card a.pj-more:hover{color:#FFFFFF}
`;
