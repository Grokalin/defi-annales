'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { notifyCorr } from '@/lib/notify';
import { nameOf } from './CorrPanel';

type P = { pseudo: string | null; name?: string | null; bocal?: boolean; hidden?: boolean; reveal_at?: string };
type Give = { id: string; status: string; slot_at: string | null; item: string; item_id: string; student: P; k: number };
type Asked = { id: string; status: 'requested' | 'booked' | 'live' | 'done'; slot_at: string | null; passed: boolean | null; item: string; item_id: string; corrector: P | null };
type Home = { points: number; mine: Give[]; waiting: Give[]; asked: Asked[]; ready: { item: string; item_id: string; counted: number }[]; creneaux?: boolean; avail_hours?: number };

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'dès que possible');

/** Accueil · « Corrections » : ce que j'ai à corriger, à évaluer, mes demandes, et ceux qui attendent un correcteur. */
export default function CorrHomeCard() {
  const supabase = useMemo(() => createClient(), []);
  const [h, setH] = useState<Home | null>(null);
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('corr_home');
    if (error) { setOff(true); return; }
    setH(data as Home);
  }, [supabase]);
  useEffect(() => {
    load();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    return () => window.clearInterval(t);
  }, [load]);

  const accept = async (id: string) => {
    setBusy(true); setNote('');
    const { error } = await supabase.rpc('corr_accept', { p_id: id });
    setBusy(false);
    if (error) { setNote(error.message); load(); return; }
    notifyCorr(id, 'accepted');
    window.location.href = `/correction/${id}`;
  };

  const toReview = h?.asked.filter((a) => a.status === 'done') ?? [];
  const live = h?.asked.filter((a) => a.status === 'live') ?? [];
  const waitingMine = h?.asked.filter((a) => a.status === 'requested' || a.status === 'booked') ?? [];
  const todo = (h?.mine.length ?? 0) + toReview.length + live.length;
  const empty = h && !todo && !waitingMine.length && !h.waiting.length && !h.ready.length;

  return (
    <section className="n-card ch-card">
      <style>{CSS}</style>
      <div className="n-ch">
        <h2 className="n-ct">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#C9B3F5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>
          Corrections
        </h2>
        <span className="ch-hr">
          {todo > 0 ? <span className="ch-n" aria-label={`${todo} à faire`}>{todo}</span> : h && <span className="ch-pts">{h.points} pt{h.points > 1 ? 's' : ''}</span>}
          {!off && h?.creneaux !== false && <a className="ch-add" href="/planning" title="Poser des disponibilités de correcteur dans le planning">+ Ajouter</a>}
        </span>
      </div>

      {off ? <p className="ch-dim">Les corrections entre étudiants arrivent très bientôt.</p> : !h ? <p className="ch-dim">Chargement…</p> : (
        <>
          {live.map((a) => (
            <a key={a.id} className="ch-row hot" href={`/correction/${a.id}`}><span className="t"><b>Ta correction a commencé</b><span>{a.item} · avec {nameOf(a.corrector, 'ton correcteur')}</span></span><em>Rejoindre</em></a>
          ))}
          {h.mine.map((x) => (
            <a key={x.id} className={`ch-row ${x.status === 'live' ? 'hot' : 'vi'}`} href={`/correction/${x.id}`}>
              <span className="t"><b>Tu corriges {nameOf(x.student, 'un étudiant mystère')}</b><span>{x.item} · {x.status === 'live' ? 'en cours' : when(x.slot_at)}{x.student.hidden && x.student.reveal_at ? ` · révélé à ${hhmm(x.student.reveal_at)}` : ''}</span></span><em>Ouvrir</em>
            </a>
          ))}
          {toReview.map((a) => (
            <a key={a.id} className="ch-row vi" href={`/correction/${a.id}`}>
              <span className="t"><b>Évalue {nameOf(a.corrector, 'ton correcteur')}</b><span>{a.item} · {a.passed ? 'réussie' : 'à refaire'} · sans ton avis, elle ne compte pas</span></span><em>Évaluer</em>
            </a>
          ))}
          {waitingMine.map((a) => (
            <a key={a.id} className="ch-row" href={a.status === 'booked' ? `/correction/${a.id}` : `/cours/${a.item_id}#etape-corrections`}>
              <span className="t"><b>{a.status === 'booked' ? (a.corrector?.hidden ? 'Correction réservée' : `${nameOf(a.corrector, 'Ton correcteur')} va te corriger`) : 'En attente d’un correcteur'}</b><span>{a.item} · {when(a.slot_at)}{a.corrector?.hidden && a.corrector.reveal_at ? ` · correcteur révélé à ${hhmm(a.corrector.reveal_at)}` : ''}</span></span>
            </a>
          ))}

          {h.waiting.length > 0 && (
            <>
              <span className="ch-k">ILS ATTENDENT UN CORRECTEUR</span>
              {h.waiting.slice(0, 4).map((x) => (
                <div key={x.id} className="ch-row">
                  <span className="t"><b>{nameOf(x.student, '?')}</b><span>{x.item} · {x.k <= 3 ? `correction ${x.k}/3` : 'correction'} · {when(x.slot_at)}</span></span>
                  <button type="button" className="ch-btn" disabled={busy} onClick={() => accept(x.id)}>Corriger</button>
                </div>
              ))}
              <span className="ch-dim sm">+1 point de correction et 15 XP par correction.</span>
            </>
          )}

          {h.ready.length > 0 && (
            <>
              <span className="ch-k">PRÊT POUR TES CORRECTIONS</span>
              {h.ready.slice(0, 3).map((r) => (
                <a key={r.item_id} className="ch-row" href={`/cours/${r.item_id}#etape-corrections`}>
                  <span className="t"><b>{r.item}</b><span>{r.counted} / 3 validées · {h.points ? 'demande ta prochaine correction' : 'corrige un camarade pour gagner un point'}</span></span><em>Demander</em>
                </a>
              ))}
            </>
          )}

          {empty && <p className="ch-dim">Aucune correction prévue. Ajoute tes disponibilités dans le planning : les étudiants pourront réserver une correction avec toi sur les projets dont tu as battu le boss.</p>}
          {h.creneaux && (
            <a className={`ch-row ${h.avail_hours ? '' : 'vi'}`} href="/planning">
              <span className="t"><b>{h.avail_hours ? `${String(h.avail_hours).replace('.', ',')} h de disponibilité à venir` : 'Pose tes disponibilités de correcteur'}</b><span>{h.avail_hours ? 'Les étudiants réservent sur tes créneaux' : 'Sans créneau, personne ne peut réserver une correction avec toi'}</span></span><em>Planning</em>
            </a>
          )}
          {note && <p className="ch-warn">{note}</p>}
          <span className="ch-foot">{h.points} point{h.points > 1 ? 's' : ''} de correction · demander coûte 1 point, corriger en rapporte 1</span>
        </>
      )}
    </section>
  );
}

const CSS = `
.ch-card{gap:10px}
.ch-n{font:700 11px 'JetBrains Mono',monospace;min-width:22px;height:22px;padding:0 6px;display:inline-flex;align-items:center;justify-content:center;border-radius:999px;background:#EF9F27;color:#2A1600}
.ch-hr{display:inline-flex;align-items:center;gap:8px}
.ch-add{display:inline-flex;align-items:center;min-height:28px;padding:0 10px;border-radius:6px;background:#FFFFFF;color:#0B2540!important;font:700 12px Inter,sans-serif;text-decoration:none;white-space:nowrap}
.ch-add:hover{background:#CFE3F7}.ch-add:focus-visible{outline:2px solid #FFFFFF;outline-offset:2px}
.ch-pts{font:700 11px 'JetBrains Mono',monospace;padding:3px 8px;border-radius:999px;background:#17375A;color:#CFE3F7}
.ch-dim{margin:0;font-size:13px;line-height:1.5;color:#9DBDDC}.ch-dim.sm{font-size:12px}
.ch-warn{margin:0;font-size:12.5px;color:#F5C77E}
.ch-k{margin-top:6px;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.ch-row{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:8px;background:rgba(6,24,43,.55);box-shadow:inset 0 0 0 1px #17375A;text-decoration:none;color:inherit}
a.ch-row:hover{box-shadow:inset 0 0 0 1px #85B7EB}
.ch-row.vi{box-shadow:inset 0 0 0 1px rgba(159,122,234,.6);background:rgba(159,122,234,.12)}
.ch-row.hot{box-shadow:inset 0 0 0 1px rgba(250,199,117,.7);background:rgba(239,159,39,.14)}
.ch-row .t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.ch-row b{font-size:13.5px;color:#FFFFFF}
.ch-row .t span{font-size:12px;color:#9DBDDC;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ch-row em{font-style:normal;font:700 11px 'JetBrains Mono',monospace;letter-spacing:.06em;color:#CFE3F7;white-space:nowrap}
.ch-btn{min-height:32px;padding:0 12px;background:#FFFFFF;border:none;border-radius:6px;color:#0B2540;font:700 12px Inter,sans-serif;cursor:pointer}
.ch-btn:disabled{opacity:.5}.ch-btn:focus-visible,a.ch-row:focus-visible{outline:2px solid #FFFFFF;outline-offset:2px}
.ch-foot{margin-top:auto;padding-top:6px;font-size:11.5px;color:#7F9DBD}
`;
