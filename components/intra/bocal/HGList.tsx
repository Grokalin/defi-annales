'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { layoutGraph, SUBJECT_COLORS } from '@/lib/hg-layout';
import { MIGRATION_UE, type ItemRow, type SubjectRow, type UERow } from '@/lib/ue';
import { ErrBox } from '../Bocal';
import HGPreview from './HGPreview';

/** Onglet « Holy graphs » du bocal : une carte par UE, création et import. */
export default function HGList() {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [ues, setUes] = useState<UERow[] | null>(null);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [u, s, i] = await Promise.all([
      supabase.from('ues').select('*').order('position').order('code'),
      supabase.from('ue_subjects').select('id,ue_id,name,color,position').order('position'),
      supabase.from('ue_items').select('id,ue_id,subject_id,type,title,teacher,description,parent_id,position,visible,course_id').order('position'),
    ]);
    const e = u.error ?? s.error ?? i.error;
    if (e) { setErr(e.message); return; }
    setUes(u.data as UERow[]); setSubjects(s.data as SubjectRow[]); setItems(i.data as ItemRow[]); setErr('');
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  const create = async () => {
    setBusy(true);
    const n = (ues?.length ?? 0) + 1;
    const { data, error } = await supabase.from('ues').insert({ code: `UE${n}`, title: 'Nouvelle UE', position: n }).select('id').single();
    if (error) { setErr(error.message); setBusy(false); return; }
    await supabase.from('ue_subjects').insert({ ue_id: data.id, name: 'Première matière', color: SUBJECT_COLORS[0], position: 0 });
    router.push(`/bocal/ue/${data.id}`);
  };

  if (err) return <ErrBox err={err} hint={MIGRATION_UE} />;
  if (!ues) return <section className="n-card bc-panel"><p className="bc-dim">Chargement des holy graphs…</p></section>;

  return (
    <>
      <style>{CSS}</style>
      <div className="bc-row">
        <p className="bc-dim" style={{ maxWidth: 640 }}>Chaque UE devient un holy graph : une branche par matière, un astre par cours, TP, ED ou e-learning. Tu construis en brouillon ; les étudiants ne voient que ce que tu publies.</p>
        <div className="bc-filters">
          <a className="bc-mini" href="/bocal/ue/nouvelle" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Importer un plan Moodle</a>
          <button type="button" className="bc-btn" onClick={create} disabled={busy}>{busy ? 'Création…' : '+ Nouvelle UE'}</button>
        </div>
      </div>
      <Cursus ues={ues} items={items} onUe={() => {}} />
      <div className="hgl">
        {ues.map((u) => {
          const subs = subjects.filter((s) => s.ue_id === u.id);
          const its = items.filter((i) => i.ue_id === u.id);
          const vis = its.filter((i) => i.visible);
          const g = layoutGraph(subs, vis, u.layout ?? {});
          const count = (t: string) => its.filter((i) => i.type === t).length;
          const parts = [['cm', 'cours'], ['tp', 'TP'], ['ed', 'ED'], ['el', 'e-learning']].map(([t, l]) => (count(t) ? `${count(t)} ${l}` : '')).filter(Boolean);
          const state = u.status === 'published'
            ? (u.pending ? { cls: 'mod', txt: `Publiée · ${u.pending} modif.` } : { cls: 'pub', txt: 'Publiée' })
            : { cls: 'draft', txt: 'Brouillon' };
          return (
            <a key={u.id} href={`/bocal/ue/${u.id}`} className="n-card hgl-card">
              <div className="hgl-mini" aria-hidden="true">{its.length ? <HGPreview graph={g} labels={false} /> : <span className="bc-dim">Graphe vide</span>}</div>
              <div className="hgl-body">
                <div className="bc-row" style={{ gap: 8 }}>
                  <span className="hgl-code">{u.code}</span>
                  <span className={`hgl-state ${state.cls}`}>{state.txt}</span>
                </div>
                <b className="hgl-title">{u.title}</b>
                {u.subtitle && <span className="bc-dim">{u.subtitle}</span>}
                <span className="hgl-meta">{subs.length} matière{subs.length > 1 ? 's' : ''} · {its.length} élément{its.length > 1 ? 's' : ''}{parts.length ? ` (${parts.join(', ')})` : ''}</span>
                <span className="hgl-open">Ouvrir le constructeur →</span>
              </div>
            </a>
          );
        })}
        <button type="button" className="hgl-new" onClick={create} disabled={busy}>
          <span className="plus">+</span>
          <b>Nouvelle UE</b>
          <span className="bc-dim">Graphe vide, à construire matière par matière</span>
        </button>
      </div>
    </>
  );
}

/** Lien vers le constructeur de l'univers : anneaux, UE par anneau, position de chaque projet, boss. */
function Cursus({ ues }: { ues: UERow[]; items: ItemRow[]; onUe: (id: string, ring: number) => void }) {
  const n = ues.length;
  return (
    <a href="/bocal/univers" className="n-card bc-panel cur-panel cur-link">
      <span className="cur-ico" aria-hidden="true">✦</span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
        <b>Construire l’univers</b>
        <span className="bc-dim">Le holy graph unique des étudiants : le noyau du premier cycle, puis l’externat et la 6e année. Range les {n} UE dans leur anneau, place chaque projet où tu veux, règle les boss, puis publie.</span>
      </span>
      <span className="hgl-open">Ouvrir le constructeur de l’univers →</span>
    </a>
  );
}

const CSS = `
.cur-panel{margin:0 0 16px}
.cur-link{flex-direction:row!important;align-items:center;gap:16px!important;text-decoration:none;color:#FFFFFF!important}
.cur-link:hover{box-shadow:0 0 0 1px #EF9F27}
.cur-link b{font-size:17px}
.cur-ico{width:48px;height:48px;flex:none;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:22px;color:#3A2405;background:radial-gradient(circle at 40% 35%,#FFFBEA,#FFD27A 40%,#EF9F27 85%);box-shadow:0 0 24px rgba(239,159,39,.6)}
.hgl{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.hgl-card{padding:0!important;gap:0!important;overflow:hidden;text-decoration:none;color:#FFFFFF;transition:transform .2s,box-shadow .2s}
.hgl-card:hover{transform:translateY(-2px);box-shadow:0 0 0 1px #378ADD}
.hgl-mini{height:170px;background:radial-gradient(ellipse at center,#0E2B4A 0%,#06182B 75%);display:flex;align-items:center;justify-content:center;border-bottom:1px solid #17375A}
.hgl-body{display:flex;flex-direction:column;gap:6px;padding:16px 18px 18px}
.hgl-code{font:700 11px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.hgl-title{font-size:18px;font-weight:700;letter-spacing:-.01em}
.hgl-meta{font-size:12px;color:#9DBDDC}
.hgl-open{margin-top:6px;font:600 13px Inter,sans-serif;color:#85B7EB}
.hgl-card:hover .hgl-open{color:#FFFFFF}
.hgl-state{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;text-transform:uppercase;padding:3px 8px;border-radius:4px}
.hgl-state.pub{background:rgba(63,207,142,.15);color:#7FD3A8}
.hgl-state.mod{background:rgba(239,159,39,.15);color:#EF9F27}
.hgl-state.draft{background:#17375A;color:#9DBDDC}
.hgl-new{min-height:300px;border-radius:12px;border:1.5px dashed #24486E;background:transparent;color:#FFFFFF;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;font:inherit;cursor:pointer;transition:border-color .2s,background .2s;padding:20px;text-align:center}
.hgl-new:hover{border-color:#85B7EB;background:rgba(16,48,79,.4)}
.hgl-new .plus{width:44px;height:44px;border-radius:50%;border:1.5px solid #378ADD;display:flex;align-items:center;justify-content:center;font-size:24px;color:#85B7EB}
`;
