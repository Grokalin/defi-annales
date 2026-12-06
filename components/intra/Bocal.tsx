'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { FEATURES } from '@/lib/features-meta';
import { fmt } from './LogtimeCard';
import HGList from './bocal/HGList';
import ProjetsList from './bocal/ProjetsList';
import CountdownsAdmin from './bocal/CountdownsAdmin';
import CorrModeration from './bocal/CorrModeration';
import StockageAdmin from './bocal/StockageAdmin';

type Tab = 'vue' | 'hg' | 'projets' | 'rebours' | 'stockage' | 'fonctions' | 'etudiants' | 'signalements' | 'avis' | 'questions' | 'acces';
type Overview = { inscrits: number; actifs_24h: number; actifs_7j: number; nouveaux_7j: number; bocal: number; cours: number; signalements_ouverts: number; questions: Record<string, number> };
type Student = { id: string; pseudo: string; email: string; created_at: string; last_sign_in_at: string | null; is_admin: boolean };
type Report = { id: number; message: string; status: string; created_at: string; question_id: string; questions: { stem: string; source: string | null } | null };
type Q = { id: string; course_id: string | null; kind: string; status: string; stem: string; source: string | null; options: { letter: string; text: string }[]; correct: string[]; trap: string | null };

const TABS: { id: Tab; label: string }[] = [
  { id: 'vue', label: "Vue d'ensemble" },
  { id: 'hg', label: 'Univers' },
  { id: 'projets', label: 'Projets' },
  { id: 'rebours', label: 'Comptes à rebours' },
  { id: 'stockage', label: 'Stockage' },
  { id: 'fonctions', label: 'Fonctionnalités' },
  { id: 'etudiants', label: 'Étudiants' },
  { id: 'signalements', label: 'Signalements' },
  { id: 'avis', label: 'Avis correcteurs' },
  { id: 'questions', label: 'Questions' },
  { id: 'acces', label: 'Accès' },
];
const Q_STATUS: Record<string, string> = { brouillon: 'Brouillon', validee: 'Validée', signalee: 'Signalée', archivee: 'Archivée' };
const MIGRATION_HINT = 'Lance le script supabase/migrations/0005_bocal.sql dans Supabase › SQL Editor pour activer ce panneau.';
const missingFn = (e: string) => /PGRST20[25]|could not find the (function|table)|schema cache|does not exist/i.test(e);
export function ErrBox({ err, hint }: { err: string; hint?: string }) {
  return (
    <section className="n-card bc-panel">
      <p className="bc-warn">{missingFn(err) ? (hint ? MIGRATION_HINT.replace('0005_bocal.sql', hint) : MIGRATION_HINT) : 'Impossible de charger ces données pour le moment. Recharge la page.'}</p>
      <p className="bc-dim">Détail : {err}</p>
    </section>
  );
}

const plain = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
function ago(iso: string | null) {
  if (!iso) return 'jamais';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 2) return "à l'instant";
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return d < 30 ? `il y a ${d} j` : new Date(iso).toLocaleDateString('fr-FR');
}
const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

export default function Bocal({ initialTab }: { initialTab?: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === initialTab) ? (initialTab as Tab) : 'vue');
  const [ov, setOv] = useState<Overview | null>(null);
  const [ovErr, setOvErr] = useState('');

  const loadOverview = useCallback(async () => {
    const { data, error } = await supabase.rpc('bocal_overview');
    if (error) setOvErr(error.message); else { setOv(data as Overview); setOvErr(''); }
  }, [supabase]);
  useEffect(() => { loadOverview(); }, [loadOverview]);

  return (
    <div className="bc">
      <style>{CSS}</style>
      <header className="bc-head">
        <div>
          <span className="bc-badge">BOCAL</span>
          <h1>Pilotage de l&apos;intra</h1>
          <p>Comptes, contenus et signalements de la promo. Tu n&apos;interviens qu&apos;en dernier recours : les étudiants s&apos;évaluent entre eux.</p>
        </div>
        <nav className="bc-tabs" aria-label="Sections du bocal">
          {TABS.map((t) => (
            <button key={t.id} type="button" className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}>
              {t.label}
              {t.id === 'signalements' && !!ov?.signalements_ouverts && <span className="bc-count">{ov.signalements_ouverts}</span>}
            </button>
          ))}
        </nav>
      </header>
      {tab === 'vue' && <Vue ov={ov} err={ovErr} go={setTab} />}
      {tab === 'hg' && <HGList />}
      {tab === 'projets' && <ProjetsList />}
      {tab === 'rebours' && <CountdownsAdmin />}
      {tab === 'stockage' && <StockageAdmin />}
      {tab === 'fonctions' && <Fonctions />}
      {tab === 'etudiants' && <Etudiants onChange={loadOverview} />}
      {tab === 'signalements' && <Signalements onChange={loadOverview} />}
      {tab === 'avis' && <CorrModeration />}
      {tab === 'questions' && <Questions onChange={loadOverview} />}
      {tab === 'acces' && <Acces />}
    </div>
  );
}

/* ---------------- vue d'ensemble ---------------- */
function Vue({ ov, err, go }: { ov: Overview | null; err: string; go: (t: Tab) => void }) {
  if (err) return <ErrBox err={err} />;
  const v = (n: number | undefined) => (ov ? String(n ?? 0) : '…');
  const q = ov?.questions ?? {};
  const qTotal = Object.values(q).reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="bc-kpis">
        <section className="n-card bc-kpi"><span className="k">INSCRITS</span><b>{v(ov?.inscrits)}</b><span className="s">dont {v(ov?.bocal)} au bocal</span></section>
        <section className="n-card bc-kpi"><span className="k">ACTIFS · 24 H</span><b>{v(ov?.actifs_24h)}</b><span className="s">connectés depuis hier</span></section>
        <section className="n-card bc-kpi"><span className="k">ACTIFS · 7 J</span><b>{v(ov?.actifs_7j)}</b><span className="s">sur la semaine</span></section>
        <section className="n-card bc-kpi"><span className="k">NOUVEAUX · 7 J</span><b>{v(ov?.nouveaux_7j)}</b><span className="s">comptes créés</span></section>
        <button type="button" className={`n-card bc-kpi click ${ov?.signalements_ouverts ? 'alert' : ''}`} onClick={() => go('signalements')}><span className="k">SIGNALEMENTS</span><b>{v(ov?.signalements_ouverts)}</b><span className="s">ouverts · voir →</span></button>
        <button type="button" className="n-card bc-kpi click" onClick={() => go('questions')}><span className="k">À VALIDER</span><b>{v(q.brouillon)}</b><span className="s">questions en brouillon →</span></button>
      </div>
      <div className="bc-two">
        <section className="n-card bc-panel">
          <h2>Banque de questions</h2>
          <p className="bc-dim">{qTotal} questions · {v(ov?.cours)} cours</p>
          {Object.keys(Q_STATUS).map((s) => (
            <div key={s} className="bc-bar">
              <span>{Q_STATUS[s]}</span>
              <div className="t"><div className={`f ${s}`} style={{ width: `${qTotal ? ((q[s] ?? 0) / qTotal) * 100 : 0}%` }} /></div>
              <b>{q[s] ?? 0}</b>
            </div>
          ))}
        </section>
        <section className="n-card bc-panel">
          <h2>Économie des points</h2>
          <p className="bc-dim">Ces indicateurs s&apos;allumeront avec le cycle corriger → évaluer → feedback.</p>
          {[
            ['Masse de points en circulation', 'stock total des points d’évaluation'],
            ['Attente moyenne', 'délai avant qu’une correction trouve ses évaluateurs'],
            ['Étudiants bloqués', 'à 0 point et sans évaluation à faire'],
          ].map(([t, d]) => (
            <div key={t} className="bc-soon"><div><b>{t}</b><span>{d}</span></div><em>BIENTÔT</em></div>
          ))}
        </section>
      </div>
    </>
  );
}

/* ---------------- fonctionnalités ---------------- */
type FeatRow = { key: string; enabled: boolean; position?: number | null; updated_at: string; updated_by: string | null };
const DEFAULT_ORDER = FEATURES.map((f) => f.key as string);
function Fonctions() {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Record<string, FeatRow> | null>(null);
  const [order, setOrder] = useState<string[]>(DEFAULT_ORDER);
  const [who, setWho] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const [canOrder, setCanOrder] = useState(true);

  const load = useCallback(async () => {
    let res = await supabase.from('features').select('key, enabled, position, updated_at, updated_by');
    if (res.error) { setCanOrder(false); res = await supabase.from('features').select('key, enabled, updated_at, updated_by') as typeof res; }
    if (res.error) { setErr(res.error.message); return; }
    const data = (res.data ?? []) as FeatRow[];
    setRows(Object.fromEntries(data.map((r) => [r.key, r]))); setErr('');
    const pos = Object.fromEntries(data.map((r) => [r.key, r.position ?? 99]));
    setOrder([...DEFAULT_ORDER].sort((x, y) => (pos[x] ?? 99) - (pos[y] ?? 99) || DEFAULT_ORDER.indexOf(x) - DEFAULT_ORDER.indexOf(y)));
    const ids = [...new Set(data.map((r) => r.updated_by).filter(Boolean))] as string[];
    if (ids.length) {
      const { data: ps } = await supabase.from('profiles').select('id, pseudo').in('id', ids);
      setWho(Object.fromEntries((ps ?? []).map((p: { id: string; pseudo: string }) => [p.id, p.pseudo])));
    }
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  async function flip(key: string, on: boolean) {
    // Couper demande une confirmation ; rallumer est immédiat
    if (!on && confirm !== key) { setConfirm(key); return; }
    setConfirm(null); setBusy(key);
    const { error } = await supabase.rpc('bocal_set_feature', { p_key: key, p_enabled: on });
    setBusy(null);
    if (error) setErr(error.message); else load();
  }

  async function saveOrder(next: string[]) {
    setOrder(next);
    const { error } = await supabase.rpc('bocal_set_feature_order', { p_keys: next });
    if (error) { setErr(error.message); return; }
    setSaved('Ordre enregistré : l’accueil de la promo est à jour.');
    window.setTimeout(() => setSaved(''), 2500);
  }
  const move = (key: string, delta: number) => {
    const i = order.indexOf(key), j = i + delta;
    if (j < 0 || j >= order.length) return;
    const next = [...order]; [next[i], next[j]] = [next[j], next[i]];
    saveOrder(next);
  };
  const dragOver = (e: React.DragEvent, over: string) => {
    e.preventDefault();
    if (!drag || drag === over) return;
    const next = order.filter((k) => k !== drag);
    next.splice(next.indexOf(over) + (order.indexOf(drag) < order.indexOf(over) ? 1 : 0), 0, drag);
    setOrder(next);
  };

  if (err && !rows) return <ErrBox err={err} hint="0006_features.sql" />;
  const isOn = (k: string) => rows?.[k]?.enabled !== false;
  const active = order.filter(isOn).length;
  const meta = (k: string) => FEATURES.find((f) => f.key === k)!;

  return (
    <div className="bc-two bc-two-wide">
      <section className="n-card bc-panel">
        <div className="bc-row">
          <h2>Fonctionnalités <span className="bc-dim">· {rows ? `${active} / ${FEATURES.length} actives` : '…'}</span></h2>
        </div>
        <p className="bc-dim">Couper une fonctionnalité la retire pour toute la promo : sa carte disparaît, ses pages et ses actions sont bloquées, ses traitements automatiques s&apos;arrêtent. Rien n&apos;est supprimé. {canOrder ? 'Glisse les lignes (ou utilise les flèches) pour choisir l’ordre des cartes sur l’accueil.' : 'Lance la migration 0010_fil_ordre.sql pour pouvoir choisir l’ordre des cartes.'}</p>
        {err && <p className="bc-warn">{err}</p>}
        {saved && <p className="bc-ok" role="status">{saved}</p>}
        <ol className="bc-order">
          {order.map((k, i) => {
            const f = meta(k), r = rows?.[k], on = isOn(k);
            return (
              <li key={k} className={`bc-feat ${on ? 'on' : 'off'} ${drag === k ? 'drag' : ''}`}
                draggable={canOrder} onDragStart={() => setDrag(k)} onDragOver={(e) => dragOver(e, k)}
                onDragEnd={() => { if (drag) saveOrder(order); setDrag(null); }}>
                {canOrder && <span className="grip" aria-hidden="true">⋮⋮</span>}
                <span className="num">{i + 1}</span>
                <div className="txt">
                  <div className="t"><b>{f.label}</b><em className={on ? 'st on' : 'st'}>{on ? 'ACTIVE' : 'COUPÉE'}</em></div>
                  <span>{f.desc}</span>
                  {confirm === k
                    ? <span className="warn">Couper ? {f.off}</span>
                    : r?.updated_by && <span className="by">Modifiée par {who[r.updated_by] ?? 'le bocal'} · {ago(r.updated_at)}</span>}
                </div>
                <div className="ctl">
                  {canOrder && (
                    <span className="arrows">
                      <button type="button" className="bc-arrow" onClick={() => move(k, -1)} disabled={i === 0} aria-label={`Monter ${f.label}`}>↑</button>
                      <button type="button" className="bc-arrow" onClick={() => move(k, 1)} disabled={i === order.length - 1} aria-label={`Descendre ${f.label}`}>↓</button>
                    </span>
                  )}
                  {confirm === k && <button type="button" className="bc-mini" onClick={() => setConfirm(null)}>Annuler</button>}
                  <button type="button" role="switch" aria-checked={on} aria-label={`${f.label} : ${on ? 'active' : 'coupée'}`}
                    className={`bc-switch ${on ? 'on' : ''} ${confirm === k ? 'arm' : ''}`} disabled={busy === k || !rows}
                    onClick={() => flip(k, !on)}>
                    <span className="knob" />
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      </section>
      <section className="n-card bc-panel">
        <h2>Aperçu de l&apos;accueil</h2>
        <p className="bc-dim">Ce que voit la promo, dans cet ordre (les fonctionnalités coupées n&apos;apparaissent pas).</p>
        <div className="bc-mini-home">
          <div className="banner">Bandeau du profil</div>
          <div className="grid">
            {order.filter(isOn).map((k, i) => <div key={k} className="tile"><span>{i + 1}</span>{meta(k).label}</div>)}
            {!active && <div className="tile empty">Accueil vide</div>}
          </div>
        </div>
      </section>
    </div>
  );
}

/* ---------------- étudiants ---------------- */
function Etudiants({ onChange }: { onChange: () => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Student[] | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [week, setWeek] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('bocal_students');
    if (error) setErr(error.message); else setRows((data ?? []) as Student[]);
    const { data: lt } = await supabase.rpc('bocal_logtime_week');
    if (lt) setWeek(Object.fromEntries((lt as { user_id: string; seconds: number }[]).map((r) => [r.user_id, r.seconds])));
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  async function toggle(s: Student) {
    if (confirm !== s.id) { setConfirm(s.id); return; }
    setConfirm(null);
    const { error } = await supabase.rpc('bocal_set_admin', { p_user: s.id, p_admin: !s.is_admin });
    setMsg(error ? error.message : s.is_admin ? `${s.pseudo} ne fait plus partie du bocal.` : `${s.pseudo} rejoint le bocal.`);
    load(); onChange();
  }

  if (err) return <ErrBox err={err} />;
  const list = (rows ?? []).filter((s) => !q || `${s.pseudo} ${s.email}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="n-card bc-panel">
      <div className="bc-row">
        <h2>Étudiants <span className="bc-dim">· {rows ? rows.length : '…'}</span></h2>
        <input className="bc-input" style={{ width: 320, maxWidth: "100%" }} placeholder="Chercher un pseudo ou une adresse" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Chercher un étudiant" />
      </div>
      {msg && <p className="bc-ok" role="status">{msg}</p>}
      <div className="bc-table" role="table">
        <div className="bc-tr th" role="row"><span>Pseudo</span><span>Adresse</span><span>Inscrit le</span><span>Dernière connexion</span><span>Cette semaine</span><span>Rôle</span></div>
        {list.map((s) => (
          <div key={s.id} className="bc-tr" role="row">
            <span className="mono">{s.pseudo}</span>
            <span className="dim ellip" title={s.email}>{s.email}</span>
            <span className="dim">{day(s.created_at)}</span>
            <span className="dim">{ago(s.last_sign_in_at)}</span>
            <span className="mono">{week[s.id] ? fmt(week[s.id]) : '–'}</span>
            <span className="role">
              {s.is_admin && <em className="tag">BOCAL</em>}
              <button type="button" className={`bc-mini ${confirm === s.id ? 'warn' : ''}`} onClick={() => toggle(s)}>
                {confirm === s.id ? 'Confirmer ?' : s.is_admin ? 'Retirer' : 'Ajouter au bocal'}
              </button>
            </span>
          </div>
        ))}
        {rows && !list.length && <p className="bc-dim" style={{ padding: 12 }}>Aucun étudiant ne correspond.</p>}
      </div>
    </section>
  );
}

/* ---------------- signalements ---------------- */
function Signalements({ onChange }: { onChange: () => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Report[] | null>(null);
  const [status, setStatus] = useState('ouvert');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('reports').select('id, message, status, created_at, question_id, questions(stem, source)').eq('status', status).order('created_at', { ascending: false }).limit(100);
    if (error) setErr(error.message); else setRows((data ?? []) as unknown as Report[]);
  }, [supabase, status]);
  useEffect(() => { load(); }, [load]);

  async function handle(id: number, s: 'corrige' | 'rejete' | 'ouvert') {
    await supabase.from('reports').update({ status: s, handled_at: s === 'ouvert' ? null : new Date().toISOString() }).eq('id', id);
    load(); onChange();
  }

  return (
    <section className="n-card bc-panel">
      <div className="bc-row">
        <h2>Signalements</h2>
        <div className="bc-seg">{[['ouvert', 'Ouverts'], ['corrige', 'Corrigés'], ['rejete', 'Rejetés']].map(([k, l]) => <button key={k} type="button" className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>)}</div>
      </div>
      {err && <p className="bc-warn">{err}</p>}
      {rows && !rows.length && <p className="bc-dim">Aucun signalement {status === 'ouvert' ? 'ouvert. La promo est sage.' : 'dans cette liste.'}</p>}
      <div className="bc-list">
        {(rows ?? []).map((r) => (
          <article key={r.id} className="bc-item">
            <div className="meta"><span className="mono">{day(r.created_at)}</span>{r.questions?.source && <span>{r.questions.source}</span>}</div>
            <p className="stem">{r.questions ? plain(r.questions.stem) : 'Question supprimée'}</p>
            <p className="msg">« {r.message} »</p>
            <div className="acts">
              {status === 'ouvert' ? (
                <>
                  <button type="button" className="bc-mini good" onClick={() => handle(r.id, 'corrige')}>Corrigé</button>
                  <button type="button" className="bc-mini" onClick={() => handle(r.id, 'rejete')}>Rejeter</button>
                </>
              ) : <button type="button" className="bc-mini" onClick={() => handle(r.id, 'ouvert')}>Rouvrir</button>}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

/* ---------------- questions ---------------- */
function Questions({ onChange }: { onChange: () => void }) {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<Q[] | null>(null);
  const [courses, setCourses] = useState<{ id: string; name: string }[]>([]);
  const [f, setF] = useState({ status: 'brouillon', course: '', q: '' });
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => { supabase.from('courses').select('id, name').order('sort').then(({ data }) => setCourses(data ?? [])); }, [supabase]);
  const load = useCallback(async () => {
    let req = supabase.from('questions').select('id, course_id, kind, status, stem, source, options, correct, trap').eq('status', f.status).order('updated_at', { ascending: false }).limit(60);
    if (f.course) req = req.eq('course_id', f.course);
    if (f.q) req = req.ilike('stem', `%${f.q}%`);
    const { data, error } = await req;
    if (error) setErr(error.message); else { setRows((data ?? []) as Q[]); setErr(''); }
  }, [supabase, f]);
  useEffect(() => { load(); }, [load]);

  async function setStatus(id: string, status: string) {
    await supabase.from('questions').update({ status }).eq('id', id);
    load(); onChange();
  }
  const courseName = (id: string | null) => courses.find((c) => c.id === id)?.name ?? 'Sans cours';

  return (
    <section className="n-card bc-panel">
      <div className="bc-row">
        <h2>Questions</h2>
        <div className="bc-filters">
          <div className="bc-seg">{Object.entries(Q_STATUS).map(([k, l]) => <button key={k} type="button" className={f.status === k ? 'on' : ''} onClick={() => setF({ ...f, status: k })}>{l}</button>)}</div>
          <select className="bc-input" value={f.course} onChange={(e) => setF({ ...f, course: e.target.value })} aria-label="Filtrer par cours">
            <option value="">Tous les cours</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input className="bc-input" placeholder="Chercher dans l'énoncé" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Chercher une question" />
        </div>
      </div>
      {err && <p className="bc-warn">{err}</p>}
      {rows && !rows.length && <p className="bc-dim">Aucune question dans cette liste.</p>}
      <div className="bc-list">
        {(rows ?? []).map((q) => (
          <article key={q.id} className="bc-item">
            <button type="button" className="bc-qhead" onClick={() => setOpen(open === q.id ? null : q.id)} aria-expanded={open === q.id}>
              <div className="meta"><span>{courseName(q.course_id)}</span><span>{q.kind === 'annale' ? 'Annale' : 'Entraînement'}</span>{q.source && <span>{q.source}</span>}</div>
              <p className="stem">{plain(q.stem)}</p>
            </button>
            {open === q.id && (
              <div className="bc-detail">
                {q.options?.map((o) => (
                  <p key={o.letter} className={q.correct?.includes(o.letter) ? 'ok' : ''}><b>{o.letter.toUpperCase()}</b> {plain(o.text)}{q.correct?.includes(o.letter) && <em> · vrai</em>}</p>
                ))}
                {q.trap && <p className="trap"><b>Piège</b> {plain(q.trap)}</p>}
              </div>
            )}
            <div className="acts">
              {q.status !== 'validee' && <button type="button" className="bc-mini good" onClick={() => setStatus(q.id, 'validee')}>Valider</button>}
              {q.status !== 'brouillon' && <button type="button" className="bc-mini" onClick={() => setStatus(q.id, 'brouillon')}>Remettre en brouillon</button>}
              {q.status !== 'archivee' && <button type="button" className="bc-mini" onClick={() => setStatus(q.id, 'archivee')}>Archiver</button>}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

/* ---------------- accès ---------------- */
function Acces() {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<string[] | null>(null);
  const [mail, setMail] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const { data } = await supabase.from('allowed_emails').select('email').order('email');
    setRows((data ?? []).map((r: { email: string }) => r.email));
  }, [supabase]);
  useEffect(() => { load(); }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const m = mail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m)) { setMsg('Adresse invalide.'); return; }
    const { error } = await supabase.from('allowed_emails').insert({ email: m });
    setMsg(error ? (error.code === '23505' ? 'Cette adresse est déjà autorisée.' : error.message) : `${m} peut maintenant créer un compte.`);
    setMail(''); load();
  }
  async function remove(m: string) {
    await supabase.from('allowed_emails').delete().eq('email', m);
    setMsg(`${m} n'est plus autorisée (son compte existant n'est pas supprimé).`); load();
  }

  return (
    <section className="n-card bc-panel">
      <h2>Adresses autorisées</h2>
      <p className="bc-dim">Par défaut, seules les adresses @etu.u-paris.fr peuvent créer un compte. Ajoute ici les exceptions (enseignant, testeur, adresse personnelle).</p>
      <form className="bc-row" onSubmit={add} style={{ justifyContent: 'flex-start' }}>
        <input className="bc-input" style={{ flex: '1 1 280px' }} placeholder="adresse@exemple.fr" value={mail} onChange={(e) => setMail(e.target.value)} aria-label="Adresse à autoriser" />
        <button type="submit" className="bc-btn">Autoriser</button>
      </form>
      {msg && <p className="bc-ok" role="status">{msg}</p>}
      <div className="bc-list">
        {(rows ?? []).map((m) => (
          <div key={m} className="bc-tr simple"><span className="mono">{m}</span><button type="button" className="bc-mini" onClick={() => remove(m)}>Retirer</button></div>
        ))}
        {rows && !rows.length && <p className="bc-dim">Aucune exception pour l&apos;instant.</p>}
      </div>
    </section>
  );
}

export const CSS = `
.bc{display:flex;flex-direction:column;gap:20px;color:#FFFFFF;font-family:Inter,system-ui,sans-serif}
.bc-head{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;flex-wrap:wrap}
.bc-head h1{margin:6px 0 4px;font-size:26px;font-weight:700;letter-spacing:-.02em}
.bc-head p{margin:0;max-width:620px;font-size:14px;line-height:1.5;color:#9DBDDC}
.bc-badge{display:inline-block;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.16em;padding:4px 9px;border-radius:4px;background:#EF9F27;color:#0B2540}
.bc-tabs{display:flex;gap:6px;flex-wrap:wrap}
.bc-tabs button,.bc-seg button{min-height:36px;padding:0 14px;border-radius:999px;border:1px solid #24486E;background:transparent;color:#CFE3F7;font:600 13px Inter,sans-serif;cursor:pointer;display:flex;align-items:center;gap:8px;transition:background .2s,color .2s,border-color .2s}
.bc-tabs button:hover,.bc-seg button:hover{border-color:#85B7EB}
.bc-tabs button.on,.bc-seg button.on{background:#FFFFFF;color:#0B2540;border-color:#FFFFFF}
.bc-count{min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:#EF9F27;color:#0B2540;font:700 11px 'JetBrains Mono',monospace;display:inline-flex;align-items:center;justify-content:center}
.bc-seg{display:flex;gap:6px;flex-wrap:wrap}
.bc-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px}
.bc-kpi{gap:4px!important;padding:18px!important;text-align:left;color:#FFFFFF;font-family:inherit}
.bc-kpi .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#85B7EB}
.bc-kpi b{font:700 34px 'JetBrains Mono',monospace;line-height:1.1}
.bc-kpi .s{font-size:12px;color:#9DBDDC}
.bc-kpi.click{cursor:pointer;border:none;transition:transform .2s}
.bc-kpi.click:hover{transform:translateY(-2px)}
.bc-kpi.alert .k,.bc-kpi.alert b{color:#EF9F27}
.bc-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:14px}
.bc-panel h2{margin:0;font-size:17px;font-weight:700}
.bc-dim{margin:0;font-size:13px;line-height:1.5;color:#9DBDDC}
.bc-warn{margin:0;font-size:14px;line-height:1.5;color:#EF9F27}
.bc-ok{margin:0;font-size:13px;color:#7FD3A8}
.bc-bar{display:grid;grid-template-columns:90px 1fr 40px;align-items:center;gap:12px;font-size:13px;color:#CFE3F7}
.bc-bar b{text-align:right;font-family:'JetBrains Mono',monospace}
.bc-bar .t{height:8px;border-radius:4px;background:#06182B}
.bc-bar .f{height:8px;border-radius:4px;background:#378ADD;transition:width .6s}
.bc-bar .f.validee{background:#85B7EB}.bc-bar .f.signalee{background:#EF9F27}.bc-bar .f.archivee{background:#24486E}
.bc-soon{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 14px;border-radius:8px;background:#10304F}
.bc-soon b{display:block;font-size:14px}.bc-soon span{font-size:12px;color:#9DBDDC}
.bc-soon em{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;font-style:normal;color:#6F8FB0}
.bc-row{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.bc-filters{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.bc-input{min-height:38px;padding:0 12px;border-radius:6px;border:1px solid #24486E;background:rgba(6,24,43,.8);color:#FFFFFF;font:14px Inter,sans-serif;outline:none}
.bc-input:focus{border-color:#378ADD;box-shadow:0 0 0 3px rgba(55,138,221,.2)}
.bc-input option{background:#0B2540}
.bc-btn{min-height:38px;padding:0 16px;border-radius:6px;border:none;background:#FFFFFF;color:#0B2540;font:700 14px Inter,sans-serif;cursor:pointer}
.bc-btn:hover{background:#CFE3F7}
.bc-mini{min-height:32px;padding:0 12px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;font:600 12px Inter,sans-serif;cursor:pointer;white-space:nowrap}
.bc-mini:hover{border-color:#85B7EB;color:#FFFFFF}
.bc-mini.good{border-color:#378ADD;background:#378ADD;color:#FFFFFF}
.bc-mini.good:hover{background:#185FA5}
.bc-mini.warn{border-color:#EF9F27;color:#EF9F27}
.bc-table{display:flex;flex-direction:column;overflow-x:auto}
.bc-tr{display:grid;grid-template-columns:minmax(90px,1fr) minmax(180px,2fr) minmax(100px,1fr) minmax(120px,1fr) minmax(90px,.8fr) minmax(170px,1.2fr);gap:12px;align-items:center;padding:10px 4px;border-bottom:1px solid #17375A;font-size:13px;min-width:880px}
.bc-tr.th{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;text-transform:uppercase;color:#6F8FB0}
.bc-tr.simple{grid-template-columns:1fr auto;min-width:0}
.bc-tr .mono,.bc-item .mono{font-family:'JetBrains Mono',monospace}
.bc-tr .dim{color:#9DBDDC}
.bc-tr .ellip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bc-tr .role{display:flex;align-items:center;gap:8px;justify-content:flex-end}
.bc-tr .tag{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;font-style:normal;padding:3px 7px;border-radius:4px;background:#EF9F27;color:#0B2540}
.bc-list{display:flex;flex-direction:column;gap:10px}
.bc-item{display:flex;flex-direction:column;gap:8px;padding:14px;border-radius:8px;background:#10304F}
.bc-item .meta{display:flex;gap:12px;flex-wrap:wrap;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.08em;text-transform:uppercase;color:#85B7EB}
.bc-item .stem{margin:0;font-size:14px;line-height:1.5;color:#FFFFFF}
.bc-item .msg{margin:0;font-size:13px;line-height:1.5;color:#EF9F27}
.bc-item .acts{display:flex;gap:8px;flex-wrap:wrap}
.bc-qhead{all:unset;display:flex;flex-direction:column;gap:6px;cursor:pointer}
.bc-qhead:focus-visible{outline:2px solid #85B7EB;outline-offset:4px;border-radius:4px}
.bc-detail{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:6px;background:#0B2540}
.bc-detail p{margin:0;font-size:13px;line-height:1.5;color:#CFE3F7}
.bc-detail p.ok{color:#7FD3A8}.bc-detail p b{font-family:'JetBrains Mono',monospace;margin-right:6px}
.bc-detail em{font-style:normal;font-weight:700}
.bc-detail .trap{color:#EF9F27}
.bc-two-wide{grid-template-columns:minmax(0,1.7fr) minmax(260px,1fr)}
@media (max-width:1100px){.bc-two-wide{grid-template-columns:1fr}}
.bc-order{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.bc-feat .grip{color:#4F6F90;font-size:14px;letter-spacing:-3px;cursor:grab;user-select:none;flex:none}
.bc-feat .num{flex:none;width:24px;height:24px;border-radius:12px;background:#06182B;color:#85B7EB;font:700 11px 'JetBrains Mono',monospace;display:flex;align-items:center;justify-content:center}
.bc-feat.drag{opacity:.55;box-shadow:0 0 0 2px #85B7EB}
.bc-feat .txt{flex:1}
.bc-feat .arrows{display:flex;flex-direction:column;gap:2px}
.bc-arrow{width:26px;height:20px;border-radius:4px;border:1px solid #24486E;background:transparent;color:#CFE3F7;font-size:11px;line-height:1;cursor:pointer;padding:0}
.bc-arrow:hover:not(:disabled){border-color:#85B7EB;color:#FFFFFF}
.bc-arrow:disabled{opacity:.3;cursor:default}
.bc-mini-home{display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:8px;background:#06182B}
.bc-mini-home .banner{padding:14px;border-radius:6px;background:#10304F;font-size:11px;color:#6F8FB0;text-align:center}
.bc-mini-home .grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.bc-mini-home .tile{min-height:64px;padding:10px;border-radius:6px;background:#17375A;font-size:12px;font-weight:600;color:#CFE3F7;display:flex;flex-direction:column;gap:4px;transition:background .3s}
.bc-mini-home .tile span{font:700 10px 'JetBrains Mono',monospace;color:#85B7EB}
.bc-mini-home .tile.empty{grid-column:1 / -1;color:#6F8FB0;align-items:center;justify-content:center}
.bc-feat{display:flex;justify-content:space-between;align-items:center;gap:14px;padding:16px;border-radius:8px;background:#10304F;transition:background .3s,opacity .3s}
.bc-feat.off{background:#0A1E33}
.bc-feat.off .txt b{color:#9DBDDC}
.bc-feat .txt{display:flex;flex-direction:column;gap:4px;min-width:0}
.bc-feat .t{display:flex;align-items:center;gap:10px}
.bc-feat .t b{font-size:15px}
.bc-feat .txt span{font-size:13px;line-height:1.45;color:#9DBDDC}
.bc-feat .txt .by{font-size:11px;color:#6F8FB0}
.bc-feat .txt .warn{color:#EF9F27}
.bc-feat .st{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;font-style:normal;padding:3px 7px;border-radius:4px;background:#24486E;color:#9DBDDC}
.bc-feat .st.on{background:rgba(63,207,142,.15);color:#7FD3A8}
.bc-feat .ctl{display:flex;align-items:center;gap:8px;flex:none}
.bc-switch{position:relative;width:52px;height:30px;border-radius:15px;border:none;background:#24486E;cursor:pointer;padding:0;transition:background .25s}
.bc-switch .knob{position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:12px;background:#CFE3F7;transition:transform .25s cubic-bezier(.3,1.4,.5,1),background .25s}
.bc-switch.on{background:#378ADD}
.bc-switch.on .knob{transform:translateX(22px);background:#FFFFFF}
.bc-switch.arm{background:#EF9F27}
.bc-switch:focus-visible{outline:2px solid #85B7EB;outline-offset:3px}
.bc-switch:disabled{opacity:.6;cursor:wait}
`;
