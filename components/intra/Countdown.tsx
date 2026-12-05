'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export type CountdownItem = { id: string; title: string; at: string; show_days: number };

const DAY = 86_400_000;
const TZ = 'Europe/Paris';
/** fin de la journée (heure de Paris) de l'échéance : jusque-là on affiche « terminé » */
function endOfDay(iso: string) {
  const d = new Date(iso);
  const p = new Date(d.toLocaleString('en-US', { timeZone: TZ }));
  const off = d.getTime() - p.getTime();
  p.setHours(23, 59, 59, 999);
  return p.getTime() + off;
}
const sameDay = (a: number, b: number) => new Date(a).toLocaleDateString('fr-FR', { timeZone: TZ }) === new Date(b).toLocaleDateString('fr-FR', { timeZone: TZ });
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ });
const hourLabel = (iso: string) => {
  const [h, m] = new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: TZ }).split(':');
  return `${Number(h)} h ${m}`;
};
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Compte à rebours des échéances programmées par le bocal, dans le bandeau du profil.
 * Loin de l'échéance : une frise de toutes les échéances à venir (bas du bandeau).
 * À 7 jours ou moins : le décompte final en tuiles, à côté de la barre de niveau.
 */
export default function Countdown({ items }: { items: CountdownItem[] }) {
  const [now, setNow] = useState<number | null>(null);
  const [slots, setSlots] = useState<{ side: Element | null; bar: Element | null }>({ side: null, bar: null });
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 20_000);
    setSlots({ side: document.querySelector('.bx .n-cdside'), bar: document.querySelector('.bx .n-cdbar') });
    return () => clearInterval(t);
  }, []);
  if (now === null) return null;

  const shown = items
    .filter((c) => now >= new Date(c.at).getTime() - c.show_days * DAY && now <= endOfDay(c.at))
    .sort((a, b) => +new Date(a.at) - +new Date(b.at));
  const next = shown.find((c) => new Date(c.at).getTime() > now);
  const done = shown.filter((c) => new Date(c.at).getTime() <= now);
  const after = next ? shown.filter((c) => c !== next && new Date(c.at).getTime() > now) : [];
  if (!next && !done.length) return null;

  const left = next ? new Date(next.at).getTime() - now : 0;
  const days = Math.ceil(left / DAY);
  const finale = !!next && left <= 7 * DAY;

  // décompte final : jours / heures / minutes
  if (next && finale && slots.side) {
    const d = Math.floor(left / DAY), h = Math.floor((left % DAY) / 3_600_000), m = Math.floor((left % 3_600_000) / 60_000);
    const today = sameDay(now, new Date(next.at).getTime());
    return createPortal(
      <div className="cd-side" role="timer" aria-label={`${next.title} dans ${d} jours ${h} heures ${m} minutes`}>
        <style>{CSS}</style>
        <span className="cd-lab">{today ? 'AUJOURD’HUI · ' : ''}{next.title.toUpperCase()}</span>
        <div className="cd-tiles">
          {!today && <><span className="cd-tile hot"><b>{pad(d)}</b><i>{d > 1 ? 'JOURS' : 'JOUR'}</i></span><span className="cd-sep">:</span></>}
          <span className={`cd-tile ${today ? 'hot' : ''}`}><b>{pad(h)}</b><i>{h > 1 ? 'HEURES' : 'HEURE'}</i></span><span className="cd-sep">:</span>
          <span className="cd-tile"><b>{pad(m)}</b><i>MIN</i></span>
        </div>
        <small>{dayLabel(next.at)} · {hourLabel(next.at)}{after.length ? <em> · puis {after[0].title} dans {Math.ceil((+new Date(after[0].at) - now) / DAY)} j</em> : null}</small>
        {done.map((c) => <small key={c.id} className="cd-done">✓ {c.title} : terminé</small>)}
      </div>,
      slots.side,
    );
  }

  // vue d'ensemble : la frise de toutes les échéances à venir
  if (!slots.bar) return null;
  const upcoming = shown.filter((c) => new Date(c.at).getTime() > now);
  const span = Math.max(14, ...upcoming.map((c) => Math.ceil((+new Date(c.at) - now) / DAY))) * 1.12;
  const pos = (iso: string) => `${Math.min(100, (100 * (+new Date(iso) - now)) / (span * DAY)).toFixed(1)}%`;
  const weeks = Array.from({ length: Math.floor(span / 7) }, (_, i) => ((i + 1) * 7 * 100) / span);
  return createPortal(
    <div className="cd-bar">
      <style>{CSS}</style>
      {next ? (
        <div className="cd-big">
          <span className="cd-lab">{next.title.toUpperCase()}</span>
          <b>J − {days}</b>
          <span>{dayLabel(next.at)} · {hourLabel(next.at)}</span>
        </div>
      ) : (
        <div className="cd-big"><span className="cd-lab">ÉCHÉANCES</span><b className="ok">✓</b><span>{done.map((c) => c.title).join(', ')} : terminé</span></div>
      )}
      <div className="cd-track" aria-hidden="true">
        <span className="cd-line" />
        {weeks.map((w) => <span key={w} className="cd-wk" style={{ left: `${w}%` }} />)}
        <span className="cd-now" />
        {upcoming.map((c, i) => (
          <span key={c.id}>
            <span className={`cd-d ${i === 0 ? 'next' : ''}`} style={{ left: pos(c.at) }} />
            <span className={`cd-t ${i === 0 ? '' : 'far'} ${i % 2 ? 'low' : ''}`} style={{ left: pos(c.at) }}>{c.title} · J−{Math.ceil((+new Date(c.at) - now) / DAY)}<em>{dayLabel(c.at)}</em></span>
          </span>
        ))}
      </div>
    </div>,
    slots.bar,
  );
}

const CSS = `
.n-cdside:empty,.n-cdbar:empty{display:none}
.bx.compact .n-cdbar,.bx.compact .n-cdside,.bx.open .n-cdbar{display:none}
.cd-lab{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#FAC775}
.cd-side{flex:none;display:flex;flex-direction:column;gap:8px;padding-left:26px;border-left:1px solid #24486E}
@media (max-width:900px){.n-lvlx{flex-wrap:wrap}.cd-side{padding-left:0;border-left:none;width:100%}}
.cd-tiles{display:flex;gap:6px;align-items:flex-end}
.cd-tile{min-width:58px;padding:8px 8px 6px;display:flex;flex-direction:column;align-items:center;background:rgba(6,24,43,.75);box-shadow:inset 0 0 0 1px #24486E;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,10px 100%,0 calc(100% - 10px))}
.cd-tile b{font:700 30px/1 'JetBrains Mono',monospace;color:#FFFFFF}
.cd-tile i{font:700 9px 'JetBrains Mono',monospace;font-style:normal;letter-spacing:.12em;color:#9DBDDC;margin-top:4px}
.cd-tile.hot{box-shadow:inset 0 0 0 1px #EF9F27}.cd-tile.hot b{color:#FAC775}
.cd-sep{font:700 22px 'JetBrains Mono',monospace;color:#24486E;padding-bottom:16px}
.cd-side small{font-size:12px;color:#9DBDDC}.cd-side small em{font-style:normal;color:#CFE3F7}
.cd-side .cd-done{color:#9FE1CB}
.n-cdbar{padding:0 28px 26px}
.cd-bar{display:grid;grid-template-columns:minmax(170px,240px) minmax(0,1fr);gap:24px;align-items:center;padding:16px 20px 14px;background:rgba(6,24,43,.55);clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% 100%,10px 100%,0 calc(100% - 10px))}
@media (max-width:760px){.cd-bar{grid-template-columns:1fr}}
.cd-big{display:flex;flex-direction:column;gap:2px;min-width:0}
.cd-big b{font:700 34px/1.05 'JetBrains Mono',monospace;color:#FAC775}.cd-big b.ok{color:#9FE1CB}
.cd-big span:last-child{font-size:12px;color:#CFE3F7}
.cd-track{position:relative;height:84px;margin-right:40px}
.cd-line{position:absolute;left:0;right:0;top:40px;height:2px;background:#24486E}
.cd-wk{position:absolute;top:37px;width:1px;height:8px;background:#24486E}
.cd-now{position:absolute;left:0;top:32px;width:2px;height:18px;background:#85B7EB}
.cd-now::after{content:"Aujourd'hui";position:absolute;top:-26px;left:0;white-space:nowrap;font:700 9px 'JetBrains Mono',monospace;letter-spacing:.08em;color:#85B7EB}
.cd-d{position:absolute;top:34px;width:14px;height:14px;transform:translateX(-50%) rotate(45deg);background:#0B2540;border:2px solid #EF9F27}
.cd-d.next{background:#EF9F27;box-shadow:0 0 14px rgba(239,159,39,.7)}
.cd-t{position:absolute;top:2px;transform:translateX(-50%);white-space:nowrap;text-align:center;font:700 10px 'JetBrains Mono',monospace;color:#FAC775}
.cd-t.far{color:#9DBDDC}
.cd-t.low{top:56px}
.cd-t em{display:block;font:500 10px Inter,sans-serif;font-style:normal;color:#9DBDDC}
`;
