'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { CORE, TIER_SCALE, layoutUniverse, rd, type Pt, type RingDef, type UniLayout, type UniUE, type UNode } from '@/lib/universe';
import { SUBJECT_COLORS } from '@/lib/hg-layout';
import type { ItemRow, SubjectRow, UERow } from '@/lib/ue';
import { CSS as BOCAL_CSS } from '../Bocal';

/* Constructeur de l'univers : on dessine directement le parcours.
   · Double-clic dans l'univers : un nouveau projet, là où on a cliqué.
   · Tirer la poignée ⊕ d'un astre vers un autre : un lien (le second s'ouvre quand le premier est en Nova).
   · Un projet sans lien s'ouvre dès que son anneau est découvert ; son anneau, c'est le cercle où il est posé.
   · Maj + glisser : sélection au lasso ; glisser une sélection la déplace.
   · L'UE et le semestre sont des étiquettes (repères des étudiants). Les projets importés de Moodle attendent dans le tiroir.
   · « Publier » publie tout d'un coup. */

type Ring = { ring: number; name: string; subtitle: string | null; radius: number; boss_name: string | null; questions: number; pass_pct: number; direct_pct: number; xp: number };
type View = { x: number; y: number; w: number; h: number };
type Grab =
  | { kind: 'nodes'; ids: string[]; start: Pt; base: Record<string, Pt>; moved: boolean; sx: number; sy: number }
  | { kind: 'ring'; ring: number; moved: boolean; sx: number; sy: number }
  | { kind: 'pan'; vx: number; vy: number; sx: number; sy: number; moved: boolean }
  | { kind: 'lasso'; a: Pt; b: Pt; sx: number; sy: number; moved: boolean; add: boolean }
  | { kind: 'link'; from: string; p: Pt; sx: number; sy: number; moved: boolean };

const ITEM_COLS = 'id,ue_id,subject_id,type,title,star_name,teacher,description,parent_id,position,visible,course_id,beacon,requires,extra_ues,tier';
const YEARS: Record<number, string> = { 1: 'DFGSO2', 2: 'DFGSO2', 3: 'DFGSO3', 4: 'DFGSO3', 5: 'DFASO1', 6: 'DFASO1', 7: 'DFASO2', 8: 'DFASO2', 9: '6e année', 10: '6e année' };
const NO_SUBJECT = 'Sans matière';
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const keyOf = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export default function UniverseBuilder() {
  const supabase = useMemo(() => createClient(), []);
  const [ues, setUes] = useState<UERow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [rings, setRings] = useState<Ring[] | null>(null);
  const [draft, setDraft] = useState<UniLayout>({});
  const [dirty, setDirty] = useState(false);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState<'' | 'saving' | 'saved'>('');
  const [sel, setSel] = useState<string[]>([]);
  const [selLink, setSelLink] = useState<string | null>(null);
  const [fs, setFs] = useState(false);
  const [busy, setBusy] = useState('');
  const [drawerQ, setDrawerQ] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);
  const [newSubject, setNewSubject] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [u, s, i, r, h, probe] = await Promise.all([
      supabase.from('ues').select('*').order('position').order('code'),
      supabase.from('ue_subjects').select('id,ue_id,name,color,position').order('position'),
      supabase.from('ue_items').select(ITEM_COLS).order('position'),
      supabase.from('hg_rings').select('*').order('ring'),
      supabase.from('hg_universe').select('draft,pending,published_at').eq('id', 1).maybeSingle(),
      supabase.from('ues').select('hidden').limit(1),
    ]);
    const e = u.error ?? s.error ?? i.error ?? r.error ?? h.error ?? probe.error;
    if (e) { if (/hg_rings|hg_universe|requires|beacon|extra_ues|hidden|tier|ring|schema cache|does not exist/i.test(e.message)) setMissing(true); setErr(e.message); return; }
    const UU = u.data as UERow[];
    setUes(UU); setSubjects(s.data as SubjectRow[]); setItems(i.data as unknown as ItemRow[]); setRings(r.data as Ring[]);
    const d = h.data as { draft: UniLayout; pending: number; published_at: string | null } | null;
    setDraft(d?.draft ?? {}); setPublishedAt(d?.published_at ?? null);
    const used = new Set((i.data as unknown as ItemRow[]).map((x) => x.ue_id));
    setDirty(!!d?.pending || UU.some((x) => used.has(x.id) && (x.status !== 'published' || x.pending > 0)));
    setErr('');
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  /* ---------- données dérivées ---------- */
  const ueById = useMemo(() => Object.fromEntries(ues.map((u) => [u.id, u])), [ues]);
  const subById = useMemo(() => Object.fromEntries(subjects.map((s) => [s.id, s])), [subjects]);
  const itemById = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);
  const tagUes = useMemo(() => ues.filter((u) => !u.hidden), [ues]);
  /** matières communes à tout l'univers : un nom = une branche = une couleur */
  const matieres = useMemo(() => {
    const out: { name: string; color: string; n: number }[] = [];
    for (const s of subjects) {
      const m = out.find((x) => keyOf(x.name) === keyOf(s.name));
      const n = items.filter((i) => i.subject_id === s.id).length;
      if (m) m.n += n; else out.push({ name: s.name, color: s.color, n });
    }
    return out;
  }, [subjects, items]);
  const colorOf = (name: string) => matieres.find((m) => keyOf(m.name) === keyOf(name))?.color ?? SUBJECT_COLORS[matieres.length % SUBJECT_COLORS.length];

  const uni: UniUE[] = useMemo(() => ues.map((u) => ({
    id: u.id, code: u.code, title: u.title, subtitle: u.subtitle, ring: u.ring ?? 1, semester: u.semester ?? 3, exam_date: u.exam_date ?? null, hidden: !!u.hidden,
    snapshot: {
      layout: null,
      subjects: subjects.filter((s) => s.ue_id === u.id).sort((a, b) => a.position - b.position).map((s) => ({ id: s.id, name: s.name, color: s.color })),
      items: items.filter((i) => i.ue_id === u.id && i.visible).sort((a, b) => a.position - b.position).map((i) => ({
        id: i.id, subject_id: i.subject_id, type: i.type, title: i.title, star_name: i.star_name ?? null, parent_id: i.parent_id, teacher: i.teacher,
        beacon: i.beacon, requires: i.requires ?? [], extra_ues: i.extra_ues ?? [], tier: i.tier ?? 1 })) as never,
    },
  })), [ues, subjects, items]);
  const defs: RingDef[] = useMemo(() => (rings ?? []).map((r) => ({ ring: r.ring, name: r.name, subtitle: r.subtitle, radius: r.radius })), [rings]);
  const U = useMemo(() => layoutUniverse(uni, defs, draft, { placedOnly: true }), [uni, defs, draft]);
  const drawer = useMemo(() => items.filter((i) => i.visible && !draft.pos?.[i.id] && i.id !== draft.center), [items, draft]);

  /* ---------- enregistrement ---------- */
  const saveT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingDraft = useRef<UniLayout | null>(null);
  const flush = useCallback(async () => {
    if (saveT.current) clearTimeout(saveT.current);
    const d = pendingDraft.current;
    if (!d) return;
    pendingDraft.current = null;
    const { error } = await supabase.from('hg_universe').update({ draft: d }).eq('id', 1);
    if (error) { setErr(error.message); setSaving(''); } else setSaving('saved');
  }, [supabase]);
  const saveDraft = useCallback((d: UniLayout) => {
    setSaving('saving'); setDirty(true);
    pendingDraft.current = d;
    if (saveT.current) clearTimeout(saveT.current);
    saveT.current = setTimeout(flush, 500);
  }, [flush]);
  const patchDraft = useCallback((f: (d: UniLayout) => UniLayout) => {
    setDraft((d) => { const n = f(d); saveDraft(n); return n; });
  }, [saveDraft]);
  const run = async (p: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await p;
    if (error) setErr(error.message); else { setDirty(true); setErr(''); }
    return !error;
  };

  const ringT = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const patchRing = (k: number, p: Partial<Ring>) => {
    setRings((l) => l?.map((r) => (r.ring === k ? { ...r, ...p } : r)) ?? l);
    clearTimeout(ringT.current[k]);
    ringT.current[k] = setTimeout(() => { run(supabase.from('hg_rings').update({ ...p, updated_at: new Date().toISOString() }).eq('ring', k)); }, 450);
  };
  const addRing = async () => {
    const k = (rings?.[rings.length - 1]?.ring ?? 0) + 1;
    if (k > 6) return;
    const { data, error } = await supabase.from('hg_rings').insert({ ring: k, name: `Anneau ${k}`, subtitle: null, radius: (rings?.[rings.length - 1]?.radius ?? 1000) + 600 }).select('*').single();
    if (error) { setErr(error.message); return; }
    setRings((l) => [...(l ?? []), data as Ring]);
  };
  const removeRing = async (k: number) => {
    if (U.nodes.some((n) => n.k === k)) { setErr('Déplace d’abord les projets posés dans cet anneau.'); return; }
    if (await run(supabase.from('hg_rings').delete().eq('ring', k))) setRings((l) => l?.filter((r) => r.ring !== k) ?? l);
  };

  /* ---------- UE (étiquettes) et matières ---------- */
  const patchUe = async (id: string, p: Partial<UERow>) => {
    setUes((l) => l.map((x) => (x.id === id ? { ...x, ...p } : x)));
    run(supabase.from('ues').update(p).eq('id', id));
  };
  const addUe = async () => {
    const n = tagUes.length + 1;
    const { data, error } = await supabase.from('ues').insert({ code: `UE${n}`, title: 'Nouvelle UE', position: n, semester: 3 }).select('*').single();
    if (error) { setErr(error.message); return; }
    setUes((l) => [...l, data as UERow]);
  };
  const hiddenRef = useRef<string | null>(null);
  const ensureHidden = async (): Promise<string | null> => {
    const h = ues.find((u) => u.hidden)?.id ?? hiddenRef.current;
    if (h) return h;
    const { data, error } = await supabase.from('ues').insert({ code: 'UNIV', title: 'Projets de l’univers', hidden: true, position: 999, semester: 3 }).select('*').single();
    if (error) { setErr(error.message); return null; }
    hiddenRef.current = (data as UERow).id;
    setUes((l) => [...l, data as UERow]);
    return (data as UERow).id;
  };
  /** la matière « name » dans l'UE ue (créée au besoin, avec la couleur commune) */
  const subjectCache = useRef<Record<string, string>>({});
  const ensureSubject = async (ue: string, name: string): Promise<string | null> => {
    const ex = subjects.find((s) => s.ue_id === ue && keyOf(s.name) === keyOf(name));
    if (ex) return ex.id;
    const ck = `${ue}|${keyOf(name)}`;
    if (subjectCache.current[ck]) return subjectCache.current[ck];
    const { data, error } = await supabase.from('ue_subjects').insert({ ue_id: ue, name, color: colorOf(name), position: subjects.filter((s) => s.ue_id === ue).length }).select('id,ue_id,name,color,position').single();
    if (error) { setErr(error.message); return null; }
    subjectCache.current[ck] = (data as SubjectRow).id;
    setSubjects((l) => [...l, data as SubjectRow]);
    return (data as SubjectRow).id;
  };
  const nameOfItemSubject = (it: ItemRow) => subById[it.subject_id]?.name ?? NO_SUBJECT;
  const recolor = async (name: string, color: string) => {
    const ids = subjects.filter((s) => keyOf(s.name) === keyOf(name)).map((s) => s.id);
    setSubjects((l) => l.map((s) => (ids.includes(s.id) ? { ...s, color } : s)));
    if (ids.length) run(supabase.from('ue_subjects').update({ color }).in('id', ids));
  };
  const renameMatiere = async (name: string, to: string) => {
    if (!to.trim()) return;
    const ids = subjects.filter((s) => keyOf(s.name) === keyOf(name)).map((s) => s.id);
    setSubjects((l) => l.map((s) => (ids.includes(s.id) ? { ...s, name: to } : s)));
    if (ids.length) run(supabase.from('ue_subjects').update({ name: to }).in('id', ids));
  };

  /* ---------- projets ---------- */
  const patchItem = async (id: string, p: Partial<ItemRow>) => {
    setItems((l) => l.map((i) => (i.id === id ? { ...i, ...p } : i)));
    return run(supabase.from('ue_items').update(p).eq('id', id));
  };
  const createItem = async (at: Pt) => {
    const ue = await ensureHidden();
    if (!ue) return;
    const lastSub = sel.length === 1 && itemById[sel[0]] ? nameOfItemSubject(itemById[sel[0]]) : matieres[0]?.name ?? NO_SUBJECT;
    const sub = await ensureSubject(ue, lastSub);
    if (!sub) return;
    const { data, error } = await supabase.from('ue_items').insert({ ue_id: ue, subject_id: sub, type: 'cm', title: 'Nouveau projet', position: items.length }).select(ITEM_COLS).single();
    if (error) { setErr(error.message); return; }
    const it = data as unknown as ItemRow;
    setItems((l) => [...l, it]);
    patchDraft((d) => ({ ...d, pos: { ...(d.pos ?? {}), [it.id]: { x: rd(at.x), y: rd(at.y) } } }));
    setSel([it.id]); setSelLink(null); setFresh(it.id); setDirty(true);
  };
  const setTag = async (ids: string[], ueId: string | null) => {
    const target = ueId ?? (await ensureHidden());
    if (!target) return;
    for (const id of ids) {
      const it = itemById[id];
      if (!it || it.ue_id === target) continue;
      const sub = await ensureSubject(target, nameOfItemSubject(it));
      if (!sub) return;
      await patchItem(id, { ue_id: target, subject_id: sub, extra_ues: (it.extra_ues ?? []).filter((x) => x !== target) });
    }
  };
  const setMatiere = async (ids: string[], name: string) => {
    for (const id of ids) {
      const it = itemById[id];
      if (!it) continue;
      const sub = await ensureSubject(it.ue_id, name);
      if (sub && sub !== it.subject_id) await patchItem(id, { subject_id: sub });
    }
  };
  const needsOfItem = (it: ItemRow) => [...(it.parent_id ? [it.parent_id] : []), ...(it.requires ?? []).filter((x) => x !== it.parent_id)];
  /** relier : « to » s'ouvre quand « from » est en Nova (on refuse les boucles) */
  const link = async (from: string, to: string) => {
    if (from === to) return;
    const t = itemById[to];
    if (!t || needsOfItem(t).includes(from)) return;
    const seen = new Set<string>(); const stack = [from];
    while (stack.length) {
      const c = stack.pop()!;
      if (c === to) { setErr('Ce lien ferait une boucle : ce projet mène déjà à l’autre.'); return; }
      if (seen.has(c)) continue;
      seen.add(c);
      const ci = itemById[c];
      if (ci) stack.push(...needsOfItem(ci));
    }
    await patchItem(to, { requires: [...(t.requires ?? []), from] });
  };
  const unlink = async (from: string, to: string) => {
    const t = itemById[to];
    if (!t) return;
    if (t.parent_id === from) await patchItem(to, { parent_id: null });
    if ((t.requires ?? []).includes(from)) await patchItem(to, { requires: (t.requires ?? []).filter((x) => x !== from) });
    setSelLink(null);
  };
  const unplace = (ids: string[]) => {
    patchDraft((d) => { const pos = { ...(d.pos ?? {}) }; for (const id of ids) delete pos[id]; return { ...d, pos, center: ids.includes(d.center ?? '') ? null : d.center }; });
    setSel([]);
  };
  const removeItems = async (ids: string[]) => {
    const names = ids.map((id) => itemById[id]?.title).filter(Boolean);
    if (!window.confirm(`Supprimer définitivement ${ids.length > 1 ? `ces ${ids.length} projets` : `« ${names[0]} »`} ? Ses documents, QCM et annales ne seront plus rattachés à rien.`)) return;
    for (const it of items) {
      if (ids.includes(it.id)) continue;
      const req = (it.requires ?? []).filter((x) => !ids.includes(x));
      const dropParent = !!it.parent_id && ids.includes(it.parent_id);
      if (req.length !== (it.requires ?? []).length || dropParent) await patchItem(it.id, { requires: req, ...(dropParent ? { parent_id: null } : {}) });
    }
    if (!(await run(supabase.from('ue_items').delete().in('id', ids)))) return;
    setItems((l) => l.filter((i) => !ids.includes(i.id)));
    unplace(ids);
  };
  const placeAuto = () => {
    const auto = layoutUniverse(uni, defs, draft);
    patchDraft((d) => {
      const pos = { ...(d.pos ?? {}) };
      for (const n of auto.nodes) if (!pos[n.id] && n.id !== d.center && !n.center) pos[n.id] = { x: n.x, y: n.y };
      return { ...d, pos, center: d.center ?? auto.center?.id ?? null };
    });
  };
  const publish = async () => {
    setBusy('publish');
    await flush();
    const { error } = await supabase.rpc('bocal_publish_all');
    setBusy('');
    if (error) { setErr(error.message); return; }
    setDirty(false); setPublishedAt(new Date().toISOString());
    setUes((l) => l.map((u) => ({ ...u, pending: 0, status: items.some((i) => i.ue_id === u.id) ? 'published' : u.status })));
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
    const a = box.w / box.h, s = 2 * (R + 200);
    return a > 1 ? { x: -s * a / 2, y: -s / 2, w: s * a, h: s } : { x: -s / 2, y: -s / a / 2, w: s, h: s / a };
  }, [box]);
  const [vb, setVb] = useState<View | null>(null);
  const home = fullFor((rings?.[0]?.radius ?? 1000) - 80);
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
    const w = clamp(v.w / f, full.w / 14, full.w * 1.3), h = (w * v.h) / v.w;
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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      if (e.key === 'Escape') { setSel([]); setSelLink(null); }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selLink) { const [f, t] = selLink.split('>'); unlink(f, t); }
        else if (sel.length) unplace(sel);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ---------- souris ---------- */
  const grab = useRef<Grab | null>(null);
  const [, force] = useState(0);
  const [moving, setMoving] = useState(false);
  const start = (e: React.PointerEvent, g: Grab) => { e.stopPropagation(); if (e.button !== 0) return; grab.current = g; (e.currentTarget as Element).setPointerCapture?.(e.pointerId); };
  const onMove = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 3) return;
    g.moved = true;
    const p = toWorld(e.clientX, e.clientY);
    if (g.kind === 'pan') { const k = view.w / box.w; setVb({ ...view, x: g.vx - (e.clientX - g.sx) * k, y: g.vy - (e.clientY - g.sy) * k }); return; }
    if (g.kind === 'lasso') { g.b = p; force((x) => x + 1); return; }
    if (g.kind === 'link') { g.p = p; force((x) => x + 1); return; }
    if (g.kind === 'nodes') {
      setMoving(true);
      const dx = p.x - g.start.x, dy = p.y - g.start.y;
      setDraft((d) => { const pos = { ...(d.pos ?? {}) }; for (const id of g.ids) if (g.base[id]) pos[id] = { x: rd(g.base[id].x + dx), y: rd(g.base[id].y + dy) }; return { ...d, pos }; });
    } else if (g.kind === 'ring') {
      const r = Math.round(Math.hypot(p.x, p.y) / 10) * 10;
      const prev = rings?.find((x) => x.ring === g.ring - 1)?.radius ?? CORE + 80;
      setRings((l) => l?.map((x) => (x.ring === g.ring ? { ...x, radius: Math.max(prev + 120, r) } : x)) ?? l);
    }
  };
  const onUp = (e: React.PointerEvent) => {
    const g = grab.current;
    grab.current = null;
    setMoving(false);
    if (!g) return;
    if (g.kind === 'pan' && !g.moved) { setSel([]); setSelLink(null); return; }
    if (g.kind === 'nodes' && g.moved) setDraft((d) => { saveDraft(d); return d; });
    if (g.kind === 'ring' && g.moved) { const r = rings?.find((x) => x.ring === g.ring); if (r) patchRing(g.ring, { radius: r.radius }); }
    if (g.kind === 'lasso') {
      const x0 = Math.min(g.a.x, g.b.x), x1 = Math.max(g.a.x, g.b.x), y0 = Math.min(g.a.y, g.b.y), y1 = Math.max(g.a.y, g.b.y);
      const ids = U.nodes.filter((n) => n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1).map((n) => n.id);
      setSel((s) => [...new Set([...s, ...ids])]); setSelLink(null);
      force((x) => x + 1);
    }
    if (g.kind === 'link') {
      const p = toWorld(e.clientX, e.clientY);
      const target = U.nodes.find((n) => Math.hypot(n.x - p.x, n.y - p.y) < (n.center ? CORE : 44 * (TIER_SCALE[n.tier] ?? 1)) && n.id !== g.from);
      if (target) link(g.from, target.id);
      force((x) => x + 1);
    }
  };
  const nodeDown = (e: React.PointerEvent, n: UNode) => {
    let ids = sel;
    if (e.shiftKey) { ids = sel.includes(n.id) ? sel.filter((x) => x !== n.id) : [...sel, n.id]; setSel(ids); setSelLink(null); e.stopPropagation(); return; }
    if (!sel.includes(n.id)) { ids = [n.id]; setSel(ids); setSelLink(null); }
    const p = toWorld(e.clientX, e.clientY);
    const movable = ids.filter((id) => U.byId[id] && !U.byId[id].center);
    start(e, { kind: 'nodes', ids: movable, start: p, base: Object.fromEntries(movable.map((id) => [id, { x: U.byId[id].x, y: U.byId[id].y }])), moved: false, sx: e.clientX, sy: e.clientY });
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain');
    if (!id || !itemById[id]) return;
    const p = toWorld(e.clientX, e.clientY);
    patchDraft((d) => ({ ...d, pos: { ...(d.pos ?? {}), [id]: { x: rd(p.x), y: rd(p.y) } } }));
    setSel([id]);
  };

  if (missing) return (
    <section className="n-card bc-panel bc">
      <style>{BOCAL_CSS}</style>
      <h1 style={{ margin: 0, fontSize: 22 }}>Constructeur de l’univers</h1>
      <p className="bc-dim">Lance les migrations <b>0026_univers.sql</b>, <b>0027_univers_anneaux.sql</b>, <b>0028_reperes.sql</b>, <b>0029_univers_direct.sql</b>, <b>0030_semestres.sql</b> puis <b>0031_tiers.sql</b> dans Supabase › SQL Editor pour construire l’univers.</p>
      <a className="bc-mini" href="/bocal">← Retour</a>
    </section>
  );
  if (!rings) return <section className="n-card bc-panel"><p className="bc-dim">{err ? `Erreur : ${err}` : 'Chargement de l’univers…'}</p></section>;

  const sw = view.w / box.w;
  const k = (px: number) => px * sw;
  const g = grab.current;
  const one = sel.length === 1 ? itemById[sel[0]] : null;
  const oneNode = one ? U.byId[one.id] : null;
  const dq = keyOf(drawerQ);
  const drawerShown = drawer.filter((i) => !dq || keyOf(i.title).includes(dq) || keyOf(ueById[i.ue_id]?.code ?? '').includes(dq));
  const linkEnds = selLink ? selLink.split('>') : null;

  return (
    <div className="ub bc">
      <style>{BOCAL_CSS}</style>
      <style>{CSS}</style>
      <div className="ub-head">
        <div>
          <a className="ub-back" href="/bocal?onglet=projets">← Bocal</a>
          <h1>Constructeur de l’univers</h1>
          <p className="bc-dim"><b>Double-clic</b> : un nouveau projet. <b>Glisser la poignée +</b> d’un astre vers un autre : un lien (le second s’ouvre quand le premier est en Nova). <b>Maj + glisser</b> : sélection au lasso. <b>Suppr</b> : remettre dans le tiroir.</p>
        </div>
        <div className="ub-pub">
          <span className={`ub-state ${dirty ? 'mod' : 'pub'}`}>{dirty ? 'Modifications à publier' : publishedAt ? 'Publié' : 'Jamais publié'}{saving === 'saving' ? ' · enregistrement…' : ''}</span>
          <a className="bc-mini" href="/holygraph" target="_blank" rel="noreferrer">Voir comme un étudiant ↗</a>
          <button type="button" className="bc-btn" onClick={publish} disabled={busy === 'publish'}>{busy === 'publish' ? 'Publication…' : 'Publier'}</button>
        </div>
      </div>
      {err && <p className="ub-err">{err} <button type="button" className="ub-mini" onClick={() => setErr('')}>OK</button></p>}

      <div className="ub-grid">
        <aside className="n-card ub-side">
          <span className="ub-k">TIROIR · {drawer.length} PROJET{drawer.length > 1 ? 'S' : ''} À POSER</span>
          <p className="bc-dim ub-hint">Glisse un projet dans l’univers pour le poser. Les projets importés de Moodle arrivent ici.</p>
          <div className="ub-row">
            <a className="ub-mini" href="/bocal/ue/nouvelle">Importer un plan Moodle</a>
            {drawer.length > 0 && <button type="button" className="ub-mini" onClick={placeAuto}>Tout poser automatiquement</button>}
          </div>
          {drawer.length > 6 && <input className="bc-input" value={drawerQ} onChange={(e) => setDrawerQ(e.target.value)} placeholder="Filtrer le tiroir…" />}
          <div className="ub-drawer">
            {drawerShown.slice(0, 80).map((i) => (
              <div key={i.id} className={`ub-dit ${sel.includes(i.id) ? 'on' : ''}`} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', i.id); e.dataTransfer.effectAllowed = 'move'; }}
                onClick={() => { setSel([i.id]); setSelLink(null); }}
                style={{ ['--c' as string]: subById[i.subject_id]?.color ?? '#378ADD' }} title="Glisser dans l’univers">
                <i /><span>{i.title}</span><em>{ueById[i.ue_id]?.hidden ? '' : ueById[i.ue_id]?.code}</em>
              </div>
            ))}
            {!drawer.length && <span className="bc-dim" style={{ fontSize: 12 }}>Vide : tous les projets sont posés.</span>}
          </div>

          <div className="ub-sep" />
          <span className="ub-k">PROJET DE DÉPART</span>
          <select className="bc-input" value={draft.center ?? ''} onChange={(e) => patchDraft((d) => { const pos = { ...(d.pos ?? {}) }; if (e.target.value) delete pos[e.target.value]; return { ...d, center: e.target.value || null, gate: false, pos }; })} aria-label="Projet au centre">
            <option value="">Aucun (centre vide)</option>
            {items.filter((i) => i.visible).map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}
          </select>

          <div className="ub-sep" />
          <span className="ub-k">MATIÈRES · UNE PAR BRANCHE</span>
          {matieres.filter((m) => m.name !== NO_SUBJECT || m.n).map((m) => (
            <div key={m.name} className="ub-mat">
              <input type="color" value={m.color} onChange={(e) => recolor(m.name, e.target.value)} aria-label={`Couleur de ${m.name}`} />
              <input className="bc-input" defaultValue={m.name} onBlur={(e) => e.target.value !== m.name && renameMatiere(m.name, e.target.value)} aria-label="Nom de la matière" />
              <em>{m.n}</em>
            </div>
          ))}
          {newSubject === null
            ? <button type="button" className="ub-mini" onClick={() => setNewSubject('')}>+ Nouvelle matière</button>
            : (
              <form className="ub-row" onSubmit={async (e) => { e.preventDefault(); const n = newSubject.trim(); if (n) { const ue = await ensureHidden(); if (ue) await ensureSubject(ue, n); } setNewSubject(null); }}>
                <input className="bc-input" autoFocus value={newSubject} onChange={(e) => setNewSubject(e.target.value)} placeholder="ex. Parodontologie" />
                <button type="submit" className="ub-mini">Créer</button>
              </form>
            )}

          <div className="ub-sep" />
          <span className="ub-k">UE DE LA FAC · ÉTIQUETTES</span>
          <p className="bc-dim ub-hint">Elles servent de repères aux étudiants : avec le filtre « Repère », ils voient tous les projets d’une UE ou d’un semestre. Elles ne rangent rien.</p>
          {tagUes.map((u) => (
            <div key={u.id} className="ub-ue">
              <input className="bc-input code" value={u.code} onChange={(e) => patchUe(u.id, { code: e.target.value })} aria-label="Code" />
              <input className="bc-input" value={u.title} onChange={(e) => patchUe(u.id, { title: e.target.value })} aria-label="Intitulé" />
              <select className="bc-input" value={u.semester ?? 3} onChange={(e) => patchUe(u.id, { semester: Number(e.target.value) })} aria-label="Semestre">
                {Array.from({ length: 10 }, (_, i) => i + 1).map((s) => <option key={s} value={s}>S{s} · {YEARS[s]}</option>)}
              </select>
              <label className="exam">Partiel (facultatif)<input className="bc-input" type="date" value={u.exam_date ?? ''} onChange={(e) => patchUe(u.id, { exam_date: e.target.value || null })} aria-label="Date du partiel" /></label>
              <em>{items.filter((i) => i.ue_id === u.id || (i.extra_ues ?? []).includes(u.id)).length} projets</em>
            </div>
          ))}
          <button type="button" className="ub-mini" onClick={addUe}>+ Nouvelle UE</button>

          <div className="ub-sep" />
          <span className="ub-k">ANNEAUX</span>
          {rings.map((r) => (
            <details key={r.ring} className="ub-ring">
              <summary><b>{r.name}</b><em>{r.subtitle} · {U.nodes.filter((n) => n.k === r.ring).length} projets</em></summary>
              <label>Nom<input className="bc-input" value={r.name} maxLength={40} onChange={(e) => patchRing(r.ring, { name: e.target.value || `Anneau ${r.ring}` })} /></label>
              <label>Sous-titre<input className="bc-input" value={r.subtitle ?? ''} maxLength={60} onChange={(e) => patchRing(r.ring, { subtitle: e.target.value || null })} /></label>
              <label>Rayon<input className="bc-input" type="number" step={50} min={200} value={r.radius} onChange={(e) => patchRing(r.ring, { radius: clamp(Number(e.target.value) || 200, 200, 20000) })} /></label>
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
              {r.ring > 1 && r.ring === rings.length && <button type="button" className="ub-mini" onClick={() => removeRing(r.ring)}>Supprimer l’anneau</button>}
            </details>
          ))}
          {rings.length < 6 && <button type="button" className="ub-mini" onClick={addRing}>+ Ajouter un anneau</button>}
        </aside>

        <section ref={stageRef} className={`n-card ub-stage ${fs ? 'big' : ''}`} aria-label="L’univers">
          <div className="ub-tools">
            <span className="bc-dim">{U.nodes.length} projet{U.nodes.length > 1 ? 's' : ''} dans l’univers{sel.length > 1 ? ` · ${sel.length} sélectionnés` : ''}</span>
            <div className="ub-zoom">
              <button type="button" onClick={() => zoomBy(0.8)} aria-label="Dézoomer">−</button>
              <button type="button" onClick={() => setVb(null)} title="Revenir au premier cycle">{Math.round(zoom * 100)} %</button>
              <button type="button" onClick={() => zoomBy(1.25)} aria-label="Zoomer">+</button>
            </div>
            <button type="button" className="bc-mini" onClick={() => setVb(fullFor(U.R))}>Tout l’univers</button>
            <button type="button" className="bc-mini" onClick={toggleFs}>{fs ? 'Quitter le plein écran' : 'Plein écran'}</button>
          </div>
          <svg ref={svgRef} className={`ub-svg ${moving ? 'dragging' : ''}`} viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            onPointerDown={(e) => { const p = toWorld(e.clientX, e.clientY); start(e, e.shiftKey ? { kind: 'lasso', a: p, b: p, sx: e.clientX, sy: e.clientY, moved: false, add: true } : { kind: 'pan', vx: view.x, vy: view.y, sx: e.clientX, sy: e.clientY, moved: false }); }}
            onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            onDoubleClick={(e) => { if ((e.target as Element).closest('.ub-orb, .ub-handle, .ub-ln, .ub-linkh')) return; createItem(toWorld(e.clientX, e.clientY)); }}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }} onDrop={onDrop}>
            <defs>
              <radialGradient id="ubcore"><stop offset="0" stopColor="#FFFBEA" /><stop offset=".4" stopColor="#FFD27A" /><stop offset=".75" stopColor="#EF9F27" /><stop offset="1" stopColor="#9A5A0E" /></radialGradient>
              <radialGradient id="ubglow"><stop offset="0" stopColor="rgba(255,200,110,.18)" /><stop offset=".7" stopColor="rgba(239,159,39,.04)" /><stop offset="1" stopColor="rgba(239,159,39,0)" /></radialGradient>
            </defs>
            <circle cx="0" cy="0" r={U.rings[0]?.r1 ?? 1000} fill="url(#ubglow)" />
            {U.rings.map((r) => {
              const hx = Math.cos(-Math.PI / 4) * r.r1, hy = Math.sin(-Math.PI / 4) * r.r1;
              return (
                <g key={r.ring}>
                  <circle cx="0" cy="0" r={r.r1} fill="none" stroke={r.k === 1 ? 'rgba(239,159,39,.7)' : '#378ADD'} strokeWidth={k(2)} strokeDasharray={r.k === 1 ? undefined : `${k(8)} ${k(6)}`} />
                  <text x={-r.r1 * Math.cos(0.5)} y={-r.r1 * Math.sin(0.5)} className="ub-rname" fontSize={k(12)} textAnchor="middle">{r.name.toUpperCase()}{r.subtitle ? ` · ${r.subtitle}` : ''}</text>
                  <g className="ub-handle" transform={`translate(${hx} ${hy})`} onPointerDown={(e) => start(e, { kind: 'ring', ring: r.ring, moved: false, sx: e.clientX, sy: e.clientY })}>
                    <rect x={-k(9)} y={-k(9)} width={k(18)} height={k(18)} transform="rotate(45)" />
                    <title>Glisser pour changer la taille de l’anneau « {r.name} »</title>
                  </g>
                </g>
              );
            })}
            {!U.center && <circle cx="0" cy="0" r={k(6)} fill="#EF9F27" opacity=".6" />}
            {U.links.filter((l) => !l.trail).map((l) => {
              const id = `${l.from}>${l.to}`;
              return (
                <g key={l.id} className={`ub-ln ${selLink === id ? 'on' : ''}`} onPointerDown={(e) => { e.stopPropagation(); setSelLink(id); setSel([]); }}>
                  <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} className="hit" strokeWidth={k(14)} />
                  <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={selLink === id ? '#FFFFFF' : l.color} strokeOpacity=".85" strokeWidth={k(selLink === id ? 3.5 : 2.2)} />
                  <circle cx={l.x1 + (l.x2 - l.x1) * 0.62} cy={l.y1 + (l.y2 - l.y1) * 0.62} r={k(3.5)} fill={l.color} />
                </g>
              );
            })}
            {U.center && (
              <g className={`ub-orb center ${sel.includes(U.center.id) ? 'sel' : ''}`} onPointerDown={(e) => nodeDown(e, U.center!)}>
                <circle r={CORE + 30} fill="url(#ubglow)" />
                <circle r={CORE} fill="url(#ubcore)" stroke={sel.includes(U.center.id) ? '#FFFFFF' : 'none'} strokeWidth={k(3)} />
                <foreignObject x={-CORE + 12} y={-CORE + 12} width={2 * CORE - 24} height={2 * CORE - 24}><div className="ub-nm big" lang="fr">{U.center.name}</div></foreignObject>
                <title>Projet de départ : {U.center.title}</title>
              </g>
            )}
            {U.nodes.filter((n) => !n.center).map((n) => (
              <g key={n.id} className={`ub-orb ${sel.includes(n.id) ? 'sel' : ''}`} transform={`translate(${n.x} ${n.y}) scale(${TIER_SCALE[n.tier] ?? 1})`} onPointerDown={(e) => nodeDown(e, n)} style={{ ['--c' as string]: n.color }}>
                <circle r="39" className="o" />
                {n.beacon && <circle r="47" className="b" />}
                <foreignObject x="-34" y="-34" width="68" height="68"><div className="ub-nm" lang="fr">{n.name}</div></foreignObject>
                <title>{n.title}</title>
              </g>
            ))}
            {oneNode && (() => {
              const r = oneNode.center ? CORE : 39 * (TIER_SCALE[oneNode.tier] ?? 1);
              const hx = oneNode.x + r * 0.72 + k(6), hy = oneNode.y - r * 0.72 - k(6);
              return (
                <g className="ub-linkh" transform={`translate(${hx} ${hy}) scale(${sw})`} onPointerDown={(e) => { const p = toWorld(e.clientX, e.clientY); start(e, { kind: 'link', from: oneNode.id, p, sx: e.clientX, sy: e.clientY, moved: false }); }}>
                  <circle r="11" /><text y="5" textAnchor="middle">+</text>
                  <title>Glisser vers un autre projet : il s’ouvrira quand celui-ci sera en Nova</title>
                </g>
              );
            })()}
            {g?.kind === 'link' && g.moved && oneNode && <line x1={oneNode.x} y1={oneNode.y} x2={g.p.x} y2={g.p.y} stroke="#FFFFFF" strokeWidth={k(2)} strokeDasharray={`${k(6)} ${k(4)}`} pointerEvents="none" />}
            {g?.kind === 'lasso' && g.moved && <rect x={Math.min(g.a.x, g.b.x)} y={Math.min(g.a.y, g.b.y)} width={Math.abs(g.b.x - g.a.x)} height={Math.abs(g.b.y - g.a.y)} fill="rgba(133,183,235,.1)" stroke="#85B7EB" strokeWidth={k(1)} strokeDasharray={`${k(5)} ${k(4)}`} pointerEvents="none" />}
          </svg>

          {one && (
            <div className="ub-float" key={one.id}>
              <button type="button" className="x" onClick={() => setSel([])} aria-label="Fermer">×</button>
              <span className="ub-k">{oneNode ? (oneNode.center ? 'PROJET DE DÉPART' : U.rings[oneNode.k - 1]?.name.toUpperCase()) : 'DANS LE TIROIR'}</span>
              <input className="bc-input ttl" value={one.title} autoFocus={fresh === one.id} onFocus={(e) => { if (fresh === one.id) { e.target.select(); setFresh(null); } }} onChange={(e) => patchItem(one.id, { title: e.target.value })} aria-label="Titre du projet" />
              <label className="ub-f">Nom dans l’astre<input className="bc-input" value={one.star_name ?? ''} placeholder={one.title} maxLength={60} onChange={(e) => patchItem(one.id, { star_name: e.target.value || null })} /></label>
              <div className="ub-f">Difficulté (taille de l’astre)
                <div className="ub-tiers" role="radiogroup" aria-label="Difficulté">
                  {[1, 2, 3].map((t) => <button key={t} type="button" role="radio" aria-checked={(one.tier ?? 1) === t} className={(one.tier ?? 1) === t ? 'on' : ''} onClick={() => patchItem(one.id, { tier: t })}><i style={{ width: 8 * (TIER_SCALE[t] ?? 1), height: 8 * (TIER_SCALE[t] ?? 1) }} />Tier {t}</button>)}
                </div>
              </div>
              <label className="ub-f">Matière
                <select className="bc-input" value={nameOfItemSubject(one)} onChange={(e) => setMatiere([one.id], e.target.value)}>
                  {matieres.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
                </select>
              </label>
              <label className="ub-f">UE de la fac
                <select className="bc-input" value={ueById[one.ue_id]?.hidden ? '' : one.ue_id} onChange={(e) => setTag([one.id], e.target.value || null)}>
                  <option value="">Aucune</option>
                  {tagUes.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.title} · S{u.semester ?? 3}</option>)}
                </select>
              </label>
              {tagUes.length > 1 && !ueById[one.ue_id]?.hidden && (
                <div className="ub-req">
                  {(one.extra_ues ?? []).map((id) => (
                    <span key={id} className="ub-chip">Compte aussi pour {ueById[id]?.code ?? '?'}<button type="button" onClick={() => patchItem(one.id, { extra_ues: (one.extra_ues ?? []).filter((x) => x !== id) })} aria-label="Retirer">×</button></span>
                  ))}
                  <select className="bc-input" value="" onChange={(e) => e.target.value && patchItem(one.id, { extra_ues: [...(one.extra_ues ?? []), e.target.value] })} aria-label="Compte aussi pour une autre UE">
                    <option value="">+ Compte aussi pour l’UE…</option>
                    {tagUes.filter((u) => u.id !== one.ue_id && !(one.extra_ues ?? []).includes(u.id)).map((u) => <option key={u.id} value={u.id}>{u.code} · {u.title}</option>)}
                  </select>
                </div>
              )}
              <label className="ub-check"><input type="checkbox" checked={!!one.beacon} onChange={(e) => patchItem(one.id, { beacon: e.target.checked })} />Phare : visible à travers la brume</label>
              <div className="ub-req">
                <span className="ub-k sm">S’OUVRE QUAND CES PROJETS SONT EN NOVA</span>
                {needsOfItem(one).map((id) => (
                  <span key={id} className="ub-chip">{itemById[id]?.title ?? 'projet supprimé'}<button type="button" onClick={() => unlink(id, one.id)} aria-label="Retirer ce lien">×</button></span>
                ))}
                {!needsOfItem(one).length && <span className="bc-dim" style={{ fontSize: 12 }}>Aucun : il s’ouvre dès que son anneau est découvert. Tire la poignée + d’un autre astre vers celui-ci pour le relier.</span>}
                {items.some((i) => needsOfItem(i).includes(one.id)) && (
                  <span className="bc-dim" style={{ fontSize: 12 }}>Il ouvre : {items.filter((i) => needsOfItem(i).includes(one.id)).map((i) => i.title).join(', ')}</span>
                )}
              </div>
              <a className="bc-btn ub-go" href={`/bocal/cours/${one.id}`}>Paramétrer la page du projet →</a>
              <span className="bc-dim" style={{ fontSize: 11.5, marginTop: -4 }}>Holodex, QCM d’entraînement, annales, image occlusion</span>
              <div className="ub-row">
                {oneNode && !oneNode.center && <button type="button" className="ub-mini" onClick={() => patchDraft((d) => { const pos = { ...(d.pos ?? {}) }; delete pos[one.id]; return { ...d, center: one.id, gate: false, pos }; })}>Mettre au centre</button>}
                {oneNode && <button type="button" className="ub-mini" onClick={() => unplace([one.id])}>Remettre dans le tiroir</button>}
                <button type="button" className="ub-mini danger" onClick={() => removeItems([one.id])}>Supprimer</button>
              </div>
            </div>
          )}
          {sel.length > 1 && (
            <div className="ub-float">
              <button type="button" className="x" onClick={() => setSel([])} aria-label="Fermer">×</button>
              <span className="ub-k">{sel.length} PROJETS SÉLECTIONNÉS</span>
              <p className="bc-dim" style={{ margin: 0, fontSize: 12 }}>Glisse l’un d’eux pour les déplacer ensemble.</p>
              <div className="ub-f">Difficulté
                <div className="ub-tiers">
                  {[1, 2, 3].map((t) => <button key={t} type="button" onClick={() => sel.forEach((id) => patchItem(id, { tier: t }))}><i style={{ width: 8 * (TIER_SCALE[t] ?? 1), height: 8 * (TIER_SCALE[t] ?? 1) }} />Tier {t}</button>)}
                </div>
              </div>
              <label className="ub-f">Matière
                <select className="bc-input" value="" onChange={(e) => e.target.value && setMatiere(sel, e.target.value)}>
                  <option value="">Changer la matière…</option>
                  {matieres.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
                </select>
              </label>
              <label className="ub-f">UE de la fac
                <select className="bc-input" value="__" onChange={(e) => e.target.value !== '__' && setTag(sel, e.target.value || null)}>
                  <option value="__">Étiqueter…</option>
                  <option value="">Aucune</option>
                  {tagUes.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.title} · S{u.semester ?? 3}</option>)}
                </select>
              </label>
              <div className="ub-row">
                <button type="button" className="ub-mini" onClick={() => unplace(sel)}>Remettre dans le tiroir</button>
                <button type="button" className="ub-mini danger" onClick={() => removeItems(sel)}>Supprimer</button>
              </div>
            </div>
          )}
          {linkEnds && (
            <div className="ub-float">
              <button type="button" className="x" onClick={() => setSelLink(null)} aria-label="Fermer">×</button>
              <span className="ub-k">LIEN</span>
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.45 }}><b>{itemById[linkEnds[1]]?.title}</b> s’ouvre quand <b>{itemById[linkEnds[0]]?.title}</b> est en Nova.</p>
              <button type="button" className="ub-mini danger" onClick={() => unlink(linkEnds[0], linkEnds[1])}>Supprimer le lien</button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

const CSS = `
.ub{display:flex;flex-direction:column;gap:14px;color:#FFFFFF}
.ub-head{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
.ub-head h1{margin:2px 0 4px;font-size:24px}
.ub-head p{margin:0;max-width:820px;font-size:13px}
.ub-back{font:600 13px Inter,sans-serif;color:#85B7EB;text-decoration:none}
.ub-pub{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.ub-state{font:700 10.5px 'JetBrains Mono',monospace;letter-spacing:.08em;text-transform:uppercase;padding:4px 9px;border-radius:4px}
.ub-state.pub{background:rgba(63,207,142,.15);color:#7FD3A8}.ub-state.mod{background:rgba(239,159,39,.15);color:#EF9F27}
.ub-err{margin:0;padding:10px 14px;border-radius:6px;background:rgba(226,75,74,.12);color:#F5C4B3;font-size:13px;display:flex;gap:10px;align-items:center}
.ub-grid{display:grid;grid-template-columns:320px minmax(0,1fr);gap:14px;align-items:start}
@media (max-width:1000px){.ub-grid{grid-template-columns:1fr}}
.ub-side{gap:8px!important;max-height:calc(100dvh / var(--z,1) - 200px);overflow:auto}
.ub-k{font:700 10.5px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.ub-k.sm{font-size:9.5px;color:#6F8FB0}
.ub-hint{margin:0;font-size:12px}
.ub-sep{height:1px;background:#17375A;margin:6px 0}
.ub-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.ub-row .bc-input{flex:1;min-width:0}
.ub-mini{min-height:30px;padding:0 10px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;font:600 12px Inter,sans-serif;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
.ub-mini:hover{border-color:#85B7EB;color:#FFFFFF}
.ub-mini.danger{color:#F09595;border-color:rgba(240,149,149,.4)}
.ub-drawer{display:flex;flex-direction:column;gap:3px;max-height:260px;overflow:auto}
.ub-dit{display:flex;align-items:center;gap:8px;min-height:32px;padding:0 10px;border-radius:6px;background:#10304F;cursor:grab;font-size:13px}
.ub-dit:hover,.ub-dit.on{background:#17375A}
.ub-dit i{width:10px;height:10px;border-radius:50%;background:var(--c);flex:none}
.ub-dit span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ub-dit em{font:700 10px 'JetBrains Mono',monospace;font-style:normal;color:#85B7EB}
.ub-mat{display:grid;grid-template-columns:30px 1fr auto;gap:8px;align-items:center}
.ub-mat input[type=color]{width:30px;height:30px;border:none;padding:0;background:none;cursor:pointer}
.ub-mat .bc-input{min-height:32px;font-size:13px;min-width:0}
.ub-mat em{font:700 11px 'JetBrains Mono',monospace;font-style:normal;color:#6F8FB0}
.ub-ue{display:grid;grid-template-columns:70px 1fr;gap:6px;padding:8px;border-radius:6px;background:#10304F}
.ub-ue .bc-input{min-width:0;width:100%;box-sizing:border-box;min-height:32px;font-size:12.5px}
.ub-ue .code{font:700 12px 'JetBrains Mono',monospace}
.ub-ue select{grid-column:1 / -1}
.ub-ue .exam{grid-column:1 / -1;display:flex;align-items:center;gap:8px;font-size:11.5px;color:#9DBDDC}
.ub-ue .exam .bc-input{flex:1}
.ub-ue em{grid-column:1 / -1;font-style:normal;font-size:11px;color:#9DBDDC}
.ub-ring{border-radius:8px;background:#10304F;padding:10px 12px;display:flex;flex-direction:column;gap:8px}
.ub-ring summary{cursor:pointer;display:flex;flex-direction:column;gap:1px;list-style:none}
.ub-ring summary::-webkit-details-marker{display:none}
.ub-ring summary b{font-size:14px}.ub-ring summary em{font-style:normal;font-size:11.5px;color:#9DBDDC}
.ub-ring label{display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:#9DBDDC;margin-top:6px}
.ub-ring fieldset{border:1px solid #24486E;border-radius:6px;padding:6px 10px 10px;margin:8px 0 0}
.ub-ring legend{font-size:11px;color:#F5C77E;padding:0 4px}
.ub-nums{display:grid;grid-template-columns:repeat(2,1fr);gap:6px}
.ub-nums input{min-width:0;width:100%}
.ub-stage{position:relative;padding:12px!important;gap:8px!important}
.ub-stage.big{position:fixed;inset:0;z-index:300;width:calc(100vw / var(--z,1));height:calc(100vh / var(--z,1));border-radius:0;clip-path:none;background:#06182B!important;box-sizing:border-box}
.ub-tools{display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap}
.ub-zoom{display:flex;border-radius:999px;box-shadow:inset 0 0 0 1px #24486E;margin-left:auto}
.ub-zoom button{min-width:36px;height:32px;border:none;background:transparent;color:#FFFFFF;font:700 13px 'JetBrains Mono',monospace;cursor:pointer;border-radius:999px}
.ub-zoom button:hover{background:#17375A}
.ub-svg{width:100%;height:calc(100dvh / var(--z,1) - 250px);min-height:540px;border-radius:6px;background:radial-gradient(ellipse at center,#0C2742 0%,#07192D 60%,#05121F 100%);cursor:grab;touch-action:none;user-select:none}
.ub-stage.big .ub-svg{height:calc(100vh / var(--z,1) - 70px)}
.ub-svg.dragging{cursor:grabbing}
.ub-rname{fill:#9DBDDC;font-family:'JetBrains Mono',monospace;font-weight:700;letter-spacing:.12em;pointer-events:none}
.ub-handle{cursor:ew-resize}
.ub-handle rect{fill:#0B2540;stroke:#EF9F27;stroke-width:2;vector-effect:non-scaling-stroke}
.ub-handle:hover rect{fill:#EF9F27}
.ub-ln{cursor:pointer}
.ub-ln .hit{stroke:transparent}
.ub-ln:hover line:not(.hit){stroke-opacity:1}
.ub-orb{cursor:grab}
.ub-orb .o{fill:color-mix(in srgb,var(--c) 30%,#0B2540);stroke:var(--c);stroke-width:3}
.ub-orb .b{fill:none;stroke:#FFFFFF;stroke-dasharray:4 4;stroke-width:1.5}
.ub-orb:hover .o{fill:color-mix(in srgb,var(--c) 50%,#0B2540)}
.ub-orb.sel .o{stroke:#FFFFFF;stroke-width:5}
.ub-orb.center{cursor:pointer}
.ub-nm{width:68px;height:68px;display:flex;align-items:center;justify-content:center;text-align:center;font:600 10px/1.15 Inter,sans-serif;color:#FFFFFF;hyphens:auto;overflow-wrap:anywhere;pointer-events:none;overflow:hidden}
.ub-nm.big{width:100%;height:100%;font-size:15px;color:#3A2405;font-weight:700}
.ub-linkh{cursor:crosshair}
.ub-linkh circle{fill:#FFFFFF;stroke:#378ADD;stroke-width:2}
.ub-linkh text{fill:#0B2540;font:700 16px Inter,sans-serif;pointer-events:none}
.ub-linkh:hover circle{fill:#85B7EB}
.ub-float{position:absolute;right:22px;top:60px;width:320px;max-height:calc(100% - 80px);overflow:auto;display:flex;flex-direction:column;gap:10px;padding:16px;border-radius:8px;background:rgba(11,37,64,.97);box-shadow:0 0 0 1px #24486E,0 20px 40px rgba(0,0,0,.5)}
.ub-float .x{position:absolute;right:8px;top:6px;width:28px;height:28px;border:none;background:transparent;color:#9DBDDC;font-size:20px;cursor:pointer}
.ub-float .ttl{font-size:16px;font-weight:700;min-height:42px}
.ub-f{display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:#9DBDDC}
.ub-check{display:flex;flex-direction:row;align-items:center;gap:8px;font-size:13px;color:#CFE3F7;cursor:pointer}
.ub-req{display:flex;flex-direction:column;gap:6px}
.ub-chip{display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:6px;background:#10304F;font-size:12.5px}
.ub-chip button{margin-left:auto;border:none;background:transparent;color:#9DBDDC;font-size:16px;cursor:pointer}
.ub-tiers{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.ub-tiers button{display:flex;align-items:center;justify-content:center;gap:6px;min-height:34px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;font:600 12.5px Inter,sans-serif;cursor:pointer}
.ub-tiers button i{border-radius:50%;background:#85B7EB;flex:none}
.ub-tiers button:hover{border-color:#85B7EB}
.ub-tiers button.on{background:#FFFFFF;color:#0B2540;border-color:#FFFFFF}.ub-tiers button.on i{background:#378ADD}
.ub-go{justify-content:center;text-decoration:none;display:flex;align-items:center;color:#0B2540!important}
`;
