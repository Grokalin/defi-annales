'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { CORE, layoutUniverse, rd, type Pt, type RingDef, type UniLayout, type UniUE, type UNode } from '@/lib/universe';
import type { ItemRow, SubjectRow, UERow } from '@/lib/ue';
import { CSS as BOCAL_CSS } from '../Bocal';

/* Constructeur de l'univers (bocal) : les anneaux (cycles), l'anneau de chaque UE, la place de chaque projet.
   Glisser un astre le déplace ; glisser l'étiquette d'une UE déplace toute l'UE (Alt : l'étiquette seule).
   Glisser la poignée d'un anneau change sa taille. Tout est enregistré en brouillon ; « Publier l'univers » le montre aux étudiants. */

type Ring = { ring: number; name: string; subtitle: string | null; radius: number; boss_name: string | null; questions: number; pass_pct: number; direct_pct: number; xp: number };
type View = { x: number; y: number; w: number; h: number };
type Grab =
  | { kind: 'node'; id: string; ox: number; oy: number; moved: boolean; pid: number; sx: number; sy: number }
  | { kind: 'ue'; id: string; only: boolean; start: Pt; base: Record<string, Pt>; label: Pt; moved: boolean; pid: number; sx: number; sy: number }
  | { kind: 'ring'; ring: number; moved: boolean; pid: number; sx: number; sy: number }
  | { kind: 'pan'; vx: number; vy: number; sx: number; sy: number; pid: number; moved: boolean };

const ITEM_COLS = 'id,ue_id,subject_id,type,title,star_name,teacher,description,parent_id,position,visible,course_id,beacon,requires,extra_ues';
const YEARS: Record<number, string> = { 1: 'PASS · LAS', 2: 'PASS · LAS', 3: 'DFGSO2', 4: 'DFGSO2', 5: 'DFGSO3', 6: 'DFGSO3', 7: 'DFASO1', 8: 'DFASO1', 9: 'DFASO2', 10: 'DFASO2', 11: '6e année', 12: '6e année' };
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export default function UniverseBuilder() {
  const supabase = useMemo(() => createClient(), []);
  const [ues, setUes] = useState<UERow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [rings, setRings] = useState<Ring[] | null>(null);
  const [draft, setDraft] = useState<UniLayout>({});
  const [meta, setMeta] = useState<{ pending: number; published_at: string | null }>({ pending: 0, published_at: null });
  const [err, setErr] = useState('');
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState<'' | 'saving' | 'saved'>('');
  const [sel, setSel] = useState<string | null>(null);
  const [fs, setFs] = useState(false);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    const [u, s, i, r, h] = await Promise.all([
      supabase.from('ues').select('*').order('position').order('code'),
      supabase.from('ue_subjects').select('id,ue_id,name,color,position').order('position'),
      supabase.from('ue_items').select(ITEM_COLS).order('position'),
      supabase.from('hg_rings').select('*').order('ring'),
      supabase.from('hg_universe').select('draft,pending,published_at').eq('id', 1).maybeSingle(),
    ]);
    const e = u.error ?? s.error ?? i.error ?? r.error ?? h.error;
    if (e) { if (/hg_rings|hg_universe|requires|beacon|extra_ues|ring|schema cache|does not exist/i.test(e.message)) setMissing(true); setErr(e.message); return; }
    setUes(u.data as UERow[]); setSubjects(s.data as SubjectRow[]); setItems(i.data as ItemRow[]); setRings(r.data as Ring[]);
    const d = h.data as { draft: UniLayout; pending: number; published_at: string | null } | null;
    setDraft(d?.draft ?? {}); setMeta({ pending: d?.pending ?? 0, published_at: d?.published_at ?? null });
    setErr('');
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  /* ---------- l'univers tel qu'il sera vu (brouillon des UE, positions du brouillon) ---------- */
  const uni: UniUE[] = useMemo(() => ues.map((u) => ({
    id: u.id, code: u.code, title: u.title, subtitle: u.subtitle, ring: u.ring ?? 1, semester: u.semester ?? 5, exam_date: u.exam_date ?? null,
    snapshot: {
      layout: null,
      subjects: subjects.filter((s) => s.ue_id === u.id).sort((a, b) => a.position - b.position).map((s) => ({ id: s.id, name: s.name, color: s.color })),
      items: items.filter((i) => i.ue_id === u.id && i.visible).sort((a, b) => a.position - b.position).map((i) => ({
        id: i.id, subject_id: i.subject_id, type: i.type, title: i.title, star_name: i.star_name ?? null, parent_id: i.parent_id, teacher: i.teacher,
        beacon: i.beacon, requires: i.requires ?? [], extra_ues: i.extra_ues ?? [] })) as never,
    },
  })), [ues, subjects, items]);
  const defs: RingDef[] = useMemo(() => (rings ?? []).map((r) => ({ ring: r.ring, name: r.name, subtitle: r.subtitle, radius: r.radius })), [rings]);
  const U = useMemo(() => layoutUniverse(uni, defs, draft), [uni, defs, draft]);
  const ueById = useMemo(() => Object.fromEntries(ues.map((u) => [u.id, u])), [ues]);

  /* ---------- enregistrement du brouillon ---------- */
  const saveT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveDraft = useCallback((d: UniLayout) => {
    setSaving('saving');
    if (saveT.current) clearTimeout(saveT.current);
    saveT.current = setTimeout(async () => {
      const { data, error } = await supabase.from('hg_universe').update({ draft: d }).eq('id', 1).select('pending').single();
      if (error) { setErr(error.message); setSaving(''); return; }
      setMeta((m) => ({ ...m, pending: (data as { pending: number }).pending }));
      setSaving('saved');
    }, 500);
  }, [supabase]);
  const patchDraft = useCallback((f: (d: UniLayout) => UniLayout) => {
    setDraft((d) => { const n = f(d); saveDraft(n); return n; });
  }, [saveDraft]);
  const ringT = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const patchRing = (k: number, p: Partial<Ring>) => {
    setRings((l) => l?.map((r) => (r.ring === k ? { ...r, ...p } : r)) ?? l);
    clearTimeout(ringT.current[k]);
    ringT.current[k] = setTimeout(async () => {
      const { error } = await supabase.from('hg_rings').update({ ...p, updated_at: new Date().toISOString() }).eq('ring', k);
      if (error) setErr(error.message); else setErr('');
    }, 450);
  };
  const addRing = async () => {
    const last = rings?.[rings.length - 1];
    const k = (last?.ring ?? 0) + 1;
    if (k > 6) return;
    const row = { ring: k, name: `Anneau ${k}`, subtitle: null, radius: (U.R ?? 1000) + 600 };
    const { data, error } = await supabase.from('hg_rings').insert(row).select('*').single();
    if (error) { setErr(error.message); return; }
    setRings((l) => [...(l ?? []), data as Ring]);
  };
  const removeRing = async (k: number) => {
    if (ues.some((u) => (u.ring ?? 1) === k)) { setErr('Range d’abord les UE de cet anneau dans un autre anneau.'); return; }
    const { error } = await supabase.from('hg_rings').delete().eq('ring', k);
    if (error) { setErr(error.message); return; }
    setRings((l) => l?.filter((r) => r.ring !== k) ?? l);
  };
  const patchUe = async (id: string, p: Partial<UERow>) => {
    setUes((l) => l.map((x) => (x.id === id ? { ...x, ...p } : x)));
    const { error } = await supabase.from('ues').update(p).eq('id', id);
    if (error) setErr(error.message);
  };
  const moveUe = async (u: UERow, k: number) => {
    setUes((l) => l.map((x) => (x.id === u.id ? { ...x, ring: k } : x)));
    // on oublie ses positions : elle se range dans son nouvel anneau
    autoUe(u.id);
    const { error } = await supabase.from('ues').update({ ring: k }).eq('id', u.id);
    if (error) setErr(error.message);
  };
  const autoUe = (ueId: string) => patchDraft((d) => {
    const pos = { ...(d.pos ?? {}) }, labels = { ...(d.labels ?? {}) };
    for (const i of items) if (i.ue_id === ueId) delete pos[i.id];
    delete labels[ueId];
    return { ...d, pos, labels };
  });
  const autoAll = () => { if (window.confirm('Ranger automatiquement tous les projets ? Les positions choisies à la main seront oubliées.')) patchDraft(() => ({ pos: {}, labels: {} })); };
  const fixAll = () => patchDraft((d) => ({ ...d, pos: Object.fromEntries(U.nodes.map((n) => [n.id, { x: n.x, y: n.y }])), labels: Object.fromEntries(U.labels.map((l) => [l.id, { x: l.x, y: l.y }])) }));
  const publish = async () => {
    setBusy('publish');
    if (saveT.current) { clearTimeout(saveT.current); await supabase.from('hg_universe').update({ draft }).eq('id', 1); }
    const { error } = await supabase.rpc('bocal_publish_universe');
    setBusy('');
    if (error) { setErr(error.message); return; }
    setMeta({ pending: 0, published_at: new Date().toISOString() });
  };
  const patchItem = async (id: string, p: Partial<ItemRow>) => {
    setItems((l) => l.map((i) => (i.id === id ? { ...i, ...p } : i)));
    const { error } = await supabase.from('ue_items').update(p).eq('id', id);
    if (error) setErr(error.message);
    else setUes((l) => l.map((u) => (u.id === items.find((i) => i.id === id)?.ue_id ? { ...u, pending: u.pending + 1 } : u)));
  };
  const publishUe = async (ueId: string) => {
    setBusy(ueId);
    const { error } = await supabase.rpc('bocal_publish_ue', { p_ue: ueId });
    setBusy('');
    if (error) { setErr(error.message); return; }
    setUes((l) => l.map((u) => (u.id === ueId ? { ...u, status: 'published', pending: 0 } : u)));
  };

  /* ---------- caméra ---------- */
  const svgRef = useRef<SVGSVGElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const [box, setBox] = useState({ w: 1000, h: 700 });
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { const r = e.contentRect; if (r.width > 0) setBox({ w: r.width, h: r.height }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [rings]);
  const fullFor = useCallback((R: number): View => {
    const a = box.w / box.h, s = 2 * (R + 260);
    return a > 1 ? { x: -s * a / 2, y: -s / 2, w: s * a, h: s } : { x: -s / 2, y: -s / a / 2, w: s, h: s / a };
  }, [box]);
  const [vb, setVb] = useState<View | null>(null);
  const home = fullFor((U.rings[0]?.r1 ?? 1000) - 120);   // au départ : le noyau du premier cycle
  const view = vb ?? home;
  const zoom = home.w / view.w;
  const toWorld = (cx: number, cy: number): Pt => {
    const el = svgRef.current;
    if (!el) return { x: 0, y: 0 };
    const pt = el.createSVGPoint(); pt.x = cx; pt.y = cy;
    const m = el.getScreenCTM();
    const p = m ? pt.matrixTransform(m.inverse()) : pt;
    return { x: p.x, y: p.y };
  };
  const zoomBy = (f: number, at?: Pt) => {
    const v = view, c = at ?? { x: v.x + v.w / 2, y: v.y + v.h / 2 };
    const full = fullFor(U.R);
    const w = clamp(v.w / f, full.w / 12, full.w * 1.2), h = (w * v.h) / v.w;
    setVb({ x: c.x - ((c.x - v.x) * w) / v.w, y: c.y - ((c.y - v.y) * h) / v.h, w, h });
  };
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY; zoomBy(Math.exp(-dy * 0.0016), toWorld(e.clientX, e.clientY)); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });
  useEffect(() => {
    const on = () => setFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFs = () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else if (fs) setFs(false);
    else { setFs(true); stageRef.current?.requestFullscreen?.().catch(() => {}); }
    setVb(null);
  };

  /* ---------- glisser ---------- */
  const grab = useRef<Grab | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const down = (e: React.PointerEvent, g: Grab) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    grab.current = g;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 3) return;
    g.moved = true;
    const p = toWorld(e.clientX, e.clientY);
    if (g.kind === 'pan') {
      const k = view.w / box.w;
      setVb({ ...view, x: g.vx - (e.clientX - g.sx) * k, y: g.vy - (e.clientY - g.sy) * k });
      return;
    }
    if (g.kind === 'node') {
      setDragId(g.id);
      setDraft((d) => ({ ...d, pos: { ...(d.pos ?? {}), [g.id]: { x: rd(p.x - g.ox), y: rd(p.y - g.oy) } } }));
    } else if (g.kind === 'ue') {
      setDragId(g.id);
      const dx = p.x - g.start.x, dy = p.y - g.start.y;
      setDraft((d) => {
        const pos = { ...(d.pos ?? {}) };
        if (!g.only) for (const [id, b] of Object.entries(g.base)) pos[id] = { x: rd(b.x + dx), y: rd(b.y + dy) };
        return { ...d, pos, labels: { ...(d.labels ?? {}), [g.id]: { x: rd(g.label.x + dx), y: rd(g.label.y + dy) } } };
      });
    } else if (g.kind === 'ring') {
      const r = Math.round(Math.hypot(p.x, p.y) / 10) * 10;
      const prev = U.rings[g.ring - 2]?.r1 ?? CORE + 60;
      setRings((l) => l?.map((x) => (x.ring === g.ring ? { ...x, radius: Math.max(prev + 120, r) } : x)) ?? l);
    }
  };
  const onUp = () => {
    const g = grab.current;
    grab.current = null;
    setDragId(null);
    if (!g) return;
    if (!g.moved) { if (g.kind === 'node') setSel(g.id); else if (g.kind === 'pan') setSel(null); return; }
    if (g.kind === 'node' || g.kind === 'ue') setDraft((d) => { saveDraft(d); return d; });
    if (g.kind === 'ring') { const r = rings?.find((x) => x.ring === g.ring); if (r) patchRing(g.ring, { radius: r.radius }); }
  };
  const ueDown = (e: React.PointerEvent, id: string) => {
    const p = toWorld(e.clientX, e.clientY);
    const base = Object.fromEntries(U.nodes.filter((n) => n.ue === id).map((n) => [n.id, { x: n.x, y: n.y }]));
    const l = U.labels.find((x) => x.id === id)!;
    down(e, { kind: 'ue', id, only: e.altKey, start: p, base, label: { x: l.x, y: l.y }, moved: false, pid: e.pointerId, sx: e.clientX, sy: e.clientY });
  };

  const selNode = sel ? U.byId[sel] : null;
  const selItem = sel ? items.find((i) => i.id === sel) : null;

  if (missing) return (
    <section className="n-card bc-panel bc">
      <style>{BOCAL_CSS}</style>
      <h1 style={{ margin: 0, fontSize: 22 }}>Constructeur de l’univers</h1>
      <p className="bc-dim">Lance les migrations <b>0026_univers.sql</b>, <b>0027_univers_anneaux.sql</b> puis <b>0028_reperes.sql</b> dans Supabase › SQL Editor pour construire l’univers (anneaux, positions, prérequis entre UE, repères de la fac).</p>
      <a className="bc-mini" href="/bocal?onglet=hg">← Retour aux holy graphs</a>
    </section>
  );
  if (!rings) return <section className="n-card bc-panel"><p className="bc-dim">{err ? `Erreur : ${err}` : 'Chargement de l’univers…'}</p></section>;

  const sw = view.w / box.w;   // une unité d'écran dans le monde
  const k = (px: number) => px * sw;

  return (
    <div className="ub bc">
      <style>{BOCAL_CSS}</style>
      <style>{CSS}</style>
      <div className="ub-head">
        <div>
          <a className="ub-back" href="/bocal?onglet=hg">← Holy graphs</a>
          <h1>Constructeur de l’univers</h1>
          <p className="bc-dim">Au centre, le projet de départ ; une branche par matière. Glisse un astre pour le placer. Glisse l’étiquette d’une UE pour déplacer toute l’UE (avec Alt : l’étiquette seule). Glisse la poignée ◆ d’un anneau pour changer sa taille.</p>
        </div>
        <div className="ub-pub">
          <span className={`ub-state ${meta.pending ? 'mod' : 'pub'}`}>{meta.pending ? `Brouillon · ${meta.pending} modif.` : meta.published_at ? 'Publié' : 'Jamais publié'}{saving === 'saving' ? ' · enregistrement…' : saving === 'saved' ? ' · enregistré' : ''}</span>
          <a className="bc-mini" href="/holygraph" target="_blank" rel="noreferrer">Voir comme un étudiant ↗</a>
          <button type="button" className="bc-btn" onClick={publish} disabled={busy === 'publish' || !meta.pending}>{busy === 'publish' ? 'Publication…' : 'Publier l’univers'}</button>
        </div>
      </div>
      {err && <p className="ub-err">{err}</p>}

      <div className="ub-grid">
        <aside className="n-card ub-side">
          <span className="ub-k">PROJET DE DÉPART</span>
          <div className="ub-ring">
            <select className="bc-input" value={U.center?.id ?? ''} onChange={(e) => patchDraft((d) => ({ ...d, center: e.target.value || null }))} aria-label="Projet au centre de l’univers">
              {!draft.center && <option value="">{U.center ? `Automatique : ${U.center.title}` : 'Aucun projet dans le premier cycle'}</option>}
              {ues.filter((u) => (u.ring ?? 1) === 1).map((u) => {
                const its = items.filter((i) => i.ue_id === u.id && i.visible);
                return its.length ? <optgroup key={u.id} label={`${u.code} · ${u.title}`}>{its.map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}</optgroup> : null;
              })}
            </select>
            <label className="ub-check"><input type="checkbox" checked={draft.gate !== false} onChange={(e) => patchDraft((d) => ({ ...d, gate: e.target.checked }))} />Il ouvre le premier projet de chaque branche</label>
            <span className="bc-dim" style={{ fontSize: 11.5 }}>Au centre de l’univers : toutes les matières de P2 partent de lui. Les branches se forment par matière (même nom d’une UE à l’autre).</span>
          </div>
          <span className="ub-k">ANNEAUX</span>
          {rings.map((r) => (
            <details key={r.ring} className="ub-ring" open={r.ring === 1}>
              <summary><b>{r.ring === 1 ? 'Noyau · ' : ''}{r.name}</b><em>{r.subtitle}</em></summary>
              <label>Nom<input className="bc-input" value={r.name} maxLength={40} onChange={(e) => patchRing(r.ring, { name: e.target.value || `Anneau ${r.ring}` })} /></label>
              <label>Sous-titre<input className="bc-input" value={r.subtitle ?? ''} maxLength={60} placeholder="ex. DFASO1 · DFASO2" onChange={(e) => patchRing(r.ring, { subtitle: e.target.value || null })} /></label>
              <label>Rayon<input className="bc-input" type="number" step={50} min={200} value={r.radius} onChange={(e) => patchRing(r.ring, { radius: clamp(Number(e.target.value) || 200, 200, 20000) })} /></label>
              {r.ring < rings.length || true ? (
                <fieldset>
                  <legend>Boss pour sortir de cet anneau</legend>
                  <label>Nom du boss<input className="bc-input" value={r.boss_name ?? ''} maxLength={60} placeholder={`Gardien · ${r.name}`} onChange={(e) => patchRing(r.ring, { boss_name: e.target.value || null })} /></label>
                  <div className="ub-nums">
                    <label>QCM<input className="bc-input" type="number" min={5} max={60} value={r.questions} onChange={(e) => patchRing(r.ring, { questions: clamp(Number(e.target.value) || 20, 5, 60) })} /></label>
                    <label>Seuil %<input className="bc-input" type="number" min={40} max={100} value={r.pass_pct} onChange={(e) => patchRing(r.ring, { pass_pct: clamp(Number(e.target.value) || 70, 40, 100) })} /></label>
                    <label>Direct %<input className="bc-input" type="number" min={40} max={100} value={r.direct_pct} onChange={(e) => patchRing(r.ring, { direct_pct: clamp(Number(e.target.value) || 80, 40, 100) })} /></label>
                    <label>XP<input className="bc-input" type="number" min={0} max={5000} step={50} value={r.xp} onChange={(e) => patchRing(r.ring, { xp: clamp(Number(e.target.value) || 0, 0, 5000) })} /></label>
                  </div>
                </fieldset>
              ) : null}
              <span className="ub-k sm">UE DE CET ANNEAU</span>
              {ues.filter((u) => (u.ring ?? 1) === r.ring).map((u) => (
                <div key={u.id} className="ub-ue">
                  <span className="code">{u.code}</span><span className="t" title={u.title}>{u.title}</span>
                  {u.status !== 'published' && <span className="tag">brouillon</span>}
                  <select className="bc-input" value={u.ring ?? 1} onChange={(e) => moveUe(u, Number(e.target.value))} aria-label={`Anneau de ${u.code}`}>
                    {rings.map((x) => <option key={x.ring} value={x.ring}>{x.name}</option>)}
                  </select>
                  <button type="button" className="ub-mini" onClick={() => autoUe(u.id)} title="Oublier ses positions : l’UE se range toute seule">Ranger</button>
                  <div className="ub-fac">
                    <select className="bc-input" value={u.semester ?? 5} onChange={(e) => patchUe(u.id, { semester: Number(e.target.value) })} aria-label={`Semestre de ${u.code}`}>
                      {Array.from({ length: 10 }, (_, i) => i + 3).map((k) => <option key={k} value={k}>S{k} · {YEARS[k]}</option>)}
                    </select>
                    <input className="bc-input" type="date" value={u.exam_date ?? ''} onChange={(e) => patchUe(u.id, { exam_date: e.target.value || null })} aria-label={`Date du partiel de ${u.code}`} title="Date du partiel (facultatif)" />
                  </div>
                </div>
              ))}
              {!ues.some((u) => (u.ring ?? 1) === r.ring) && (
                <span className="bc-dim" style={{ fontSize: 12 }}>Aucune UE. {r.ring > 1 && r.ring === rings.length && <button type="button" className="ub-mini" onClick={() => removeRing(r.ring)}>Supprimer l’anneau</button>}</span>
              )}
            </details>
          ))}
          {rings.length < 6 && <button type="button" className="bc-mini" onClick={addRing}>+ Ajouter un anneau</button>}
          <div className="ub-sep" />
          <button type="button" className="bc-mini" onClick={fixAll}>Figer les positions actuelles</button>
          <button type="button" className="bc-mini" onClick={autoAll}>Tout ranger automatiquement</button>
        </aside>

        <section ref={stageRef} className={`n-card ub-stage ${fs ? 'big' : ''}`} aria-label="L’univers">
          <div className="ub-tools">
            <span className="bc-dim">{U.nodes.length} projets · {U.nodes.filter((n) => n.placed && !n.center).length} placés à la main</span>
            <div className="ub-zoom">
              <button type="button" onClick={() => zoomBy(0.8)} aria-label="Dézoomer">−</button>
              <button type="button" onClick={() => setVb(null)} title="Revenir au noyau">{Math.round(zoom * 100)} %</button>
              <button type="button" onClick={() => zoomBy(1.25)} aria-label="Zoomer">+</button>
            </div>
            <button type="button" className="bc-mini" onClick={() => setVb(fullFor(U.R))}>Tout l’univers</button>
            <button type="button" className="bc-mini" onClick={toggleFs}>{fs ? 'Quitter le plein écran' : 'Plein écran'}</button>
          </div>
          <svg ref={svgRef} className={`ub-svg ${dragId ? 'dragging' : ''}`} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            onPointerDown={(e) => down(e, { kind: 'pan', vx: view.x, vy: view.y, sx: e.clientX, sy: e.clientY, pid: e.pointerId, moved: false })}
            onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
            <defs>
              <radialGradient id="ubcore"><stop offset="0" stopColor="#FFFBEA" /><stop offset=".4" stopColor="#FFD27A" /><stop offset=".75" stopColor="#EF9F27" /><stop offset="1" stopColor="#9A5A0E" /></radialGradient>
              <radialGradient id="ubglow"><stop offset="0" stopColor="rgba(255,200,110,.22)" /><stop offset=".7" stopColor="rgba(239,159,39,.05)" /><stop offset="1" stopColor="rgba(239,159,39,0)" /></radialGradient>
            </defs>
            <circle cx="0" cy="0" r={U.rings[0].r1} fill="url(#ubglow)" />
            {U.rings.map((r) => {
              const hx = Math.cos(-Math.PI / 4) * r.r1, hy = Math.sin(-Math.PI / 4) * r.r1;
              return (
                <g key={r.ring}>
                  <circle cx="0" cy="0" r={r.r1} fill="none" stroke={r.k === 1 ? 'rgba(239,159,39,.7)' : '#378ADD'} strokeWidth={k(2)} strokeDasharray={r.k === 1 ? undefined : `${k(8)} ${k(6)}`} />
                  <text x={-r.r1 * Math.cos(0.5)} y={-r.r1 * Math.sin(0.5)} className="ub-rname" fontSize={k(12)} textAnchor="middle">{r.name.toUpperCase()}{r.subtitle ? ` · ${r.subtitle}` : ''}</text>
                  <g className="ub-handle" transform={`translate(${hx} ${hy})`} onPointerDown={(e) => down(e, { kind: 'ring', ring: r.ring, moved: false, pid: e.pointerId, sx: e.clientX, sy: e.clientY })}>
                    <rect x={-k(9)} y={-k(9)} width={k(18)} height={k(18)} transform="rotate(45)" />
                    <title>Glisser pour changer la taille de l’anneau « {r.name} »</title>
                  </g>
                </g>
              );
            })}
            {!U.center && <circle cx="0" cy="0" r={CORE} fill="url(#ubcore)" />}
            {U.labels.map((l) => (
              <g key={l.id} className={`ub-uel ${dragId === l.id ? 'drag' : ''}`} transform={`translate(${l.x} ${l.y}) scale(${sw})`} onPointerDown={(e) => ueDown(e, l.id)}>
                <rect x={-(l.code.length + l.title.length + 3) * 3.6 - 10} y={-12} width={(l.code.length + l.title.length + 3) * 7.2 + 20} height={24} rx={12} />
                <text x="0" y="4" textAnchor="middle">{l.code} · {l.title}</text>
                <title>Glisser pour déplacer toute l’UE (Alt : l’étiquette seule)</title>
              </g>
            ))}
            {U.links.map((l) => (
              <line key={l.id} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={l.cross ? '#F5C77E' : l.color} strokeOpacity={l.trail ? 0.4 : 0.8} strokeWidth={k(l.trail ? 1.4 : 2.2)} strokeDasharray={l.cross ? `${k(6)} ${k(5)}` : undefined} />
            ))}
            {U.center && (
              <g className="ub-orb center" onPointerDown={(e) => { e.stopPropagation(); setSel(U.center!.id); }} style={{ ['--c' as string]: U.center.color }}>
                <circle r={CORE + 30} fill="url(#ubglow)" />
                <circle r={CORE} fill="url(#ubcore)" stroke="#FFFFFF" strokeWidth={k(2)} />
                <foreignObject x={-CORE + 12} y={-CORE + 12} width={2 * CORE - 24} height={2 * CORE - 24}><div className="ub-nm big" lang="fr">{U.center.name}</div></foreignObject>
                <title>Projet de départ : {U.center.title}</title>
              </g>
            )}
            {U.nodes.filter((n) => !n.center).map((n) => <Orb key={n.id} n={n} draft={ueById[n.ue]?.status !== 'published'} sel={sel === n.id} drag={dragId === n.id} k={k}
              onDown={(e) => { const p = toWorld(e.clientX, e.clientY); down(e, { kind: 'node', id: n.id, ox: p.x - n.x, oy: p.y - n.y, moved: false, pid: e.pointerId, sx: e.clientX, sy: e.clientY }); }} />)}
          </svg>

          {selNode && selItem && (
            <div className="ub-float">
              <button type="button" className="x" onClick={() => setSel(null)} aria-label="Fermer">×</button>
              <span className="ub-k">{ueById[selNode.ue]?.code} · {U.rings[selNode.k - 1]?.name}</span>
              <b className="ttl">{selItem.title}</b>
              <label className="ub-check"><input type="checkbox" checked={!!selItem.beacon} onChange={(e) => patchItem(selItem.id, { beacon: e.target.checked })} />Phare : visible à travers la brume</label>
              <Prereqs it={selItem} items={items} ues={ues} onChange={(req) => patchItem(selItem.id, { requires: req })} />
              <div className="ub-req">
                <span className="ub-k sm">REPÈRES DE LA FAC</span>
                <span className="ub-chip fixed">{ueById[selItem.ue_id]?.code} · S{ueById[selItem.ue_id]?.semester ?? 5} <em>son UE</em></span>
                {(selItem.extra_ues ?? []).map((id) => (
                  <span key={id} className="ub-chip">{ueById[id]?.code ?? 'UE supprimée'} · S{ueById[id]?.semester ?? '?'}
                    <button type="button" onClick={() => patchItem(selItem.id, { extra_ues: (selItem.extra_ues ?? []).filter((x) => x !== id) })} aria-label="Retirer">×</button></span>
                ))}
                <select className="bc-input" value="" onChange={(e) => e.target.value && patchItem(selItem.id, { extra_ues: [...(selItem.extra_ues ?? []), e.target.value] })} aria-label="Compte aussi pour une autre UE">
                  <option value="">+ Compte aussi pour l’UE…</option>
                  {ues.filter((u) => u.id !== selItem.ue_id && !(selItem.extra_ues ?? []).includes(u.id)).map((u) => <option key={u.id} value={u.id}>{u.code} · {u.title} · S{u.semester ?? 5}</option>)}
                </select>
              </div>
              <div className="ub-row">
                {selNode.placed && <button type="button" className="ub-mini" onClick={() => patchDraft((d) => { const pos = { ...(d.pos ?? {}) }; delete pos[selNode.id]; return { ...d, pos }; })}>Ranger automatiquement</button>}
                <a className="ub-mini" href={`/bocal/ue/${selNode.ue}`}>Ouvrir l’UE →</a>
              </div>
              {(ueById[selNode.ue]?.pending ?? 0) > 0 && ueById[selNode.ue]?.status === 'published' && (
                <div className="ub-note">
                  <span>Phare et prérequis comptent pour les étudiants à la publication de {ueById[selNode.ue].code}.</span>
                  <button type="button" className="ub-mini" onClick={() => publishUe(selNode.ue)} disabled={busy === selNode.ue}>{busy === selNode.ue ? 'Publication…' : `Publier ${ueById[selNode.ue].code}`}</button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Orb({ n, draft, sel, drag, k, onDown }: { n: UNode; draft: boolean; sel: boolean; drag: boolean; k: (px: number) => number; onDown: (e: React.PointerEvent) => void }) {
  return (
    <g className={`ub-orb ${sel ? 'sel' : ''} ${drag ? 'drag' : ''} ${draft ? 'draft' : ''}`} transform={`translate(${n.x} ${n.y})`} onPointerDown={onDown} style={{ ['--c' as string]: n.color }}>
      <circle r="39" className="o" />
      {n.beacon && <circle r="47" className="b" strokeWidth={k(1.5)} />}
      <foreignObject x="-34" y="-34" width="68" height="68"><div className="ub-nm" lang="fr">{n.name}</div></foreignObject>
      <title>{n.title}{n.placed ? '' : ' · rangé automatiquement'}</title>
    </g>
  );
}

/** « Débloqué par » : des projets de n'importe quelle UE (ex. un cours de D1 ouvert par un cours de P2). */
function Prereqs({ it, items, ues, onChange }: { it: ItemRow; items: ItemRow[]; ues: UERow[]; onChange: (r: string[]) => void }) {
  const req = it.requires ?? [];
  const code = (id: string) => ues.find((u) => u.id === items.find((i) => i.id === id)?.ue_id)?.code ?? '';
  const options = items.filter((i) => i.id !== it.id && !req.includes(i.id) && i.id !== it.parent_id && i.visible);
  return (
    <div className="ub-req">
      <span className="ub-k sm">DÉBLOQUÉ PAR</span>
      {it.parent_id && <span className="ub-chip fixed">{code(it.parent_id)} · {items.find((i) => i.id === it.parent_id)?.title} <em>fait suite à</em></span>}
      {req.map((id) => (
        <span key={id} className="ub-chip">{code(id)} · {items.find((i) => i.id === id)?.title ?? 'projet supprimé'}
          <button type="button" onClick={() => onChange(req.filter((x) => x !== id))} aria-label="Retirer ce prérequis">×</button></span>
      ))}
      <select className="bc-input" value="" onChange={(e) => e.target.value && onChange([...req, e.target.value])} aria-label="Ajouter un prérequis">
        <option value="">+ Ajouter un projet à valider avant…</option>
        {ues.map((u) => {
          const its = options.filter((i) => i.ue_id === u.id);
          return its.length ? <optgroup key={u.id} label={`${u.code} · ${u.title}`}>{its.map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}</optgroup> : null;
        })}
      </select>
      <span className="bc-dim" style={{ fontSize: 11.5 }}>Le projet reste grisé tant que ces projets ne sont pas en Nova.</span>
    </div>
  );
}

const CSS = `
.ub{display:flex;flex-direction:column;gap:14px;color:#FFFFFF}
.ub-head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
.ub-head h1{margin:2px 0 4px;font-size:24px}
.ub-head p{margin:0;max-width:720px}
.ub-back{font:600 13px Inter,sans-serif;color:#85B7EB;text-decoration:none}
.ub-pub{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.ub-state{font:700 10.5px 'JetBrains Mono',monospace;letter-spacing:.08em;text-transform:uppercase;padding:4px 9px;border-radius:4px}
.ub-state.pub{background:rgba(63,207,142,.15);color:#7FD3A8}.ub-state.mod{background:rgba(239,159,39,.15);color:#EF9F27}
.ub-err{margin:0;padding:10px 14px;border-radius:6px;background:rgba(226,75,74,.12);color:#F5C4B3;font-size:13px}
.ub-grid{display:grid;grid-template-columns:330px minmax(0,1fr);gap:14px;align-items:start}
@media (max-width:1000px){.ub-grid{grid-template-columns:1fr}}
.ub-side{gap:10px!important;max-height:calc(100dvh / var(--z,1) - 210px);overflow:auto}
.ub-k{font:700 10.5px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.ub-k.sm{font-size:9.5px;color:#6F8FB0;margin-top:4px}
.ub-ring{border-radius:8px;background:#10304F;padding:10px 12px;display:flex;flex-direction:column;gap:8px}
.ub-ring[open]{display:flex}
.ub-ring summary{cursor:pointer;display:flex;flex-direction:column;gap:1px;list-style:none}
.ub-ring summary::-webkit-details-marker{display:none}
.ub-ring summary b{font-size:14px}.ub-ring summary em{font-style:normal;font-size:11.5px;color:#9DBDDC}
.ub-ring label{display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:#9DBDDC;margin-top:6px}
.ub-ring fieldset{border:1px solid #24486E;border-radius:6px;padding:6px 10px 10px;margin:8px 0 0}
.ub-ring legend{font-size:11px;color:#F5C77E;padding:0 4px}
.ub-nums{display:grid;grid-template-columns:repeat(2,1fr);gap:6px}
.ub-nums input{min-width:0;width:100%}
.ub-ue{display:grid;grid-template-columns:auto 1fr auto;grid-template-rows:auto auto;gap:4px 8px;align-items:center;padding:6px 0;border-top:1px solid #17375A}
.ub-ue .code{font:700 11px 'JetBrains Mono',monospace;color:#85B7EB}
.ub-ue .t{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ub-ue .tag{font:700 9px 'JetBrains Mono',monospace;color:#9DBDDC;text-transform:uppercase}
.ub-ue select{grid-column:1 / 3}
.ub-fac{grid-column:1 / -1;display:grid;grid-template-columns:1fr 1fr;gap:6px}
.ub-fac .bc-input{min-width:0;width:100%;box-sizing:border-box;font-size:12.5px}
.ub-mini{min-height:30px;padding:0 10px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;font:600 12px Inter,sans-serif;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
.ub-mini:hover{border-color:#85B7EB;color:#FFFFFF}
.ub-sep{height:1px;background:#17375A;margin:4px 0}
.ub-stage{position:relative;padding:12px!important;gap:8px!important}
.ub-stage.big{position:fixed;inset:0;z-index:300;width:calc(100vw / var(--z,1));height:calc(100vh / var(--z,1));border-radius:0;clip-path:none;background:#06182B!important;box-sizing:border-box}
.ub-tools{display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap}
.ub-zoom{display:flex;border-radius:999px;box-shadow:inset 0 0 0 1px #24486E;margin-left:auto}
.ub-zoom button{min-width:36px;height:32px;border:none;background:transparent;color:#FFFFFF;font:700 13px 'JetBrains Mono',monospace;cursor:pointer;border-radius:999px}
.ub-zoom button:hover{background:#17375A}
.ub-svg{width:100%;height:calc(100dvh / var(--z,1) - 260px);min-height:540px;border-radius:6px;background:radial-gradient(ellipse at center,#0C2742 0%,#07192D 60%,#05121F 100%);cursor:grab;touch-action:none;user-select:none}
.ub-stage.big .ub-svg{height:calc(100vh / var(--z,1) - 70px)}
.ub-svg.dragging{cursor:grabbing}
.ub-rname{fill:#9DBDDC;font-family:'JetBrains Mono',monospace;font-weight:700;letter-spacing:.12em;pointer-events:none}
.ub-corel{fill:#3A2405;font:700 22px 'JetBrains Mono',monospace;letter-spacing:.2em;pointer-events:none}
.ub-handle{cursor:ew-resize}
.ub-handle rect{fill:#0B2540;stroke:#EF9F27;stroke-width:2;vector-effect:non-scaling-stroke}
.ub-handle:hover rect{fill:#EF9F27}
.ub-orb{cursor:grab}
.ub-orb .o{fill:color-mix(in srgb,var(--c) 30%,#0B2540);stroke:var(--c);stroke-width:3}
.ub-orb .b{fill:none;stroke:#FFFFFF;stroke-dasharray:4 4}
.ub-orb.draft .o{stroke-dasharray:6 5;opacity:.75}
.ub-orb:hover .o{fill:color-mix(in srgb,var(--c) 50%,#0B2540)}
.ub-orb.sel .o{stroke:#FFFFFF;stroke-width:5}
.ub-orb.drag{opacity:.85}
.ub-nm{width:68px;height:68px;display:flex;align-items:center;justify-content:center;text-align:center;font:600 10px/1.15 Inter,sans-serif;color:#FFFFFF;hyphens:auto;overflow-wrap:anywhere;pointer-events:none;overflow:hidden}
.ub-nm.big{width:100%;height:100%;font-size:15px;color:#3A2405;font-weight:700}
.ub-orb.center{cursor:pointer}
.ub-uel{cursor:move}
.ub-uel rect{fill:rgba(7,25,45,.92);stroke:#85B7EB;stroke-width:1;vector-effect:non-scaling-stroke}
.ub-uel text{fill:#CFE3F7;font:700 11px 'JetBrains Mono',monospace;letter-spacing:.06em;pointer-events:none}
.ub-uel:hover rect,.ub-uel.drag rect{stroke:#FFFFFF;fill:#17375A}
.ub-float{position:absolute;right:22px;top:60px;width:320px;max-height:calc(100% - 80px);overflow:auto;display:flex;flex-direction:column;gap:10px;padding:16px;border-radius:8px;background:rgba(11,37,64,.97);box-shadow:0 0 0 1px #24486E,0 20px 40px rgba(0,0,0,.5)}
.ub-float .x{position:absolute;right:8px;top:6px;width:28px;height:28px;border:none;background:transparent;color:#9DBDDC;font-size:20px;cursor:pointer}
.ub-float .ttl{font-size:16px;padding-right:24px}
.ub-check,.ub-ring .ub-check{display:flex;flex-direction:row;align-items:center;gap:8px;font-size:13px;color:#CFE3F7;cursor:pointer}
.ub-row{display:flex;gap:8px;flex-wrap:wrap}
.ub-req{display:flex;flex-direction:column;gap:6px}
.ub-chip{display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:6px;background:#10304F;font-size:12.5px}
.ub-chip em{font-style:normal;font-size:11px;color:#9DBDDC;margin-left:auto}
.ub-chip button{margin-left:auto;border:none;background:transparent;color:#9DBDDC;font-size:16px;cursor:pointer}
.ub-chip.fixed{opacity:.8}
.ub-note{display:flex;flex-direction:column;gap:6px;padding:10px;border-radius:6px;background:rgba(239,159,39,.1);font-size:12px;color:#F5C77E}
`;
