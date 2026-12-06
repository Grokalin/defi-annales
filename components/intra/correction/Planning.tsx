'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

type Slot = { id: string; start: string; end: string };
type Ev = { id: string; start: string; status: string; role: 'corrector' | 'student'; item: string; item_id: string; hidden: boolean; other: string | null };
type Data = { on: boolean; now: string; slots: Slot[]; events: Ev[]; hours: number };
type Drag =
  | { kind: 'new'; day: number; a: number; b: number }
  | { kind: 'move'; id: string; day: number; s: number; e: number; grab: number; moved: boolean }
  | { kind: 'top' | 'bottom'; id: string; day: number; s: number; e: number };

const H0 = 7, H1 = 23;                       // le planning va de 7 h à 23 h
const ROW = 12;                              // hauteur d'un quart d'heure, en px
const Q = 15;                                // on pose au quart d'heure près
const ROWS = (H1 - H0) * 4;
const DAYS = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
const pad = (n: number) => String(n).padStart(2, '0');
const hm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const at = (day: Date, min: number) => { const x = new Date(day); x.setHours(0, min, 0, 0); return x; };
const minOf = (iso: string, day: Date) => Math.round((new Date(iso).getTime() - day.getTime()) / 60000);

/** Mes disponibilités de correcteur : glisser pour poser un créneau, le déplacer ou l'étirer, comme dans un agenda. */
export default function Planning() {
  const supabase = useMemo(() => createClient(), []);
  const [narrow, setNarrow] = useState(false);
  const [from, setFrom] = useState(() => startOfDay(new Date()));
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [drag, setDrag] = useState<Drag | null>(null);
  const [busy, setBusy] = useState(false);
  const cols = useRef<(HTMLDivElement | null)[]>([]);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  useEffect(() => {
    const m = window.matchMedia('(max-width: 720px)');
    const f = () => { setNarrow(m.matches); setFrom(startOfDay(new Date())); };
    f(); m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  const nDays = narrow ? 3 : 7;
  const days = useMemo(() => Array.from({ length: nDays }, (_, i) => { const d = new Date(from); d.setDate(d.getDate() + i); return d; }), [from, nDays]);
  const to = useMemo(() => { const d = new Date(from); d.setDate(d.getDate() + nDays); return d; }, [from, nDays]);

  const load = useCallback(async () => {
    const { data: d, error } = await supabase.rpc('corr_planning', { p_from: from.toISOString(), p_to: to.toISOString() });
    if (error) { setErr(/corr_planning|schema cache/i.test(error.message) ? 'Le planning arrive : lance 0049_creneaux.sql dans Supabase.' : error.message); return; }
    setErr(''); setData(d as Data);
  }, [supabase, from, to]);
  useEffect(() => { load(); }, [load]);

  const now = Date.now();
  const today = startOfDay(new Date());
  const maxDay = new Date(today); maxDay.setDate(maxDay.getDate() + 15);
  const nowMin = (day: Date) => Math.ceil((now - day.getTime()) / 60000 / Q) * Q;   // premier quart d'heure à venir ce jour-là

  const save = async (id: string | null, day: Date, s: number, e: number) => {
    const lo = Math.max(s, nowMin(day), H0 * 60), hi = Math.min(e, H1 * 60);
    if (hi - lo < 30) { setNote(lo >= e ? 'Ce moment est déjà passé.' : 'Un créneau dure au moins 30 minutes, le temps d’une correction.'); return; }
    setBusy(true); setNote('');
    const { error } = await supabase.rpc('corr_slot_save', { p_id: id, p_start: at(day, lo).toISOString(), p_end: at(day, hi).toISOString() });
    setBusy(false);
    if (error) setNote(error.message);
    await load();
  };
  const remove = async (id: string) => {
    setBusy(true); setNote('');
    const { error } = await supabase.rpc('corr_slot_delete', { p_id: id });
    setBusy(false);
    if (error) setNote(error.message);
    await load();
  };

  // position de la souris → jour et demi-heure
  const locate = (x: number, y: number) => {
    let day = -1;
    cols.current.forEach((c, i) => { if (!c) return; const r = c.getBoundingClientRect(); if (x >= r.left && x < r.right) day = i; });
    const c0 = cols.current[0]?.getBoundingClientRect();
    const slot = c0 ? Math.max(0, Math.min(ROWS, Math.floor((y - c0.top) / ROW))) : 0;
    return { day, min: H0 * 60 + slot * Q };
  };

  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current; if (!d) return;
      const p = locate(e.clientX, e.clientY);
      if (d.kind === 'new') setDrag({ ...d, b: p.min });
      else if (d.kind === 'move') {
        const len = d.e - d.s;
        let s = p.min - d.grab; s = Math.max(H0 * 60, Math.min(H1 * 60 - len, s));
        setDrag({ ...d, day: p.day >= 0 ? p.day : d.day, s, e: s + len, moved: d.moved || s !== d.s || (p.day >= 0 && p.day !== d.day) });
      } else if (d.kind === 'bottom') setDrag({ ...d, e: Math.max(d.s + 30, Math.min(H1 * 60, p.min + Q)) });
      else setDrag({ ...d, s: Math.min(d.e - 30, Math.max(H0 * 60, p.min)) });
    };
    const onUp = () => {
      const d = dragRef.current; setDrag(null); if (!d) return;
      if (d.kind === 'new') {
        const lo = Math.min(d.a, d.b), hi = Math.max(d.a, d.b) + Q;
        save(null, days[d.day], lo, d.a === d.b ? lo + 60 : Math.max(hi, lo + 30));   // un simple clic pose une heure
      } else if (d.kind === 'move') { if (d.moved) save(d.id, days[d.day], d.s, d.e); }
      else save(d.id, days[d.day], d.s, d.e);
    };
    const onCancel = () => setDrag(null);   // le doigt a fait défiler la page : on n'enregistre rien
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onCancel); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag !== null]);

  const startNew = (e: React.PointerEvent, i: number) => {
    if (busy || e.button !== 0 || !data?.on) return;
    const day = days[i];
    if (day.getTime() >= maxDay.getTime()) { setNote('Les créneaux se posent sur les 15 prochains jours.'); return; }
    const p = locate(e.clientX, e.clientY);
    if (p.min + Q <= nowMin(day)) { setNote('Ce moment est déjà passé.'); return; }
    setDrag({ kind: 'new', day: i, a: p.min, b: p.min });
  };

  const goto = (n: number) => { const d = new Date(from); d.setDate(d.getDate() + n * nDays); setFrom(d); };
  const canPrev = from.getTime() > today.getTime();
  const canNext = to.getTime() < maxDay.getTime();
  const range = `${days[0].toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} – ${days[nDays - 1].toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;

  if (err) return <div className="pl"><style>{CSS}</style><section className="pl-pn"><p className="pl-warn">{err}</p></section></div>;

  return (
    <div className="pl">
      <style>{CSS}</style>
      <header className="pl-head">
        <div>
          <span className="pl-k">CORRECTIONS · MES DISPONIBILITÉS</span>
          <h1>Quand peux-tu corriger&nbsp;?</h1>
          <p className="pl-dim">Glisse sur le planning pour poser un créneau, au quart d’heure près ; attrape-le pour le déplacer, étire-le par le bas ou le haut. Un étudiant qui demande une correction choisit une demi-heure libre ; l’intra lui attribue un correcteur disponible, sans lui dire qui. Vous découvrez qui vous êtes 15 minutes avant l’oral.</p>
        </div>
        <div className="pl-sum"><b>{data ? String(data.hours).replace('.', ',') : '…'} h</b><span>de disponibilité à venir</span></div>
      </header>
      {data && !data.on && <p className="pl-warn">Les créneaux de correction sont en pause : le Bocal a coupé cette fonctionnalité. Les corrections « dès que possible » restent ouvertes.</p>}

      <section className="pl-pn">
        <div className="pl-nav">
          <button type="button" className="pl-btn" disabled={!canPrev} onClick={() => goto(-1)} aria-label="Période précédente">‹</button>
          <b>{range}</b>
          <button type="button" className="pl-btn" disabled={!canNext} onClick={() => goto(1)} aria-label="Période suivante">›</button>
          <span className="pl-sp" />
          <span className="pl-lg"><i className="a" />Disponible</span><span className="pl-lg"><i className="c" />Réservé · tu corriges</span><span className="pl-lg"><i className="s" />On te corrige</span>
        </div>
        <div className="pl-cal" style={{ ['--cols' as string]: nDays }}>
          <div className="pl-hd" />
          {days.map((d, i) => (
            <div key={i} className={`pl-hd ${d.getTime() === today.getTime() ? 'today' : ''}`}><span>{DAYS[(d.getDay() + 6) % 7]}</span><b>{d.getDate()}</b></div>
          ))}
          <div className="pl-hours" style={{ height: ROWS * ROW }}>
            {Array.from({ length: H1 - H0 }, (_, h) => <span key={h} style={{ top: h * 4 * ROW }}>{pad(H0 + h)}:00</span>)}
          </div>
          {days.map((day, i) => {
            const past = Math.max(0, Math.min(ROWS, (nowMin(day) - H0 * 60) / Q));
            const off = day.getTime() >= maxDay.getTime();
            const slots = (data?.slots ?? []).filter((s) => minOf(s.end, day) > 0 && minOf(s.start, day) < 24 * 60);
            const evs = (data?.events ?? []).filter((e) => { const m = minOf(e.start, day); return m >= 0 && m < 24 * 60; });
            return (
              <div key={i} className={`pl-col ${off ? 'off' : ''}`} style={{ height: ROWS * ROW }} ref={(el) => { cols.current[i] = el; }}
                onPointerDown={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('pl-past')) startNew(e, i); }}>
                {past > 0 && <div className="pl-past" style={{ height: past * ROW }} />}
                {slots.map((s) => {
                  const d = drag && 'id' in drag && drag.id === s.id ? drag : null;
                  if (d && d.day !== i) return null;
                  const a = d ? d.s : Math.max(H0 * 60, minOf(s.start, day)), b = d ? d.e : Math.min(H1 * 60, minOf(s.end, day));
                  if (b <= H0 * 60 || a >= H1 * 60) return null;
                  // une correction réservée sur ce créneau le verrouille : ni déplacement ni suppression
                  const locked = evs.some((e) => e.role === 'corrector' && minOf(e.start, day) >= minOf(s.start, day) && minOf(e.start, day) < minOf(s.end, day));
                  return (
                    <div key={s.id} className={`pl-slot ${d ? 'drag' : ''} ${b - a < 30 ? 'tiny' : ''} ${locked ? 'locked' : ''}`} style={{ top: (a - H0 * 60) / Q * ROW, height: (b - a) / Q * ROW }}
                      title={locked ? 'Une correction est réservée sur ce créneau : tu peux l’agrandir, pas le déplacer ni le supprimer.' : undefined}
                      onPointerDown={(e) => { if (busy || !data?.on) return; e.stopPropagation(); if (locked) { setNote('Une correction est réservée sur ce créneau : il reste bloqué tant que l’étudiant ne l’annule pas. Tu peux seulement l’agrandir.'); return; } const p = locate(e.clientX, e.clientY); setDrag({ kind: 'move', id: s.id, day: i, s: a, e: b, grab: p.min - a, moved: false }); }}>
                      <span className="h top" onPointerDown={(e) => { e.stopPropagation(); setDrag({ kind: 'top', id: s.id, day: i, s: a, e: b }); }} />
                      {b - a >= 30 && <b>{hm(a)} – {hm(b)}</b>}
                      {locked ? <span className="lk" aria-label="Créneau verrouillé par une correction réservée">🔒</span>
                        : <button type="button" className="x" aria-label={`Supprimer le créneau ${hm(a)} – ${hm(b)}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => remove(s.id)}>×</button>}
                      <span className="h bot" onPointerDown={(e) => { e.stopPropagation(); setDrag({ kind: 'bottom', id: s.id, day: i, s: a, e: b }); }} />
                    </div>
                  );
                })}
                {drag && 'id' in drag && drag.day === i && !slots.some((s) => s.id === drag.id) && (
                  <div className="pl-slot drag" style={{ top: (drag.s - H0 * 60) / Q * ROW, height: (drag.e - drag.s) / Q * ROW }}><b>{hm(drag.s)} – {hm(drag.e)}</b></div>
                )}
                {drag?.kind === 'new' && drag.day === i && (() => {
                  const lo = Math.min(drag.a, drag.b), hi = drag.a === drag.b ? lo + 60 : Math.max(Math.max(drag.a, drag.b) + Q, lo + 30);
                  return <div className="pl-slot ghost" style={{ top: (lo - H0 * 60) / Q * ROW, height: (hi - lo) / Q * ROW }}><b>{hm(lo)} – {hm(hi)}</b></div>;
                })()}
                {evs.map((e) => {
                  const m = minOf(e.start, day); if (m < H0 * 60 || m >= H1 * 60) return null;
                  return (
                    <a key={e.id} href={`/correction/${e.id}`} className={`pl-ev ${e.role === 'corrector' ? 'c' : 's'}`} style={{ top: (m - H0 * 60) / Q * ROW, height: (30 / Q) * ROW - 2 }}
                      onPointerDown={(ev) => ev.stopPropagation()} title={e.role === 'corrector' ? `Tu corriges ${e.hidden ? 'un étudiant (révélé 15 min avant)' : e.other} · ${e.item}` : `Ta correction ${e.item} · ${e.hidden ? 'correcteur révélé 15 min avant' : `avec ${e.other}`}`}>
                      <b>{hm(m)}–{hm(m + 30)}</b> {e.role === 'corrector' ? 'Tu corriges' : 'On te corrige'} · {e.item}
                    </a>
                  );
                })}
                {off && <span className="pl-offt">au-delà de 15 jours</span>}
              </div>
            );
          })}
        </div>
        {note && <p className="pl-warn">{note}</p>}
        <p className="pl-dim sm">Quand un étudiant réserve, sa demi-heure apparaît hachurée et le créneau se verrouille : tu peux l’agrandir, pas le déplacer ni le supprimer. S’il annule, il perd son point de correction et le créneau redevient libre. Pour t’en retirer, ouvre-la : un autre correcteur disponible est attribué à ta place, sinon elle retourne dans la file.</p>
      </section>
    </div>
  );
}

const CSS = `
.pl{max-width:1280px;margin:0 auto;padding:8px 0 60px;display:flex;flex-direction:column;gap:16px;color:#EAF3FC;font-family:Inter,sans-serif}
.pl-head{display:flex;gap:24px;align-items:flex-end;flex-wrap:wrap}
.pl-head>div:first-child{flex:1 1 420px;display:flex;flex-direction:column;gap:6px}
.pl-head h1{margin:0;font:700 26px 'Space Grotesk',Inter,sans-serif}
.pl-k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#C9B3F5}
.pl-dim{margin:0;font-size:14px;line-height:1.55;color:#9DBDDC;max-width:760px}.pl-dim.sm{font-size:12.5px}
.pl-warn{margin:0;font-size:13.5px;color:#F5C77E}
.pl-sum{display:flex;flex-direction:column;align-items:flex-end;padding:12px 16px;background:rgba(159,122,234,.14);box-shadow:inset 0 0 0 1px rgba(159,122,234,.5)}
.pl-sum b{font:700 26px 'JetBrains Mono',monospace}.pl-sum span{font-size:12px;color:#CFE3F7}
.pl-pn{display:flex;flex-direction:column;gap:12px;padding:16px 18px;background:rgba(11,37,64,.92);box-shadow:inset 0 0 0 1px #17375A}
.pl-nav{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.pl-nav b{font:600 15px 'Space Grotesk',Inter,sans-serif}.pl-sp{flex:1}
.pl-btn{width:34px;height:34px;background:transparent;border:1px solid #24486E;color:#CFE3F7;font-size:18px;cursor:pointer}.pl-btn:disabled{opacity:.35;cursor:default}
.pl-btn:focus-visible{outline:2px solid #FFFFFF}
.pl-lg{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#9DBDDC}.pl-lg i{width:12px;height:12px;border-radius:3px}
.pl-lg i.a{background:rgba(63,207,142,.35);box-shadow:inset 0 0 0 1px #3FCF8E}.pl-lg i.c{background:repeating-linear-gradient(-45deg,#EF9F27 0 3px,#C97F14 3px 6px)}.pl-lg i.s{background:#9F7AEA}
.pl-cal{display:grid;grid-template-columns:48px repeat(var(--cols),minmax(0,1fr));user-select:none;-webkit-user-select:none}
.pl-hd{display:flex;flex-direction:column;align-items:center;padding:4px 0 8px;font-size:12px;color:#9DBDDC}.pl-hd b{font:600 17px 'Space Grotesk',Inter,sans-serif;color:#EAF3FC}
.pl-hd.today b{color:#0B2540;background:#85B7EB;border-radius:999px;padding:0 8px}
.pl-hours{position:relative}.pl-hours span{position:absolute;right:8px;transform:translateY(-6px);font:500 10.5px 'JetBrains Mono',monospace;color:#6F8FB0}
.pl-col{position:relative;border-left:1px solid #17375A;background-image:linear-gradient(#17375A 1px,transparent 1px);background-size:100% ${ROW * 4}px;cursor:crosshair;touch-action:pan-y}
.pl-col.off{background-color:rgba(6,24,43,.6);cursor:not-allowed}
.pl-past{position:absolute;left:0;right:0;top:0;background:rgba(6,24,43,.55);cursor:not-allowed}
.pl-offt{position:absolute;top:8px;left:0;right:0;text-align:center;font-size:11px;color:#6F8FB0}
.pl-slot{position:absolute;left:3px;right:3px;border-radius:6px;background:rgba(63,207,142,.22);box-shadow:inset 0 0 0 1px #3FCF8E;padding:4px 6px;cursor:grab;touch-action:none;overflow:hidden}
.pl-slot b{font:600 11.5px 'JetBrains Mono',monospace;color:#C8F2DD;pointer-events:none}
.pl-slot.drag{cursor:grabbing;box-shadow:inset 0 0 0 2px #7FD3A8,0 6px 18px rgba(0,0,0,.4);z-index:3}
.pl-slot.ghost{background:rgba(133,183,235,.25);box-shadow:inset 0 0 0 1px #85B7EB;pointer-events:none;z-index:3}
.pl-slot .h{position:absolute;left:0;right:0;height:8px;cursor:ns-resize}.pl-slot .h.top{top:0}.pl-slot .h.bot{bottom:0}
.pl-slot .x{position:absolute;top:2px;right:2px;width:20px;height:20px;border:none;border-radius:4px;background:rgba(6,24,43,.6);color:#CFE3F7;font-size:14px;line-height:1;cursor:pointer}
.pl-slot .x:hover{background:#E24B4A;color:#FFFFFF}.pl-slot .x:focus-visible{outline:2px solid #FFFFFF}
.pl-ev{position:absolute;left:3px;right:3px;border-radius:5px;padding:2px 6px;font:600 10.5px Inter,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-decoration:none;z-index:2}
.pl-ev.c{background:repeating-linear-gradient(-45deg,#EF9F27 0 6px,#C97F14 6px 12px);color:#2A1600!important;cursor:pointer}.pl-ev.s{background:#9F7AEA;color:#FFFFFF!important}
.pl-ev:focus-visible{outline:2px solid #FFFFFF}
@media (max-width:720px){.pl-cal{grid-template-columns:40px repeat(var(--cols),minmax(0,1fr))}}
.pl-slot.locked{cursor:default}.pl-slot .lk{position:absolute;top:3px;right:5px;font-size:11px}
.pl-slot.tiny{padding:0}.pl-slot.tiny .x{display:none}
.pl-ev{display:flex;align-items:center;gap:4px;line-height:1.1;box-shadow:0 0 0 1px rgba(6,24,43,.6)}.pl-ev b{font-family:'JetBrains Mono',monospace;font-size:10px}
`;
