'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { notifyCorr } from '@/lib/notify';

type P = { pseudo: string | null; name?: string | null; bocal?: boolean; hidden?: boolean; reveal_at?: string };
type Sess = {
  id: string; status: 'requested' | 'booked' | 'live' | 'done'; slot_at: string | null; created_at: string; finished_at: string | null;
  passed: boolean | null; reviewed: boolean; comment: string | null; corrector: P | null; tally: { g: number; a: number; r: number } | null; n: number;
};
type Mine = { eligible: boolean; grid: number; counted: number; points: number; can_request: boolean; reason: string | null; sessions: Sess[]; creneaux?: boolean };
type QItem = { id: string; slot_at: string | null; created_at?: string; status?: string; item: string; item_id: string; student: P; k: number };
type Queue = { points: number; mine: QItem[]; waiting: QItem[] };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'dès que possible');
const missing = (m: string) => /corr_|schema cache/i.test(m);
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dayKey = (iso: string) => new Date(iso).toLocaleDateString('fr-CA');
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
/** Nom affichable : masqué tant que la correction n'est pas révélée. */
export const nameOf = (p: P | null | undefined, fallback: string) => (!p ? fallback : p.hidden ? fallback : (p.pseudo ?? fallback));

/** L'étape « Corrections par les pairs » de la page projet : 3 cases, la demande, les règles. */
export function CorrStep({ itemId, open, onChange }: { itemId: string; open: boolean; onChange?: () => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [m, setM] = useState<Mine | null>(null);
  const [off, setOff] = useState(false);
  const [asap, setAsap] = useState(true);
  const [times, setTimes] = useState<string[] | null>(null);
  const [day, setDay] = useState('');
  const [pick, setPick] = useState('');
  const [fallback, setFallback] = useState(false);
  const [at, setAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('corr_mine', { p_item: itemId });
    if (error) { if (missing(error.message)) setOff(true); else setNote(error.message); return; }
    setM(data as Mine);
    if ((data as Mine).creneaux && (data as Mine).can_request) {
      const r = await supabase.rpc('corr_open_times', { p_item: itemId });
      if (!r.error) { const t = (r.data as string[]) ?? []; setTimes(t); setDay((d) => (d && t.some((x) => dayKey(x) === d) ? d : t[0] ? dayKey(t[0]) : '')); }
    } else setTimes(null);
  }, [supabase, itemId]);
  useEffect(() => {
    load();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 20000);
    return () => window.clearInterval(t);
  }, [load]);

  if (off) return <p className="cg-dim">Les corrections par les pairs arrivent bientôt sur l’intra.</p>;
  if (!m) return <p className="cg-dim">Chargement des corrections…</p>;

  const request = async () => {
    setBusy(true); setNote('');
    const { error } = await supabase.rpc('corr_request', { p_item: itemId, p_at: asap || !at ? null : new Date(at).toISOString() });
    setBusy(false);
    if (error) { setNote(error.message); return; }
    await load(); onChange?.();
  };
  const book = async () => {
    if (!pick) return;
    setBusy(true); setNote('');
    const { data, error } = await supabase.rpc('corr_book', { p_item: itemId, p_at: pick });
    setBusy(false);
    if (error) { setNote(error.message); setPick(''); await load(); return; }
    notifyCorr(data as string, 'booked');
    notifyCorr(data as string, 'booked_student');
    setPick(''); await load(); onChange?.();
  };
  const cancel = async (id: string) => {
    setBusy(true); setNote('');
    const { error } = await supabase.rpc('corr_cancel', { p_id: id });
    setBusy(false);
    if (error) { setNote(error.message); return; }
    await load();
  };

  // les 3 cases : d'abord les corrections qui comptent, puis celle en cours, puis les vides
  const ok = m.sessions.filter((s) => s.status === 'done' && s.passed && s.reviewed);
  const pending = m.sessions.filter((s) => s.status !== 'done' || (s.passed && !s.reviewed) || (!s.passed && !s.reviewed));
  const failed = m.sessions.filter((s) => s.status === 'done' && !s.passed && s.reviewed);
  const slots: (Sess | null)[] = [...ok, ...pending].slice(0, Math.max(3, ok.length + pending.length));
  while (slots.length < 3) slots.push(null);
  const minDate = new Date(Date.now() + 10 * 60000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  return (
    <div className="crp">
      <style>{CSS}</style>
      <p className="cg-dim">Trois camarades (ou le Bocal) te posent à l’oral les notions du projet, sans support. Chaque correcteur suit une grille et coche ce que tu expliques vraiment. Trois correctrices ou correcteurs différents, un jour d’écart au moins entre deux : c’est en réexpliquant plusieurs fois qu’on retient.</p>
      <div className="crp-slots">
        {slots.map((s, i) => {
          if (!s) return (
            <div key={`v${i}`} className="crp-slot empty"><span className="cg-k">CORRECTION {i + 1}</span><b>À demander</b><span className="cg-dim sm">1 point de correction</span></div>
          );
          const tl = s.tally;
          const counted = s.status === 'done' && s.passed && s.reviewed;
          return (
            <div key={s.id} className={`crp-slot ${counted ? 'ok' : s.status === 'done' && !s.passed ? 'ko' : 'cur'}`}>
              <span className="cg-k">CORRECTION {i + 1}{s.corrector ? (s.corrector.hidden ? ' · CORRECTEUR MYSTÈRE' : ` · ${(s.corrector.pseudo ?? '').toUpperCase()}${s.corrector.bocal ? ' (BOCAL)' : ''}`) : ''}</span>
              {s.status === 'requested' && <><b>En attente d’un correcteur</b><span className="cg-dim sm">Tu es disponible {when(s.slot_at)}</span>
                <button type="button" className="cg-btn sm" disabled={busy} onClick={() => cancel(s.id)}>Annuler (point rendu)</button></>}
              {(s.status === 'booked' || s.status === 'live') && <><b>{s.status === 'live' ? 'En cours' : `Prévue ${when(s.slot_at)}`}</b><span className="cg-dim sm">{s.status === 'live' ? 'Ton correcteur a lancé la correction' : s.corrector?.hidden && s.corrector.reveal_at ? `Correcteur révélé à ${hhmm(s.corrector.reveal_at)}, 15 min avant` : 'Garde la page de la correction ouverte au moment prévu'}</span>
                <a className="cg-btn sm vi" href={`/correction/${s.id}`}>Ouvrir la correction</a></>}
              {s.status === 'done' && <>
                <b>{s.passed ? 'Réussie' : 'À refaire'}{tl ? ` · ${tl.g + tl.a} / ${s.n}` : ''}</b>
                {s.comment && <span className="crp-q">« {s.comment.length > 110 ? `${s.comment.slice(0, 110)}…` : s.comment} »</span>}
                {!s.reviewed
                  ? <a className="cg-btn sm vi" href={`/correction/${s.id}`}>Évaluer {nameOf(s.corrector, 'ton correcteur')} pour {s.passed ? 'valider' : 'continuer'}</a>
                  : <a className="cg-btn sm" href={`/correction/${s.id}`}>Voir le détail</a>}
              </>}
            </div>
          );
        })}
      </div>
      {failed.length > 0 && <p className="cg-dim sm">{failed.length} correction{failed.length > 1 ? 's' : ''} à refaire, déjà évaluée{failed.length > 1 ? 's' : ''} : <span className="crp-links">{failed.map((s) => <a key={s.id} href={`/correction/${s.id}`}>{s.corrector?.pseudo ?? 'détail'}</a>)}</span></p>}

      {open && m.counted < 3 && (
        <div className="crp-ask">
          <div className="t"><b>Demander une correction</b><span>Tu as {m.points} point{m.points > 1 ? 's' : ''} de correction. Corriger un camarade t’en rapporte 1.</span></div>
          {m.can_request && m.creneaux && !fallback ? (
            <div className="crp-slots-pick">
              {times === null ? <span className="cg-dim sm">Recherche des créneaux libres…</span> : !times.length ? (
                <span className="cg-dim sm">Aucun correcteur n’a posé de disponibilité sur les 15 prochains jours pour ce projet.</span>
              ) : (
                <>
                  <span className="cg-dim sm">Choisis une demi-heure libre. Tu découvriras ton correcteur 15 minutes avant, par mail.</span>
                  <div className="crp-days" role="tablist" aria-label="Jour">
                    {[...new Set(times.map(dayKey))].map((d) => {
                      const first = times.find((x) => dayKey(x) === d)!;
                      return <button key={d} type="button" role="tab" aria-selected={day === d} className={day === d ? 'on' : ''} onClick={() => { setDay(d); setPick(''); }}>{dayLabel(first)}</button>;
                    })}
                  </div>
                  <div className="crp-times" role="radiogroup" aria-label="Heure">
                    {times.filter((x) => dayKey(x) === day).map((x) => (
                      <button key={x} type="button" role="radio" aria-checked={pick === x} className={pick === x ? 'on' : ''} onClick={() => setPick(x)}>{hhmm(x)}</button>
                    ))}
                  </div>
                  <button type="button" className="cg-go vi" disabled={busy || !pick} onClick={book}>{pick ? `RÉSERVER ${dayLabel(pick).toUpperCase()} À ${hhmm(pick)} · 1 POINT` : 'CHOISIS UN CRÉNEAU'}</button>
                </>
              )}
              <button type="button" className="crp-alt" onClick={() => setFallback(true)}>Aucun créneau ne te va ? Demander « dès que possible »</button>
            </div>
          ) : m.can_request ? (
            <>
              {m.creneaux && <button type="button" className="crp-alt" onClick={() => setFallback(false)}>← Revenir aux créneaux</button>}
              <div className="crp-when" role="radiogroup" aria-label="Quand es-tu disponible ?">
                <button type="button" role="radio" aria-checked={asap} className={asap ? 'on' : ''} onClick={() => setAsap(true)}>Dès que possible</button>
                <button type="button" role="radio" aria-checked={!asap} className={!asap ? 'on' : ''} onClick={() => setAsap(false)}>À un moment précis</button>
                {!asap && <input type="datetime-local" value={at} min={minDate} onChange={(e) => setAt(e.target.value)} aria-label="Date et heure" />}
              </div>
              <button type="button" className="cg-go vi" disabled={busy || (!asap && !at)} onClick={request}>DEMANDER · 1 POINT</button>
            </>
          ) : <p className="cg-warn">{m.reason}</p>}
        </div>
      )}
      {note && <p className="cg-warn">{note}</p>}
      <ul className="crp-rules">
        <li>Réussie à partir de 80 % de notions expliquées ou approximatives.</li>
        <li>Après chaque correction, tu évalues ton correcteur : sans ça, la correction ne compte pas. Ton avis est public sur son profil.</li>
        <li>Les notions approximatives ou absentes reviennent dans ta révision du jour.</li>
        {m.creneaux && <li>Annuler une correction réservée fait perdre le point de correction. Une fois les identités révélées (15 minutes avant, avec un mail de rappel), plus personne ne peut annuler ; le point est rendu si ton correcteur ne vient pas.</li>}
      </ul>
    </div>
  );
}

/** Colonne de droite : mes points, mes corrections à faire, et ceux qui attendent un correcteur. */
export function CorrQueue() {
  const supabase = useMemo(() => createClient(), []);
  const [q, setQ] = useState<Queue | null>(null);
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('corr_queue');
    if (error) { if (missing(error.message)) setOff(true); else setNote(error.message); return; }
    setQ(data as Queue);
  }, [supabase]);
  useEffect(() => {
    load();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 20000);
    return () => window.clearInterval(t);
  }, [load]);
  if (off || !q) return null;
  const accept = async (id: string) => {
    setBusy(true); setNote('');
    const { error } = await supabase.rpc('corr_accept', { p_id: id });
    setBusy(false);
    if (error) { setNote(error.message); load(); return; }
    notifyCorr(id, 'accepted');
    window.location.href = `/correction/${id}`;
  };
  return (
    <section className="cg-side crq">
      <style>{CSS}</style>
      <div className="crq-h"><span className="cg-k vi">CORRECTIONS · {q.points} POINT{q.points > 1 ? 'S' : ''}</span><a href="/planning">Mes disponibilités ›</a></div>
      {q.mine.length > 0 && (
        <ul className="crq-l">{q.mine.map((x) => (
          <li key={x.id}><span className="t"><b>Tu corriges {nameOf(x.student, 'un étudiant mystère')}</b><span>{x.item} · {x.status === 'live' ? 'en cours' : when(x.slot_at)}</span></span>
            <a className="cg-btn sm vi" href={`/correction/${x.id}`}>Ouvrir</a></li>
        ))}</ul>
      )}
      {q.waiting.length ? (
        <>
          <span className="cg-dim sm">Ils attendent un correcteur, sur des projets que tu as réussis :</span>
          <ul className="crq-l">{q.waiting.slice(0, 6).map((x) => (
            <li key={x.id}><span className="t"><b>{nameOf(x.student, '?')}</b><span>{x.item} · {x.k <= 3 ? `correction ${x.k}/3` : 'correction'} · {when(x.slot_at)}</span></span>
              <button type="button" className="cg-btn sm" disabled={busy} onClick={() => accept(x.id)}>Corriger</button></li>
          ))}</ul>
          <span className="cg-dim sm">+1 point de correction et 15 XP par correction.</span>
        </>
      ) : <p className="cg-dim sm">Personne n’attend de correcteur sur un projet que tu as réussi. Réussis une épreuve machine pour pouvoir corriger ce projet et gagner des points.</p>}
      {note && <p className="cg-warn">{note}</p>}
    </section>
  );
}

const CSS = `
.crp{display:flex;flex-direction:column;gap:14px}
.crp-slots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.crp-slot{display:flex;flex-direction:column;align-items:flex-start;gap:6px;padding:12px 14px;background:rgba(6,24,43,.55);box-shadow:inset 0 0 0 1px #17375A;min-width:0}
.crp-slot b{font:600 15px 'Space Grotesk',Inter,sans-serif;color:#EAF3FC}
.crp-slot.empty{box-shadow:inset 0 0 0 1px #17375A;background:transparent;border:1px dashed #24486E}
.crp-slot.empty b{color:#9DBDDC}
.crp-slot.cur{box-shadow:inset 0 0 0 1px rgba(159,122,234,.55);background:rgba(159,122,234,.1)}
.crp-slot.ok{box-shadow:inset 0 0 0 1px rgba(63,207,142,.55);background:rgba(63,207,142,.1)}.crp-slot.ok b{color:#7FD3A8}
.crp-slot.ko{box-shadow:inset 0 0 0 1px rgba(226,75,74,.5);background:rgba(226,75,74,.08)}.crp-slot.ko b{color:#F09595}
.crp-q{font-size:12.5px;font-style:italic;color:#CFE3F7;line-height:1.45;overflow-wrap:anywhere}
.crp-links a{color:#C9B3F5;margin-right:8px}
.crp-ask{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:14px 16px;background:rgba(159,122,234,.08);box-shadow:inset 0 0 0 1px rgba(159,122,234,.35)}
.crp-ask .t{display:flex;flex-direction:column;gap:2px;flex:1 1 220px}.crp-ask .t b{font:600 15px 'Space Grotesk',Inter,sans-serif}.crp-ask .t span{font-size:12.5px;color:#9DBDDC}
.crp-when{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.crp-when button{min-height:34px;padding:0 12px;background:transparent;border:1px solid #24486E;color:#CFE3F7;font:600 12.5px Inter,sans-serif;cursor:pointer}
.crp-when button.on{border-color:#9F7AEA;background:rgba(159,122,234,.22);color:#FFFFFF}.crp-when button:focus-visible{outline:2px solid #FFFFFF}
.crp-when input{min-height:34px;padding:0 8px;background:#06182B;border:1px solid #24486E;color:#EAF3FC;font:500 13px Inter,sans-serif;color-scheme:dark}
.crp-ask .cg-go:disabled{filter:grayscale(1) brightness(.6);cursor:default}
.crp-slots-pick{display:flex;flex-direction:column;gap:10px;flex:1 1 100%}
.crp-days,.crp-times{display:flex;gap:6px;flex-wrap:wrap}
.crp-days button,.crp-times button{min-height:34px;padding:0 12px;background:transparent;border:1px solid #24486E;color:#CFE3F7;font:600 12.5px Inter,sans-serif;cursor:pointer}
.crp-times button{font-family:'JetBrains Mono',monospace;min-width:64px}
.crp-days button.on,.crp-times button.on{border-color:#9F7AEA;background:rgba(159,122,234,.24);color:#FFFFFF}
.crp-days button:focus-visible,.crp-times button:focus-visible,.crp-alt:focus-visible{outline:2px solid #FFFFFF}
.crp-alt{all:unset;cursor:pointer;font-size:12.5px;color:#9DBDDC;text-decoration:underline;align-self:flex-start}
.crp-alt:hover{color:#FFFFFF}
.crp-rules{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:#9DBDDC;line-height:1.45}
.cg-warn{margin:0;color:#F5C77E;font-size:13px}
.crq-h{display:flex;align-items:center;justify-content:space-between;gap:8px}.crq-h a{font-size:12px;color:#C9B3F5}
.crq{display:flex;flex-direction:column;gap:10px}
.crq-l{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.crq-l li{display:flex;align-items:center;gap:10px}.crq-l .t{flex:1;display:flex;flex-direction:column;min-width:0}
.crq-l .t b{font-size:13.5px;color:#EAF3FC}.crq-l .t span{font-size:12px;color:#9DBDDC;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (max-width:820px){.crp-slots{grid-template-columns:1fr}}
`;
