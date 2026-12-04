import Constellation, { type ItemProgress } from '@/components/intra/Constellation';
import Universe from '@/components/intra/Universe';
import { getIntraUser } from '@/lib/intra';
import { createClient } from '@/lib/supabase/server';
import { snapshotGraph, type PublishedUE } from '@/lib/ue';
import type { UniInfo, UniUE } from '@/lib/universe';

export const dynamic = 'force-dynamic';

/** Holy graph des étudiants : l'univers du cursus (un anneau par semestre) ; le holy graph d'une UE avec ?ue= ;
    l'aperçu d'un brouillon pour le bocal ; sinon la démo. */
export default async function HolyGraphPage({ searchParams }: { searchParams: Promise<{ ue?: string; apercu?: string; leve?: string }> }) {
  const { ue, apercu, leve } = await searchParams;
  const supabase = await createClient();

  if (ue && apercu) {
    const user = await getIntraUser();
    if (user.isAdmin) {
      const { data } = await supabase.rpc('bocal_preview_ue', { p_ue: ue });
      const d = data as PublishedUE | null;
      if (d) {
        return (
          <>
            <style>{CSS}</style>
            <div className="hgp-bar"><span className="hgp-tag">APERÇU</span>Ce que verront les étudiants après publication · {d.code} {d.title}<a href={`/bocal/ue/${d.id}`}>← Retour au constructeur</a></div>
            <Constellation key={`p-${d.id}`} data={{ code: d.code, title: d.title, graph: snapshotGraph(d.snapshot) }} />
          </>
        );
      }
    }
  }

  const [{ data, error }, prog, cnt, lk, uni] = await Promise.all([supabase.rpc('published_ues'), supabase.rpc('my_items_progress'), supabase.rpc('project_counts'),
    supabase.rpc('my_locked_items'), ue ? Promise.resolve({ data: null, error: null }) : supabase.rpc('my_universe')]);
  const locked = !lk.error && Array.isArray(lk.data) ? (lk.data as string[]) : null;
  const progress = (!prog.error && prog.data ? prog.data : {}) as Record<string, ItemProgress>;
  const counts = (!cnt.error && cnt.data ? cnt.data : {}) as Record<string, number>;
  const list = (!error && Array.isArray(data) ? (data as UniUE[]) : []).filter((u) => u.snapshot && u.snapshot.items?.length);
  const info0 = !uni.error && uni.data ? (uni.data as UniInfo) : null;
  const nothingPlaced = !ue && info0?.version === 2 && !info0.layout?.center && !Object.keys(info0.layout?.pos ?? {}).length;
  // aucun projet publié dans l'univers : un univers vide, plus jamais la démo
  if (!list.length || nothingPlaced) {
    const user = await getIntraUser();
    return (
      <>
        <style>{CSS}</style>
        <section className="hgp-empty">
          <span className="hgp-sun" aria-hidden="true" />
          <h1>L’univers se prépare</h1>
          <p>{user.isAdmin ? 'Aucun projet n’est encore posé dans l’univers publié. Pose tes projets dans le constructeur, puis clique sur « Publier » : les étudiants les verront ici.' : 'Le bocal construit ton holy graph. Reviens bientôt : ton premier projet t’attendra au centre de l’univers.'}</p>
          {user.isAdmin && <a href="/bocal/univers">Ouvrir le constructeur de l’univers →</a>}
        </section>
      </>
    );
  }

  // l'univers (migration 0027) ; sans elle, on reste sur un holy graph par UE
  const info = !uni.error && uni.data ? (uni.data as UniInfo) : null;
  if (!ue && info?.version === 2 && list.every((u) => typeof u.ring === 'number')) {
    const user = await getIntraUser();
    const lift = leve && /^\d$/.test(leve) ? Number(leve) : null;
    return <Universe data={{ ues: list, info, progress, counts, locked, isAdmin: user.isAdmin, lift }} />;
  }

  const cur = list.find((u) => u.id === ue) ?? list[0];
  return (
    <>
      <style>{CSS}</style>
      {info !== null || ue ? <a className="hgp-back" href="/holygraph">← L’univers</a> : null}
      {list.length > 1 && (
        <nav className="hgp-ues" aria-label="Unités d'enseignement">
          {list.map((u) => <a key={u.id} href={`/holygraph?ue=${u.id}`} aria-current={u.id === cur.id ? 'page' : undefined} title={u.title}>{u.code}</a>)}
        </nav>
      )}
      <Constellation key={cur.id} data={{ code: cur.code, title: cur.title, graph: snapshotGraph(cur.snapshot), progress, counts, locked }} />
    </>
  );
}

const CSS = `
.hgp-empty{min-height:calc(100dvh / var(--z,1) - 160px);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;color:#FFFFFF;font-family:Inter,sans-serif}
.hgp-empty h1{margin:0;font-size:26px}
.hgp-empty p{margin:0;max-width:460px;color:#9DBDDC;line-height:1.5}
.hgp-empty a{margin-top:6px;padding:12px 18px;border-radius:6px;background:#FFFFFF;color:#0B2540;font-weight:700;text-decoration:none}
.hgp-sun{width:90px;height:90px;border-radius:50%;background:radial-gradient(circle at 40% 35%,#FFFBEA,#FFD27A 40%,#EF9F27 80%);box-shadow:0 0 40px rgba(239,159,39,.6),0 0 120px rgba(239,159,39,.25);animation:hgpsun 4s ease-in-out infinite}
@keyframes hgpsun{50%{transform:scale(1.06);box-shadow:0 0 60px rgba(239,159,39,.9),0 0 160px rgba(239,159,39,.35)}}
.hgp-back{align-self:flex-start;font:600 13px Inter,sans-serif;color:#85B7EB;text-decoration:none}
.hgp-back:hover{color:#FFFFFF}
.hgp-bar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 16px;border-radius:10px;background:rgba(239,159,39,.1);border:1px solid rgba(239,159,39,.4);font:500 13px Inter,sans-serif;color:#F5C77E}
.hgp-bar a{margin-left:auto;color:#FFFFFF;font-weight:600;text-decoration:none}
.hgp-bar a:hover{text-decoration:underline}
.hgp-tag{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;padding:3px 8px;border-radius:4px;background:#EF9F27;color:#0B2540}
.hgp-ues{display:flex;gap:6px;justify-content:center;flex-wrap:wrap}
.hgp-ues a{min-width:56px;padding:6px 14px;border-radius:999px;border:1px solid #24486E;color:#9DBDDC;font:700 12px 'JetBrains Mono',monospace;letter-spacing:.1em;text-align:center;text-decoration:none;transition:all .2s}
.hgp-ues a:hover{border-color:#85B7EB;color:#FFFFFF}
.hgp-ues a[aria-current=page]{background:#FFFFFF;border-color:#FFFFFF;color:#0B2540}
`;
