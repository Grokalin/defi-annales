'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { ErrBox } from '../Bocal';

type Cd = { id: string; title: string; at: string; show_days: number };
const DAY = 86_400_000;
const TZ = 'Europe/Paris';
const SHOW = [7, 14, 21, 30, 45, 60, 90];

/** « 2026-12-14T08:30 » (heure de Paris) ⇄ ISO */
function toLocalInput(iso: string) {
  const d = new Date(iso);
  const p = (t: Intl.DateTimeFormatPartTypes) => new Intl.DateTimeFormat('fr-FR', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).find((x) => x.type === t)?.value ?? '00';
  return `${p('year')}-${p('month')}-${p('day')}T${p('hour')}:${p('minute')}`;
}
function fromLocalInput(v: string) {
  // l'heure saisie est celle de Paris, quel que soit le fuseau du navigateur
  const guess = new Date(`${v}:00Z`);
  const shown = new Date(guess.toLocaleString('en-US', { timeZone: TZ }));
  const utc = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(guess.getTime() - (shown.getTime() - utc.getTime())).toISOString();
}
const when = (iso: string) => `${new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ })} · ${new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).replace(':', ' h ')}`;

/** Bocal : les comptes à rebours affichés dans le bandeau du profil de chaque étudiant. */
export default function CountdownsAdmin() {
  const supabase = useMemo(() => createClient(), []);
  const [list, setList] = useState<Cd[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [at, setAt] = useState('');
  const [days, setDays] = useState(30);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('countdowns').select('id,title,at,show_days').order('at');
    if (error) { setErr(error.message); return; }
    setErr(''); setList((data as Cd[]) ?? []);
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  const reset = () => { setEdit(null); setTitle(''); setAt(''); setDays(30); };
  const save = async () => {
    if (!title.trim()) { setMsg('Donne un intitulé.'); return; }
    if (!at) { setMsg('Choisis la date et l’heure.'); return; }
    setBusy(true); setMsg('');
    const row = { title: title.trim(), at: fromLocalInput(at), show_days: days };
    const { error } = edit ? await supabase.from('countdowns').update(row).eq('id', edit) : await supabase.from('countdowns').insert(row);
    setBusy(false);
    if (error) { setMsg(`Impossible d’enregistrer : ${error.message}`); return; }
    reset(); load();
  };
  const remove = async (c: Cd) => {
    setBusy(true);
    const { error } = await supabase.from('countdowns').delete().eq('id', c.id);
    setBusy(false);
    if (error) { setMsg(`Impossible de retirer : ${error.message}`); return; }
    if (edit === c.id) reset();
    load();
  };

  if (err) return <ErrBox err={err} hint="0035_comptes_a_rebours.sql" />;
  const now = Date.now();
  const state = (c: Cd) => {
    const t = new Date(c.at).getTime();
    if (t + DAY < now) return ['Passé', 'past'];
    if (t <= now) return ['Aujourd’hui', 'on'];
    if (now >= t - c.show_days * DAY) return ['Affiché', 'on'];
    return ['Programmé', ''];
  };

  return (
    <section className="n-card bc-panel cdA">
      <style>{CSS}</style>
      <div className="cdA-h">
        <span className="cdA-k">COMPTES À REBOURS</span>
        <p className="bc-dim">Ils s’affichent dans le bandeau du profil de chaque étudiant, à partir du nombre de jours choisi avant l’échéance. Loin de l’échéance, une frise montre toutes les échéances à venir ; à 7 jours, le décompte final prend le relais. Seul le bocal peut les créer, les modifier ou les retirer.</p>
      </div>

      {list === null ? <p className="bc-dim">Chargement…</p> : list.length === 0 ? <p className="bc-dim">Aucun compte à rebours pour l’instant.</p> : (
        <ul className="cdA-list">
          {list.map((c) => {
            const [label, cls] = state(c);
            return (
              <li key={c.id} className={`cdA-row ${edit === c.id ? 'sel' : ''} ${cls === 'past' ? 'past' : ''}`}>
                <span className="cdA-dot" aria-hidden="true" />
                <b>{c.title}</b>
                <span>{when(c.at)}</span>
                <span>{c.show_days} jours avant</span>
                <span className={`cdA-st ${cls}`}>{label}</span>
                <span className="cdA-act">
                  <button type="button" className="bc-mini" disabled={busy} onClick={() => { setEdit(c.id); setTitle(c.title); setAt(toLocalInput(c.at)); setDays(c.show_days); setMsg(''); }}>Modifier</button>
                  <button type="button" className="bc-mini" disabled={busy} onClick={() => remove(c)}>Retirer</button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      <div className="cdA-form">
        <label className="cdA-f grow">Intitulé<input className="bc-input" value={title} maxLength={120} placeholder="Partiels du semestre 3" onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="cdA-f">Date et heure (Paris)<input className="bc-input" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
        <label className="cdA-f">Apparaît
          <select className="bc-input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {SHOW.map((d) => <option key={d} value={d}>{d} jours avant</option>)}
          </select>
        </label>
        <span className="cdA-go">
          <button type="button" className="bc-btn" disabled={busy} onClick={save}>{edit ? 'Enregistrer' : 'Ajouter'}</button>
          {edit && <button type="button" className="bc-mini" onClick={reset}>Annuler</button>}
        </span>
      </div>
      {msg && <p className="bc-warn" role="alert">{msg}</p>}
    </section>
  );
}

const CSS = `
.cdA{display:flex;flex-direction:column;gap:16px}
.cdA-h{display:flex;flex-direction:column;gap:6px}
.cdA-k{font:700 11px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#FAC775}
.cdA-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.cdA-row{display:grid;grid-template-columns:14px minmax(0,1.6fr) 1.4fr 1fr 110px auto;gap:14px;align-items:center;min-height:54px;padding:6px 14px;background:#10304F}
.cdA-row.sel{box-shadow:inset 0 0 0 1px #85B7EB}.cdA-row.past{opacity:.55}
.cdA-row b{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cdA-row span{font-size:13px;color:#CFE3F7}
.cdA-dot{width:10px;height:10px;transform:rotate(45deg);background:#EF9F27}
.cdA-st{font:700 11px 'JetBrains Mono',monospace!important;padding:4px 9px;text-align:center;background:#17375A;color:#CFE3F7!important}
.cdA-st.on{background:#0F6E56;color:#9FE1CB!important}
.cdA-act{display:flex;gap:6px;justify-content:flex-end}
@media (max-width:900px){.cdA-row{grid-template-columns:14px 1fr;}.cdA-row>span:not(.cdA-dot){grid-column:2}}
.cdA-form{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end;padding:16px;background:rgba(6,24,43,.6);box-shadow:inset 0 0 0 1px #24486E}
.cdA-f{display:flex;flex-direction:column;gap:6px;font-size:12px;font-weight:700;color:#9DBDDC}.cdA-f.grow{flex:1 1 260px}
.cdA-go{display:flex;gap:8px;align-items:center}
`;
