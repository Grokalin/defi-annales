'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

const WEEKS = 5;
const TZ = 'Europe/Paris';
const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const MONTHS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const DAYS_LONG = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

type Day = { iso: string; d: number; m: number; y: number; dow: number; future: boolean; today: boolean };

/** Date du jour à Paris, au format AAAA-MM-JJ. */
function parisToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function buildDays(): Day[] {
  const t = parisToday();
  const [y, m, d] = t.split('-').map(Number);
  const today = new Date(Date.UTC(y, m - 1, d));
  const dow = (today.getUTCDay() + 6) % 7; // 0 = lundi
  const start = new Date(today); start.setUTCDate(today.getUTCDate() - dow - (WEEKS - 1) * 7);
  return Array.from({ length: WEEKS * 7 }, (_, i) => {
    const x = new Date(start); x.setUTCDate(start.getUTCDate() + i);
    const iso = x.toISOString().slice(0, 10);
    return { iso, d: x.getUTCDate(), m: x.getUTCMonth(), y: x.getUTCFullYear(), dow: i % 7, future: iso > t, today: iso === t };
  });
}
export function fmt(sec: number) {
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${String(r).padStart(2, '0')}` : `${h} h`;
}
function level(sec: number) {
  if (sec <= 0) return 0;
  if (sec < 1800) return 1;
  if (sec < 5400) return 2;
  if (sec < 10800) return 3;
  if (sec < 18000) return 4;
  return 5;
}

export default function LogtimeCard() {
  const supabase = useMemo(() => createClient(), []);
  const [days, setDays] = useState<Day[]>(() => buildDays());
  const [secs, setSecs] = useState<Record<string, number>>({});
  const [live, setLive] = useState(0); // secondes écoulées aujourd'hui depuis le dernier relevé du serveur
  const [hover, setHover] = useState<number | null>(null);
  const [err, setErr] = useState(false);
  const [activeNow, setActiveNow] = useState(false);
  const todayIso = useRef(parisToday());

  const load = useCallback(async () => {
    const ds = buildDays();
    setDays(ds);
    todayIso.current = parisToday();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const today = ds.find((x) => x.today)!.iso;
    const { data, error } = await supabase.rpc('logtime_days', { p_user: user.id, p_from: ds[0].iso, p_to: today });
    if (error) { setErr(true); return; }
    setErr(false);
    setSecs(Object.fromEntries(((data ?? []) as { day: string; seconds: number }[]).map((r) => [r.day, r.seconds])));
    setLive(0);
  }, [supabase]);

  useEffect(() => {
    load();
    const onBeat = () => load();
    window.addEventListener('logtime:beat', onBeat);
    // compteur du jour en temps réel, seulement quand l'étudiant est actif
    const t = window.setInterval(() => {
      const on = !!window.__logtimeActive;
      setActiveNow(on);
      if (on) setLive((l) => l + 1);
      if (parisToday() !== todayIso.current) load(); // passage à minuit : nouveau jour, calendrier recalculé
    }, 1000);
    return () => { window.removeEventListener('logtime:beat', onBeat); window.clearInterval(t); };
  }, [load]);

  const val = (d: Day) => (secs[d.iso] ?? 0) + (d.today ? live : 0);
  const week = days.slice(-7).reduce((a, d) => a + val(d), 0);
  const todayDay = days.find((d) => d.today);
  const first = days[0], last = days[days.length - 1];
  const range = first.m === last.m
    ? `${MONTHS_LONG[first.m]} ${first.y}`
    : `${MONTHS_LONG[first.m]}${first.y !== last.y ? ` ${first.y}` : ''} – ${MONTHS_LONG[last.m]} ${last.y}`;
  const h = hover !== null ? days[hover] : null;

  return (
    <section className="n-card lt-card">
      <style>{CSS}</style>
      <div className="n-ch">
        <h2 className="n-ct">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#85B7EB" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          Logtime
        </h2>
        <span className="lt-range">{range}</span>
      </div>
      <div className="lt-top">
        <div><b className="lt-big">{fmt(week)}</b><span className="lt-sub">cette semaine</span></div>
        <div className="lt-today" aria-live="off">
          <i className={activeNow ? 'on' : ''} />
          aujourd&apos;hui <b>{todayDay ? fmt(val(todayDay)) : '–'}</b>
        </div>
      </div>
      <div className="lt-dow" aria-hidden="true"><span>L</span><span>M</span><span>M</span><span>J</span><span>V</span><span>S</span><span>D</span></div>
      <div className="lt-grid" role="grid" aria-label={`Temps passé sur l'intra chaque jour, ${range}`} onMouseLeave={() => setHover(null)}>
        {days.map((d, i) => {
          const s = val(d);
          const lv = d.future ? -1 : level(s);
          const label = `${DAYS_LONG[d.dow]} ${d.d} ${MONTHS_LONG[d.m]} : ${d.future ? 'à venir' : s ? fmt(s) : 'pas connecté'}`;
          return (
            <span key={d.iso} role="gridcell" tabIndex={d.today ? 0 : -1} aria-label={label}
              className={`lt-c l${lv} ${d.today ? 'today' : ''} ${d.d === 1 ? 'first' : ''}`}
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
              <em>{d.d === 1 ? `1 ${MONTHS[d.m]}` : d.d}</em>
            </span>
          );
        })}
        {h && hover !== null && (
          <div className="lt-tip" role="tooltip" style={{ left: `${((hover % 7) + 0.5) * (100 / 7)}%`, top: `${Math.floor(hover / 7) * (100 / WEEKS)}%` }}>
            <span>{DAYS_LONG[h.dow]} {h.d} {MONTHS_LONG[h.m]}</span>
            <b>{h.future ? 'à venir' : val(h) ? fmt(val(h)) : 'pas connecté'}</b>
          </div>
        )}
      </div>
      <div className="lt-legend" aria-hidden="true">
        <span>moins</span>{[0, 1, 2, 3, 4, 5].map((l) => <i key={l} className={`lt-c l${l}`} />)}<span>plus</span>
      </div>
      {err && <p className="lt-err">Logtime indisponible : lance la migration 0007_logtime.sql dans Supabase.</p>}
    </section>
  );
}

const CSS = `
.lt-range{font-size:12px;color:#9DBDDC}
.lt-top{display:flex;justify-content:space-between;align-items:flex-end;gap:10px}
.lt-big{display:block;font-size:26px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.1}
.lt-sub{font-size:12px;color:#9DBDDC}
.lt-today{display:flex;align-items:center;gap:6px;font-size:12px;color:#9DBDDC}
.lt-today b{color:#FFFFFF;font-family:'JetBrains Mono',monospace;font-variant-numeric:tabular-nums}
.lt-today i{width:7px;height:7px;border-radius:4px;background:#24486E}
.lt-today i.on{background:#3FCF8E;box-shadow:0 0 8px #3FCF8E;animation:ltblink 2s ease-in-out infinite}
@keyframes ltblink{50%{opacity:.4}}
.lt-dow{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;font-size:10px;color:#9DBDDC;text-align:center}
.lt-grid{position:relative;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px}
.lt-c{position:relative;display:block;height:30px;border-radius:5px;cursor:default;transition:transform .15s,box-shadow .15s}
.lt-c em{position:absolute;left:5px;top:3px;font:600 10px 'JetBrains Mono',monospace;font-style:normal;color:rgba(207,227,247,.75);white-space:nowrap}
.lt-c.first em{color:#FFFFFF;font-weight:700}
.lt-c.l-1{background:transparent;box-shadow:inset 0 0 0 1px #17375A}
.lt-c.l-1 em{color:#4F6F90}
.lt-c.l0{background:#10304F}.lt-c.l1{background:#17375A}.lt-c.l2{background:#1F5C96}.lt-c.l3{background:#378ADD}
.lt-c.l4{background:#85B7EB}.lt-c.l4 em{color:#0B2540}
.lt-c.l5{background:#CFE3F7;box-shadow:0 0 10px rgba(207,227,247,.4)}.lt-c.l5 em{color:#0B2540}
.lt-grid .lt-c:hover,.lt-grid .lt-c:focus-visible{transform:scale(1.12);box-shadow:0 0 0 2px #FFFFFF;z-index:2;outline:none}
.lt-c.today{box-shadow:0 0 0 2px #85B7EB}
.lt-tip{position:absolute;transform:translate(-50%,calc(-100% - 8px));z-index:5;display:flex;flex-direction:column;align-items:center;gap:2px;padding:7px 10px;border-radius:6px;background:#FFFFFF;color:#0B2540;font-size:11px;white-space:nowrap;pointer-events:none;box-shadow:0 8px 20px rgba(3,12,23,.5)}
.lt-tip span{color:#4D6075}
.lt-tip span::first-letter{text-transform:uppercase}
.lt-tip b{font:700 13px 'JetBrains Mono',monospace}
.lt-tip::after{content:"";position:absolute;bottom:-5px;left:50%;width:10px;height:10px;background:#FFFFFF;transform:translateX(-50%) rotate(45deg)}
.lt-legend{display:flex;align-items:center;justify-content:flex-end;gap:4px;font-size:10px;color:#6F8FB0}
.lt-legend .lt-c{width:12px;height:12px;border-radius:3px;display:inline-block}
.lt-legend span{margin:0 4px}
.lt-err{margin:0;font-size:12px;color:#EF9F27}
@media (prefers-reduced-motion: reduce){.lt-c{transition:none}.lt-today i.on{animation:none}}
`;
