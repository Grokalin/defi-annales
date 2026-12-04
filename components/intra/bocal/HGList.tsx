'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { SUBJECT_COLORS } from '@/lib/hg-layout';
import { MIGRATION_UE, type ItemRow, type SubjectRow, type UERow } from '@/lib/ue';
import { ErrBox } from '../Bocal';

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
      <Cursus ues={ues.filter((u) => !u.hidden)} items={items} onUe={() => {}} />
      <div className="bc-row">
        <p className="bc-dim" style={{ maxWidth: 640, margin: 0 }}>Tout se construit dans l’univers : poser des projets, les relier, les étiqueter par UE et semestre. Pour remplir la page d’un projet (Holodex, QCM, annales, image occlusion), clique sur son astre ou passe par l’onglet Projets.</p>
        <div className="bc-filters">
          <a className="bc-mini" href="/bocal/ue/nouvelle" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Importer un plan Moodle</a>
          <a className="bc-mini" href="/bocal?onglet=projets" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Tous les projets</a>
        </div>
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
        <span className="bc-dim">Le holy graph des étudiants : pose les projets, relie-les, étiquette-les par UE ({n}) et semestre, règle les anneaux et les boss, puis publie.</span>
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
