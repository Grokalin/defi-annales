import Constellation, { type ItemProgress } from '@/components/intra/Constellation';
import { getIntraUser } from '@/lib/intra';
import { createClient } from '@/lib/supabase/server';
import { snapshotGraph, type PublishedUE } from '@/lib/ue';

export const dynamic = 'force-dynamic';

/** Holy graph des étudiants : les UE publiées par le bocal ; l'aperçu d'un brouillon pour le bocal ; sinon la démo. */
export default async function HolyGraphPage({ searchParams }: { searchParams: Promise<{ ue?: string; apercu?: string }> }) {
  const { ue, apercu } = await searchParams;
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

  const [{ data, error }, prog, cnt, lk] = await Promise.all([supabase.rpc('published_ues'), supabase.rpc('my_items_progress'), supabase.rpc('project_counts'), supabase.rpc('my_locked_items')]);
  const locked = !lk.error && Array.isArray(lk.data) ? (lk.data as string[]) : null;
  const progress = (!prog.error && prog.data ? prog.data : {}) as Record<string, ItemProgress>;
  const counts = (!cnt.error && cnt.data ? cnt.data : {}) as Record<string, number>;
  const list = (!error && Array.isArray(data) ? (data as PublishedUE[]) : []).filter((u) => u.snapshot && u.snapshot.items?.length);
  if (!list.length) return <Constellation />;
  const cur = list.find((u) => u.id === ue) ?? list[0];
  return (
    <>
      <style>{CSS}</style>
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
.hgp-bar{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 16px;border-radius:10px;background:rgba(239,159,39,.1);border:1px solid rgba(239,159,39,.4);font:500 13px Inter,sans-serif;color:#F5C77E}
.hgp-bar a{margin-left:auto;color:#FFFFFF;font-weight:600;text-decoration:none}
.hgp-bar a:hover{text-decoration:underline}
.hgp-tag{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;padding:3px 8px;border-radius:4px;background:#EF9F27;color:#0B2540}
.hgp-ues{display:flex;gap:6px;justify-content:center;flex-wrap:wrap}
.hgp-ues a{min-width:56px;padding:6px 14px;border-radius:999px;border:1px solid #24486E;color:#9DBDDC;font:700 12px 'JetBrains Mono',monospace;letter-spacing:.1em;text-align:center;text-decoration:none;transition:all .2s}
.hgp-ues a:hover{border-color:#85B7EB;color:#FFFFFF}
.hgp-ues a[aria-current=page]{background:#FFFFFF;border-color:#FFFFFF;color:#0B2540}
`;
