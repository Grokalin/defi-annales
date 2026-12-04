'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { layoutGraph, SUBJECT_COLORS } from '@/lib/hg-layout';
import { CYCLE } from '@/lib/universe';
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
      <Cursus ues={ues} items={items} onUe={(id, semester) => setUes((l) => l?.map((u) => (u.id === id ? { ...u, semester } : u)) ?? l)} />
    </>
  );
}

type SemSet = { semester: number; boss_name: string | null; questions: number; pass_pct: number; direct_pct: number; xp: number };

/** L'univers : le semestre de chaque UE (un anneau par semestre) et le boss qui garde chaque anneau. */
function Cursus({ ues, items, onUe }: { ues: UERow[]; items: ItemRow[]; onUe: (id: string, semester: number) => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [sets, setSets] = useState<SemSet[] | null>(null);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState('');
  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const missing = ues.length > 0 && ues.every((u) => u.semester === undefined);
  useEffect(() => {
    supabase.from('sem_settings').select('*').order('semester').then(({ data, error }) => { if (error) setErr(error.message); else setSets(data as SemSet[]); });
  }, [supabase]);

  const moveUe = async (u: UERow, k: number) => {
    onUe(u.id, k);
    const { error } = await supabase.from('ues').update({ semester: k }).eq('id', u.id);
    if (error) setErr(error.message); else { setErr(''); setSaved(`${u.code} placée au S${k}`); }
  };
  const patch = (k: number, p: Partial<SemSet>) => {
    setSets((l) => l?.map((x) => (x.semester === k ? { ...x, ...p } : x)) ?? l);
    clearTimeout(timers.current[k]);
    timers.current[k] = setTimeout(async () => {
      const { error } = await supabase.from('sem_settings').update({ ...p, updated_at: new Date().toISOString() }).eq('semester', k);
      if (error) setErr(error.message); else { setErr(''); setSaved(`Boss du S${k} enregistré`); }
    }, 500);
  };
  const used = [...new Set(ues.map((u) => u.semester ?? 0))].filter(Boolean).sort((a, b) => a - b);
  const num = (v: string, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : d; };

  return (
    <section className="n-card bc-panel cur-panel">
      <div className="bc-row">
        <div>
          <h2 className="n-ct" style={{ margin: 0 }}>L’univers · un anneau par semestre</h2>
          <p className="bc-dim" style={{ margin: '4px 0 0', maxWidth: 720 }}>Range chaque UE dans son semestre : les étudiants commencent au premier semestre qui a des projets publiés, et voient le suivant dans la brume. Pour franchir un anneau, il faut tous ses projets en Nova puis vaincre son boss, ou réussir le défi direct (plus exigeant, un essai par jour). Le changement de semestre s’applique tout de suite, sans republier.</p>
        </div>
        {saved && <span className="cur-saved">✓ {saved}</span>}
      </div>
      {(missing || /sem_settings|semester|schema cache|does not exist/i.test(err)) ? (
        <p className="bc-dim">Lance la migration <b>0026_univers.sql</b> dans Supabase pour ranger les UE dans les semestres et régler les boss.</p>
      ) : (
        <>
          {err && <p className="cur-err">{err}</p>}
          <div className="cur-ues">
            {ues.map((u) => (
              <label key={u.id}>
                <span className="hgl-code">{u.code}</span><span className="t">{u.title}</span>
                <span className="bc-dim">{items.filter((i) => i.ue_id === u.id && i.visible).length} projets{u.status !== 'published' ? ' · brouillon' : ''}</span>
                <select className="bc-input" value={u.semester ?? 5} onChange={(e) => moveUe(u, Number(e.target.value))} aria-label={`Semestre de ${u.code}`}>
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((k) => <option key={k} value={k}>S{k} · {CYCLE[k]}</option>)}
                </select>
              </label>
            ))}
          </div>
          {sets && used.length > 0 && (
            <div className="cur-boss">
              <div className="h"><span>Anneau</span><span>Nom du boss</span><span>QCM</span><span>Seuil</span><span>Défi direct</span><span>XP</span></div>
              {used.map((k) => {
                const st = sets.find((x) => x.semester === k);
                if (!st) return null;
                return (
                  <div key={k} className="r">
                    <b>S{k}</b>
                    <input className="bc-input" value={st.boss_name ?? ''} maxLength={60} placeholder={`Gardien du S${k}`} onChange={(e) => patch(k, { boss_name: e.target.value || null })} aria-label={`Nom du boss du S${k}`} />
                    <input className="bc-input" type="number" min={5} max={60} value={st.questions} onChange={(e) => patch(k, { questions: num(e.target.value, 5, 60, 20) })} aria-label="Nombre de QCM" />
                    <span className="pc"><input className="bc-input" type="number" min={40} max={100} value={st.pass_pct} onChange={(e) => patch(k, { pass_pct: num(e.target.value, 40, 100, 70) })} aria-label="Seuil en %" />%</span>
                    <span className="pc"><input className="bc-input" type="number" min={40} max={100} value={st.direct_pct} onChange={(e) => patch(k, { direct_pct: num(e.target.value, 40, 100, 80) })} aria-label="Seuil du défi direct en %" />%</span>
                    <input className="bc-input" type="number" min={0} max={5000} step={50} value={st.xp} onChange={(e) => patch(k, { xp: num(e.target.value, 0, 5000, 300) })} aria-label="XP gagnée" />
                  </div>
                );
              })}
              <p className="bc-dim" style={{ margin: 0 }}>Le boss pioche ses QCM dans tous les projets publiés du semestre (il lui en faut au moins 5). Pour faire briller un projet à travers la brume, coche « Phare » dans le constructeur de son UE.</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}

const CSS = `
.cur-panel{margin-top:20px}
.cur-saved{font:600 12px Inter,sans-serif;color:#7FD3A8}
.cur-err{margin:0;color:#F09595;font-size:13px}
.cur-ues{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:8px}
.cur-ues label{display:grid;grid-template-columns:auto 1fr auto;grid-template-rows:auto auto;column-gap:10px;align-items:center;padding:10px 12px;border-radius:8px;background:#10304F}
.cur-ues .t{font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cur-ues .bc-dim{grid-column:1 / 3;font-size:12px}
.cur-ues select{grid-row:1 / 3;grid-column:3;width:150px}
.cur-boss{display:flex;flex-direction:column;gap:8px}
.cur-boss .h,.cur-boss .r{display:grid;grid-template-columns:50px minmax(180px,1fr) 80px 90px 100px 90px;gap:8px;align-items:center}
.cur-boss .h span{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;text-transform:uppercase;color:#6F8FB0}
.cur-boss .r b{font:700 13px 'JetBrains Mono',monospace;color:#85B7EB}
.cur-boss .pc{display:flex;align-items:center;gap:4px;color:#9DBDDC;font-size:12px}
.cur-boss input[type=number]{min-width:0;width:100%}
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
