'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

type Row = {
  id: string; at: string; item: string; comment: string; tags: string[]; hidden: boolean; hidden_at: string | null;
  scores: { rigor: number; clarity: number; respect: number; punctuality: number };
  author: string; corrector: string; last: string | null; reports: { by: string; reason: string | null; at: string }[];
};
const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Bocal : les avis sur les correcteurs qui ont été signalés, à masquer ou à garder. */
export default function CorrModeration() {
  const supabase = useMemo(() => createClient(), []);
  const [filter, setFilter] = useState<'todo' | 'hidden'>('todo');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('corr_mod_list', { p_filter: filter });
    if (error) { setErr(/corr_mod|schema cache/i.test(error.message) ? 'Lance 0045_profil_correcteur.sql dans Supabase › SQL Editor pour activer ce panneau.' : error.message); return; }
    setErr(''); setRows((data as Row[]) ?? []);
  }, [supabase, filter]);
  useEffect(() => { load(); }, [load]);
  const act = async (id: string, action: 'hide' | 'keep' | 'restore') => {
    const { error } = await supabase.rpc('corr_mod_set', { p_session: id, p_action: action });
    if (error) setErr(error.message); else load();
  };
  return (
    <section className="n-card bc-panel">
      <div className="bc-row">
        <h2>Avis sur les correcteurs</h2>
        <div className="bc-seg">{([['todo', 'Signalés'], ['hidden', 'Masqués']] as const).map(([k, l]) => <button key={k} type="button" className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>)}</div>
      </div>
      <p className="bc-dim">Les avis sont publics et sans réponse. Masquer un avis le retire du profil et des moyennes du correcteur ; la correction reste valable pour l’étudiant.</p>
      {err && <p className="bc-warn">{err}</p>}
      {rows && !rows.length && <p className="bc-dim">{filter === 'todo' ? 'Aucun avis signalé.' : 'Aucun avis masqué.'}</p>}
      <div className="bc-list">
        {(rows ?? []).map((r) => (
          <article key={r.id} className="bc-item">
            <div className="meta">
              <span className="mono">{day(r.at)}</span>
              <span><a href={`/profil/${encodeURIComponent(r.author)}`}>{r.author}</a> sur <a href={`/profil/${encodeURIComponent(r.corrector)}?onglet=correcteur`}>{r.corrector}</a></span>
              <span>{r.item}</span>
              <span className="mono">R {r.scores.rigor} · C {r.scores.clarity} · B {r.scores.respect} · P {r.scores.punctuality}</span>
            </div>
            <p className="stem">« {r.comment} »</p>
            {r.tags.length > 0 && <p className="bc-dim">{r.tags.join(' · ')}</p>}
            {r.reports.map((x, i) => <p key={i} className="msg">Signalé par {x.by} · {day(x.at)}{x.reason ? ` : « ${x.reason} »` : ''}</p>)}
            <div className="acts">
              {filter === 'todo' ? (
                <>
                  <button type="button" className="bc-mini" onClick={() => act(r.id, 'hide')}>Masquer</button>
                  <button type="button" className="bc-mini good" onClick={() => act(r.id, 'keep')}>Garder</button>
                </>
              ) : <button type="button" className="bc-mini" onClick={() => act(r.id, 'restore')}>Rétablir</button>}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
