'use client';
import { MAX_UPLOAD, uploadFile } from '@/lib/upload';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { layoutGraph, PRESETS, SUBJECT_COLORS, TYPE_LABEL, type ItemType, type Layout, type Pt } from '@/lib/hg-layout';
import { catOfFile, descendants, docCat, fileSize, kindOfFile, MIGRATION_UE, safeName, treeOrder, type ItemRow, type ResourceRow, type SubjectRow, type UERow } from '@/lib/ue';
import { CSS as BOCAL_CSS, ErrBox } from '../Bocal';
import HGPreview, { type DragPhase } from './HGPreview';

type Sel = { kind: 'item' | 'subject'; id: string } | null;
type Course = { id: string; name: string; ue: string };
type Queued = { t: ReturnType<typeof setTimeout>; table: string; id: string; patch: Record<string, unknown> };
const TYPES: ItemType[] = ['cm', 'tp', 'ed', 'el'];
const ITEM_COLS = 'id,ue_id,subject_id,type,title,star_name,teacher,description,parent_id,position,visible,course_id';
const ITEM_COLS_B = `${ITEM_COLS},beacon`;
const ITEM_COLS_OLD = 'id,ue_id,subject_id,type,title,teacher,description,parent_id,position,visible,course_id';


/** Constructeur d'une UE : arbre à gauche, holy graph en direct au centre, inspecteur à droite. */
export default function UEEditor({ id }: { id: string }) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [ue, setUe] = useState<UERow | null>(null);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [res, setRes] = useState<ResourceRow[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [err, setErr] = useState('');
  const [sel, setSel] = useState<Sel>(null);
  const [busy, setBusy] = useState(0);
  const [saveErr, setSaveErr] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [flash, setFlash] = useState('');
  const [noStar, setNoStar] = useState(false);
  const [noBeacon, setNoBeacon] = useState(false);
  // plein écran du graphe seul (et non de toute la page de l'intra)
  const stageRef = useRef<HTMLElement>(null);
  const [fs, setFs] = useState(false);
  useEffect(() => {
    const on = () => { if (!document.fullscreenElement) setFs(false); };
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  useEffect(() => {
    if (!fs) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.fullscreenElement) setFs(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fs]);
  const toggleFs = () => {
    if (fs) {
      setFs(false);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } else {
      setFs(true);   // la fenêtre du graphe recouvre l'intra, puis occupe tout l'écran si le navigateur l'accepte
      stageRef.current?.requestFullscreen?.().catch(() => {});
    }
  };
  const timers = useRef<Record<string, Queued>>({});
  const drag = useRef<{ kind: 'item' | 'subject'; id: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const history = useRef<Layout[]>([]);
  const [, setHist] = useState(0);
  const dragBase = useRef<{ mod: Pt; nodes: Record<string, Pt> } | null>(null);
  const undoRef = useRef<() => void>(() => {});

  /* ---------- chargement ---------- */
  const refreshUe = useCallback(async () => {
    // seulement l'état géré par le serveur : jamais les champs en cours de saisie (sinon le texte tapé « saute »)
    const { data } = await supabase.from('ues').select('status,pending,published_at').eq('id', id).single();
    if (data) setUe((u) => (u ? { ...u, ...(data as Pick<UERow, 'status' | 'pending' | 'published_at'>) } : u));
  }, [supabase, id]);

  useEffect(() => {
    (async () => {
      const [u, s, i, c] = await Promise.all([
        supabase.from('ues').select('*').eq('id', id).maybeSingle(),
        supabase.from('ue_subjects').select('id,ue_id,name,color,position').eq('ue_id', id).order('position'),
        supabase.from('ue_items').select(ITEM_COLS_B).eq('ue_id', id).order('position')
          .then(async (r) => (r.error && /beacon/.test(r.error.message) ? (setNoBeacon(true), await supabase.from('ue_items').select(ITEM_COLS).eq('ue_id', id).order('position')) : r))
          .then(async (r) => (r.error && /star_name/.test(r.error.message) ? (setNoStar(true), await supabase.from('ue_items').select(ITEM_COLS_OLD).eq('ue_id', id).order('position')) : r)),
        supabase.from('courses').select('id,name,ue').order('ue').order('sort'),
      ]);
      const e = u.error ?? s.error ?? i.error;
      if (e) { setErr(e.message); return; }
      if (!u.data) { setErr('introuvable'); return; }
      setUe(u.data as UERow); setSubjects(s.data as SubjectRow[]); setItems(i.data as ItemRow[]);
      setCourses((c.data as Course[]) ?? []);
      const ids = (i.data as ItemRow[]).map((x) => x.id);
      if (ids.length) {
        const r = await supabase.from('ue_resources').select('*').in('item_id', ids).order('position');
        if (!r.error) setRes(r.data as ResourceRow[]);
      }
    })();
  }, [supabase, id]);

  /* ---------- enregistrement automatique ---------- */
  const run = useCallback(async (table: string, rowId: string, patch: Record<string, unknown>) => {
    const { error } = await supabase.from(table).update(patch).eq('id', rowId);
    if (error) setSaveErr(error.message); else setSaveErr('');
  }, [supabase]);

  const queue = useCallback((table: string, rowId: string, patch: Record<string, unknown>, delay = 600) => {
    const key = `${table}:${rowId}`;
    const prev = timers.current[key];
    if (prev) clearTimeout(prev.t); else setBusy((n) => n + 1);
    const merged = { ...(prev?.patch ?? {}), ...patch };
    const t = setTimeout(async () => {
      delete timers.current[key];
      await run(table, rowId, merged);
      setBusy((n) => n - 1);
      refreshUe();
    }, delay);
    timers.current[key] = { t, table, id: rowId, patch: merged };
  }, [run, refreshUe]);

  const flush = useCallback(async () => {
    const all = Object.values(timers.current);
    timers.current = {};
    all.forEach((q) => clearTimeout(q.t));
    await Promise.all(all.map(async (q) => { await run(q.table, q.id, q.patch); setBusy((n) => n - 1); }));
  }, [run]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (Object.keys(timers.current).length) { e.preventDefault(); } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if (typing) return;
      if (e.key === 'Escape') setSel(null);
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undoRef.current(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const say = (m: string) => { setFlash(m); setTimeout(() => setFlash(''), 2600); };
  const fail = (m: string) => { setSaveErr(m); };

  /* ---------- modifications ---------- */
  const patchUe = (p: Partial<UERow>, delay?: number) => { setUe((u) => (u ? { ...u, ...p } : u)); queue('ues', id, p, delay); };
  const patchSubject = (sid: string, p: Partial<SubjectRow>, delay?: number) => { setSubjects((l) => l.map((s) => (s.id === sid ? { ...s, ...p } : s))); queue('ue_subjects', sid, p, delay); };
  const patchItem = (iid: string, p: Partial<ItemRow>, delay?: number) => { setItems((l) => l.map((i) => (i.id === iid ? { ...i, ...p } : i))); queue('ue_items', iid, p, delay); };

  const addSubject = async () => {
    const color = SUBJECT_COLORS[subjects.length % SUBJECT_COLORS.length];
    const { data, error } = await supabase.from('ue_subjects').insert({ ue_id: id, name: 'Nouvelle matière', color, position: subjects.length }).select('id,ue_id,name,color,position').single();
    if (error) return fail(error.message);
    setSubjects((l) => [...l, data as SubjectRow]);
    setSel({ kind: 'subject', id: data.id });
    refreshUe();
  };

  const addItem = async (subjectId: string, parent?: ItemRow) => {
    const inSub = items.filter((i) => i.subject_id === subjectId);
    const position = parent ? parent.position + 1 : inSub.length ? Math.max(...inSub.map((i) => i.position)) + 1 : 0;
    const shifted = new Set<string>();
    if (parent) {
      // on décale ceux qui suivent pour insérer la suite juste après son parent
      const after = inSub.filter((i) => i.position >= position);
      after.forEach((i) => shifted.add(i.id));
      await Promise.all(after.map((i) => supabase.from('ue_items').update({ position: i.position + 1 }).eq('id', i.id)));
    }
    const row = { ue_id: id, subject_id: subjectId, type: parent?.type ?? 'cm', title: parent ? `${parent.title} (suite)` : 'Nouveau cours', position, parent_id: parent?.id ?? null, teacher: parent?.teacher ?? null };
    const { data: raw, error } = await supabase.from('ue_items').insert(row).select((noStar ? ITEM_COLS_OLD : noBeacon ? ITEM_COLS : ITEM_COLS_B) as string).single();
    if (error) return fail(error.message);
    const data = raw as unknown as ItemRow;
    setItems((l) => [...l.map((i) => (shifted.has(i.id) ? { ...i, position: i.position + 1 } : i)), data]);
    setSel({ kind: 'item', id: data.id });
    refreshUe();
  };

  const removeItem = async (iid: string) => {
    await flush();
    const { error } = await supabase.from('ue_items').delete().eq('id', iid);
    if (error) return fail(error.message);
    const paths = res.filter((r) => r.item_id === iid && r.storage_path).map((r) => r.storage_path as string);
    if (paths.length) await supabase.storage.from('ressources').remove(paths);
    setItems((l) => l.filter((i) => i.id !== iid).map((i) => (i.parent_id === iid ? { ...i, parent_id: null } : i)));
    setRes((l) => l.filter((r) => r.item_id !== iid));
    setSel(null);
    refreshUe();
  };

  const removeSubject = async (sid: string) => {
    await flush();
    const { error } = await supabase.from('ue_subjects').delete().eq('id', sid);
    if (error) return fail(error.message);
    const gone = new Set(items.filter((i) => i.subject_id === sid).map((i) => i.id));
    const paths = res.filter((r) => gone.has(r.item_id) && r.storage_path).map((r) => r.storage_path as string);
    if (paths.length) await supabase.storage.from('ressources').remove(paths);
    setSubjects((l) => l.filter((s) => s.id !== sid));
    setItems((l) => l.filter((i) => !gone.has(i.id)));
    setRes((l) => l.filter((r) => !gone.has(r.item_id)));
    setSel(null);
    refreshUe();
  };

  /** Déplace un élément dans une matière, avant un autre élément (ou à la fin). */
  const moveItem = async (iid: string, subjectId: string, beforeId: string | null) => {
    const moving = items.find((i) => i.id === iid);
    if (!moving || beforeId === iid) return;
    const changedSubject = moving.subject_id !== subjectId;
    const list = items.filter((i) => i.subject_id === subjectId && i.id !== iid).sort((a, b) => a.position - b.position);
    const at = beforeId ? Math.max(0, list.findIndex((i) => i.id === beforeId)) : list.length;
    const moved: ItemRow = { ...moving, subject_id: subjectId, parent_id: changedSubject ? null : moving.parent_id };
    list.splice(at, 0, moved);
    const updates: { id: string; patch: Partial<ItemRow> }[] = [];
    const next = items.map((i) => {
      if (changedSubject && i.parent_id === iid) { updates.push({ id: i.id, patch: { parent_id: null } }); return { ...i, parent_id: null }; }
      return i;
    }).map((i) => {
      const k = list.findIndex((x) => x.id === i.id);
      if (k < 0) return i;
      const n = { ...(i.id === iid ? moved : i), position: k };
      const patch: Partial<ItemRow> = {};
      if (i.position !== k) patch.position = k;
      if (i.id === iid && changedSubject) { patch.subject_id = subjectId; patch.parent_id = null; }
      if (Object.keys(patch).length) updates.push({ id: i.id, patch });
      return n;
    });
    setItems(next);
    await flush();
    const results = await Promise.all(updates.map((u) => supabase.from('ue_items').update(u.patch).eq('id', u.id)));
    const e = results.find((r) => r.error)?.error;
    if (e) fail(e.message);
    refreshUe();
  };

  const moveSubject = async (sid: string, beforeId: string | null) => {
    if (sid === beforeId) return;
    const list = subjects.filter((s) => s.id !== sid);
    const at = beforeId ? Math.max(0, list.findIndex((s) => s.id === beforeId)) : list.length;
    const me = subjects.find((s) => s.id === sid);
    if (!me) return;
    list.splice(at, 0, me);
    const changed = list.map((s, k) => ({ s, k })).filter(({ s, k }) => s.position !== k);
    setSubjects(list.map((s, k) => ({ ...s, position: k })));
    const results = await Promise.all(changed.map(({ s, k }) => supabase.from('ue_subjects').update({ position: k }).eq('id', s.id)));
    const e = results.find((r) => r.error)?.error;
    if (e) fail(e.message);
    refreshUe();
  };

  const shiftItem = (it: ItemRow, dir: -1 | 1) => {
    const list = items.filter((i) => i.subject_id === it.subject_id).sort((a, b) => a.position - b.position);
    const k = list.findIndex((i) => i.id === it.id);
    const j = k + dir;
    if (j < 0 || j >= list.length) return;
    moveItem(it.id, it.subject_id, dir === -1 ? list[j].id : list[j + 1]?.id ?? null);
  };

  /* ---------- ressources ---------- */
  const addLink = async (itemId: string, kind: 'link' | 'video', title: string, url: string) => {
    const position = res.filter((r) => r.item_id === itemId).length;
    const { data, error } = await supabase.from('ue_resources').insert({ item_id: itemId, kind, title: title || url, url, position, category: kind === 'video' ? 'video' : 'article' }).select('*').single();
    if (error) return fail(error.message);
    setRes((l) => [...l, data as ResourceRow]);
    refreshUe();
  };
  const addPdf = async (itemId: string, file: File) => {
    if (file.size > MAX_UPLOAD) return fail('Fichier trop lourd : 150 Mo au maximum.');
    setBusy((n) => n + 1);
    const path = `${id}/${itemId}/${Date.now()}-${safeName(file.name)}`;
    const up = await uploadFile(supabase, 'ressources', path, file);
    if (up.error) { setBusy((n) => n - 1); return fail(/bucket/i.test(up.error) ? `Stockage introuvable : lance ${MIGRATION_UE} dans Supabase.` : up.error); }
    const position = res.filter((r) => r.item_id === itemId).length;
    const { data, error } = await supabase.from('ue_resources').insert({ item_id: itemId, kind: kindOfFile(file), category: catOfFile(file), title: file.name.replace(/\.[a-z0-9]{2,4}$/i, ''), storage_path: path, size_bytes: file.size, position }).select('*').single();
    setBusy((n) => n - 1);
    if (error) return fail(error.message);
    setRes((l) => [...l, data as ResourceRow]);
    say('PDF déposé');
    refreshUe();
  };
  const removeRes = async (r: ResourceRow) => {
    const { error } = await supabase.from('ue_resources').delete().eq('id', r.id);
    if (error) return fail(error.message);
    if (r.storage_path) await supabase.storage.from('ressources').remove([r.storage_path]);
    setRes((l) => l.filter((x) => x.id !== r.id));
    refreshUe();
  };
  const openRes = async (r: ResourceRow) => {
    if (r.url) { window.open(r.url, '_blank', 'noopener'); return; }
    if (!r.storage_path) return;
    const { data, error } = await supabase.storage.from('ressources').createSignedUrl(r.storage_path, 3600);
    if (error) return fail(error.message);
    window.open(data.signedUrl, '_blank', 'noopener');
  };

  /* ---------- publication ---------- */
  const publish = async () => {
    setPublishing(true);
    await flush();
    const { error } = await supabase.rpc('bocal_publish_ue', { p_ue: id });
    setPublishing(false);
    if (error) return fail(error.message);
    await refreshUe();
    say('Publié : les étudiants voient cette version');
  };
  const unpublish = async () => {
    await flush();
    const { error } = await supabase.rpc('bocal_unpublish_ue', { p_ue: id });
    if (error) return fail(error.message);
    await refreshUe();
    say('UE retirée du holy graph des étudiants');
  };
  const removeUe = async () => {
    await flush();
    const paths = res.filter((r) => r.storage_path).map((r) => r.storage_path as string);
    const { error } = await supabase.from('ues').delete().eq('id', id);
    if (error) return fail(error.message);
    if (paths.length) await supabase.storage.from('ressources').remove(paths);
    router.push('/bocal?onglet=hg');
  };

  /* ---------- rendu ---------- */
  const layout: Layout = ue?.layout ?? {};
  const graph = useMemo(() => layoutGraph(subjects, items.filter((i) => i.visible), ue?.layout ?? {}), [subjects, items, ue?.layout]);

  /* ---------- disposition du graphe ---------- */
  const commitLayout = (next: Layout) => {
    history.current = [...history.current.slice(-39), layout];
    setHist((n) => n + 1);
    patchUe({ layout: next }, 300);
  };
  const undo = () => {
    const prev = history.current.pop();
    if (!prev) return;
    setHist((n) => n + 1);
    patchUe({ layout: prev }, 300);
  };
  undoRef.current = undo;
  const onDrag = (kind: 'node' | 'mod', did: string, x: number, y: number, phase: DragPhase) => {
    if (phase === 'start') {
      history.current = [...history.current.slice(-39), layout];
      setHist((n) => n + 1);
      if (kind === 'mod') {
        const m = graph.mods.find((g) => g.id === did);
        dragBase.current = m ? { mod: { x: m.x, y: m.y }, nodes: Object.fromEntries(graph.nodes.filter((n) => n.mod === did).map((n) => [n.id, { x: n.x, y: n.y }])) } : null;
        setSel({ kind: 'subject', id: did });
      } else setSel({ kind: 'item', id: did });
      return;
    }
    const pos = { ...(layout.pos ?? {}) };
    const R = (v: number) => Math.round(v);
    if (kind === 'node') pos[did] = { x: R(x), y: R(y) };
    else if (dragBase.current) {
      const b = dragBase.current, dx = x - b.mod.x, dy = y - b.mod.y;
      pos[did] = { x: R(x), y: R(y) };
      for (const [nid, p] of Object.entries(b.nodes)) pos[nid] = { x: R(p.x + dx), y: R(p.y + dy) };
    }
    const next = { ...layout, pos };
    if (phase === 'move') setUe((u) => (u ? { ...u, layout: next } : u));
    else patchUe({ layout: next }, 300);
  };
  if (err) {
    if (err === 'introuvable') return <div className="bc"><style>{BOCAL_CSS}</style><section className="n-card bc-panel"><p className="bc-warn">Cette UE n&apos;existe plus.</p><a className="bc-mini" href="/bocal?onglet=hg">← Retour aux holy graphs</a></section></div>;
    return <div className="bc"><style>{BOCAL_CSS}</style><ErrBox err={err} hint={MIGRATION_UE} /></div>;
  }
  if (!ue) return <div className="bc"><style>{BOCAL_CSS}</style><section className="n-card bc-panel"><p className="bc-dim">Chargement du constructeur…</p></section></div>;

  const selItem = sel?.kind === 'item' ? items.find((i) => i.id === sel.id) ?? null : null;
  const selSubject = sel?.kind === 'subject' ? subjects.find((s) => s.id === sel.id) ?? null : null;
  const hidden = items.filter((i) => !i.visible).length;
  const status = ue.status === 'draft'
    ? { cls: 'draft', txt: 'Brouillon · jamais publiée' }
    : ue.pending ? { cls: 'mod', txt: `${ue.pending} modification${ue.pending > 1 ? 's' : ''} non publiée${ue.pending > 1 ? 's' : ''}` } : { cls: 'pub', txt: 'En ligne · à jour' };
  const canPublish = items.length > 0 && (ue.status === 'draft' || ue.pending > 0);

  const onDragOver = (key: string) => (e: React.DragEvent) => { if (drag.current) { e.preventDefault(); if (over !== key) setOver(key); } };
  const endDrag = () => { drag.current = null; setOver(null); };

  return (
    <div className="bc ued">
      <style>{BOCAL_CSS}</style>
      <style>{CSS}</style>

      <header className="ued-top n-card">
        <div className="ued-id">
          <a href="/bocal?onglet=hg" className="ued-back" aria-label="Retour aux holy graphs">←</a>
          <div className="ued-names">
            <input className="ued-code" value={ue.code} maxLength={12} aria-label="Code de l'UE" size={Math.max(3, ue.code.length)} onChange={(e) => patchUe({ code: e.target.value })} />
            <input className="ued-title" value={ue.title} aria-label="Nom de l'UE" placeholder="Nom de l'UE" autoFocus={ue.title === 'Nouvelle UE'}
              onFocus={(e) => ue.title === 'Nouvelle UE' && e.target.select()} onChange={(e) => patchUe({ title: e.target.value })} />
          </div>
        </div>
        <div className="ued-actions">
          <span className="ued-save" aria-live="polite">{saveErr ? <span className="bad">Erreur d&apos;enregistrement</span> : busy ? 'Enregistrement…' : 'Enregistré'}</span>
          <span className={`hgl-state ${status.cls}`}>{status.txt}</span>
          <a className="bc-mini" href={`/holygraph?ue=${id}&apercu=1`} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Voir comme un étudiant ↗</a>
          <button type="button" className="bc-btn" onClick={publish} disabled={!canPublish || publishing}>{publishing ? 'Publication…' : ue.status === 'draft' ? 'Publier' : 'Publier les modifications'}</button>
        </div>
      </header>
      {saveErr && <p className="bc-warn ued-err">{/layout/i.test(saveErr) ? 'Lance 0012_ue_layout.sql dans Supabase › SQL Editor pour enregistrer la disposition. ' : /PGRST|schema cache|does not exist/i.test(saveErr) ? `Lance ${MIGRATION_UE} dans Supabase › SQL Editor. ` : ''}Détail : {saveErr} <button type="button" className="bc-mini" onClick={() => setSaveErr('')}>OK</button></p>}
      {flash && <div className="ued-flash" role="status">{flash}</div>}

      <div className="ued-grid">
        {/* ---- arbre ---- */}
        <aside className="n-card ued-tree" aria-label="Structure de l'UE">
          <div className="ued-h"><span>STRUCTURE</span><button type="button" className={`ued-link ${!sel ? 'on' : ''}`} onClick={() => setSel(null)}>Réglages de l&apos;UE</button></div>
          {subjects.length === 0 && <p className="bc-dim">Commence par ajouter une matière : chaque matière devient une branche du graphe.</p>}
          {[...subjects].sort((a, b) => a.position - b.position).map((s) => {
            const rows = treeOrder(items, s.id);
            const sk = `s:${s.id}`;
            return (
              <div key={s.id} className="ued-sub">
                <div className={`ued-srow ${sel?.id === s.id ? 'on' : ''} ${over === sk ? 'over' : ''}`} draggable
                  onDragStart={(e) => { drag.current = { kind: 'subject', id: s.id }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', s.id); }}
                  onDragEnd={endDrag} onDragOver={onDragOver(sk)} onDragLeave={() => setOver(null)}
                  onDrop={(e) => { e.preventDefault(); const d = drag.current; endDrag(); if (!d) return; if (d.kind === 'subject') moveSubject(d.id, s.id); else moveItem(d.id, s.id, null); }}
                  onClick={() => setSel({ kind: 'subject', id: s.id })}>
                  <span className="grip" aria-hidden="true">⋮⋮</span>
                  <span className="dot" style={{ background: s.color }} />
                  <span className="nm">{s.name}</span>
                  <span className="ct">{rows.length}</span>
                </div>
                <ul className="ued-items">
                  {rows.map(({ item: it, depth }) => {
                    const ik = `i:${it.id}`;
                    const n = res.filter((r) => r.item_id === it.id).length;
                    return (
                      <li key={it.id}>
                        <button type="button" draggable className={`ued-irow ${sel?.id === it.id ? 'on' : ''} ${over === ik ? 'over' : ''} ${it.visible ? '' : 'off'}`}
                          style={{ paddingLeft: 12 + depth * 18 }}
                          onDragStart={(e) => { drag.current = { kind: 'item', id: it.id }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.id); }}
                          onDragEnd={endDrag} onDragOver={onDragOver(ik)} onDragLeave={() => setOver(null)}
                          onDrop={(e) => { e.preventDefault(); const d = drag.current; endDrag(); if (d?.kind === 'item') moveItem(d.id, it.subject_id, it.id); }}
                          onClick={() => setSel({ kind: 'item', id: it.id })}>
                          {depth > 0 && <span className="suite" aria-label="suite de">↳</span>}
                          <span className={`shape t-${it.type}`} style={{ ['--c' as string]: s.color }} aria-hidden="true" />
                          <span className="nm">{it.title}</span>
                          {n > 0 && <span className="ct" title={`${n} ressource${n > 1 ? 's' : ''}`}>📎{n}</span>}
                          {!it.visible && <span className="tag">masqué</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <button type="button" className="ued-add" onClick={() => addItem(s.id)}>+ Élément</button>
              </div>
            );
          })}
          <button type="button" className="ued-addsub" onClick={addSubject}>+ Matière</button>
          <p className="ued-tip">Glisse un élément sur un autre pour le placer avant lui, ou sur une matière pour l&apos;y déplacer.</p>
        </aside>

        {/* ---- graphe ---- */}
        <section ref={stageRef} className={`n-card ued-stage ${fs ? 'big' : ''}`} aria-label="Aperçu du holy graph">
          <div className="ued-h"><span>APERÇU EN DIRECT</span><span className="bc-dim">{items.length - hidden} élément{items.length - hidden > 1 ? 's' : ''} visible{items.length - hidden > 1 ? 's' : ''}{hidden ? ` · ${hidden} masqué${hidden > 1 ? 's' : ''}` : ''}</span></div>
          <div className="ued-lay">
            <div className="ued-seg" role="radiogroup" aria-label="Disposition du graphe">
              {PRESETS.map((p) => {
                const on = (layout.preset ?? 'rosace') === p.id;
                return <button key={p.id} type="button" role="radio" aria-checked={on} className={on ? 'on' : ''} title={p.hint} onClick={() => commitLayout({ preset: p.id, seed: 0, pos: {} })}>{p.label}</button>;
              })}
            </div>
            <button type="button" className="bc-mini" title="Une autre version de cette disposition" onClick={() => commitLayout({ ...layout, seed: 1 + Math.floor(Math.random() * 1e9), pos: {} })}>⟳ Varier</button>
            <span className="sp" />
            {Object.keys(layout.pos ?? {}).length > 0 && <button type="button" className="bc-mini" title="Revenir à la disposition générée" onClick={() => commitLayout({ ...layout, pos: {} })}>Replacer automatiquement</button>}
            <button type="button" className="bc-mini" disabled={!history.current.length} onClick={undo} title="Annuler (Ctrl+Z)">↶ Annuler</button>
            <button type="button" className={`bc-mini ${fs ? 'ued-fsbtn' : ''}`} onClick={toggleFs} aria-pressed={fs} title="Le graphe occupe tout l’écran (Échap pour sortir)">{fs ? '⤡ Quitter le plein écran' : '⤢ Plein écran'}</button>
          </div>
          <div className="ued-canvas">
            {subjects.length ? <HGPreview graph={graph} code={ue.code} title={ue.title} selected={selItem?.id ?? null} selectedMod={selSubject?.id ?? null} zoomable
              onSelect={(nid) => setSel({ kind: 'item', id: nid })} onSelectMod={(sid) => setSel({ kind: 'subject', id: sid })} onDrag={onDrag} /> : <p className="bc-dim">Le graphe apparaîtra ici dès la première matière.</p>}
          </div>
          <div className="ued-legend">
            <span><i className="chain" />Suite de cours (verrouillée tant que le précédent n&apos;est pas en Nova)</span>
            <span><i className="ring" />Couleur de la matière</span>
            <span className="tip">Glisse un astre pour le placer, ou le losange d&apos;une matière pour déplacer sa branche. Zoom : Ctrl + molette (ou pincer), + et −, 0 pour tout voir. Zoomé : glisse le fond pour te déplacer.</span>
          </div>
          {fs && (selItem || selSubject) && (
            <div className="ued-float" role="dialog" aria-label="Élément sélectionné">
              {selItem ? (
                <>
                  <div className="ued-h"><span>ASTRE</span><button type="button" className="ued-ico" aria-label="Fermer" onClick={() => setSel(null)}>×</button></div>
                  <Field label="Titre"><input className="bc-input" value={selItem.title} onChange={(e) => patchItem(selItem.id, { title: e.target.value })} /></Field>
                  <Field label="Nom dans l'astre"><input className="bc-input" value={selItem.star_name ?? ''} placeholder={selItem.title} maxLength={60} disabled={noStar} onChange={(e) => patchItem(selItem.id, { star_name: e.target.value || null })} /></Field>
                  <span className="ued-hint">Les autres réglages sont dans l&apos;inspecteur, hors plein écran.</span>
                </>
              ) : selSubject ? (
                <>
                  <div className="ued-h"><span>MATIÈRE</span><button type="button" className="ued-ico" aria-label="Fermer" onClick={() => setSel(null)}>×</button></div>
                  <Field label="Nom"><input className="bc-input" value={selSubject.name} onChange={(e) => patchSubject(selSubject.id, { name: e.target.value })} /></Field>
                </>
              ) : null}
            </div>
          )}
        </section>

        {/* ---- inspecteur ---- */}
        <aside className="n-card ued-insp" aria-label="Inspecteur">
          {selItem ? (
            <ItemInspector key={selItem.id} it={selItem} noStar={noStar} noBeacon={noBeacon} items={items} subjects={subjects} courses={courses} res={res.filter((r) => r.item_id === selItem.id).sort((a, b) => a.position - b.position)}
              patch={(p, d) => patchItem(selItem.id, p, d)}
              move={(sid) => moveItem(selItem.id, sid, null)}
              shift={(d) => shiftItem(selItem, d)}
              addSuite={() => addItem(selItem.subject_id, selItem)}
              remove={() => removeItem(selItem.id)}
              addLink={(k, t, u) => addLink(selItem.id, k, t, u)}
              addPdf={(f) => addPdf(selItem.id, f)}
              removeRes={removeRes} openRes={openRes}
              renameRes={(r, title) => { setRes((l) => l.map((x) => (x.id === r.id ? { ...x, title } : x))); queue('ue_resources', r.id, { title }); }} />
          ) : selSubject ? (
            <SubjectInspector key={selSubject.id} s={selSubject} count={items.filter((i) => i.subject_id === selSubject.id).length}
              patch={(p, d) => patchSubject(selSubject.id, p, d)} add={() => addItem(selSubject.id)} remove={() => removeSubject(selSubject.id)} />
          ) : (
            <UEInspector ue={ue} patch={patchUe} unpublish={unpublish} remove={removeUe} />
          )}
        </aside>
      </div>
    </div>
  );
}

/* ---------------- inspecteurs ---------------- */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="ued-f"><span>{label}</span>{children}</label>;
}

function Confirm({ label, warn, onYes }: { label: string; warn: string; onYes: () => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button type="button" className="bc-mini warn" onClick={() => setAsk(true)}>{label}</button>;
  return (
    <div className="ued-confirm">
      <p>{warn}</p>
      <div className="bc-filters"><button type="button" className="bc-mini warn" onClick={onYes}>Oui, supprimer</button><button type="button" className="bc-mini" onClick={() => setAsk(false)}>Annuler</button></div>
    </div>
  );
}

function UEInspector({ ue, patch, unpublish, remove }: { ue: UERow; patch: (p: Partial<UERow>, d?: number) => void; unpublish: () => void; remove: () => void }) {
  return (
    <div className="ued-form">
      <div className="ued-h"><span>RÉGLAGES DE L&apos;UE</span></div>
      <Field label="Code"><input className="bc-input" value={ue.code} maxLength={12} onChange={(e) => patch({ code: e.target.value })} /></Field>
      <Field label="Titre"><input className="bc-input" value={ue.title} onChange={(e) => patch({ title: e.target.value })} /></Field>
      <Field label="Sous-titre"><input className="bc-input" value={ue.subtitle ?? ''} placeholder="ex. Semestre 5 · 6 ECTS" onChange={(e) => patch({ subtitle: e.target.value || null })} /></Field>
      <p className="bc-dim">Sélectionne une matière ou un élément dans l&apos;arbre ou sur le graphe pour le modifier. Tout s&apos;enregistre automatiquement ; les étudiants voient les changements quand tu publies.</p>
      {ue.published_at && <p className="bc-dim">Dernière publication : {new Date(ue.published_at).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
      <div className="ued-danger">
        {ue.status === 'published' && <button type="button" className="bc-mini" onClick={unpublish}>Retirer du holy graph des étudiants</button>}
        <Confirm label="Supprimer l'UE" warn="Toute l'UE sera supprimée : matières, éléments et PDF déposés. C'est définitif." onYes={remove} />
      </div>
    </div>
  );
}

function SubjectInspector({ s, count, patch, add, remove }: { s: SubjectRow; count: number; patch: (p: Partial<SubjectRow>, d?: number) => void; add: () => void; remove: () => void }) {
  return (
    <div className="ued-form">
      <div className="ued-h"><span>MATIÈRE</span></div>
      <Field label="Nom"><input className="bc-input" value={s.name} autoFocus={s.name === 'Nouvelle matière'} onFocus={(e) => s.name === 'Nouvelle matière' && e.target.select()} onChange={(e) => patch({ name: e.target.value })} /></Field>
      <div className="ued-f"><span>Couleur de la branche</span>
        <div className="ued-swatches">
          {SUBJECT_COLORS.map((c) => <button key={c} type="button" aria-label={`Couleur ${c}`} aria-pressed={s.color === c} className={s.color === c ? 'on' : ''} style={{ background: c }} onClick={() => patch({ color: c }, 0)} />)}
        </div>
      </div>
      <button type="button" className="bc-mini good" onClick={add}>+ Ajouter un élément à cette matière</button>
      <div className="ued-danger">
        <Confirm label="Supprimer la matière" warn={count ? `Ses ${count} élément${count > 1 ? 's' : ''} et leurs ressources seront supprimés aussi.` : 'La matière sera supprimée.'} onYes={remove} />
      </div>
    </div>
  );
}

function ItemInspector({ it, noStar, noBeacon, items, subjects, courses, res, patch, move, shift, addSuite, remove, addLink, addPdf, removeRes, openRes, renameRes }: {
  it: ItemRow; noStar: boolean; noBeacon: boolean; items: ItemRow[]; subjects: SubjectRow[]; courses: Course[]; res: ResourceRow[];
  patch: (p: Partial<ItemRow>, d?: number) => void; move: (sid: string) => void; shift: (d: -1 | 1) => void; addSuite: () => void; remove: () => void;
  addLink: (k: 'link' | 'video', title: string, url: string) => void; addPdf: (f: File) => void; removeRes: (r: ResourceRow) => void; openRes: (r: ResourceRow) => void; renameRes: (r: ResourceRow, t: string) => void;
}) {
  const [adding, setAdding] = useState<null | 'link' | 'video'>(null);
  const [lt, setLt] = useState('');
  const [lu, setLu] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const banned = descendants(items, it.id);
  const parents = items.filter((i) => i.subject_id === it.subject_id && i.id !== it.id && !banned.has(i.id)).sort((a, b) => a.position - b.position);
  const fresh = it.title === 'Nouveau cours' || it.title.endsWith('(suite)');
  const urlOk = /^https?:\/\/\S+\.\S+/.test(lu.trim());

  return (
    <div className="ued-form">
      <a className="ued-manage" href={`/bocal/cours/${it.id}`}><b>Gérer le contenu du cours</b><span>Annales, QCM d&apos;entraînement, réglages de la page</span><em>→</em></a>
      <div className="ued-h"><span>ÉLÉMENT</span>
        <span className="bc-filters" style={{ gap: 4 }}>
          <button type="button" className="ued-ico" aria-label="Monter" onClick={() => shift(-1)}>↑</button>
          <button type="button" className="ued-ico" aria-label="Descendre" onClick={() => shift(1)}>↓</button>
        </span>
      </div>
      <div className="ued-f"><span>Type</span>
        <div className="ued-types" role="radiogroup" aria-label="Type">
          {TYPES.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={it.type === t} className={it.type === t ? 'on' : ''} onClick={() => patch({ type: t }, 0)}>
              <i className={`shape t-${t}`} style={{ ['--c' as string]: it.type === t ? '#0B2540' : '#85B7EB' }} />{TYPE_LABEL[t]}
            </button>
          ))}
        </div>
      </div>
      <Field label="Titre"><input className="bc-input" value={it.title} autoFocus={fresh} onFocus={(e) => fresh && e.target.select()} onChange={(e) => patch({ title: e.target.value })} /></Field>
      <Field label="Nom dans l'astre">
        <input className="bc-input" value={it.star_name ?? ''} placeholder={it.title} maxLength={60} disabled={noStar} onChange={(e) => patch({ star_name: e.target.value || null })} />
        <span className="ued-hint">{noStar ? 'Lance la migration 0023_nom_astre.sql dans Supabase pour activer ce champ.' : 'Facultatif : un nom plus court, affiché dans l’astre. Le vrai titre reste sur la page du cours et dans l’infobulle.'}</span>
      </Field>
      <Field label="Enseignant"><input className="bc-input" value={it.teacher ?? ''} placeholder="ex. Pr Radoï" onChange={(e) => patch({ teacher: e.target.value || null })} /></Field>
      <Field label="Matière">
        <select className="bc-input" value={it.subject_id} onChange={(e) => move(e.target.value)}>
          {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      <Field label="Fait suite à">
        <select className="bc-input" value={it.parent_id ?? ''} onChange={(e) => patch({ parent_id: e.target.value || null }, 0)}>
          <option value="">Aucun · cours indépendant</option>
          {parents.map((p) => <option key={p.id} value={p.id}>{TYPE_LABEL[p.type]} · {p.title}</option>)}
        </select>
      </Field>
      <button type="button" className="bc-mini" onClick={addSuite}>+ Ajouter une suite à cet élément</button>
      <Field label="Description (facultatif)"><textarea className="bc-input ued-ta" value={it.description ?? ''} rows={3} placeholder="Objectifs, prérequis, ce qu'il faut retenir…" onChange={(e) => patch({ description: e.target.value || null })} /></Field>
      <Field label="Banque de questions liée">
        <select className="bc-input" value={it.course_id ?? ''} onChange={(e) => patch({ course_id: e.target.value || null }, 0)}>
          <option value="">Aucune pour l&apos;instant</option>
          {courses.map((c) => <option key={c.id} value={c.id}>{c.ue} · {c.name}</option>)}
        </select>
      </Field>
      <label className="ued-toggle">
        <input type="checkbox" checked={it.visible} onChange={(e) => patch({ visible: e.target.checked }, 0)} />
        <span className="sw" aria-hidden="true" />
        <span>{it.visible ? 'Visible par les étudiants' : 'Masqué aux étudiants'}</span>
      </label>
      <label className="ued-toggle" style={noBeacon ? { opacity: 0.5, cursor: 'default' } : undefined}>
        <input type="checkbox" checked={!!it.beacon} disabled={noBeacon} onChange={(e) => patch({ beacon: e.target.checked }, 0)} />
        <span className="sw" aria-hidden="true" />
        <span>Phare : visible à travers la brume</span>
      </label>
      <span className="ued-hint" style={{ marginTop: -6 }}>{noBeacon ? 'Lance la migration 0027_univers_anneaux.sql dans Supabase pour activer les phares.' : 'Dans l’univers, les étudiants qui n’ont pas encore atteint cet anneau voient ce projet briller à travers la brume, avec son nom.'}</span>
      <a className="bc-mini" href="/bocal/univers" style={{ alignSelf: 'flex-start', textDecoration: 'none' }}>Débloqué par d’autres UE, position dans l’univers → constructeur de l’univers</a>

      <div className="ued-h" style={{ marginTop: 8 }}><span>RESSOURCES</span><span className="bc-dim">{res.length || ''}</span></div>
      {res.length === 0 && <p className="bc-dim">Dépose le diaporama du cours en PDF, ou ajoute un lien (Moodle, vidéo…).</p>}
      <ul className="ued-res">
        {res.map((r) => (
          <li key={r.id}>
            <span className="k" style={{ background: docCat(r.category).color, color: '#0B2540' }}>{docCat(r.category).short}</span>
            <input className="t" value={r.title} aria-label="Titre de la ressource" onChange={(e) => renameRes(r, e.target.value)} />
            {r.size_bytes ? <span className="sz">{fileSize(r.size_bytes)}</span> : null}
            <button type="button" className="ued-ico" aria-label="Ouvrir" onClick={() => openRes(r)}>↗</button>
            <button type="button" className="ued-ico" aria-label="Supprimer la ressource" onClick={() => removeRes(r)}>×</button>
          </li>
        ))}
      </ul>
      {adding ? (
        <div className="ued-addres">
          <input className="bc-input" placeholder={adding === 'video' ? 'Titre de la vidéo' : 'Titre du lien'} value={lt} onChange={(e) => setLt(e.target.value)} />
          <input className="bc-input" placeholder="https://…" value={lu} onChange={(e) => setLu(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && urlOk) { addLink(adding, lt.trim(), lu.trim()); setAdding(null); setLt(''); setLu(''); } }} />
          <div className="bc-filters">
            <button type="button" className="bc-mini good" disabled={!urlOk} onClick={() => { addLink(adding, lt.trim(), lu.trim()); setAdding(null); setLt(''); setLu(''); }}>Ajouter</button>
            <button type="button" className="bc-mini" onClick={() => { setAdding(null); setLt(''); setLu(''); }}>Annuler</button>
          </div>
        </div>
      ) : (
        <div className="bc-filters">
          <button type="button" className="bc-mini good" onClick={() => fileRef.current?.click()}>Déposer un fichier</button>
          <button type="button" className="bc-mini" onClick={() => setAdding('link')}>+ Lien</button>
          <button type="button" className="bc-mini" onClick={() => setAdding('video')}>+ Vidéo</button>
          <input ref={fileRef} type="file" accept="application/pdf,.pdf,audio/*,video/mp4,video/webm" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) addPdf(f); e.target.value = ''; }} />
        </div>
      )}

      <div className="ued-danger">
        <Confirm label="Supprimer l'élément" warn={res.length ? `L'élément et ses ${res.length} ressource${res.length > 1 ? 's' : ''} seront supprimés.` : "L'élément sera supprimé ; ses suites deviendront indépendantes."} onYes={remove} />
      </div>
    </div>
  );
}

const CSS = `
.ued{gap:14px}
.ued-top{flex-direction:row!important;align-items:center;justify-content:space-between;gap:16px!important;padding:14px 18px!important;flex-wrap:wrap}
.ued-id{display:flex;align-items:center;gap:14px;min-width:0}
.ued-back{width:36px;height:36px;border-radius:8px;border:1px solid #24486E;display:flex;align-items:center;justify-content:center;color:#CFE3F7;text-decoration:none;font-size:18px;flex:none}
.ued-back:hover{border-color:#85B7EB;color:#FFFFFF}
.ued-names{display:flex;flex-direction:column;gap:2px;min-width:0}
.ued-names input{background:transparent;border:1px solid transparent;border-radius:6px;outline:none;padding:2px 6px;margin-left:-7px;transition:border-color .2s,background .2s}
.ued-names input:hover{border-color:#24486E}
.ued-names input:focus{border-color:#378ADD;background:rgba(6,24,43,.8)}
.ued-code{font:700 11px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB;width:auto}
.ued-title{font:700 19px Inter,sans-serif;letter-spacing:-.01em;color:#FFFFFF;width:min(420px,48vw)}
.ued-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.ued-actions .bc-btn:disabled{opacity:.45;cursor:default}
.ued-save{font:600 12px Inter,sans-serif;color:#6F8FB0;min-width:96px;text-align:right}
.ued-save .bad{color:#F09595}
.ued-err{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.ued-flash{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:50;padding:10px 18px;border-radius:999px;background:#FFFFFF;color:#0B2540;font:700 13px Inter,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.4);animation:uedIn .25s ease}
@keyframes uedIn{from{opacity:0;transform:translate(-50%,8px)}}
.hgl-state{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;text-transform:uppercase;padding:5px 9px;border-radius:4px;white-space:nowrap}
.hgl-state.pub{background:rgba(63,207,142,.15);color:#7FD3A8}
.hgl-state.mod{background:rgba(239,159,39,.15);color:#EF9F27}
.hgl-state.draft{background:#17375A;color:#9DBDDC}
.ued-grid{display:grid;grid-template-columns:280px minmax(0,1fr) 330px;gap:14px;align-items:start}
.ued-tree,.ued-insp{padding:16px!important;gap:10px!important;max-height:calc(100dvh / var(--z,1) - 230px);min-height:560px;overflow:auto;position:sticky;top:16px}
.ued-stage{padding:16px!important;gap:10px!important;min-height:560px}
.ued-h{display:flex;justify-content:space-between;align-items:center;gap:8px;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#6F8FB0}
.ued-link{all:unset;cursor:pointer;font:600 12px Inter,sans-serif;letter-spacing:0;color:#85B7EB}
.ued-link:hover,.ued-link.on{color:#FFFFFF;text-decoration:underline}
.ued-sub{display:flex;flex-direction:column;gap:2px;padding-bottom:6px;border-bottom:1px solid #17375A}
.ued-srow{display:flex;align-items:center;gap:8px;padding:8px 8px;border-radius:6px;cursor:pointer;font:700 14px Inter,sans-serif;border:1px solid transparent}
.ued-srow:hover{background:#10304F}
.ued-srow.on{background:#10304F;border-color:#378ADD}
.ued-srow.over,.ued-irow.over{border-color:#FFFFFF;border-style:dashed;background:#10304F}
.ued-srow .grip{color:#3D6185;font-size:11px;letter-spacing:-2px;cursor:grab}
.ued-srow .dot{width:10px;height:10px;border-radius:50%;flex:none}
.nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ct{font:600 11px 'JetBrains Mono',monospace;color:#6F8FB0}
.ued-items{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:1px}
.ued-irow{all:unset;box-sizing:border-box;width:100%;display:flex;align-items:center;gap:8px;padding:7px 8px 7px 12px;border-radius:6px;font:500 13px Inter,sans-serif;color:#CFE3F7;cursor:grab;border:1px solid transparent}
.ued-irow:hover{background:#10304F;color:#FFFFFF}
.ued-irow.on{background:#FFFFFF;color:#0B2540}
.ued-irow.on .ct{color:#24486E}
.ued-irow.off .nm{opacity:.5;text-decoration:line-through}
.ued-irow:focus-visible,.ued-srow:focus-visible{outline:2px solid #85B7EB}
.ued-irow .suite{color:#6F8FB0;font-size:12px}
.ued-irow .tag{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.08em;text-transform:uppercase;color:#EF9F27}
.shape{display:inline-block;width:11px;height:11px;border-radius:50%;background:var(--c,#85B7EB);flex:none}
.shape.t-tp{border-radius:2px}
.shape.t-ed{border-radius:1px;transform:rotate(45deg) scale(.85)}
.shape.t-el{background:transparent;border:2.5px solid var(--c,#85B7EB);box-sizing:border-box}
.ued-add{all:unset;cursor:pointer;padding:6px 12px;font:600 12px Inter,sans-serif;color:#6F8FB0;border-radius:6px}
.ued-add:hover{color:#FFFFFF;background:#10304F}
.ued-addsub{min-height:40px;border-radius:8px;border:1.5px dashed #24486E;background:transparent;color:#85B7EB;font:700 13px Inter,sans-serif;cursor:pointer}
.ued-addsub:hover{border-color:#85B7EB;color:#FFFFFF}
.ued-tip{margin:4px 0 0;font-size:11px;line-height:1.5;color:#557599}
.ued-canvas{position:relative;flex:1;height:calc(70vh / var(--z,1));min-height:480px;border-radius:10px;background:radial-gradient(ellipse at center,#0E2B4A 0%,#06182B 72%);display:flex;align-items:center;justify-content:center;overflow:hidden}
.ued-canvas svg{max-height:calc(68vh / var(--z,1))}
.ued-canvas .hgp svg{max-height:none}
.ued-stage.big{position:fixed;inset:0;z-index:300;width:calc(100vw / var(--z,1));height:calc(100vh / var(--z,1));max-width:none;min-height:0;margin:0;border-radius:0;clip-path:none;background:#06182B!important;padding:16px 20px!important;display:flex;flex-direction:column;box-sizing:border-box}
.ued-stage:fullscreen{width:calc(100vw / var(--z,1));height:calc(100vh / var(--z,1))}
.ued-stage.big .ued-canvas{flex:1;height:auto;min-height:0}
.ued-stage.big .ued-legend .tip{max-width:none}
.bc-mini.ued-fsbtn{background:#FFFFFF;color:#0B2540;border-color:#FFFFFF}
.ued-float{position:absolute;top:120px;right:34px;z-index:2;width:300px;display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:10px;background:rgba(11,37,64,.96);box-shadow:0 0 0 1px #24486E,0 18px 40px rgba(0,0,0,.45)}
.ued-legend{display:flex;gap:16px;flex-wrap:wrap;font-size:12px;color:#9DBDDC}
.ued-legend span{display:flex;align-items:center;gap:6px}
.ued-legend .tip{margin-left:auto;color:#6F8FB0;max-width:560px;text-align:right}
.ued-legend .ring{display:inline-block;width:14px;height:14px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#2A4D74,#10304F 75%);box-shadow:inset 0 0 0 1.5px #3FCF8E}
.ued-hint{font-size:11.5px;line-height:1.4;color:#6F8FB0}
.ued-lay{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ued-lay .sp{flex:1}
.ued-seg{display:inline-flex;padding:3px;border-radius:999px;border:1px solid #24486E;gap:2px}
.ued-seg button{min-height:30px;padding:0 14px;border-radius:999px;border:none;background:transparent;color:#CFE3F7;font:600 12px Inter,sans-serif;cursor:pointer;transition:background .2s,color .2s}
.ued-seg button:hover{color:#FFFFFF;background:#10304F}
.ued-seg button.on{background:#FFFFFF;color:#0B2540}
.ued-legend .chain{display:inline-block;width:18px;height:2px;background:#24609A;position:relative}
.ued-form{display:flex;flex-direction:column;gap:12px}
.ued-manage{display:grid;grid-template-columns:1fr auto;gap:2px 10px;padding:12px 14px;border-radius:8px;background:linear-gradient(120deg,rgba(239,159,39,.18),rgba(16,48,79,.9));box-shadow:inset 0 0 0 1px rgba(239,159,39,.45);color:#FFFFFF;text-decoration:none;transition:transform .2s}
.ued-manage:hover{transform:translateY(-1px);box-shadow:inset 0 0 0 1px #EF9F27}
.ued-manage b{font-size:14px}.ued-manage span{grid-column:1;font-size:12px;color:#F5C77E}.ued-manage em{grid-row:1/3;grid-column:2;align-self:center;font-style:normal;font-size:18px;color:#EF9F27}
.ued-f{display:flex;flex-direction:column;gap:6px}
.ued-f>span{font:600 12px Inter,sans-serif;color:#9DBDDC}
.ued-f .bc-input{width:100%;box-sizing:border-box}
.ued-ta{padding:10px 12px!important;resize:vertical;line-height:1.5;font:14px Inter,sans-serif}
.ued-types{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.ued-types button{min-height:36px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;font:600 13px Inter,sans-serif;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px}
.ued-types button:hover{border-color:#85B7EB}
.ued-types button.on{background:#FFFFFF;border-color:#FFFFFF;color:#0B2540}
.ued-swatches{display:flex;gap:8px;flex-wrap:wrap}
.ued-swatches button{width:30px;height:30px;border-radius:50%;border:2px solid transparent;cursor:pointer;box-shadow:inset 0 0 0 2px #0B2540}
.ued-swatches button.on{border-color:#FFFFFF}
.ued-toggle{display:flex;align-items:center;gap:10px;cursor:pointer;font-size:13px;color:#CFE3F7}
.ued-toggle input{position:absolute;opacity:0;width:0;height:0}
.ued-toggle .sw{width:36px;height:20px;border-radius:10px;background:#24486E;position:relative;transition:background .2s;flex:none}
.ued-toggle .sw:after{content:'';position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#FFFFFF;transition:transform .2s}
.ued-toggle input:checked+.sw{background:#378ADD}
.ued-toggle input:checked+.sw:after{transform:translateX(16px)}
.ued-toggle input:focus-visible+.sw{outline:2px solid #85B7EB}
.ued-res{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.ued-res li{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;background:#10304F}
.ued-res .k{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.08em;padding:3px 6px;border-radius:3px;background:#24486E;color:#CFE3F7;flex:none}
.ued-res .k.pdf{background:#F09595;color:#0B2540}.ued-res .k.video{background:#8B85F0;color:#0B2540}
.ued-res .t{flex:1;min-width:0;background:transparent;border:none;color:#FFFFFF;font:500 13px Inter,sans-serif;outline:none;padding:4px 0}
.ued-res .t:focus{border-bottom:1px solid #378ADD}
.ued-res .sz{font:600 11px 'JetBrains Mono',monospace;color:#6F8FB0;flex:none}
.ued-ico{width:28px;height:28px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;cursor:pointer;font-size:14px;flex:none;display:inline-flex;align-items:center;justify-content:center}
.ued-ico:hover{border-color:#85B7EB;color:#FFFFFF}
.ued-addres{display:flex;flex-direction:column;gap:8px}
.ued-addres .bc-input{width:100%;box-sizing:border-box}
.bc-mini:disabled{opacity:.45;cursor:default}
.ued-ai{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-radius:8px;border:1px dashed #24486E;color:#9DBDDC;font:600 13px Inter,sans-serif;text-decoration:none}
.ued-ai em{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.12em;font-style:normal;color:#6F8FB0}
.ued-danger{margin-top:10px;padding-top:14px;border-top:1px solid #17375A;display:flex;flex-direction:column;gap:8px;align-items:flex-start}
.ued-confirm{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:8px;background:rgba(239,159,39,.08);border:1px solid rgba(239,159,39,.35)}
.ued-confirm p{margin:0;font-size:13px;line-height:1.45;color:#EF9F27}
@media (max-width:1279px){.ued-grid{grid-template-columns:1fr}.ued-tree,.ued-insp{position:static;max-height:none;min-height:0}}
`;
