'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { safeHtml } from '@/lib/html';
import type { Option } from '@/lib/types';

type Q = {
  id: string; course_id: string | null; kind: string; format: string; status: string; theme: string | null;
  stem: string; options: Option[]; correct: string[]; answer_text: string | null; trap: string | null;
  source: string | null; review_note: string | null;
};
type Report = { id: number; question_id: string; message: string; status: string; created_at: string; questions: { stem: string; source: string | null } | null };
type Tab = 'questions' | 'signalements' | 'defis';

const STATUS_LABEL: Record<string, string> = { brouillon: 'Brouillon', validee: 'Validée', signalee: 'Signalée', archivee: 'Archivée' };

export default function Admin() {
  const supabase = useMemo(() => createClient(), []);
  const [ok, setOk] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>('questions');
  const [stats, setStats] = useState<Record<string, number>>({});

  useEffect(() => {
    supabase.rpc('is_admin').then(({ data }) => setOk(!!data));
    supabase.rpc('admin_stats').then(({ data }) => data && setStats(data));
  }, [supabase]);

  if (ok === null) return <div className="admin">Chargement…</div>;
  if (!ok) return <div className="admin">Accès réservé aux administrateurs. <Link href="/">Retour</Link></div>;

  return (
    <div className="admin">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ margin: 0, fontSize: 24 }}>Backoffice · Défi Annales</h1>
        <Link href="/">Voir le site →</Link>
      </div>
      <p className="hint">{stats.inscrits ?? '–'} inscrits · {stats.joueurs_du_jour ?? '–'} joueurs aujourd&apos;hui · {stats.reponses_du_jour ?? '–'} réponses · {stats.signalements_ouverts ?? '–'} signalements ouverts</p>
      <div className="tabs">
        {(['questions', 'signalements', 'defis'] as Tab[]).map((t) => (
          <a key={t} href="#" className={tab === t ? 'on' : ''} onClick={(e) => { e.preventDefault(); setTab(t); }}>
            {t === 'questions' ? 'Questions' : t === 'signalements' ? 'Signalements' : 'Défis'}
          </a>
        ))}
      </div>
      {tab === 'questions' && <Questions />}
      {tab === 'signalements' && <Reports />}
      {tab === 'defis' && <Challenges />}
    </div>
  );
}

function Questions() {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Q[]>([]);
  const [courses, setCourses] = useState<{ id: string; name: string }[]>([]);
  const [f, setF] = useState({ status: 'brouillon', kind: '', course: '', q: '' });
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    let query = supabase.from('questions').select('*').order('course_id').order('created_at').limit(500);
    if (f.status) query = query.eq('status', f.status);
    if (f.kind) query = query.eq('kind', f.kind);
    if (f.course) query = query.eq('course_id', f.course);
    if (f.q) query = query.ilike('stem', `%${f.q}%`);
    const { data } = await query;
    setRows((data ?? []) as Q[]);
  }, [supabase, f]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { supabase.from('courses').select('id, name').order('sort').then(({ data }) => setCourses(data ?? [])); }, [supabase]);

  async function setStatus(ids: string[], status: string) {
    const { error } = await supabase.from('questions').update({ status }).in('id', ids);
    setMsg(error ? error.message : `${ids.length} question(s) : ${STATUS_LABEL[status]}`);
    load();
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <select className="small-btn" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} aria-label="Statut">
          <option value="">Tous statuts</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className="small-btn" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Type">
          <option value="">Annales et entraînement</option><option value="annale">Annales</option><option value="entrainement">Entraînement</option>
        </select>
        <select className="small-btn" value={f.course} onChange={(e) => setF({ ...f, course: e.target.value })} aria-label="Cours">
          <option value="">Tous les cours</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input className="small-btn" style={{ color: 'var(--ink)', minWidth: 220 }} placeholder="Rechercher dans l'énoncé" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        {rows.length > 0 && f.status !== 'validee' && (
          <button className="small-btn primary" onClick={() => confirm(`Valider les ${rows.length} questions affichées ?`) && setStatus(rows.map((r) => r.id), 'validee')}>
            Valider les {rows.length} affichées
          </button>
        )}
      </div>
      {msg && <p className="hint">{msg}</p>}
      <table>
        <thead><tr><th style={{ width: 110 }}>Statut</th><th>Question</th><th style={{ width: 130 }}>Cours</th><th style={{ width: 120 }} /></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td><span className="pill" style={{ background: r.status === 'validee' ? 'var(--green-50)' : r.status === 'signalee' ? 'var(--red-50)' : 'var(--amber-50)' }}>{STATUS_LABEL[r.status]}</span>
                <div className="hint" style={{ marginTop: 4 }}>{r.kind === 'annale' ? 'Annale' : 'Entraînement'}{r.format === 'qroc' ? ' · QROC' : ''}</div></td>
              <td>
                <div dangerouslySetInnerHTML={safeHtml(r.stem)} />
                {r.review_note && <div className="hint err" style={{ marginTop: 4 }}>⚠ {r.review_note}</div>}
                {open === r.id && <Editor q={r} onSaved={() => { setOpen(null); load(); }} />}
              </td>
              <td className="hint">{courses.find((c) => c.id === r.course_id)?.name ?? '–'}</td>
              <td style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button className="small-btn" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Fermer' : 'Modifier'}</button>
                {r.status !== 'validee' && <button className="small-btn primary" onClick={() => setStatus([r.id], 'validee')}>Valider</button>}
                {r.status !== 'archivee' && <button className="small-btn danger" onClick={() => setStatus([r.id], 'archivee')}>Archiver</button>}
              </td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={4} className="hint">Aucune question pour ces filtres.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function Editor({ q, onSaved }: { q: Q; onSaved: () => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [d, setD] = useState(q);
  const [err, setErr] = useState('');
  async function save() {
    const { error } = await supabase.from('questions').update({
      stem: d.stem, options: d.options, correct: d.correct, trap: d.trap || null,
      answer_text: d.answer_text || null, theme: d.theme, review_note: d.review_note || null,
    }).eq('id', q.id);
    if (error) setErr(error.message); else onSaved();
  }
  return (
    <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8, background: '#F7FAFD', padding: 12, borderRadius: 10 }}>
      <label className="hint">Énoncé<textarea className="field" style={{ padding: 10 }} rows={3} value={d.stem} onChange={(e) => setD({ ...d, stem: e.target.value })} /></label>
      {d.options.map((o, k) => (
        <div key={o.letter} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontFamily: 'var(--mono)' }}>
            <input type="checkbox" checked={d.correct.includes(o.letter)} onChange={(e) => setD({ ...d, correct: e.target.checked ? [...d.correct, o.letter].sort() : d.correct.filter((x) => x !== o.letter) })} />
            {o.letter}
          </label>
          <input className="field" style={{ minHeight: 40 }} value={o.text} aria-label={`Option ${o.letter}`}
            onChange={(e) => setD({ ...d, options: d.options.map((x, j) => (j === k ? { ...x, text: e.target.value } : x)) })} />
        </div>
      ))}
      <p className="hint" style={{ margin: 0 }}>Coche les bonnes réponses.</p>
      <label className="hint">Piège à éviter<textarea className="field" style={{ padding: 10 }} rows={2} value={d.trap ?? ''} onChange={(e) => setD({ ...d, trap: e.target.value })} /></label>
      <label className="hint">Réponse rédigée (QROC)<textarea className="field" style={{ padding: 10 }} rows={2} value={d.answer_text ?? ''} onChange={(e) => setD({ ...d, answer_text: e.target.value })} /></label>
      <label className="hint">Note interne<input className="field" style={{ minHeight: 40 }} value={d.review_note ?? ''} onChange={(e) => setD({ ...d, review_note: e.target.value })} /></label>
      {err && <p className="hint err">{err}</p>}
      <button className="small-btn primary" onClick={save}>Enregistrer</button>
    </div>
  );
}

function Reports() {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Report[]>([]);
  const load = useCallback(async () => {
    const { data } = await supabase.from('reports').select('id, question_id, message, status, created_at, questions(stem, source)')
      .eq('status', 'ouvert').order('created_at', { ascending: false });
    setRows((data ?? []) as unknown as Report[]);
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  async function close(r: Report, status: 'corrige' | 'rejete') {
    await supabase.from('reports').update({ status, handled_at: new Date().toISOString() }).eq('question_id', r.question_id).eq('status', 'ouvert');
    await supabase.from('questions').update({ status: 'validee' }).eq('id', r.question_id).eq('status', 'signalee');
    load();
  }

  return (
    <table>
      <thead><tr><th>Question</th><th>Signalement</th><th style={{ width: 170 }} /></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td><div dangerouslySetInnerHTML={safeHtml(r.questions?.stem)} /><div className="hint">{r.questions?.source}</div></td>
            <td>{r.message}<div className="hint">{new Date(r.created_at).toLocaleString('fr-FR')}</div></td>
            <td style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button className="small-btn primary" onClick={() => close(r, 'corrige')}>Corrigée, remettre en ligne</button>
              <button className="small-btn" onClick={() => close(r, 'rejete')}>Rejeter</button>
            </td>
          </tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={3} className="hint">Aucun signalement ouvert.</td></tr>}
      </tbody>
    </table>
  );
}

function Challenges() {
  const supabase = useMemo(() => createClient(), []);
  const [day, setDay] = useState(() => new Date(Date.now() + 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }));
  const [items, setItems] = useState<{ position: number; question_id: string; questions: { stem: string; kind: string; source: string | null } | null }[]>([]);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const { data } = await supabase.from('challenge_questions').select('position, question_id, questions(stem, kind, source)').eq('day', day).order('position');
    setItems((data ?? []) as unknown as typeof items);
  }, [supabase, day]);
  useEffect(() => { load(); }, [load]);

  async function generate() {
    const { error } = await supabase.rpc('admin_generate_challenge', { p_day: day });
    setMsg(error ? error.message : 'Défi tiré.'); load();
  }
  async function replace(position: number) {
    const used = items.map((x) => x.question_id);
    const kind = items.find((x) => x.position === position)?.questions?.kind ?? 'annale';
    const { data } = await supabase.from('questions').select('id').eq('status', 'validee').eq('format', 'qcm').eq('kind', kind)
      .not('id', 'in', `(${used.join(',')})`).limit(50);
    if (!data?.length) { setMsg('Plus de question disponible de ce type.'); return; }
    const pick = data[Math.floor(Math.random() * data.length)].id;
    const { error } = await supabase.from('challenge_questions').update({ question_id: pick }).eq('day', day).eq('position', position);
    setMsg(error ? error.message : `Question ${position} remplacée.`); load();
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
        <label className="hint" htmlFor="day">Jour</label>
        <input id="day" type="date" className="small-btn" style={{ color: 'var(--ink)' }} value={day} onChange={(e) => setDay(e.target.value)} />
        {items.length === 0 && <button className="small-btn primary" onClick={generate}>Tirer le défi de ce jour</button>}
      </div>
      {msg && <p className="hint">{msg}</p>}
      <table>
        <thead><tr><th style={{ width: 40 }}>#</th><th>Question</th><th style={{ width: 120 }}>Type</th><th style={{ width: 110 }} /></tr></thead>
        <tbody>
          {items.map((x) => (
            <tr key={x.position}>
              <td>{x.position}</td>
              <td><div dangerouslySetInnerHTML={safeHtml(x.questions?.stem)} /><div className="hint">{x.questions?.source}</div></td>
              <td className="hint">{x.questions?.kind === 'annale' ? 'Annale' : 'Entraînement'}</td>
              <td><button className="small-btn" onClick={() => replace(x.position)}>Remplacer</button></td>
            </tr>
          ))}
          {items.length === 0 && <tr><td colSpan={4} className="hint">Pas encore de défi pour ce jour. Il sera tiré automatiquement dans la nuit.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
