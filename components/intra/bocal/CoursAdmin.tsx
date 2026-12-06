'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { TYPE_LABEL, type ItemType } from '@/lib/hg-layout';
import { BLOCKS, DEFAULT_BLOCKS, LETTERS, incomplete, issueOf, parseSujet, plain, type AnnaleRow, type Block, type Opt, type ParsedQ, type QRow, type Settings } from '@/lib/cours';
import { DOC_CATS, docCat, fileSize, kindOfFile, safeName, type DocCategory, type ResourceRow } from '@/lib/ue';
import { deckMatches, readApkg, type AnkiQ, type AnkiResult } from '@/lib/anki';
import { CSS as BOCAL_CSS } from '../Bocal';
import { CARD_STYLES, styleOf } from '../cours/cardStyles';
import { MAX_UPLOAD, fileUrl, removeFiles, uploadFile } from '@/lib/upload';
import QcmBase, { type Focus, type QStat } from './QcmBase';
import ProjetSuivi, { useCmPages } from './ProjetSuivi';
import IoAdmin from './IoAdmin';
import CorrGrid from './CorrGrid';
import FcAdmin from './FcAdmin';

type Tab = 'annales' | 'qcm' | 'io' | 'fc' | 'corr' | 'suivi' | 'ressources' | 'reglages';
type Item = { id: string; ue_id: string; title: string; type: ItemType; teacher: string | null; course_id: string | null; ue_subjects: { name: string; color: string } | null; ues: { code: string; title: string } | null };
type Queued = { t: ReturnType<typeof setTimeout>; table: string; key: string; match: Record<string, string>; patch: Record<string, unknown> };
const Q_COLS = 'id,item_id,kind,annale_id,position,stem,options,correct,single,correction,theme,slide,status,ue,course_id,format,exam_session,source,external_ref,trap';
const MIGRATION = 'les migrations jusqu’à 0019_base_qcm.sql';
const R_COLS = 'id,item_id,kind,title,url,storage_path,size_bytes,position,category';
const TOUS = '__tous__';

/** Bocal · contenu d'un cours : annales, QCM d'entraînement, ressources, réglages de la page. */
export default function CoursAdmin({ itemId }: { itemId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [tab, setTab] = useState<Tab>('annales');
  const [item, setItem] = useState<Item | null>(null);
  const [annales, setAnnales] = useState<AnnaleRow[]>([]);
  const [qs, setQs] = useState<QRow[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [res, setRes] = useState<ResourceRow[]>([]);
  const [err, setErr] = useState('');
  const [saveErr, setSaveErr] = useState('');
  const [busy, setBusy] = useState(0);
  const [flash, setFlash] = useState('');
  const [annSel, setAnnSel] = useState<string | null>(null);
  const [themeSel, setThemeSel] = useState<string>(TOUS);
  const [qSel, setQSel] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('toutes');
  const [paste, setPaste] = useState(false);
  const [ankiFile, setAnkiFile] = useState<File | null>(null);
  const [stats, setStats] = useState<Record<string, QStat>>({});
  const [focus, setFocus] = useState<Focus | null>(null);
  const [upPct, setUpPct] = useState<number | null>(null);
  const [nIo, setNIo] = useState<number | null>(null);
  const [nFc, setNFc] = useState<number | null>(null);
  const [nCorr, setNCorr] = useState<number | null>(null);
  const fcErr = useCallback((m: string) => setSaveErr(/PGRST|schema cache|does not exist/i.test(m) ? `Lance la migration 0037_flashcards.sql dans Supabase › SQL Editor. (${m})` : m), []);
  const corrErr = useCallback((m: string) => setSaveErr(/PGRST|schema cache|does not exist|0044/i.test(m) ? `Lance la migration 0044_corrections.sql dans Supabase › SQL Editor. (${m})` : m), []);
  const ioErr = useCallback((m: string) => setSaveErr(/PGRST|schema cache|does not exist/i.test(m) ? `Lance la migration 0022_image_occlusion.sql dans Supabase › SQL Editor. (${m})` : m), []);
  const ankiInput = useRef<HTMLInputElement>(null);
  const timers = useRef<Record<string, Queued>>({});
  const drag = useRef<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  // le CM en PDF de l'Holodex : source de vérité des QCM (couverture, diapo de référence)
  const cmPath = (res.find((r) => r.kind === 'pdf' && r.storage_path && r.category === 'cm') ?? res.find((r) => r.kind === 'pdf' && r.storage_path))?.storage_path ?? null;
  const cmTitle = res.find((r) => r.storage_path === cmPath)?.title ?? '';
  const cmPdf = useMemo(() => (cmPath ? { storage_path: cmPath, title: cmTitle } : null), [cmPath, cmTitle]);
  const cmPages = useCmPages(cmPdf);

  const say = (m: string) => { setFlash(m); setTimeout(() => setFlash(''), 2600); };
  const fail = (m: string) => setSaveErr(m);

  /* ---------- chargement ---------- */
  const load = useCallback(async () => {
    const [i, a, q, s, r] = await Promise.all([
      supabase.from('ue_items').select('id,ue_id,title,type,teacher,course_id,ue_subjects(name,color),ues(code,title)').eq('id', itemId).maybeSingle(),
      supabase.from('cours_annales').select('*').eq('item_id', itemId).order('position').order('year', { ascending: false }),
      supabase.from('questions').select(Q_COLS).eq('item_id', itemId).is('draft_id', null).order('position').order('created_at'),
      supabase.from('cours_settings').select('*').eq('item_id', itemId).maybeSingle(),
      supabase.from('ue_resources').select('*').eq('item_id', itemId).order('position'),
    ]);
    const e = i.error ?? a.error ?? q.error ?? s.error ?? r.error;
    if (e) { setErr(e.message); return; }
    if (!i.data) { setErr('introuvable'); return; }
    setItem(i.data as unknown as Item);
    const anns = a.data as AnnaleRow[];
    setAnnales(anns);
    setAnnSel((cur) => cur ?? anns[0]?.id ?? null);
    setQs((q.data as QRow[]).map((x) => ({ ...x, options: Array.isArray(x.options) ? x.options : [], correct: x.correct ?? [] })));
    setRes(r.data as ResourceRow[]);
    supabase.rpc('bocal_qcm_stats', { p_item: itemId }).then(({ data, error }) => { if (!error) setStats((data ?? {}) as Record<string, QStat>); });
    if (s.data) setSettings({ ...(s.data as Settings), blocks: (s.data as Settings).blocks?.length ? (s.data as Settings).blocks : DEFAULT_BLOCKS });
    else {
      const ins = await supabase.from('cours_settings').insert({ item_id: itemId }).select('*').single();
      if (ins.error) setErr(ins.error.message); else setSettings(ins.data as Settings);
    }
    setErr('');
  }, [supabase, itemId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    supabase.from('io_images').select('id', { count: 'exact', head: true }).eq('item_id', itemId).then(({ count, error }) => { if (!error) setNIo(count ?? 0); });
    supabase.from('fc_notes').select('id', { count: 'exact', head: true }).eq('item_id', itemId).then(({ count, error }) => { if (!error) setNFc(count ?? 0); });
  }, [supabase, itemId]);

  /* ---------- enregistrement automatique ---------- */
  const run = useCallback(async (table: string, match: Record<string, string>, patch: Record<string, unknown>) => {
    let qb = supabase.from(table).update(patch);
    for (const [k, v] of Object.entries(match)) qb = qb.eq(k, v);
    const { error } = await qb;
    if (error) setSaveErr(error.message); else setSaveErr('');
  }, [supabase]);
  const queue = useCallback((table: string, match: Record<string, string>, patch: Record<string, unknown>, delay = 600) => {
    const key = `${table}:${Object.values(match).join(':')}`;
    const prev = timers.current[key];
    if (prev) clearTimeout(prev.t); else setBusy((n) => n + 1);
    const merged = { ...(prev?.patch ?? {}), ...patch };
    const t = setTimeout(async () => { delete timers.current[key]; await run(table, match, merged); setBusy((n) => n - 1); }, delay);
    timers.current[key] = { t, table, key, match, patch: merged };
  }, [run]);
  const flush = useCallback(async () => {
    const all = Object.values(timers.current);
    timers.current = {};
    all.forEach((q) => clearTimeout(q.t));
    await Promise.all(all.map(async (q) => { await run(q.table, q.match, q.patch); setBusy((n) => n - 1); }));
  }, [run]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (Object.keys(timers.current).length) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const patchQ = (id: string, p: Partial<QRow>, delay?: number) => { setQs((l) => l.map((q) => (q.id === id ? { ...q, ...p } : q))); queue('questions', { id }, p, delay); };
  const patchA = (id: string, p: Partial<AnnaleRow>, delay?: number) => { setAnnales((l) => l.map((a) => (a.id === id ? { ...a, ...p } : a))); queue('cours_annales', { id }, p, delay); };
  const patchS = (p: Partial<Settings>, delay?: number) => { setSettings((s) => (s ? { ...s, ...p } : s)); queue('cours_settings', { item_id: itemId }, { ...p, updated_at: new Date().toISOString() }, delay); };

  /* ---------- questions ---------- */
  const themesAll = useMemo(() => {
    const set = new Set<string>(settings?.themes ?? []);
    qs.forEach((q) => { if (q.theme?.trim()) set.add(q.theme.trim()); });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [qs, settings?.themes]);

  const inGroup = (q: QRow, kind: 'annale' | 'entrainement') => {
    if (q.kind !== kind) return false;
    if (kind === 'annale') return q.annale_id === annSel;
    return themeSel === TOUS || (q.theme?.trim() || 'Général') === themeSel;
  };

  const addQuestions = async (kind: 'annale' | 'entrainement', parsed: ParsedQ[]) => {
    if (kind === 'annale' && !annSel) return fail("Ajoute d'abord une année d'annale.");
    await flush();
    const group = qs.filter((q) => inGroup(q, kind));
    let pos = group.length ? Math.max(...group.map((q) => q.position)) + 1 : 0;
    const theme = kind === 'entrainement' && themeSel !== TOUS && themeSel !== 'Général' ? themeSel : null;
    const rows = parsed.map((p) => ({
      item_id: itemId, kind, annale_id: kind === 'annale' ? annSel : null, position: pos++, ue: item?.ues?.code ?? 'UE1', course_id: item?.course_id ?? null,
      format: 'qcm', status: kind === 'entrainement' ? 'brouillon' : 'validee', source: kind === 'entrainement' ? 'Sujet collé' : null, stem: p.stem, options: p.options, correct: p.correct, single: false,
      correction: p.correction, theme,
      exam_session: kind === 'annale' ? annales.find((a) => a.id === annSel)?.year ?? null : null,
    }));
    const { data, error } = await supabase.from('questions').insert(rows).select(Q_COLS);
    if (error) return fail(error.message);
    const added = data as QRow[];
    setQs((l) => [...l, ...added]);
    if (added.length === 1) setQSel(added[0].id);
    return added.length;
  };
  const newQuestion = (kind: 'annale' | 'entrainement') =>
    addQuestions(kind, [{ stem: '', options: LETTERS.slice(0, 5).map((letter) => ({ letter, text: '' })), correct: [], correction: null }]);

  const removeQ = async (id: string) => {
    await flush();
    const { error } = await supabase.from('questions').delete().eq('id', id);
    if (error) return fail(/foreign key|violates/i.test(error.message) ? 'Cette question a déjà servi dans un défi du jour : masque-la plutôt que de la supprimer.' : error.message);
    setQs((l) => l.filter((q) => q.id !== id));
    setQSel(null);
  };

  const reorder = async (dragId: string, beforeId: string, kind: 'annale' | 'entrainement') => {
    if (dragId === beforeId) return;
    const list = qs.filter((q) => inGroup(q, kind)).sort((a, b) => a.position - b.position);
    const moving = list.find((q) => q.id === dragId);
    if (!moving) return;
    const rest = list.filter((q) => q.id !== dragId);
    rest.splice(Math.max(0, rest.findIndex((q) => q.id === beforeId)), 0, moving);
    const changed = rest.map((q, k) => ({ q, k })).filter(({ q, k }) => q.position !== k);
    setQs((l) => l.map((q) => { const k = rest.findIndex((x) => x.id === q.id); return k >= 0 ? { ...q, position: k } : q; }));
    const results = await Promise.all(changed.map(({ q, k }) => supabase.from('questions').update({ position: k }).eq('id', q.id)));
    const e = results.find((r) => r.error)?.error;
    if (e) fail(e.message);
  };

  /* ---------- années d'annale ---------- */
  const addYear = async (year: string, label: string) => {
    const { data, error } = await supabase.from('cours_annales').insert({ item_id: itemId, year: year.trim(), label: label.trim() || 'Session 1', position: annales.length }).select('*').single();
    if (error) return fail(error.message);
    setAnnales((l) => [...l, data as AnnaleRow]);
    setAnnSel(data.id);
  };
  const removeYear = async (id: string) => {
    await flush();
    const ids = qs.filter((q) => q.annale_id === id).map((q) => q.id);
    if (ids.length) {
      const d = await supabase.from('questions').delete().in('id', ids);
      if (d.error) return fail(d.error.message);
    }
    const { error } = await supabase.from('cours_annales').delete().eq('id', id);
    if (error) return fail(error.message);
    setQs((l) => l.filter((q) => q.annale_id !== id));
    setAnnales((l) => l.filter((a) => a.id !== id));
    setAnnSel(annales.find((a) => a.id !== id)?.id ?? null);
  };
  const importBank = async () => {
    const { data, error } = await supabase.rpc('bocal_cours_import_bank', { p_item: itemId });
    if (error) return fail(error.message);
    const d = data as { annales: number; qcm: number };
    await load();
    say(d.annales + d.qcm ? `${d.annales} annales et ${d.qcm} QCM rattachés` : 'Rien de nouveau dans la banque pour ce cours');
  };

  /* ---------- import d'un deck Anki : les QCM d'entraînement arrivent « à relire » dans la base ---------- */
  const importAnki = async (list: AnkiQ[], fileName: string) => {
    if (!item) return;
    await flush();
    // QCM déjà présents (même note Anki) : ignorés
    const refs = list.map((q) => q.ref);
    const known = new Set<string>();
    for (let i = 0; i < refs.length; i += 150) {
      const { data, error } = await supabase.from('questions').select('external_ref').in('external_ref', refs.slice(i, i + 150));
      if (error) return fail(error.message);
      (data as { external_ref: string }[]).forEach((r) => known.add(r.external_ref));
    }
    // QCM déjà présents : on leur ajoute la page du cours si le deck la donne et qu'ils n'en ont pas
    let withSlide = 0;
    for (const q of list.filter((x) => known.has(x.ref) && x.slide)) {
      const { data, error } = await supabase.from('questions').update({ slide: q.slide }).eq('external_ref', q.ref).is('slide', null).select('id');
      if (error) return fail(error.message);
      withSlide += (data ?? []).length;
    }
    const fresh = list.filter((q) => !known.has(q.ref));
    if (!fresh.length) {
      setAnkiFile(null);
      if (withSlide) await load();
      say(`Les ${list.length} QCM de ce deck sont déjà dans la base${withSlide ? ` : page du cours ajoutée à ${withSlide} d’entre eux` : ''}`);
      return;
    }
    // années d'annale manquantes : créées hors ligne, à mettre en ligne après relecture
    const years = Array.from(new Set(fresh.filter((q) => q.kind === 'annale').map((q) => q.year ?? 'Sans année')));
    const yearId: Record<string, string> = Object.fromEntries(annales.map((a) => [a.year, a.id]));
    let posY = annales.length;
    for (const y of years) {
      if (yearId[y]) continue;
      const { data, error } = await supabase.from('cours_annales').insert({ item_id: itemId, year: y, label: 'Session 1', published: false, position: posY++ }).select('id').single();
      if (error) return fail(error.message);
      yearId[y] = data.id;
    }
    const groupPos: Record<string, number> = {};
    const nextPos = (key: string, kind: string, annId: string | null) => {
      if (groupPos[key] === undefined) {
        const g = qs.filter((q) => q.kind === kind && (kind === 'annale' ? q.annale_id === annId : true));
        groupPos[key] = g.length ? Math.max(...g.map((q) => q.position)) + 1 : 0;
      }
      return groupPos[key]++;
    };
    const deck = fileName.replace(/\.(apkg|colpkg)$/i, '');
    const rows = fresh.map((q) => {
      const annId = q.kind === 'annale' ? yearId[q.year ?? 'Sans année'] : null;
      return {
        item_id: itemId, kind: q.kind, annale_id: annId, stem: q.stem, options: q.options, correct: q.correct, single: false,
        correction: q.correction, trap: q.trap, theme: q.theme, slide: q.slide, format: 'qcm', exam_session: q.kind === 'annale' ? q.year : null,
        external_ref: q.ref, source: `Anki · ${deck}`.slice(0, 120), ue: item.ues?.code ?? 'UE1', course_id: item.course_id,
        // QCM d'entraînement : à relire avant la mise en ligne ; annales : leur année reste hors ligne jusqu'à relecture
        status: q.kind === 'entrainement' ? 'brouillon' : 'validee',
        position: nextPos(`${q.kind}:${annId}`, q.kind, annId),
      };
    });
    for (let i = 0; i < rows.length; i += 100) {
      const { error } = await supabase.from('questions').insert(rows.slice(i, i + 100));
      if (error) return fail(error.message);
    }
    setAnkiFile(null);
    await load();
    const nT = rows.filter((r) => r.kind === 'entrainement').length, nA = rows.length - nT;
    if (nT) { setTab('qcm'); setFocus({ nonce: Date.now(), status: 'review' }); }
    const skipped = list.length - fresh.length;
    say([nT && `${nT} QCM à relire`, nA && `${nA} questions d'annale (années hors ligne)`, skipped && `${skipped} déjà présents, ignorés`].filter(Boolean).join(' · '));
  };

  /* ---------- base de QCM d'entraînement ---------- */
  const createQcm = async (slide: number | null, theme: string | null) => {
    if (!item) return undefined;
    await flush();
    const train = qs.filter((q) => q.kind === 'entrainement');
    const { data, error } = await supabase.from('questions').insert({
      item_id: itemId, kind: 'entrainement', annale_id: null, position: train.length ? Math.max(...train.map((q) => q.position)) + 1 : 0,
      ue: item.ues?.code ?? 'UE1', course_id: item.course_id, format: 'qcm', status: 'brouillon', source: 'Manuel',
      stem: '', options: LETTERS.slice(0, 5).map((letter) => ({ letter, text: '' })), correct: [], single: false, correction: null, theme, slide,
    }).select(Q_COLS).single();
    if (error) { fail(error.message); return undefined; }
    setQs((l) => [...l, data as QRow]);
    return (data as QRow).id;
  };
  const setStatus = async (ids: string[], status: string) => {
    if (!ids.length) return;
    await flush();
    const { error } = await supabase.from('questions').update({ status }).in('id', ids);
    if (error) return fail(error.message);
    setQs((l) => l.map((q) => (ids.includes(q.id) ? { ...q, status } : q)));
    say(status === 'validee' ? `${ids.length} QCM en ligne` : status === 'archivee' ? 'QCM masqué' : 'QCM à relire');
  };
  const openQuestion = (id: string) => {
    const q = qs.find((x) => x.id === id);
    if (!q) return;
    if (q.kind === 'annale') { setTab('annales'); setAnnSel(q.annale_id); setQSel(id); }
    else { setTab('qcm'); setFocus({ nonce: Date.now(), sel: id, theme: '__tous__', slide: null }); }
  };

  /* ---------- ressources ---------- */
  const migr17 = (m: string) => (/category|kind_check/i.test(m) ? 'Lance 0017_documentation.sql dans Supabase › SQL Editor pour ranger les documents par type.' : m);
  const addLink = async (category: DocCategory, title: string, url: string) => {
    const kind = category === 'video' ? 'video' : 'link';
    const { data, error } = await supabase.from('ue_resources').insert({ item_id: itemId, kind, category, title: title || url, url, position: res.length }).select(R_COLS).single();
    if (error) return fail(migr17(error.message));
    setRes((l) => [...l, data as ResourceRow]);
  };
  const addFile = async (file: File, category: DocCategory) => {
    if (!item) return;
    if (file.size > MAX_UPLOAD) return fail(`Fichier trop lourd (${fileSize(file.size)}) : 2 Go au maximum.`);
    setBusy((n) => n + 1);
    setUpPct(0);
    const up = await uploadFile(supabase, `${item.ue_id}/${itemId}/${Date.now()}-${safeName(file.name)}`, file, setUpPct);
    const path = up.path;
    setUpPct(null);
    if (up.error) { setBusy((n) => n - 1); return fail(up.error); }
    const { data, error } = await supabase.from('ue_resources').insert({ item_id: itemId, kind: kindOfFile(file), category, title: file.name.replace(/\.[a-z0-9]{2,4}$/i, ''), storage_path: path, size_bytes: file.size, position: res.length }).select(R_COLS).single();
    setBusy((n) => n - 1);
    if (error) { await removeFiles(supabase, [path]); return fail(migr17(error.message)); }
    setRes((l) => [...l, data as ResourceRow]);
    say(`${docCat(category).label} déposé`);
  };
  const removeRes = async (r: ResourceRow) => {
    const { error } = await supabase.from('ue_resources').delete().eq('id', r.id);
    if (error) return fail(error.message);
    if (r.storage_path) await removeFiles(supabase, [r.storage_path]);
    setRes((l) => l.filter((x) => x.id !== r.id));
  };
  const openRes = async (r: ResourceRow) => {
    if (r.url) { window.open(r.url, '_blank', 'noopener'); return; }
    if (!r.storage_path) return;
    const { url, error } = await fileUrl(supabase, r.storage_path);
    if (!url) return fail(error ?? 'Fichier introuvable');
    window.open(url, '_blank', 'noopener');
  };

  /* ---------- rendu ---------- */
  if (err) {
    return (
      <div className="bc"><style>{BOCAL_CSS}</style>
        <section className="n-card bc-panel">
          <p className="bc-warn">{err === 'introuvable' ? "Ce cours n'existe plus." : /PGRST|schema cache|does not exist|column/i.test(err) ? `Lance ${MIGRATION} dans Supabase › SQL Editor pour activer la gestion des cours.` : 'Impossible de charger ce cours. Recharge la page.'}</p>
          {err !== 'introuvable' && <p className="bc-dim">Détail : {err}</p>}
          <a className="bc-mini" href="/bocal/univers" style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>← Constructeur de l’univers</a>
        </section>
      </div>
    );
  }
  if (!item || !settings) return <div className="bc"><style>{BOCAL_CSS}</style><section className="n-card bc-panel"><p className="bc-dim">Chargement du cours…</p></section></div>;

  const nAnn = qs.filter((q) => q.kind === 'annale').length;
  const nQcm = qs.filter((q) => q.kind === 'entrainement').length;
  const color = item.ue_subjects?.color ?? '#378ADD';

  const train = qs.filter((q) => q.kind === 'entrainement');

  const renderBank = (kind: 'annale' | 'entrainement') => {
    const list = qs.filter((q) => inGroup(q, kind)).sort((a, b) => a.position - b.position);
    const todo = list.filter(incomplete).length;
    const shown = list.filter((q) => (filter === 'toutes' ? true : filter === 'todo' ? incomplete(q) : (q.theme ?? '') === filter));
    const sel = qs.find((q) => q.id === qSel && inGroup(q, kind)) ?? null;
    const ann = kind === 'annale' ? annales.find((a) => a.id === annSel) ?? null : null;
    const groupThemes = Array.from(new Set(list.map((q) => q.theme ?? '').filter(Boolean)));
    const canAdd = kind === 'entrainement' || !!ann;
    return (
      <div className="ca-g">
        {/* ---- colonne de gauche : années ou thèmes ---- */}
        <aside className="n-card ca-col">
          <div className="ca-h"><span>{kind === 'annale' ? 'ANNÉES' : 'THÈMES'}</span></div>
          {kind === 'annale' ? (
            <>
              <ul className="ca-yl">
                {annales.map((a) => {
                  const n = qs.filter((q) => q.annale_id === a.id);
                  const t = n.filter(incomplete).length;
                  return (
                    <li key={a.id}>
                      <button type="button" className={annSel === a.id ? 'on' : ''} onClick={() => { setAnnSel(a.id); setQSel(null); setFilter('toutes'); setPaste(false); }}>
                        <b>{a.year}</b><span className={`st ${a.published ? 'pub' : 'draft'}`}>{a.published ? 'En ligne' : 'Brouillon'}</span>
                        <span className="sub">{a.label} · {n.length} question{n.length > 1 ? 's' : ''}</span>
                        {t > 0 && <em>{t} à compléter</em>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <AddYear onAdd={addYear} />
            </>
          ) : (
            <>
              <ul className="ca-yl">
                {[TOUS, ...themesAll, ...(qs.some((q) => q.kind === 'entrainement' && !q.theme?.trim()) ? ['Général'] : [])].map((t) => {
                  const n = qs.filter((q) => q.kind === 'entrainement' && (t === TOUS || (q.theme?.trim() || 'Général') === t)).length;
                  return (
                    <li key={t}><button type="button" className={themeSel === t ? 'on' : ''} onClick={() => { setThemeSel(t); setQSel(null); setFilter('toutes'); setPaste(false); }}>
                      <b className="th">{t === TOUS ? 'Tous les QCM' : t}</b><span className="sub">{n} QCM</span>
                    </button></li>
                  );
                })}
              </ul>
              <AddTheme onAdd={(t) => { if (!settings.themes.includes(t)) patchS({ themes: [...settings.themes, t] }, 0); setThemeSel(t); }} />
            </>
          )}
          <div className="ca-imp">
            <span className="ca-h"><span>IMPORTER</span></span>
            <button type="button" className="ca-ib" disabled={!canAdd} onClick={() => { setPaste(true); setQSel(null); }}><b>Coller le sujet</b><span>Je découpe les questions et les propositions A–E</span></button>
            <button type="button" className="ca-ib anki" onClick={() => ankiInput.current?.click()}><b>Depuis un deck Anki (.apkg)</b><span>Les années créées restent hors ligne jusqu&apos;à relecture</span></button>
            <a href="#" data-soon className="ca-ib"><b>Depuis un PDF d&apos;annale</b><span>Bientôt</span></a>
            <button type="button" className="ca-ib" disabled={!item.course_id} onClick={importBank}>
              <b>Depuis la banque Défi Annales</b><span>{item.course_id ? 'Les questions déjà rattachées à ce cours' : 'Relie d’abord ce cours à une banque dans le constructeur'}</span>
            </button>
          </div>
        </aside>

        {/* ---- colonne du centre : questions ---- */}
        <section className="n-card ca-col">
          {ankiFile ? (
            <AnkiPanel file={ankiFile} title={item.title} onCancel={() => setAnkiFile(null)} onImport={importAnki} />
          ) : kind === 'annale' && !ann ? (
            <div className="ca-empty"><b>Commence par une année</b><p className="bc-dim">Ajoute l&apos;année du sujet (par exemple 2023-2024) dans la colonne de gauche, puis colle le sujet ou crée les questions une par une.</p></div>
          ) : paste ? (
            <PastePanel onCancel={() => setPaste(false)} onAdd={async (p) => { const n = await addQuestions(kind, p); if (n) { setPaste(false); say(`${n} question${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''}`); } }} />
          ) : (
            <>
              {ann && (
                <div className="ca-ann">
                  <input className="bc-input y" value={ann.year} aria-label="Année" onChange={(e) => patchA(ann.id, { year: e.target.value })} />
                  <input className="bc-input l" value={ann.label} aria-label="Session" onChange={(e) => patchA(ann.id, { label: e.target.value })} />
                  <label className="ca-tg"><input type="checkbox" checked={ann.published} onChange={(e) => patchA(ann.id, { published: e.target.checked }, 0)} /><span className="sw" /><span>{ann.published ? 'En ligne' : 'Brouillon'}</span></label>
                  <Confirm label="Supprimer l'année" warn={`L'année ${ann.year} et ses ${list.length} questions seront supprimées.`} onYes={() => removeYear(ann.id)} small />
                </div>
              )}
              <div className="ca-h"><span>{kind === 'annale' ? `ANNALE ${ann?.year ?? ''} · ${list.length} QUESTIONS` : `${themeSel === TOUS ? 'TOUS LES QCM' : themeSel.toUpperCase()} · ${list.length}`}</span><span className="bc-dim">Glisse pour réordonner</span></div>
              <div className="ca-flt">
                <button type="button" className={filter === 'toutes' ? 'on' : ''} onClick={() => setFilter('toutes')}>Toutes</button>
                {todo > 0 && <button type="button" className={`${filter === 'todo' ? 'on' : ''} warn`} onClick={() => setFilter('todo')}>À compléter · {todo}</button>}
                {kind === 'annale' && groupThemes.map((t) => <button key={t} type="button" className={filter === t ? 'on' : ''} onClick={() => setFilter(t)}>{t}</button>)}
              </div>
              {!list.length && <p className="bc-dim">Aucune question pour l&apos;instant. Colle le sujet ou ajoute les questions une par une.</p>}
              <ul className="ca-ql">
                {shown.map((q) => {
                  const k = list.indexOf(q) + 1;
                  return (
                    <li key={q.id}>
                      <button type="button" draggable className={`${qSel === q.id ? 'on' : ''} ${over === q.id ? 'over' : ''} ${q.status !== 'validee' ? 'off' : ''}`}
                        onDragStart={(e) => { drag.current = q.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', q.id); }}
                        onDragOver={(e) => { if (drag.current) { e.preventDefault(); if (over !== q.id) setOver(q.id); } }}
                        onDragLeave={() => setOver(null)} onDragEnd={() => { drag.current = null; setOver(null); }}
                        onDrop={(e) => { e.preventDefault(); const d = drag.current; drag.current = null; setOver(null); if (d) reorder(d, q.id, kind); }}
                        onClick={() => setQSel(q.id)}>
                        <span className="gr" aria-hidden="true">⋮⋮</span>
                        <span className="n">{String(k).padStart(2, '0')}</span>
                        <span className="q">{plain(q.stem) || <i>Énoncé à écrire</i>}</span>
                        {q.theme && <span className="tag">{q.theme}</span>}
                        <span className={`ok ${incomplete(q) ? 'n' : 'y'}`} title={incomplete(q) ? 'Incomplète : invisible pour les étudiants' : 'Complète'}>{incomplete(q) ? '!' : '✓'}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <button type="button" className="ca-add" disabled={!canAdd} onClick={() => newQuestion(kind)}>+ Ajouter une question</button>
            </>
          )}
        </section>

        {/* ---- colonne de droite : éditeur ---- */}
        <aside className="n-card ca-col ca-ed">
          {sel ? (
            <QEditor key={sel.id} q={sel} n={list.indexOf(sel) + 1} kind={kind} themes={themesAll} annales={annales} busy={busy > 0}
              patch={(p, d) => patchQ(sel.id, p, d)} remove={() => removeQ(sel.id)} />
          ) : (
            <div className="ca-empty"><b>Sélectionne une question</b><p className="bc-dim">Clique sur une question pour la modifier. Une question incomplète (sans bonne réponse ou avec moins de deux propositions) reste invisible pour les étudiants.</p></div>
          )}
        </aside>
      </div>
    );
  };

  return (
    <div className="bc ca">
      <style>{BOCAL_CSS}</style>
      <style>{CSS}</style>
      <header className="bc-head">
        <div>
          <span className="bc-badge">BOCAL</span>
          <nav className="ca-crumb" aria-label="Fil d'Ariane"><a href="/bocal/univers">Univers</a><span>›</span><a href="/bocal?onglet=projets">Projets</a><span>›</span><b>{item.title}</b></nav>
        </div>
        <div className="bc-filters">
          <span className="ca-save" aria-live="polite">{saveErr ? <span className="bad">Erreur</span> : upPct != null ? `Envoi du fichier : ${upPct} %` : busy ? 'Enregistrement…' : 'Enregistré'}</span>
          <a className="bc-mini" href={`/cours/${itemId}`} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>Voir la page comme un étudiant ↗</a>
        </div>
      </header>
      {saveErr && <p className="bc-warn ca-err">{/PGRST|schema cache|does not exist/i.test(saveErr) ? `Lance ${MIGRATION} dans Supabase › SQL Editor. ` : ''}{saveErr} <button type="button" className="bc-mini" onClick={() => setSaveErr('')}>OK</button></p>}
      {flash && <div className="ca-flash" role="status">{flash}</div>}
      <input ref={ankiInput} type="file" accept=".apkg,.colpkg" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) { setAnkiFile(f); setPaste(false); setQSel(null); } e.target.value = ''; }} />

      <div className="ca-hd">
        <span className="orb" style={{ ['--c' as string]: color }} aria-hidden="true" />
        <div><h1>{item.title}</h1><span className="bc-dim">{TYPE_LABEL[item.type]}{item.teacher ? ` · ${item.teacher}` : ''}{item.ue_subjects ? ` · ${item.ue_subjects.name}` : ''}</span></div>
        <div className="ca-st"><span><b>{nAnn}</b> questions d&apos;annale</span><span><b>{nQcm}</b> QCM</span><span><b>{res.length}</b> ressource{res.length > 1 ? 's' : ''}</span></div>
      </div>
      <nav className="ca-tabs" aria-label="Contenu du cours">
        {([['annales', 'Annales', nAnn], ['qcm', "QCM d'entraînement", nQcm], ['io', 'Image occlusion', nIo], ['fc', 'Flashcards', nFc], ['corr', 'Correction', nCorr], ['ressources', 'Holodex', res.length], ['suivi', 'Suivi', null], ['reglages', 'Réglages de la page', null]] as [Tab, string, number | null][]).map(([id, l, n]) => (
          <button key={id} type="button" className={tab === id ? 'on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => { setTab(id); setQSel(null); setPaste(false); setFilter('toutes'); }}>
            {l}{n !== null && <span>{n}</span>}
          </button>
        ))}
      </nav>

      {tab === 'annales' && renderBank('annale')}
      {tab === 'qcm' && (
        <QcmBase qs={train} themes={themesAll} style={settings.card_style} cm={cmPdf} pages={cmPages} stats={stats} focus={focus} bankOk={!!item.course_id}
          panel={ankiFile ? <AnkiPanel file={ankiFile} title={item.title} onCancel={() => setAnkiFile(null)} onImport={importAnki} />
            : paste ? <PastePanel onCancel={() => setPaste(false)} onAdd={async (p) => { const n = await addQuestions('entrainement', p); if (n) { setPaste(false); setFocus({ nonce: Date.now(), status: 'review' }); say(`${n} QCM à relire`); } }} /> : null}
          onPatch={(id, p, d) => patchQ(id, p, d)} onCreate={createQcm} onRemove={removeQ} onStatus={setStatus}
          onAnki={() => ankiInput.current?.click()} onPaste={() => { setPaste(true); setAnkiFile(null); }} onBank={importBank} />
      )}
      {tab === 'fc' && <FcAdmin supabase={supabase} itemId={itemId} title={item.title} themes={themesAll} onCount={setNFc} onError={fcErr} />}
      {tab === 'corr' && <CorrGrid supabase={supabase} itemId={itemId} onCount={setNCorr} onError={corrErr} />}
      {tab === 'io' && <IoAdmin supabase={supabase} itemId={itemId} title={item.title} themes={themesAll} onCount={setNIo} onError={ioErr} />}
      {tab === 'suivi' && (
        <ProjetSuivi itemId={itemId} qs={qs} pages={cmPages} onOpen={openQuestion}
          onTheme={(t) => { setTab('qcm'); setFocus({ nonce: Date.now(), status: 'live', theme: t, slide: null }); }}
          onNew={async (slide) => { const id = await createQcm(slide, null); if (id) { setTab('qcm'); setFocus({ nonce: Date.now(), status: 'review', sel: id, slide }); } }} />
      )}
      {tab === 'ressources' && <Resources res={res} addLink={addLink} addFile={addFile} removeRes={removeRes} openRes={openRes}
        patch={(r, pt) => { setRes((l) => l.map((x) => (x.id === r.id ? { ...x, ...pt } : x))); queue('ue_resources', { id: r.id }, pt, pt.category ? 0 : 600); }} />}
      {tab === 'reglages' && <Reglages s={settings} patch={patchS} themes={themesAll} counts={Object.fromEntries(themesAll.map((t) => [t, qs.filter((q) => q.theme === t).length]))} />}
    </div>
  );
}

/* ---------------- petits composants ---------------- */
function Confirm({ label, warn, onYes, small }: { label: string; warn: string; onYes: () => void; small?: boolean }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button type="button" className={`bc-mini warn ${small ? 'sm' : ''}`} onClick={() => setAsk(true)}>{label}</button>;
  return (
    <div className="ca-confirm"><p>{warn}</p>
      <div className="bc-filters"><button type="button" className="bc-mini warn" onClick={onYes}>Oui, supprimer</button><button type="button" className="bc-mini" onClick={() => setAsk(false)}>Annuler</button></div>
    </div>
  );
}

function AddYear({ onAdd }: { onAdd: (y: string, l: string) => void }) {
  const [open, setOpen] = useState(false);
  const [y, setY] = useState('');
  const [l, setL] = useState('Session 1');
  if (!open) return <button type="button" className="ca-add" onClick={() => setOpen(true)}>+ Ajouter une année</button>;
  const ok = y.trim().length >= 4;
  return (
    <div className="ca-form">
      <input className="bc-input" autoFocus placeholder="2025-2026" value={y} onChange={(e) => setY(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && ok) { onAdd(y, l); setOpen(false); setY(''); } }} />
      <input className="bc-input" placeholder="Session 1" value={l} onChange={(e) => setL(e.target.value)} />
      <div className="bc-filters"><button type="button" className="bc-mini good" disabled={!ok} onClick={() => { onAdd(y, l); setOpen(false); setY(''); }}>Ajouter</button><button type="button" className="bc-mini" onClick={() => setOpen(false)}>Annuler</button></div>
    </div>
  );
}

function AddTheme({ onAdd }: { onAdd: (t: string) => void }) {
  const [open, setOpen] = useState(false);
  const [t, setT] = useState('');
  if (!open) return <button type="button" className="ca-add" onClick={() => setOpen(true)}>+ Ajouter un thème</button>;
  return (
    <div className="ca-form">
      <input className="bc-input" autoFocus placeholder="ex. Épilepsie" value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && t.trim()) { onAdd(t.trim()); setOpen(false); setT(''); } }} />
      <div className="bc-filters"><button type="button" className="bc-mini good" disabled={!t.trim()} onClick={() => { onAdd(t.trim()); setOpen(false); setT(''); }}>Ajouter</button><button type="button" className="bc-mini" onClick={() => setOpen(false)}>Annuler</button></div>
    </div>
  );
}

const EXAMPLE = `1. Concernant l'épilepsie au cabinet dentaire, quelles propositions sont exactes ?
A. Une crise de plus de 5 minutes définit un état de mal épileptique
B. Le diazépam s'administre en première intention par voie intramusculaire
C. Il faut placer un objet entre les dents
D. Le patient est mis en PLS après la phase clonique
E. Le valproate expose à un risque hémorragique
Réponses : A, D, E
Correction : le diazépam se donne par voie intrarectale, jamais en IM.

2. Quel antiépileptique provoque une hyperplasie gingivale ?
A. Phénytoïne
B. Valproate de sodium
C. Lamotrigine
Réponse : A`;

function PastePanel({ onAdd, onCancel }: { onAdd: (p: ParsedQ[]) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  const parsed = useMemo(() => parseSujet(text), [text]);
  const noAnswer = parsed.filter((p) => !p.correct.length).length;
  return (
    <div className="ca-paste">
      <div className="ca-h"><span>COLLER LE SUJET</span><button type="button" className="ca-link" onClick={() => setText(EXAMPLE)}>Voir un exemple</button></div>
      <p className="bc-dim">Une question commence par son numéro (« 1. », « Q2 »), chaque proposition par sa lettre (« A. », « B) »). Ajoute « Réponses : A, D » et « Correction : … » si tu les as ; sinon tu cocheras les bonnes réponses ensuite.</p>
      <textarea className="bc-input ca-ta big" rows={12} value={text} placeholder={EXAMPLE} spellCheck={false} onChange={(e) => setText(e.target.value)} />
      {parsed.length > 0 && (
        <div className="ca-parsed">
          <span className="ca-h"><span>{parsed.length} QUESTION{parsed.length > 1 ? 'S' : ''} DÉTECTÉE{parsed.length > 1 ? 'S' : ''}</span>{noAnswer > 0 && <span className="warn">{noAnswer} sans bonne réponse</span>}</span>
          <ol>{parsed.slice(0, 40).map((p, i) => (
            <li key={i}><span className="q">{p.stem || <i>Énoncé manquant</i>}</span><span className="m">{p.options.length} prop. · {p.correct.length ? p.correct.map((c) => c.toUpperCase()).join(', ') : '—'}</span></li>
          ))}</ol>
        </div>
      )}
      <div className="bc-row">
        <button type="button" className="bc-mini" onClick={onCancel}>Annuler</button>
        <button type="button" className="bc-btn" disabled={!parsed.length} onClick={() => onAdd(parsed)}>Ajouter {parsed.length || ''} question{parsed.length > 1 ? 's' : ''}</button>
      </div>
    </div>
  );
}

function AnkiPanel({ file, title, onCancel, onImport }: { file: File; title: string; onCancel: () => void; onImport: (q: AnkiQ[], f: string) => Promise<void> }) {
  const [res, setRes] = useState<AnkiResult | null>(null);
  const [err, setErr] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    readApkg(file).then((r) => {
      if (!alive) return;
      setRes(r);
      const match = r.decks.filter((d) => d.qcm > 0 && deckMatches(d.name, title)).map((d) => d.name);
      setSel(new Set(match.length ? match : r.decks.length === 1 ? [r.decks[0].name] : []));
    }).catch((e: Error) => { if (alive) setErr(e.message || 'Lecture impossible'); });
    return () => { alive = false; };
  }, [file, title]);
  const chosen = useMemo(() => (res ? res.questions.filter((q) => sel.has(q.deck)) : []), [res, sel]);
  const byYear = useMemo(() => {
    const m: Record<string, number> = {};
    chosen.filter((q) => q.kind === 'annale').forEach((q) => { const y = q.year ?? 'Sans année'; m[y] = (m[y] ?? 0) + 1; });
    return Object.entries(m).sort((a, b) => b[0].localeCompare(a[0]));
  }, [chosen]);
  // arbre complet des decks (les decks parents sans cartes sont recréés), affiché sous leur racine commune
  const tree = useMemo(() => {
    if (!res) return { root: '', rows: [] as { path: string; depth: number; qcm: number; total: number; leaves: string[] }[] };
    const parts = res.decks.map((d) => d.name.split('::'));
    let common = 0;
    while (parts.length > 1 && parts.every((p) => p.length > common + 1 && p[common] === parts[0][common])) common++;
    if (parts.length === 1) common = Math.max(0, parts[0].length - 1);
    const map = new Map<string, { qcm: number; total: number; leaves: string[] }>();
    res.decks.forEach((d) => {
      const p = d.name.split('::');
      for (let k = common + 1; k <= p.length; k++) {
        const path = p.slice(0, k).join('::');
        const n = map.get(path) ?? { qcm: 0, total: 0, leaves: [] };
        n.qcm += d.qcm; n.total += d.total; if (d.qcm) n.leaves.push(d.name);
        map.set(path, n);
      }
    });
    const rows = Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'fr', { numeric: true }))
      .map(([path, n]) => ({ path, depth: path.split('::').length - common - 1, ...n }));
    return { root: parts[0].slice(0, common).join(' › '), rows };
  }, [res]);
  const nQcm = chosen.filter((q) => q.kind === 'entrainement').length;
  const noAns = chosen.filter((q) => !q.correct.length).length;
  const imgs = chosen.reduce((a, q) => a + q.images, 0);
  return (
    <div className="ca-anki">
      <div className="ca-h"><span>DECK ANKI · {file.name.toUpperCase()}</span><button type="button" className="ca-link" onClick={onCancel}>Annuler</button></div>
      {err ? <p className="bc-warn">Impossible de lire ce deck : {err}. Exporte-le depuis Anki au format « Paquet de cartes Anki (.apkg) ».</p>
        : !res ? <p className="bc-dim">Lecture du deck…</p> : (
        <>
          <p className="bc-dim">Coche les sous-decks à importer dans <b className="w">{title}</b>. Les cartes sans propositions (fiches de cours) sont ignorées.</p>
          <div className="ca-dkw">
            {tree.root && <span className="ca-dkroot">{tree.root}</span>}
            <ul className="ca-dk">
              {tree.rows.map((r) => {
                const all = r.leaves.length > 0 && r.leaves.every((l) => sel.has(l));
                const some = r.leaves.some((l) => sel.has(l));
                return (
                  <li key={r.path} style={{ paddingLeft: r.depth * 18 }} className={`${r.qcm ? '' : 'off'} ${r.depth === 0 ? 'top' : ''}`}>
                    <label title={r.path.replaceAll('::', ' › ')}>
                      <input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = some && !all; }} disabled={!r.qcm}
                        onChange={(e) => setSel((cur) => { const n = new Set(cur); r.leaves.forEach((l) => (e.target.checked ? n.add(l) : n.delete(l))); return n; })} />
                      <span className="nm">{r.path.split('::').pop()}</span>
                      <span className="ct">{r.qcm ? `${r.qcm} QCM` : `${r.total} carte${r.total > 1 ? 's' : ''}, aucun QCM`}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
          {chosen.length > 0 && (
            <div className="ca-ankisum">
              {byYear.map(([y, n]) => <span key={y} className="tag gold">Annale {y} · {n}</span>)}
              {nQcm > 0 && <span className="tag">QCM d&apos;entraînement · {nQcm}</span>}
              {noAns > 0 && <span className="tag warn">{noAns} sans bonne réponse : à compléter</span>}
              {imgs > 0 && <span className="tag">{imgs} image{imgs > 1 ? 's' : ''} non importée{imgs > 1 ? 's' : ''}</span>}
            </div>
          )}
          {chosen.length > 0 && (
            <div className="ca-ankichk">
              <span><i className="ok" /><b>{chosen.length - chosen.filter((q) => issueOf(q)).length}</b> QCM complets</span>
              {chosen.some((q) => issueOf(q)) && <span><i className="warn" /><b>{chosen.filter((q) => issueOf(q)).length}</b> à corriger (bonne réponse ou proposition manquante)</span>}
            </div>
          )}
          <p className="bc-dim small">Les QCM d&apos;entraînement arrivent « à relire » : rien n&apos;est en ligne avant ta validation. Les années d&apos;annale créées restent hors ligne. Les QCM déjà présents ne sont pas dupliqués : s&apos;il leur manque la page du cours, elle est ajoutée.</p>
          <div className="bc-row">
            <button type="button" className="bc-mini" onClick={onCancel}>Annuler</button>
            <button type="button" className="bc-btn" disabled={!chosen.length || busy} onClick={async () => { setBusy(true); await onImport(chosen, file.name); setBusy(false); }}>
              {busy ? 'Import…' : `Importer ${chosen.length} QCM`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function QEditor({ q, n, kind, themes, annales, patch, remove, busy }: {
  q: QRow; n: number; kind: 'annale' | 'entrainement'; themes: string[]; annales: AnnaleRow[]; busy: boolean;
  patch: (p: Partial<QRow>, d?: number) => void; remove: () => void;
}) {
  const setOpts = (options: Opt[], correct = q.correct) => {
    // lettres toujours dans l'ordre A, B, C… et bonnes réponses suivies
    const map: Record<string, string> = {};
    const re = options.map((o, i) => { map[o.letter] = LETTERS[i]; return { letter: LETTERS[i], text: o.text }; });
    patch({ options: re, correct: correct.map((c) => map[c]).filter(Boolean).sort() });
  };
  const toggle = (letter: string) => {
    const has = q.correct.includes(letter);
    const next = q.single ? (has ? [] : [letter]) : has ? q.correct.filter((c) => c !== letter) : [...q.correct, letter].sort();
    patch({ correct: next }, 0);
  };
  const missing = [!q.stem.trim() && "l'énoncé", q.options.filter((o) => o.text.trim()).length < 2 && 'au moins deux propositions', !q.correct.length && 'une bonne réponse'].filter(Boolean);
  return (
    <div className="ca-form">
      <div className="ca-h"><span>QUESTION {String(n).padStart(2, '0')}</span><span className="bc-dim">{busy ? 'Enregistrement…' : 'Enregistré'}</span></div>
      {missing.length > 0 && <p className="ca-miss">Invisible pour les étudiants tant qu&apos;il manque {missing.join(', ')}.</p>}
      <label className="ca-f"><span>Énoncé</span><textarea className="bc-input ca-ta" rows={4} value={q.stem} autoFocus={!q.stem} placeholder="Écris l'énoncé de la question…" onChange={(e) => patch({ stem: e.target.value })} /></label>
      <div className="ca-f"><span>Type</span>
        <div className="ca-seg" role="radiogroup" aria-label="Type de question">
          <button type="button" role="radio" aria-checked={!q.single} className={!q.single ? 'on' : ''} onClick={() => patch({ single: false }, 0)}>Plusieurs réponses</button>
          <button type="button" role="radio" aria-checked={q.single} className={q.single ? 'on' : ''} onClick={() => patch({ single: true, correct: q.correct.slice(0, 1) }, 0)}>Une seule réponse</button>
        </div>
      </div>
      <div className="ca-f"><span>Propositions · clique sur la lettre des bonnes réponses</span>
        <ul className="ca-pl">
          {q.options.map((o, i) => {
            const ok = q.correct.includes(o.letter);
            return (
              <li key={i} className={ok ? 'y' : ''}>
                <button type="button" className="L" aria-pressed={ok} aria-label={`${o.letter.toUpperCase()} : ${ok ? 'bonne réponse' : 'mauvaise réponse'}`} onClick={() => toggle(o.letter)}>{o.letter.toUpperCase()}</button>
                <textarea rows={1} value={o.text} placeholder={`Proposition ${o.letter.toUpperCase()}`} aria-label={`Proposition ${o.letter.toUpperCase()}`}
                  onChange={(e) => setOpts(q.options.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} />
                <span className="mk" aria-hidden="true">{ok ? '✓' : ''}</span>
                <button type="button" className="x" aria-label={`Retirer la proposition ${o.letter.toUpperCase()}`} onClick={() => setOpts(q.options.filter((_, k) => k !== i), q.correct.filter((c) => c !== o.letter))}>×</button>
              </li>
            );
          })}
        </ul>
        {q.options.length < 6 && <button type="button" className="ca-link" onClick={() => setOpts([...q.options, { letter: LETTERS[q.options.length], text: '' }])}>+ Proposition</button>}
      </div>
      <label className="ca-f"><span>Correction</span><textarea className="bc-input ca-ta" rows={3} value={q.correction ?? ''} placeholder="Pourquoi les propositions sont justes ou fausses…" onChange={(e) => patch({ correction: e.target.value || null })} /></label>
      <div className="ca-two">
        <label className="ca-f"><span>Thème</span>
          <input className="bc-input" list="ca-themes" value={q.theme ?? ''} placeholder="ex. Épilepsie" onChange={(e) => patch({ theme: e.target.value || null })} />
          <datalist id="ca-themes">{themes.map((t) => <option key={t} value={t} />)}</datalist>
        </label>
        <label className="ca-f"><span>Diapo de référence</span><input className="bc-input" type="number" min={1} value={q.slide ?? ''} placeholder="ex. 23" onChange={(e) => patch({ slide: e.target.value ? Math.max(1, parseInt(e.target.value, 10) || 1) : null })} /></label>
      </div>
      {kind === 'annale' && annales.length > 1 && (
        <label className="ca-f"><span>Année</span>
          <select className="bc-input" value={q.annale_id ?? ''} onChange={(e) => patch({ annale_id: e.target.value, exam_session: annales.find((a) => a.id === e.target.value)?.year ?? null }, 0)}>
            {annales.map((a) => <option key={a.id} value={a.id}>{a.year} · {a.label}</option>)}
          </select>
        </label>
      )}
      <div className="ca-foot">
        <label className="ca-tg"><input type="checkbox" checked={q.status === 'validee'} onChange={(e) => patch({ status: e.target.checked ? 'validee' : 'brouillon' }, 0)} /><span className="sw" /><span>{q.status === 'validee' ? 'Visible par les étudiants' : 'Masquée'}</span></label>
        <Confirm label="Supprimer" warn="La question sera supprimée définitivement." onYes={remove} small />
      </div>
    </div>
  );
}

function Resources({ res, addLink, addFile, removeRes, openRes, patch }: {
  res: ResourceRow[]; addLink: (c: DocCategory, t: string, u: string) => void; addFile: (f: File, c: DocCategory) => void;
  removeRes: (r: ResourceRow) => void; openRes: (r: ResourceRow) => void; patch: (r: ResourceRow, p: Partial<ResourceRow>) => void;
}) {
  const [cat, setCat] = useState<DocCategory>('cm');
  const [linking, setLinking] = useState(false);
  const [t, setT] = useState('');
  const [u, setU] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const urlOk = /^https?:\/\/\S+\.\S+/.test(u.trim());
  const add = () => { if (urlOk) { addLink(cat, t.trim(), u.trim()); setLinking(false); setT(''); setU(''); } };
  const c = docCat(cat);
  return (
    <section className="n-card ca-col ca-res">
      <div className="ca-h"><span>HOLODEX DU PROJET</span><span className="bc-dim">Les documents du projet, rangés par type</span></div>
      <div className="ca-add-doc">
        <span className="ca-f"><span>Ajouter</span></span>
        <div className="ca-cats" role="radiogroup" aria-label="Type de document">
          {DOC_CATS.map((d) => (
            <button key={d.id} type="button" role="radio" aria-checked={cat === d.id} className={cat === d.id ? 'on' : ''} style={{ ['--c' as string]: d.color }} onClick={() => setCat(d.id)}>
              <i aria-hidden="true" />{d.label}
            </button>
          ))}
        </div>
        {linking ? (
          <div className="ca-form">
            <input className="bc-input" placeholder={`Titre (${c.label.toLowerCase()})`} value={t} onChange={(e) => setT(e.target.value)} />
            <input className="bc-input" placeholder="https://…" value={u} autoFocus onChange={(e) => setU(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
            <div className="bc-filters"><button type="button" className="bc-mini good" disabled={!urlOk} onClick={add}>Ajouter le lien</button><button type="button" className="bc-mini" onClick={() => setLinking(false)}>Annuler</button></div>
          </div>
        ) : (
          <div className="bc-filters">
            <button type="button" className="bc-mini good" onClick={() => file.current?.click()}>
              Déposer {cat === 'audio' ? 'un fichier audio' : cat === 'video' ? 'une vidéo (mp4, 2 Go max)' : cat === 'autre' ? 'un fichier' : 'un PDF'}
            </button>
            <button type="button" className="bc-mini" onClick={() => setLinking(true)}>+ Lien{cat === 'video' ? ' (YouTube…)' : cat === 'audio' ? ' (podcast…)' : ''}</button>
            <input ref={file} type="file" accept={c.accept} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) addFile(f, cat); e.target.value = ''; }} />
          </div>
        )}
        {cat === 'audio' && <p className="bc-dim small">Idéal pour un podcast NotebookLM : une première approche du sujet, à écouter directement sur la page du projet.</p>}
      </div>
      {!res.length ? <p className="bc-dim">Aucun document pour l&apos;instant.</p> : (
        <ul className="ca-rl">
          {res.map((r) => {
            const d = docCat(r.category);
            return (
              <li key={r.id} style={{ ['--c' as string]: d.color }}>
                <select className="ca-cat" value={r.category ?? 'autre'} aria-label="Type de document" onChange={(e) => patch(r, { category: e.target.value as DocCategory })}>
                  {DOC_CATS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
                <input value={r.title} aria-label="Titre du document" onChange={(e) => patch(r, { title: e.target.value })} />
                <span className="sz">{r.storage_path ? (r.size_bytes ? fileSize(r.size_bytes) : 'fichier') : 'lien'}</span>
                <button type="button" className="ca-ico" aria-label="Ouvrir" onClick={() => openRes(r)}>↗</button>
                <button type="button" className="ca-ico" aria-label="Supprimer le document" onClick={() => removeRes(r)}>×</button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Reglages({ s, patch, themes, counts }: { s: Settings; patch: (p: Partial<Settings>, d?: number) => void; themes: string[]; counts: Record<string, number> }) {
  const [th, setTh] = useState('');
  const blocks: Block[] = [...s.blocks, ...DEFAULT_BLOCKS.filter((d) => !s.blocks.some((b) => b.key === d.key))].filter((b) => BLOCKS[b.key]);
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= blocks.length) return; const b = [...blocks]; [b[i], b[j]] = [b[j], b[i]]; patch({ blocks: b }, 0); };
  const num = (k: keyof Settings, min: number, max: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = parseInt(e.target.value, 10);
    if (!Number.isNaN(v)) patch({ [k]: Math.max(min, Math.min(max, v)) } as Partial<Settings>);
  };
  const on = (k: string) => blocks.find((b) => b.key === k)?.on;
  const allThemes = Array.from(new Set([...s.themes, ...themes]));
  return (
    <div className="ca-rg">
      <div className="ca-rc">
        <section className="n-card ca-col">
          <div className="ca-h"><span>BLOCS DE LA PAGE</span><span className="bc-dim">Dans l&apos;ordre d&apos;affichage</span></div>
          <ul className="ca-bl">
            {blocks.map((b, i) => (
              <li key={b.key} className={b.on ? '' : 'off'}>
                <span className="ar"><button type="button" aria-label="Monter" onClick={() => move(i, -1)} disabled={i === 0}>↑</button><button type="button" aria-label="Descendre" onClick={() => move(i, 1)} disabled={i === blocks.length - 1}>↓</button></span>
                <span className="t"><b>{BLOCKS[b.key].label}</b><span>{BLOCKS[b.key].hint}</span></span>
                <label className="ca-tg"><input type="checkbox" checked={b.on} aria-label={`Afficher ${BLOCKS[b.key].label}`} onChange={(e) => patch({ blocks: blocks.map((x) => (x.key === b.key ? { ...x, on: e.target.checked } : x)) }, 0)} /><span className="sw" /></label>
              </li>
            ))}
          </ul>
        </section>
        <section className="n-card ca-col">
          <div className="ca-h"><span>THÈMES DU COURS</span></div>
          <p className="bc-dim small">Servent à classer les questions, à regrouper les QCM d&apos;entraînement et à calculer « Ce qui tombe ».</p>
          <div className="ca-thl">
            {allThemes.map((t) => (
              <span key={t} className="tag">{t}<em>{counts[t] ?? 0}</em>
                {s.themes.includes(t) && !counts[t] && <button type="button" aria-label={`Retirer ${t}`} onClick={() => patch({ themes: s.themes.filter((x) => x !== t) }, 0)}>×</button>}
              </span>
            ))}
            <input className="bc-input sm" placeholder="+ Thème" value={th} onChange={(e) => setTh(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && th.trim()) { if (!s.themes.includes(th.trim())) patch({ themes: [...s.themes, th.trim()] }, 0); setTh(''); } }} />
          </div>
        </section>
      </div>
      <div className="ca-rc">
        <section className="n-card ca-col">
          <div className="ca-h"><span>JEU ET PROGRESSION</span></div>
          <label className="ca-kv"><span>Questions par session express</span><input className="bc-input sm" type="number" min={3} max={50} value={s.session_size} onChange={num('session_size', 3, 50)} /></label>
          <label className="ca-kv"><span>XP d&apos;une bonne réponse d&apos;annale</span><input className="bc-input sm" type="number" min={0} max={200} value={s.xp_annale} onChange={num('xp_annale', 0, 200)} /></label>
          <label className="ca-kv"><span>XP d&apos;une bonne réponse de QCM</span><input className="bc-input sm" type="number" min={0} max={200} value={s.xp_qcm} onChange={num('xp_qcm', 0, 200)} /></label>
          <label className="ca-kv"><span>L&apos;astre devient <b>Brillant</b> à (%)</span><input className="bc-input sm" type="number" min={1} max={100} value={s.bright} onChange={num('bright', 1, 100)} /></label>
          <label className="ca-kv"><span>L&apos;astre devient <b>Maîtrisé</b> à (%), toutes les annales faites</span><input className="bc-input sm" type="number" min={1} max={100} value={s.master} onChange={num('master', 1, 100)} /></label>
          <label className="ca-kv"><span>L&apos;astre pâlit après (jours sans révision)</span><input className="bc-input sm" type="number" min={1} max={365} value={s.fade_days} onChange={num('fade_days', 1, 365)} /></label>
          <p className="bc-dim small">Une question ne rapporte de l&apos;XP qu&apos;une fois par jour. Bonus : +15 toutes les 5 bonnes réponses d&apos;affilée, +20 par session terminée, +30 si elle est parfaite.</p>
        </section>
        <section className="n-card ca-col">
          <div className="ca-h"><span>STYLE DES QCM</span><span className="bc-dim">La surprise des étudiants en séance</span></div>
          <div className="dd-styles ca-sty" role="radiogroup" aria-label="Style des QCM">
            {CARD_STYLES.map((c) => (
              <button key={c.id} type="button" role="radio" aria-checked={styleOf(s.card_style) === c.id} className={styleOf(s.card_style) === c.id ? 'on' : ''} title={c.hint} onClick={() => patch({ card_style: c.id }, 0)}>
                <span className={`swc swc-${c.id}`}>Aa</span><b>{c.label.toUpperCase()}</b>
              </button>
            ))}
          </div>
        </section>
        <section className="n-card ca-col">
          <div className="ca-h"><span>MESSAGE D&apos;ACCUEIL (FACULTATIF)</span></div>
          <textarea className="bc-input ca-ta" rows={3} value={s.welcome ?? ''} placeholder="ex. Cours très tombé : commence par l'épilepsie et les anticoagulants." onChange={(e) => patch({ welcome: e.target.value || null })} />
          <span className="bc-dim small">Affiché en haut de la page du cours, signé « le bocal ».</span>
        </section>
      </div>
      <aside className="n-card ca-col ca-prev">
        <div className="ca-h"><span>APERÇU DE LA PAGE</span></div>
        <div className="ca-mini">
          <div className="mh"><span className="o" /><span className="l" /><span className="r" /></div>
          {s.welcome && <div className="mn">💬 {s.welcome.length > 60 ? `${s.welcome.slice(0, 58)}…` : s.welcome}</div>}
          <div className="mg">
            <div className="mm">{blocks.filter((b) => b.on && ['annales', 'qcm', 'ressources'].includes(b.key)).map((b) => <span key={b.key} className={`b ${b.key === 'annales' ? 'gold big' : ''}`}>{BLOCKS[b.key].label}</span>)}</div>
            <div className="ms">{blocks.filter((b) => b.on && !['annales', 'qcm', 'ressources'].includes(b.key)).map((b) => <span key={b.key} className={`b ${b.key === 'tombe' ? 'gold' : ''}`}>{BLOCKS[b.key].label}</span>)}</div>
          </div>
        </div>
        {!on('annales') && !on('qcm') && <p className="bc-warn small">Sans annales ni QCM, les étudiants n&apos;ont rien à jouer sur ce cours.</p>}
      </aside>
    </div>
  );
}

const CSS = `
.ca-drw{display:flex;flex-direction:column;gap:10px}
.ca-drl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.ca-drl button{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:grid;grid-template-columns:54px minmax(0,1fr) auto;gap:14px;align-items:center;padding:12px 14px;border-radius:8px;background:#10304F}
.ca-drl button:hover{background:#17375A}.ca-drl button:focus-visible{outline:2px solid #85B7EB}
.ca-drl .t{display:flex;flex-direction:column;gap:3px}.ca-drl .t b{font-size:15px}
.ca-drl .go{font:700 12px Inter,sans-serif;color:#85B7EB}
.ca-drl .swc{height:34px}
.ca-sty{grid-template-columns:repeat(5,minmax(0,1fr))}
.dd-styles{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}
.dd-styles button{all:unset;cursor:pointer;display:flex;flex-direction:column;gap:4px;padding:5px;border:1.5px solid #17375A;border-radius:6px}
.dd-styles button.on{border-color:#FFFFFF}.dd-styles button:focus-visible{outline:2px solid #85B7EB}
.dd-styles b{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.08em;color:#CFE3F7}
.ca .swc{height:26px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;border-radius:3px}
.ca .swc-suture{background:linear-gradient(160deg,#1A416A,#0B2540);color:#85B7EB}
.ca .swc-nephron{background:radial-gradient(ellipse at 85% 0%,#127066,#082E2B);color:#3FCF8E}
.ca .swc-papier{background:#F5EFE0;color:#B4442C;font-family:Fraunces,Georgia,serif}
.ca .swc-epure{background:#FFFFFF;color:#1C1C1E;font-family:-apple-system,'Segoe UI',Roboto,sans-serif;box-shadow:inset 0 0 0 1px rgba(136,136,136,.4)}
.ca .swc-neon{background:#0A0614;color:#FF4FD8;text-shadow:0 0 8px #FF4FD8}
.ca-ankichk{display:flex;flex-direction:column;gap:6px;padding:12px;border-radius:8px;background:#06182B;font-size:13px;color:#CFE3F7}
.ca-ankichk span{display:flex;align-items:center;gap:8px}.ca-ankichk b{font-family:'JetBrains Mono',monospace}
.ca-ankichk i{width:8px;height:8px;border-radius:50%}.ca-ankichk i.ok{background:#3FCF8E}.ca-ankichk i.warn{background:#EF9F27}
.ca-add-doc{display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:8px;background:#06182B}
.ca-cats{display:flex;gap:6px;flex-wrap:wrap}
.ca-cats button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border-radius:999px;background:#10304F;font:600 12px Inter,sans-serif;color:#CFE3F7;border:1px solid transparent}
.ca-cats button i{width:8px;height:8px;border-radius:2px;background:var(--c)}
.ca-cats button:hover{border-color:#24486E}.ca-cats button.on{border-color:var(--c);color:#FFFFFF;background:#17375A}
.ca-cats button:focus-visible{outline:2px solid #85B7EB}
.ca-rl li{box-shadow:inset 3px 0 0 var(--c,#24486E)}
.ca-cat{flex:none;min-height:30px;border-radius:6px;border:1px solid #24486E;background:#0B2540;color:var(--c,#CFE3F7);font:700 11px Inter,sans-serif;padding:0 6px;cursor:pointer}

.ca-dkw{border-radius:8px;background:#06182B;padding:8px;display:flex;flex-direction:column;gap:4px}
.ca-dkroot{font:600 11px 'JetBrains Mono',monospace;color:#6F8FB0;padding:4px 8px}
.ca-dkw .ca-dk{background:transparent;padding:0}
.ca-dk li.top>label .nm{font-weight:700}

.ca-ib.anki{box-shadow:inset 0 0 0 1px rgba(239,159,39,.45)}.ca-ib.anki b{color:#F5C77E}
.ca-anki{display:flex;flex-direction:column;gap:12px}.ca-anki p{margin:0}.ca .w{color:#FFFFFF}
.ca-dk{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px;max-height:420px;overflow:auto;border-radius:8px;background:#06182B;padding:8px}
.ca-dk label{display:flex;align-items:center;gap:10px;padding:7px 8px;border-radius:6px;cursor:pointer;font-size:13px}
.ca-dk label:hover{background:#10304F}.ca-dk li.off label{cursor:default;opacity:.5}
.ca-dk input{width:16px;height:16px;accent-color:#EF9F27;flex:none}
.ca-dk .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ca-dk .ct{font:600 11px 'JetBrains Mono',monospace;color:#85B7EB;white-space:nowrap}.ca-dk li.off .ct{color:#6F8FB0}
.ca-ankisum{display:flex;gap:6px;flex-wrap:wrap}.tag.gold{background:#EF9F27;color:#0B2540}.tag.warn{background:rgba(239,159,39,.2);color:#EF9F27}

.ca a.ca-ib{color:#FFFFFF}

.ca{gap:16px}
.ca-crumb{display:inline-flex;gap:8px;align-items:center;font-size:13px;color:#9DBDDC;margin-left:6px}
.ca-crumb a{color:#9DBDDC;text-decoration:none}.ca-crumb a:hover{color:#FFFFFF}.ca-crumb b{color:#CFE3F7;font-weight:600}.ca-crumb span{color:#4F6F90}
.ca-save{font:600 12px Inter,sans-serif;color:#6F8FB0;min-width:90px;text-align:right}.ca-save .bad{color:#F09595}
.ca-err{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.ca-flash{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:50;padding:10px 18px;border-radius:999px;background:#FFFFFF;color:#0B2540;font:700 13px Inter,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.4)}
.ca-hd{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
.ca-hd h1{margin:0;font-size:24px;letter-spacing:-.02em}
.ca-hd .orb{width:38px;height:38px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#FFFFFF,var(--c) 55%,#0C2A4A);box-shadow:0 0 16px var(--c);flex:none}
.ca-st{margin-left:auto;display:flex;gap:20px;font-size:13px;color:#9DBDDC}.ca-st b{font:700 14px 'JetBrains Mono',monospace;color:#FFFFFF}
.ca-tabs{display:flex;gap:2px;border-bottom:1px solid #17375A;flex-wrap:wrap}
.ca-tabs button{all:unset;cursor:pointer;display:flex;align-items:center;gap:8px;padding:12px 16px;font:600 14px Inter,sans-serif;color:#9DBDDC;border-bottom:2px solid transparent;margin-bottom:-1px}
.ca-tabs button:hover{color:#FFFFFF}.ca-tabs button.on{color:#FFFFFF;border-bottom-color:#EF9F27}
.ca-tabs button:focus-visible{outline:2px solid #85B7EB}
.ca-tabs span{font:700 10px 'JetBrains Mono',monospace;padding:2px 6px;border-radius:4px;background:#17375A;color:#CFE3F7}
.ca-g{display:grid;grid-template-columns:260px minmax(0,1fr) 400px;gap:14px;align-items:start}
.ca-col{padding:16px!important;gap:12px!important}
.ca-g>.ca-col:first-child,.ca-ed{position:sticky;top:16px;max-height:calc(100dvh / var(--z,1) - 40px);overflow:auto}
.ca-h{display:flex;justify-content:space-between;align-items:center;gap:8px;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#6F8FB0}
.ca-h .warn{color:#EF9F27;letter-spacing:.06em}
.ca-h .bc-dim{font:500 12px Inter,sans-serif;letter-spacing:0}
.ca-yl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:3px}
.ca-yl button{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:grid;grid-template-columns:1fr auto;gap:2px 8px;padding:10px 12px;border-radius:8px}
.ca-yl button:hover{background:#10304F}.ca-yl button.on{background:#10304F;box-shadow:inset 3px 0 0 #EF9F27}
.ca-yl button:focus-visible{outline:2px solid #85B7EB}
.ca-yl b{font:700 14px 'JetBrains Mono',monospace}.ca-yl b.th{font:700 14px Inter,sans-serif}
.ca-yl .sub{grid-column:1/3;font-size:12px;color:#9DBDDC}
.ca-yl .st{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.08em;text-transform:uppercase;padding:3px 6px;border-radius:3px;align-self:center}
.st.pub{background:rgba(63,207,142,.15);color:#7FD3A8}.st.draft{background:#24486E;color:#CFE3F7}
.ca-yl em{grid-column:1/3;font-style:normal;font-size:11px;color:#EF9F27}
.ca-add{min-height:38px;border-radius:8px;border:1.5px dashed #24486E;background:transparent;color:#85B7EB;font:600 13px Inter,sans-serif;cursor:pointer}
.ca-add:hover:not(:disabled){border-color:#85B7EB;color:#FFFFFF}.ca-add:disabled{opacity:.4;cursor:default}
.ca-form{display:flex;flex-direction:column;gap:10px}
.ca-form .bc-input{width:100%;box-sizing:border-box}
.ca-imp{display:flex;flex-direction:column;gap:6px;padding-top:12px;border-top:1px solid #17375A}
.ca-ib{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;gap:2px;padding:10px 12px;border-radius:8px;background:#10304F;text-decoration:none;color:#FFFFFF}
.ca-ib:hover:not(:disabled){background:#17375A}.ca-ib:disabled{opacity:.55;cursor:default}
.ca-ib b{font-size:13px}.ca-ib span{font-size:11px;color:#9DBDDC}
.ca-ann{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid #17375A}
.ca-ann .y{width:120px;font-family:'JetBrains Mono',monospace;font-weight:700}.ca-ann .l{flex:1;min-width:140px}
.ca-tg{display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:#CFE3F7}
.ca-tg input{position:absolute;opacity:0;width:0;height:0}
.ca-tg .sw{width:36px;height:20px;border-radius:10px;background:#24486E;position:relative;transition:background .2s;flex:none}
.ca-tg .sw:after{content:'';position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#FFFFFF;transition:transform .2s}
.ca-tg input:checked+.sw{background:#378ADD}.ca-tg input:checked+.sw:after{transform:translateX(16px)}
.ca-tg input:focus-visible+.sw{outline:2px solid #85B7EB}
.ca-flt{display:flex;gap:6px;flex-wrap:wrap}
.ca-flt button{min-height:28px;padding:0 10px;border-radius:999px;border:none;background:#17375A;color:#CFE3F7;font:600 12px Inter,sans-serif;cursor:pointer}
.ca-flt button.on{background:#FFFFFF;color:#0B2540}.ca-flt button.warn{color:#EF9F27}.ca-flt button.warn.on{background:#EF9F27;color:#0B2540}
.ca-ql{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.ca-ql button{all:unset;box-sizing:border-box;width:100%;cursor:grab;display:grid;grid-template-columns:14px 26px minmax(0,1fr) auto 22px;gap:10px;align-items:center;padding:10px;border-radius:8px;font-size:13px;border:1px solid transparent}
.ca-ql button:hover{background:#10304F}.ca-ql button.on{background:#FFFFFF;color:#0B2540}
.ca-ql button.on .n{color:#0B2540}.ca-ql button.on .tag{background:#CFE3F7;color:#0B2540}
.ca-ql button.over{border:1px dashed #FFFFFF}.ca-ql button.off .q{opacity:.45;text-decoration:line-through}
.ca-ql button:focus-visible{outline:2px solid #85B7EB}
.ca-ql .gr{color:#3D6185;font-size:10px;letter-spacing:-2px}
.ca-ql .n{font:700 12px 'JetBrains Mono',monospace;color:#6F8FB0}
.ca-ql .q{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ca-ql .q i{color:#6F8FB0}
.tag{display:inline-flex;align-items:center;gap:6px;font:600 11px Inter,sans-serif;padding:3px 8px;border-radius:999px;background:#17375A;color:#CFE3F7;white-space:nowrap}
.tag em{font-style:normal;font-family:'JetBrains Mono',monospace;color:#85B7EB}
.tag button{all:unset;cursor:pointer;color:#9DBDDC}.tag button:hover{color:#FFFFFF}
.ca-ql .ok{width:20px;height:20px;border-radius:50%;display:flex;align-items:center;justify-content:center;font:700 11px Inter,sans-serif}
.ok.y{background:rgba(63,207,142,.18);color:#3FCF8E}.ok.n{background:rgba(239,159,39,.2);color:#EF9F27}
.ca-empty{display:flex;flex-direction:column;gap:6px;padding:20px 4px}.ca-empty b{font-size:15px}.ca-empty p{margin:0}
.ca-f{display:flex;flex-direction:column;gap:6px}.ca-f>span{font:600 12px Inter,sans-serif;color:#9DBDDC}
.ca-f .bc-input{width:100%;box-sizing:border-box}
.ca-ta{padding:10px 12px!important;resize:vertical;line-height:1.5;font:14px Inter,sans-serif;min-height:0;field-sizing:content;max-height:360px}
.ca-ta.big{font:13px/1.6 'JetBrains Mono',monospace!important;min-height:240px}
.ca-miss{margin:0;padding:8px 12px;border-radius:6px;background:rgba(239,159,39,.1);color:#F5C77E;font-size:12px;line-height:1.45}
.ca-seg{display:inline-flex;padding:3px;border-radius:999px;border:1px solid #24486E;align-self:flex-start}
.ca-seg button{all:unset;cursor:pointer;padding:6px 12px;border-radius:999px;font:600 12px Inter,sans-serif;color:#CFE3F7}
.ca-seg button.on{background:#FFFFFF;color:#0B2540}.ca-seg button:focus-visible{outline:2px solid #85B7EB}
.ca-pl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.ca-pl li{display:grid;grid-template-columns:30px minmax(0,1fr) 16px 22px;gap:8px;align-items:center;padding:6px 8px;border-radius:6px;background:#10304F;border:1px solid transparent}
.ca-pl li.y{border-color:#3FCF8E}
.ca-pl .L{width:28px;height:28px;border-radius:6px;border:none;background:#17375A;color:#CFE3F7;font:700 12px 'JetBrains Mono',monospace;cursor:pointer}
.ca-pl li.y .L{background:#3FCF8E;color:#0B2540}.ca-pl .L:hover{box-shadow:0 0 0 2px #3FCF8E}
.ca-pl textarea{background:transparent;border:none;outline:none;resize:none;color:#FFFFFF;font:13px/1.45 Inter,sans-serif;padding:4px 0;field-sizing:content;min-height:20px}
.ca-pl .mk{color:#3FCF8E;font-weight:700}
.ca-pl .x{all:unset;cursor:pointer;color:#6F8FB0;text-align:center}.ca-pl .x:hover{color:#F09595}
.ca-link{all:unset;cursor:pointer;font:600 12px Inter,sans-serif;color:#85B7EB;letter-spacing:0}.ca-link:hover{color:#FFFFFF}
.ca-two{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.ca-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;padding-top:12px;border-top:1px solid #17375A;flex-wrap:wrap}
.bc-mini.sm{min-height:28px;padding:0 10px}
.ca-confirm{display:flex;flex-direction:column;gap:8px;padding:10px;border-radius:8px;background:rgba(239,159,39,.08);border:1px solid rgba(239,159,39,.35)}
.ca-confirm p{margin:0;font-size:12px;color:#EF9F27}
.ca-paste{display:flex;flex-direction:column;gap:12px}.ca-paste p{margin:0;font-size:13px;line-height:1.5}
.ca-parsed{display:flex;flex-direction:column;gap:8px;max-height:260px;overflow:auto}
.ca-parsed ol{margin:0;padding-left:22px;display:flex;flex-direction:column;gap:4px;font-size:13px}
.ca-parsed li{padding-left:4px}.ca-parsed .q{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ca-parsed .m{font:600 11px 'JetBrains Mono',monospace;color:#85B7EB}
.ca-res{max-width:860px}
.ca-rl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.ca-rl li{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:8px;background:#10304F}
.ca-rl .k{font:700 9px 'JetBrains Mono',monospace;padding:3px 6px;border-radius:3px;background:#24486E;color:#CFE3F7}
.ca-rl .k.pdf{background:#F09595;color:#0B2540}.ca-rl .k.video{background:#8B85F0;color:#0B2540}
.ca-rl input{flex:1;min-width:0;background:transparent;border:none;outline:none;color:#FFFFFF;font:500 14px Inter,sans-serif;padding:4px 0}
.ca-rl input:focus{border-bottom:1px solid #378ADD}
.ca-rl .sz{font:600 11px 'JetBrains Mono',monospace;color:#6F8FB0}
.ca-ico{width:30px;height:30px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;cursor:pointer}.ca-ico:hover{border-color:#85B7EB;color:#FFFFFF}
.ca-rg{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 300px;gap:14px;align-items:start}
.ca-rc{display:flex;flex-direction:column;gap:14px}
.ca-bl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.ca-bl li{display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:8px;background:#10304F}
.ca-bl li.off .t{opacity:.45}
.ca-bl .ar{display:flex;flex-direction:column;gap:2px}
.ca-bl .ar button{all:unset;cursor:pointer;width:20px;height:16px;text-align:center;font-size:11px;color:#6F8FB0;border-radius:3px}
.ca-bl .ar button:hover:not(:disabled){color:#FFFFFF;background:#17375A}.ca-bl .ar button:disabled{opacity:.25;cursor:default}
.ca-bl .t{flex:1;display:flex;flex-direction:column}.ca-bl .t b{font-size:14px}.ca-bl .t span{font-size:12px;color:#9DBDDC}
.ca-thl{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.bc-input.sm{min-height:32px;width:120px;font:600 13px 'JetBrains Mono',monospace}
.ca-thl .bc-input.sm{font:13px Inter,sans-serif;width:140px}
.ca-kv{display:flex;justify-content:space-between;align-items:center;gap:14px;font-size:13px;color:#CFE3F7;cursor:pointer}
.ca-kv .bc-input.sm{width:84px;text-align:right}
.small{font-size:12px;margin:0}
.ca-prev{position:sticky;top:16px}
.ca-mini{border-radius:8px;background:#06182B;padding:12px;display:flex;flex-direction:column;gap:8px}
.ca-mini .mh{display:flex;align-items:center;gap:8px;padding:10px;border-radius:6px;background:#10304F}
.ca-mini .o{width:22px;height:22px;border-radius:50%;background:#378ADD;box-shadow:0 0 8px #378ADD}
.ca-mini .l{height:8px;width:55%;border-radius:4px;background:#CFE3F7}
.ca-mini .r{margin-left:auto;width:22px;height:22px;border-radius:50%;border:3px solid #85B7EB;box-sizing:border-box}
.ca-mini .mn{font-size:11px;padding:8px 10px;border-radius:6px;background:rgba(239,159,39,.12);color:#F5C77E}
.ca-mini .mg{display:grid;grid-template-columns:1.5fr 1fr;gap:6px}
.ca-mini .mm,.ca-mini .ms{display:flex;flex-direction:column;gap:6px}
.ca-mini .b{display:flex;align-items:center;padding:0 8px;height:34px;border-radius:5px;background:#10304F;font-size:10px;font-weight:700;color:#9DBDDC}
.ca-mini .b.big{height:66px}.ca-mini .b.gold{box-shadow:inset 0 0 0 1px rgba(239,159,39,.5);color:#EF9F27}
@media (max-width:1279px){.ca-g,.ca-rg{grid-template-columns:1fr}.ca-g>.ca-col:first-child,.ca-ed,.ca-prev{position:static;max-height:none}}
`;
