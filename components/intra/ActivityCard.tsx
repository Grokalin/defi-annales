'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { fmt } from './LogtimeCard';

type Ev = { id: number; user_id: string | null; pseudo: string; kind: string; value: number; course_id: string | null; created_at: string };
type Live = { online: number; today_seconds: number };

const MAX = 12;

/** Texte, icône et couleur de chaque type d'activité. Les types inconnus ne sont pas affichés. */
const KINDS: Record<string, { text: (v: number, c?: string | null) => string; color: string; icon: string }> = {
  projet: { text: (_v, c) => `s'inscrit au projet ${c ?? ''}`.trim(), color: '#EF9F27', icon: 'M12 2l2.9 6.9L22 9.3l-5.5 4.8L18.2 21 12 17.3 5.8 21l1.7-6.9L2 9.3l7.1-.4z' },
  revise: { text: (_v, c) => `révise ${c ?? 'un projet'}`, color: '#8B85F0', icon: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5z' },
  join: { text: () => "rejoint l'intra", color: '#85B7EB', icon: 'M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z' },
  online: { text: () => 'se met au travail', color: '#3FCF8E', icon: 'M5 12h14M13 6l6 6-6 6' },
  hours: { text: (v) => `a travaillé ${v} h aujourd'hui`, color: '#378ADD', icon: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z' },
  boss_ring: { text: (_v, c) => `a franchi l’anneau « ${c ?? ''} » : le brouillard se lève plus loin`, color: '#FFD08A', icon: 'M12 2l3 7 7 .5-5.5 4.5 2 7.5L12 17l-6.5 4.5 2-7.5L2 9.5 9 9z' },
  streak: { text: (v) => `est là depuis ${v} jours d'affilée`, color: '#EF9F27', icon: 'M12 3c1 3 4 5 4 9a4 4 0 0 1-8 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 0-8z' },
};

function ago(iso: string, now: number) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "à l'instant";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h`;
  return `${Math.round(h / 24)} j`;
}

export default function ActivityCard() {
  const supabase = useMemo(() => createClient(), []);
  const [events, setEvents] = useState<Ev[]>([]);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const [live, setLive] = useState<Live | null>(null);
  const [me, setMe] = useState<{ id: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [err, setErr] = useState(false);

  const loadLive = useCallback(async () => {
    const { data } = await supabase.rpc('promo_live');
    if (data) setLive(data as Live);
  }, [supabase]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data, error } = await supabase.from('activity_events').select('id, user_id, pseudo, kind, value, course_id, created_at')
        .order('created_at', { ascending: false }).limit(MAX);
      if (!alive) return;
      if (error) { setErr(true); return; }
      setEvents((data ?? []) as Ev[]);
      const { data: { user } } = await supabase.auth.getUser();
      if (user && alive) setMe({ id: user.id });
    })();
    loadLive();

    // nouvelles activités en temps réel
    const ch = supabase.channel('activite-promo')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'activity_events' }, (payload) => {
        const e = payload.new as Ev;
        setEvents((list) => (list.some((x) => x.id === e.id) ? list : [e, ...list].slice(0, MAX)));
        setFresh((f) => new Set(f).add(e.id));
        window.setTimeout(() => setFresh((f) => { const n = new Set(f); n.delete(e.id); return n; }), 2600);
        loadLive();
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'activity_events' }, (payload) => {
        const id = (payload.old as { id?: number }).id;
        if (id) setEvents((list) => list.filter((x) => x.id !== id));
      })
      .subscribe();
    const t = window.setInterval(() => { setNow(Date.now()); loadLive(); }, 30_000);
    return () => { alive = false; supabase.removeChannel(ch); window.clearInterval(t); };
  }, [supabase, loadLive]);

  const shown = events.filter((e) => KINDS[e.kind]);

  return (
    <section className="n-card ac-card">
      <style>{CSS}</style>
      <div className="n-ch">
        <h2 className="n-ct">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#85B7EB" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12h4l3-8 4 16 3-8h4" /></svg>
          Activité de la promo
        </h2>
        <span className="ac-live"><i />EN DIRECT</span>
      </div>
      <div className="ac-top">
        <div><b className="ac-big">{live ? live.online : '–'}</b><span className="ac-sub">en ligne maintenant</span></div>
        <div className="ac-sum"><b>{live ? fmt(live.today_seconds) : '–'}</b><span>cumulées par la promo aujourd&apos;hui</span></div>
      </div>
      <ul className="ac-feed" aria-live="polite" aria-label="Dernières activités de la promo">
        {shown.map((e) => {
          const k = KINDS[e.kind];
          const mine = me?.id === e.user_id;
          return (
            <li key={e.id} className={`ac-ev ${fresh.has(e.id) ? 'new' : ''}`} style={{ ['--c' as string]: k.color }}>
              <span className="ac-av" aria-hidden="true">{e.pseudo.slice(0, 2).toUpperCase()}</span>
              <span className="ac-txt"><b className={mine ? 'me' : ''}>{mine ? 'toi' : e.pseudo}</b> {mine ? k.text(e.value, e.course_id).replace(/^a /, 'as ').replace(/^est /, 'es ').replace(/^se met/, 'te mets').replace(/^rejoint/, 'rejoins').replace(/^révise/, 'révises').replace(/^s'inscrit/, 't’inscris') : k.text(e.value, e.course_id)}</span>
              <svg className="ac-ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={k.icon} /></svg>
              <time className="ac-t" dateTime={e.created_at}>{ago(e.created_at, now)}</time>
            </li>
          );
        })}
        {!shown.length && !err && <li className="ac-empty">Le fil se remplit dès que la promo se met au travail.</li>}
        {err && <li className="ac-empty warn">Fil indisponible : lance la migration 0009_activite.sql dans Supabase.</li>}
      </ul>
    </section>
  );
}

const CSS = `
.ac-live{display:flex;align-items:center;gap:6px;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#7FD3A8}
.ac-live i{width:7px;height:7px;border-radius:4px;background:#3FCF8E;box-shadow:0 0 8px #3FCF8E;animation:acblink 1.6s ease-in-out infinite}
@keyframes acblink{50%{opacity:.35}}
.ac-top{display:flex;justify-content:space-between;align-items:flex-end;gap:12px}
.ac-big{display:block;font-size:26px;font-weight:700;line-height:1.1;font-variant-numeric:tabular-nums}
.ac-sub{font-size:12px;color:#9DBDDC}
.ac-sum{display:flex;flex-direction:column;align-items:flex-end;text-align:right}
.ac-sum b{font:700 14px 'JetBrains Mono',monospace;color:#FFFFFF}
.ac-sum span{font-size:11px;color:#9DBDDC}
.ac-feed{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;max-height:232px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:#24486E transparent}
.ac-ev{display:grid;grid-template-columns:30px minmax(0,1fr) auto auto;align-items:center;gap:10px;padding:7px 10px 7px 7px;border-radius:8px;background:#10304F;animation:acin .5s cubic-bezier(.2,.9,.3,1) both}
@keyframes acin{from{opacity:0;transform:translateY(-8px)}}
.ac-ev.new{box-shadow:0 0 0 1px var(--c),0 0 18px -4px var(--c);animation:acin .5s cubic-bezier(.2,.9,.3,1) both,acglow 2.6s ease-out}
@keyframes acglow{from{background:#17375A}}
.ac-av{width:30px;height:30px;display:flex;align-items:center;justify-content:center;font:700 11px Inter,sans-serif;color:#0B2540;background:var(--c);clip-path:polygon(25% 4%,75% 4%,100% 50%,75% 96%,25% 96%,0 50%)}
.ac-txt{font-size:13px;line-height:1.35;color:#CFE3F7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ac-txt b{font-family:'JetBrains Mono',monospace;font-weight:700;color:#FFFFFF}
.ac-txt b.me{color:var(--c)}
.ac-ic{color:var(--c);flex:none}
.ac-t{font:600 11px 'JetBrains Mono',monospace;color:#6F8FB0;white-space:nowrap}
.ac-empty{padding:14px;border-radius:8px;background:#10304F;font-size:13px;color:#9DBDDC}
.ac-empty.warn{color:#EF9F27}
@media (prefers-reduced-motion: reduce){.ac-ev,.ac-ev.new{animation:none}.ac-live i{animation:none}}
`;
