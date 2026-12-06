'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { type ItemType } from '@/lib/hg-layout';
import { BLOCKS, DEFAULT_BLOCKS, STAR_LABEL, type Block, type BlockKey, type Mastery, type Star } from '@/lib/cours';
import { DOC_CATS, docCat, fileSize, type DocCategory } from '@/lib/ue';
import { STAR_CSS } from './stars';
import PdfThumb from './PdfThumb';
import { fileUrl } from '@/lib/upload';
import { CorrQueue, CorrStep } from '../correction/CorrPanel';
import { CG_CSS, Duo, Obj, Step, STEP_TITLE, STEP_XP, Team, Trophies, Veille, type Camp, type StepKey } from './Campagne';

type Rank = { rank: number; pseudo: string; points: number; pct: number; me?: boolean; gap?: number | null };
type Ranking = { top: Rank[]; me: Rank | null; count: number };
type Page = {
  item: { id: string; title: string; type: ItemType; teacher: string | null; description: string | null; subject: string; color: string; ue_id: string; ue_code: string; ue_title: string };
  settings: { blocks: Block[]; session_size: number; xp_annale: number; xp_qcm: number; bright: number; master: number; fade_days: number; welcome: string | null };
  resources: { id: string; kind: 'pdf' | 'video' | 'link' | 'audio' | 'file'; title: string; url: string | null; storage_path: string | null; size: number | null; category?: DocCategory }[];
  annales: { id: string; year: string; label: string; total: number; seen: number; best: number | null }[];
  errors: number; due: number; counts: { annale: number; qcm: number };
  themes: { theme: string; total: number; mastered: number; acquired?: number; learning?: number; slide_min?: number | null; slide_max?: number | null }[];
  train?: { due: number; unseen: number; learning: number; acquired: number; missed: number; next_due: string | null };
  cm?: { id: string; title: string; storage_path: string } | null;
  tombe: { theme: string; n: number }[];
  mastery: Mastery; xp_here: number; seconds_here: number; live: number; opened: number; ranking: Ranking;
  enrolled?: boolean; enrolled_count?: number;
};
const SIDE: BlockKey[] = ['revoir', 'tombe', 'classement'];
type IoOverview = { images: number; total: number; due: number; unseen: number; learning: number; acquired: number; next_due: string | null };
type FcOverview = { total: number; due: number; unseen: number; learning: number; acquired: number; next_due: string | null };

/** Page d'un cours côté étudiant : l'astre, les annales, l'entraînement, les ressources, la révision et le classement. */
export default function CoursPage({ itemId }: { itemId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [p, setP] = useState<Page | null>(null);
  const [err, setErr] = useState('');
  const [scope, setScope] = useState<'semaine' | 'tout'>('semaine');
  const [ranking, setRanking] = useState<Ranking | null>(null);
  const [reader, setReader] = useState<{ title: string; url: string; kind: 'pdf' | 'video' } | null>(null);
  const [listening, setListening] = useState<{ id: string; url: string } | null>(null);
  const [joining, setJoining] = useState(false);
  const [steps, setSteps] = useState<Steps | null>(null);
  const [io, setIo] = useState<IoOverview | null>(null);
  const [fc, setFc] = useState<FcOverview | null>(null);
  const [camp, setCamp] = useState<Camp | null>(null);
  const [campOff, setCampOff] = useState(false);
  const [veille, setVeille] = useState(false);
  const [partyBusy, setPartyBusy] = useState(false);
  const [partyNote, setPartyNote] = useState('');
  const [gained, setGained] = useState<Camp['new_xp']>([]);
  const [lock, setLock] = useState<{ item: { title: string } | null; locked: { parent_id?: string; parent_title?: string | null; fog?: boolean; center?: boolean; ring_name?: string; front_name?: string } } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('cours_page', { p_item: itemId });
    if (error) { setErr(error.message); return; }
    if ((data as { locked?: unknown })?.locked) { setLock(data as NonNullable<typeof lock>); return; }
    setP(data as Page); setRanking((data as Page).ranking); setErr('');
  }, [supabase, itemId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { supabase.rpc('io_overview', { p_item: itemId }).then(({ data, error }) => { if (!error) setIo(data as IoOverview | null); }); }, [supabase, itemId]);
  useEffect(() => { supabase.rpc('fc_overview', { p_item: itemId }).then(({ data, error }) => { if (!error) setFc(data as FcOverview | null); }); }, [supabase, itemId]);
  const loadSteps = useCallback(async () => {
    const { data, error } = await supabase.rpc('project_steps', { p_item: itemId });
    if (!error) setSteps(data as Steps);
  }, [supabase, itemId]);
  useEffect(() => { if (p?.enrolled) loadSteps(); }, [p?.enrolled, loadSteps]);
  // la campagne : étapes, session du jour, à plusieurs (se met à jour toutes les 30 s pour voir qui est là)
  const loadCamp = useCallback(async () => {
    const { data, error } = await supabase.rpc('proj_campaign', { p_item: itemId });
    if (error) { setCampOff(true); return; }
    const c = data as Camp;
    if (c.new_xp?.length) setGained(c.new_xp);
    setCamp(c); setCampOff(false);
  }, [supabase, itemId]);
  useEffect(() => {
    if (!p || p.enrolled === false) return;
    loadCamp();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') loadCamp(); }, 30000);
    return () => window.clearInterval(t);
  }, [p, loadCamp]);
  useEffect(() => { try { setVeille(localStorage.getItem(`veille:${itemId}`) === '1'); } catch { /* stockage indisponible */ } }, [itemId]);
  const setVeilleSaved = (v: boolean) => { setVeille(v); try { localStorage.setItem(`veille:${itemId}`, v ? '1' : '0'); } catch { /* stockage indisponible */ } };
  const createParty = async (kinds: string[] | null, invite: string[]) => {
    setPartyBusy(true);
    const { data, error } = await supabase.rpc('party_create', { p_item: itemId, p_mode: null, p_invite: invite.length ? invite : null, p_kinds: kinds });
    setPartyBusy(false);
    if (error) { setPartyNote(error.message); return; }
    window.location.href = `/partie/${data}`;
  };
  const setDnd = async (on: boolean) => {
    const { error } = await supabase.rpc('me_dnd', { p_on: on });
    if (!error) setCamp((c) => (c && c.me ? { ...c, me: { ...c.me, dnd: on } } : c));
  };
  useEffect(() => {
    if (!p) return;
    supabase.rpc('cours_ranking', { p_item: itemId, p_scope: scope }).then(({ data, error }) => { if (!error) setRanking(data as Ranking); });
  }, [scope, supabase, itemId, p]);

  const openRes = async (r: Page['resources'][number]) => {
    // étape 1 du parcours : on retient que la ressource a été ouverte
    supabase.rpc('project_view_resource', { p_resource: r.id }).then(({ error }) => { if (!error) { loadSteps(); loadCamp(); } });
    if (r.url) { window.open(r.url, '_blank', 'noopener'); return; }
    if (!r.storage_path) return;
    const { url, error } = await fileUrl(supabase, r.storage_path);
    if (!url) { setErr(error ?? 'Fichier introuvable'); return; }
    if (r.kind === 'pdf' || r.kind === 'video') setReader({ title: r.title, url, kind: r.kind });
    else if (r.kind === 'audio') setListening({ id: r.id, url });
    else window.open(url, '_blank', 'noopener');
  };

  const signed = useCallback(async (path: string) => {
    return (await fileUrl(supabase, path)).url;
  }, [supabase]);
  const download = async (r: Page['resources'][number]) => {
    if (!r.storage_path) return;
    supabase.rpc('project_view_resource', { p_resource: r.id }).then(({ error }) => { if (!error) { loadSteps(); loadCamp(); } });
    const ext = r.storage_path.match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? '';
    const { url, error } = await fileUrl(supabase, r.storage_path, { download: `${r.title}${ext}`, ttl: 600 });
    if (!url) { setErr(error ?? 'Fichier introuvable'); return; }
    window.location.href = url;
  };

  const openCm = async (page: number) => {
    if (!p?.cm) return;
    supabase.rpc('project_view_resource', { p_resource: p.cm.id }).then(({ error }) => { if (!error) { loadSteps(); loadCamp(); } });
    const { url, error } = await fileUrl(supabase, p.cm.storage_path);
    if (!url) { setErr(error ?? 'Fichier introuvable'); return; }
    setReader({ title: p.cm.title, url: `${url}#page=${page}`, kind: 'pdf' });
  };

  const enroll = async () => {
    setJoining(true);
    const { error } = await supabase.rpc('project_enroll', { p_item: itemId });
    setJoining(false);
    if (error) { setErr(error.message); return; }
    await load();
  };

  if (err) {
    const migr = /PGRST|schema cache|does not exist|could not find/i.test(err);
    return (
      <section className="n-card" style={{ padding: 24, gap: 10 }}>
        <style>{CSS}</style>
        <p className="cp-warn">{migr ? 'Les projets arrivent : le bocal doit encore lancer les migrations 0013_cours.sql et 0014_projets.sql.' : /indisponible/i.test(err) ? "Ce projet n'est pas encore publié." : 'Impossible de charger ce projet. Recharge la page.'}</p>
        <a className="cp-btn" href="/holygraph">← Retour au holy graph</a>
      </section>
    );
  }
  if (lock?.locked.fog) {
    return (
      <section className="n-card" style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 640 }}>
        <span style={{ font: "700 10px 'JetBrains Mono', monospace", letterSpacing: '.14em', color: '#9DBDDC' }}>DANS LA BRUME · {(lock.locked.ring_name ?? '').toUpperCase()}</span>
        <h1 style={{ margin: 0, fontSize: 26 }}>{lock.item?.title ?? 'Ce projet'}</h1>
        <p style={{ margin: 0, color: '#CFE3F7', lineHeight: 1.5 }}>Ce projet appartient à l&apos;anneau « {lock.locked.ring_name} », encore dans la brume. Franchis d&apos;abord l&apos;anneau « {lock.locked.front_name} » : tous ses projets en Nova, puis son boss (ou le défi direct).</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <a className="cp-btn" href="/holygraph">← Retour à l’univers</a>
        </div>
      </section>
    );
  }
  if (lock) {
    return (
      <section className="n-card" style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 640 }}>
        <span style={{ font: "700 10px 'JetBrains Mono', monospace", letterSpacing: '.14em', color: '#9DBDDC' }}>PROJET VERROUILLÉ</span>
        <h1 style={{ margin: 0, fontSize: 26 }}>{lock.item?.title ?? 'Ce projet'}</h1>
        <p style={{ margin: 0, color: '#CFE3F7', lineHeight: 1.5 }}>{lock.locked.center ? 'Tout commence par le projet de départ' : 'Ce projet fait suite à'} « {lock.locked.parent_title ?? 'un autre projet'} ». Il s&apos;ouvrira quand tu auras validé ce projet, c&apos;est-à-dire allumé son astre en Nova.</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <a className="cp-btn" href={`/cours/${lock.locked.parent_id}`}>Aller à « {lock.locked.parent_title ?? 'projet précédent'} » →</a>
          <a className="cp-btn" href="/holygraph">← Retour au holy graph</a>
        </div>
      </section>
    );
  }
  if (!p) return <section className="n-card" style={{ padding: 24 }}><p style={{ margin: 0, color: '#9DBDDC' }}>Ouverture du projet…</p></section>;

  const m = p.mastery;
  const saved = p.settings.blocks ?? [];
  const blocks = [...saved, ...DEFAULT_BLOCKS.filter((d) => !saved.some((b) => b.key === d.key))].filter((b) => b.on && BLOCKS[b.key]);
  // les trois étapes du parcours, toujours dans l'ordre : documentation, QCM, annales
  const main = (['ressources', 'qcm', 'annales'] as BlockKey[]).filter((k) => blocks.some((b) => b.key === k)).map((key) => ({ key, on: true }));
  // « À revoir » et le classement sont mis de côté pour l'instant
  const side = blocks.filter((b) => SIDE.includes(b.key) && b.key !== 'revoir' && b.key !== 'classement');
  const docsOn = main.some((b) => b.key === 'ressources');
  const mainCol = main.filter((b) => b.key !== 'ressources');
  const hasAnn = p.counts.annale > 0, hasQcm = p.counts.qcm > 0;
  const go = (q: string) => `/cours/${itemId}/session?${q}`;
  const enrolled = p.enrolled !== false;
  const onStep = (k: BlockKey) => main.some((b) => b.key === k);
  const stepList: StepDef[] = steps ? [
    { key: 'ressources' as BlockKey, n: 1, title: 'Explorer la documentation', unit: 'ressource', verb: 'ouverte', total: steps.docs.total, done: steps.docs.done },
    { key: 'qcm' as BlockKey, n: 2, title: 'S’entraîner aux QCM', unit: 'QCM', verb: 'fait', total: steps.qcm.total, done: steps.qcm.done },
    { key: 'annales' as BlockKey, n: 3, title: 'Affronter les annales', unit: 'question', verb: 'jouée', total: steps.annales.total, done: steps.annales.done },
  ].filter((x) => onStep(x.key)).map((x, i) => ({ ...x, n: i + 1 })) : [];
  const current = stepList.find((x) => x.total > 0 && x.done < x.total) ?? null;
  const firstUnread = p.resources.find((r) => !steps?.docs.viewed.includes(r.id)) ?? p.resources[0];
  const primary: { href?: string; onClick?: () => void; label: string } | null = p.due > 0 ? { href: go('mode=revoir'), label: `Reprendre · ${p.due} à revoir` }
    : current?.key === 'ressources' && firstUnread ? { onClick: () => openRes(firstUnread), label: 'Ouvrir l’Holodex' }
    : current?.key === 'qcm' ? { href: go(p.train && p.train.due + p.train.unseen > 0 ? 'mode=jour' : 'mode=qcm'), label: 'S’entraîner aux QCM' }
    : current?.key === 'annales' ? { href: go('mode=express'), label: 'Attaquer les annales' }
    : hasAnn ? { href: go('mode=express'), label: 'Session express' }
    : hasQcm ? { href: go('mode=qcm'), label: 'Lancer des QCM' } : null;
  // en-tête des trois cartes du parcours : 01 Documentation, 02 Entraînement, 03 Annales
  const stepHead = (k: BlockKey, title: string) => {
    const x = stepList.find((y) => y.key === k);
    const st = !x || x.total === 0 ? '' : x.done >= x.total ? 'done' : current?.key === k ? 'cur' : '';
    return (
      <div className={`cp-sh ${st}`}>
        <h2>{title}</h2>
        {x && x.total > 0 && <span className="cnt">{st === 'done' ? '✓ ' : ''}{x.done} / {x.total}</span>}
      </div>
    );
  };
  const stepClass = (k: BlockKey) => (current?.key === k ? 'cp-cur' : '');

  // contenu des annales (aussi dans l'étape « Annales » de la campagne)
  const annInner = () => (
    <>
        {!hasAnn ? <p className="cp-dim">Les annales de ce projet arrivent bientôt.</p> : (
        <>
          <div className="cp-modes">
            <a href={go('mode=express')} className="cp-mode pri"><b>Session express</b><span>{p.settings.session_size} questions tirées des annales</span></a>
            <a href={p.annales[0] ? go(`mode=annale&annale=${p.annales[0].id}`) : '#'} className="cp-mode"><b>Annale complète</b><span>Toute une année, dans l&apos;ordre du sujet</span></a>
            <a href={p.errors ? go('mode=erreurs') : undefined} aria-disabled={!p.errors} className={`cp-mode ${p.errors ? '' : 'off'}`}><b>Mes erreurs{p.errors ? ` · ${p.errors}` : ''}</b><span>{p.errors ? 'Les annales que tu as ratées' : 'Aucune pour l’instant'}</span></a>
          </div>
          <ul className="cp-al">
            {p.annales.filter((a) => a.total > 0).map((a) => {
              const pct = a.total ? Math.round((a.seen / a.total) * 100) : 0;
              const done = a.seen >= a.total;
              return (
                <li key={a.id} className={done ? 'done' : ''}>
                  <span className="yr"><b>{a.year}</b><span>{a.label} · {a.total} questions</span></span>
                  <span className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Avancement ${a.year}`}><span style={{ width: `${pct}%` }} /></span>
                  <span className="cnt">{a.seen}/{a.total}</span>
                  <span className={`best ${a.best != null && done ? 'gold' : ''}`}>{a.best != null ? `${done ? '★ ' : ''}${a.best} %` : <i>Jamais jouée</i>}</span>
                  <a href={go(`mode=annale&annale=${a.id}`)} className={`cp-btn sm ${a.seen && !done ? 'pri' : ''}`}>{done ? 'Rejouer' : a.seen ? 'Continuer' : 'Jouer'}</a>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>
  );
  // contenu de l'entraînement aux QCM (aussi dans l'étape « S'entraîner »)
  const qcmInner = (empty: boolean) => {
    const t = p.train;
    const fresh = t ? Math.min(10, t.unseen) : 0;
    const today = t ? t.due + fresh : 0;
    const tot = t ? t.unseen + t.learning + t.acquired : p.counts.qcm;
    const nextDue = t?.next_due ? new Date(`${t.next_due}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : null;
    return (
      <>
          {!hasQcm ? (!empty ? null : <p className="cp-dim">Pas encore de QCM d&apos;entraînement pour ce projet.</p>) : !t ? (
            <a href={go('mode=qcm')} className="cp-btn">Lancer {Math.min(p.settings.session_size, p.counts.qcm)} QCM</a>
          ) : (
            <>
              {today > 0 ? (
                <a href={go('mode=jour')} className="cp-today">
                  <span className="tl"><span className="k">RÉVISION DU JOUR</span>
                    <b>{[t.due && `${t.due} QCM à revoir`, fresh && `${fresh} nouveau${fresh > 1 ? 'x' : ''}`].filter(Boolean).join(' · ')}</b>
                    <span className="cp-dim small">environ {Math.max(1, Math.round(today * 0.6))} min</span></span>
                  <span className="go">▶ Commencer</span>
                </a>
              ) : (
                <div className="cp-today done"><span className="tl"><span className="k">RÉVISION DU JOUR</span><b>Rien à revoir aujourd&apos;hui ✓</b>
                  <span className="cp-dim small">{nextDue ? `Prochaine révision ${nextDue}.` : 'Tous les QCM sont acquis.'}</span></span></div>
              )}
              <div className="cp-modes">
                <a href={t.unseen ? go('mode=nouveaux') : undefined} aria-disabled={!t.unseen} className={`cp-mode ${t.unseen ? '' : 'off'}`}><b>Nouveaux QCM</b><span>{t.unseen ? `${t.unseen} jamais vu${t.unseen > 1 ? 's' : ''}` : 'Tu les as tous vus'}</span></a>
                <a href={t.missed ? go('mode=rates') : undefined} aria-disabled={!t.missed} className={`cp-mode ${t.missed ? '' : 'off'}`}><b>Mes erreurs</b><span>{t.missed ? `${t.missed} raté${t.missed > 1 ? 's' : ''} récemment` : 'Aucune pour l’instant'}</span></a>
                <a href={go('mode=partiel')} className="cp-mode"><b>Veille de partiel</b><span>Tout revoir, sans toucher au planning</span></a>
              </div>
              <div className="cp-states" aria-label={`${t.acquired} acquis, ${t.learning} en cours, ${t.unseen} nouveaux`}>
                <span className="sbar">{t.acquired > 0 && <i className="a" style={{ flex: t.acquired }} />}{t.learning > 0 && <i className="c" style={{ flex: t.learning }} />}{t.unseen > 0 && <i className="n" style={{ flex: t.unseen }} />}</span>
                <span className="lg"><span><i className="a" />{t.acquired} acquis</span><span><i className="c" />{t.learning} en cours</span><span><i className="n" />{t.unseen} nouveau{t.unseen > 1 ? 'x' : ''}</span><span className="tot">{tot} QCM</span></span>
              </div>
              {p.themes.length > 1 || (p.themes[0] && p.themes[0].theme !== 'Général') ? (
                <ul className="cp-tl">
                  {p.themes.map((th) => {
                    const acq = th.acquired ?? 0, lrn = th.learning ?? 0, nw = Math.max(0, th.total - acq - lrn);
                    const slides = th.slide_min ? (th.slide_max && th.slide_max !== th.slide_min ? `diapos ${th.slide_min}–${th.slide_max}` : `diapo ${th.slide_min}`) : null;
                    return (
                      <li key={th.theme}>
                        <a href={go(`mode=qcm&theme=${encodeURIComponent(th.theme)}`)} className="play" aria-label={`Réviser ${th.theme}`}><svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z" fill="currentColor" /></svg></a>
                        <span className="tn"><b>{th.theme}</b><span>{th.total} QCM</span></span>
                        <span className="sbar" aria-hidden="true">{acq > 0 && <i className="a" style={{ flex: acq }} />}{lrn > 0 && <i className="c" style={{ flex: lrn }} />}{nw > 0 && <i className="n" style={{ flex: nw }} />}</span>
                        {slides && p.cm ? <button type="button" className="hx" onClick={() => openCm(th.slide_min ?? 1)}><em>CM</em>{slides}</button> : <span />}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </>
          )}
      </>
    );
  };

  const blockView = (k: BlockKey) => {
    if (k === 'annales') return (
      <section key={k} id="etape-annales" className={`n-card cp-card cp-ann ${stepClass(k)}`}>
        <div className="cp-ch">{stepHead(k, 'Annales')}{hasAnn && <span className="cp-xp2">{p.settings.xp_annale} XP</span>}</div>
        {annInner()}
      </section>
    );
    if (k === 'qcm') {
      const ioOn = !!io && io.total > 0;
      const fcOn = !!fc && fc.total > 0;
      return (
        <section key={k} id="etape-qcm" className={`n-card cp-card cp-train ${stepClass(k)}`}>
          <div className="cp-ch">{stepHead(k, 'Entraînement')}</div>
          {qcmInner(!(ioOn || fcOn))}
          {fcOn && fc && <FcBlock fc={fc} href={(m) => `/cours/${itemId}/flash?mode=${m}`} />}
          {ioOn && io && <IoBlock io={io} href={(m) => `/cours/${itemId}/io?mode=${m}`} />}
          {(hasQcm || (p.annales ?? []).some((a) => a.total > 0)) && <PartyBlock itemId={itemId} />}
        </section>
      );
    }
    if (k === 'ressources') return (
      <section key={k} id="etape-ressources" className={`n-card cp-card ${stepClass(k)}`}>
        <div className="cp-ch">{stepHead(k, 'Holodex')}</div>
        {!p.resources.length ? <p className="cp-dim">L&apos;Holodex de ce projet est encore vide.</p> : (
          <div className="cp-res">
            {DOC_CATS.map((c) => {
              const list = p.resources.filter((r) => docCat(r.category).id === c.id);
              if (!list.length) return null;
              return (
                <div key={c.id} className="cp-dgroup" style={{ ['--c' as string]: c.color }}>
                  <span className="cp-dlabel">{c.plural.toUpperCase()}</span>
                  {list.map((r) => {
                    const seen = steps?.docs.viewed.includes(r.id);
                    const action = r.url ? 'Ouvrir ↗' : r.kind === 'audio' ? '▶ Écouter' : r.kind === 'video' ? '▶ Regarder' : r.kind === 'pdf' ? (seen ? 'Relire' : 'Lire') : 'Ouvrir';
                    return (
                      <div key={r.id} className="cp-ditem">
                        {r.kind === 'pdf' && r.storage_path && <PdfThumb id={r.id} title={r.title} getUrl={() => signed(r.storage_path!)} onOpen={() => openRes(r)} />}
                        <div className={`cp-drow ${r.kind === 'pdf' && r.storage_path ? 'joined' : ''}`}>
                          <span className="ico" aria-hidden="true">{c.id === 'audio' ? '♪' : c.id === 'video' ? '▶' : c.short.slice(0, 3)}</span>
                          <span className="t"><b>{r.title}</b><span className="meta"><em className="fmt">{formatOf(r)}</em>{r.url ? 'Lien externe' : r.size ? fileSize(r.size) : 'Fichier'}{seen ? ' · ouvert ✓' : ''}</span>
                            <span className="acts">
                              <button type="button" className="a pri" onClick={() => openRes(r)}>{action}</button>
                              {r.storage_path && <button type="button" className="a" onClick={() => download(r)}>⤓ Télécharger</button>}
                            </span>
                          </span>
                        </div>
                        {listening?.id === r.id && <audio src={listening.url} controls autoPlay className="cp-audio" />}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
    if (k === 'revoir') return (
      <section key={k} className={`n-card cp-card ${p.due ? 'cp-due' : ''}`}>
        <span className="k">À REVOIR AUJOURD&apos;HUI</span>
        {p.due ? (
          <>
            <div className="cp-drow"><b>{p.due}</b><span>question{p.due > 1 ? 's' : ''} dont tu risques d&apos;oublier la réponse</span></div>
            <a href={go('mode=revoir')} className="cp-btn pri">Réviser maintenant</a>
          </>
        ) : <p className="cp-dim">{m.seen ? 'Rien à revoir aujourd’hui : reviens demain, tes questions ratées t’attendront.' : 'Les questions que tu rates reviendront ici, au bon moment pour ne pas les oublier.'}</p>}
      </section>
    );
    if (k === 'tombe') return p.tombe.length ? (
      <section key={k} className="n-card cp-card">
        <span className="k gold">CE QUI TOMBE</span>
        <ul className="cp-falls">{p.tombe.map((t) => <li key={t.theme}><span>{t.theme}</span><span className="fb"><span style={{ width: `${(t.n / p.tombe[0].n) * 100}%` }} /></span><b>{t.n}×</b></li>)}</ul>
      </section>
    ) : null;
    if (k === 'classement') return (
      <section key={k} className="n-card cp-card">
        <div className="cp-rh"><span className="k">CLASSEMENT DU PROJET</span>
          <span className="cp-seg" role="tablist" aria-label="Période">
            <button type="button" role="tab" aria-selected={scope === 'semaine'} className={scope === 'semaine' ? 'on' : ''} onClick={() => setScope('semaine')}>Semaine</button>
            <button type="button" role="tab" aria-selected={scope === 'tout'} className={scope === 'tout' ? 'on' : ''} onClick={() => setScope('tout')}>Depuis le début</button>
          </span>
        </div>
        {!ranking?.top.length ? <p className="cp-dim small">Personne n&apos;a encore marqué de points {scope === 'semaine' ? 'cette semaine' : ''}. La première place est à prendre.</p> : (
          <ol className="cp-rl">
            {ranking.top.map((r) => <RankRow key={r.pseudo} r={r} />)}
            {ranking.me && !ranking.top.some((r) => r.me) && <><li className="gap" aria-hidden="true">…</li><RankRow r={{ ...ranking.me, me: true }} /></>}
          </ol>
        )}
        <p className="cp-dim small">
          {ranking?.me?.gap ? <>Encore <b className="w">{ranking.me.gap} points</b> pour gagner une place. </> : ranking?.me?.rank === 1 ? <>Tu mènes le classement. </> : null}
          {p.live > 0 && <span className="cp-live"><i />{p.live} révise{p.live > 1 ? 'nt' : ''} en ce moment</span>}
        </p>
      </section>
    );
    return null;
  };

  // ---------------- la campagne (page projet gamifiée) ----------------
  const c = camp;
  const campaignView = () => {
    if (!c) return null;
    const visible = c.steps.filter((x) => x.state !== 'skip');
    const noBoss = c.steps.find((x) => x.key === 'finale')?.state === 'skip';
    const reward = (k: StepKey) => (STEP_XP[k] && c.steps.find((x) => x.key === k)?.state === 'cur' ? (
      <div className="cg-rew"><b>+{STEP_XP[k]} XP</b><span>{k === 'finale' ? 'et les corrections par les pairs s’ouvrent' : k === 'corrections' ? 'le projet est validé et ton astre passe en Nova ✦' : noBoss ? 'et une clé de plus pour les corrections' : 'et une clé de plus pour le boss'}</span></div>
    ) : null);
    const cmRes = p.resources.find((r) => r.id === c.docs.cm) ?? null;
    const fcOn = c.fc.total > 0, ioOn = c.io.total > 0;
    const multi = (k: StepKey, title: string, sub: string, kinds: string[], label: string) => {
      const st = c.steps.find((x) => x.key === k);
      return (
        <div className="cg-multi"><span className="t"><b>⚔ {title}</b><span>{sub}</span></span>
          {st?.open ? <button type="button" className="cg-btn vi" disabled={partyBusy || !!c.hosting} onClick={() => createParty(kinds, [])}>{label}</button>
            : <span className="cg-btn sm" aria-disabled="true">Verrouillée</span>}
        </div>
      );
    };
    return (
      <div className="cg-camp">
        {visible.map((st, i) => {
          const last = i === visible.length - 1;
          const lockedBy = st.key === 'finale' ? 'S’ouvre quand tu as tout vu au moins une fois : le cours, les cartes, les QCM et une annale complète'
            : st.key === 'corrections' ? (noBoss ? 'S’ouvre quand tu as tout vu au moins une fois : le cours et les cartes' : 'S’ouvre quand le boss est vaincu') : undefined;
          if (st.key === 'decouvrir') return (
            <Step key={st.key} s={st} last={last} title="Découvrir" sub="le cours dans l’Holodex" lockedBy={lockedBy}
              aside={st.state === 'done' && cmRes ? <button type="button" className="cg-btn sm" onClick={() => openRes(cmRes)}>Relire le cours</button> : undefined}
              collapsed={<p className="cg-sum">« {c.docs.cm_title} » ouvert ✓ · {c.docs.seen} / {c.docs.total} document{c.docs.total > 1 ? 's' : ''} de l’Holodex ouvert{c.docs.seen > 1 ? 's' : ''}</p>}>
              <p className="cg-dim">Ouvre le cours : c’est la base de tout le reste. Tout l’Holodex du projet est dans la colonne de droite.</p>
              <div className="cg-obj"><Obj ok={c.docs.cm_seen} label={`Ouvrir « ${c.docs.cm_title ?? 'le cours'} »`} sub={`${c.docs.seen} / ${c.docs.total} document${c.docs.total > 1 ? 's' : ''} ouvert${c.docs.seen > 1 ? 's' : ''}`} /></div>
              {reward('decouvrir')}
              {cmRes && <div><button type="button" className="cg-go" onClick={() => openRes(cmRes)}>OUVRIR LE COURS</button></div>}
            </Step>
          );
          if (st.key === 'apprendre') return (
            <Step key={st.key} s={st} last={last} title="Apprendre les notions" sub={`${c.cards.total} carte${c.cards.total > 1 ? 's' : ''}`} lockedBy={lockedBy}
              collapsed={<p className="cg-sum">{c.cards.seen} carte{c.cards.seen > 1 ? 's' : ''} vue{c.cards.seen > 1 ? 's' : ''} · {c.cards.ok} retrouvée{c.cards.ok > 1 ? 's' : ''} à la dernière révision{c.party_fc ? ' · révisées à plusieurs ⚔' : ''}</p>}>
              <div className="cg-obj">
                <Obj ok={c.cards.seen >= c.cards.total} label={`Voir les ${c.cards.total} cartes au moins une fois`}
                  sub={[fcOn && `${c.fc.total} flashcard${c.fc.total > 1 ? 's' : ''}`, ioOn && `${c.io.total} légende${c.io.total > 1 ? 's' : ''} d’images`, c.cards.seen ? `${c.cards.ok} retrouvée${c.cards.ok > 1 ? 's' : ''} à la dernière révision` : ''].filter(Boolean).join(' · ')} have={c.cards.seen} need={c.cards.total} />
                {(fcOn || ioOn) && <Obj group ok={c.party_fc} label="Bonus : réviser ces cartes à plusieurs une fois" sub="Partie de cartes : chacun répond de tête, puis on compare" xp={20} />}
              </div>
              {reward('apprendre')}
              {st.open && (
                <>
                  {fcOn && fc && <FcBlock fc={fc} href={(m) => `/cours/${itemId}/flash?mode=${m}`} />}
                  {ioOn && io && <IoBlock io={io} href={(m) => `/cours/${itemId}/io?mode=${m}`} />}
                  {(fcOn || ioOn) && multi('apprendre', fcOn && ioOn ? 'Réviser les cartes à plusieurs' : fcOn ? 'Réviser les flashcards à plusieurs' : 'Réviser les images à plusieurs',
                    'Même carte en même temps, chacun répond de tête, puis Bon ou Encore · tu coches ce qu’on révise dans le salon',
                    [fcOn && 'fc', ioOn && 'io'].filter(Boolean) as string[], 'Créer une partie de cartes')}
                </>
              )}
            </Step>
          );
          if (st.key === 'entrainer') return (
            <Step key={st.key} s={st} last={last} title="S’entraîner" sub={`${c.qcm.total} QCM`} lockedBy={lockedBy}
              collapsed={<p className="cg-sum">{c.qcm.seen} QCM faits · {c.qcm.ok} réussis sans faute{c.qcm.due ? ` · ${c.qcm.due} à revoir aujourd’hui` : ''}</p>}>
              <div className="cg-obj">
                <Obj ok={c.qcm.seen >= c.qcm.total} label={`Faire les ${c.qcm.total} QCM au moins une fois`} sub={c.qcm.seen ? `${c.qcm.ok} réussi${c.qcm.ok > 1 ? 's' : ''} sans faute à la dernière réponse` : 'Fais-les tous au moins une fois avant le boss'} have={c.qcm.seen} need={c.qcm.total} />
              </div>
              {multi('entrainer', 'À faire à plusieurs', 'Une partie de QCM compte pour l’étape de chaque joueur', ['qcm'], 'Créer une partie de QCM')}
              {reward('entrainer')}
              {st.open && <div className="cg-inner">{qcmInner(true)}</div>}
            </Step>
          );
          if (st.key === 'annales') return (
            <Step key={st.key} s={st} last={last} title="Annales" sub="le meilleur moment pour jouer en groupe" lockedBy={lockedBy}
              collapsed={<p className="cg-sum">{c.ann.seen} question{c.ann.seen > 1 ? 's' : ''} d’annales jouée{c.ann.seen > 1 ? 's' : ''}{p.errors ? ` · ${p.errors} erreur${p.errors > 1 ? 's' : ''} à retravailler` : ''}</p>}>
              <div className="cg-obj"><Obj ok={(c.ann_done ?? 0) >= 1} label="Faire une annale complète" sub={`${c.ann.seen} / ${c.ann.total} question${c.ann.total > 1 ? 's' : ''} d’annales jouée${c.ann.seen > 1 ? 's' : ''} · le boss y puise aussi`} have={Math.min(1, c.ann_done ?? 0)} need={1} /></div>
              {multi('annales', 'Les annales à plusieurs', 'Les questions qui divisent le groupe sont celles à retravailler', ['annale'], 'Créer une partie d’annales')}
              {reward('annales')}
              {st.open && <div className="cg-inner">{annInner()}</div>}
            </Step>
          );
          if (st.key === 'corrections') return (
            <Step key={st.key} s={st} last={last} title="Corrections par les pairs" sub={`${Math.min(3, c.corr ?? 0)} / 3 validées`} lockedBy={lockedBy}
              collapsed={<p className="cg-sum">3 corrections validées ✓ · ton astre brille en Nova ✦</p>}>
              <CorrStep itemId={itemId} open={st.open} onChange={loadCamp} />
              {reward('corrections')}
            </Step>
          );
          const m2 = c.mastery; const b = c.boss;
          const dur = (x: number) => (x % 60 ? `${Math.floor(x / 60)} min ${String(x % 60).padStart(2, '0')}` : `${x / 60} min`);
          const keys = visible.filter((x) => ['decouvrir', 'apprendre', 'entrainer', 'annales'].includes(x.key));
          return (
            <Step key={st.key} s={st} last={last} title="Le boss" sub="l’épreuve machine" lockedBy={lockedBy}
              collapsed={<p className="cg-sum">Boss vaincu ✓{b?.passed_at ? ` le ${new Date(b.passed_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : ''}</p>}>
              <p className="cg-dim">Quand tu te sens prêt, affronte le boss : {b?.n ?? 20} questions au hasard dans les QCM et les annales, {dur(b?.per_q ?? 90)} par question, sans correction ni note. À {b?.pass ?? 80} %, il est vaincu et les corrections par les pairs s’ouvrent.</p>
              <div className="cg-obj">{keys.map((x) => <Obj key={x.key} ok={x.state === 'done'} label={`Clé : ${STEP_TITLE[x.key]}`} sub={x.key === 'decouvrir' ? 'Ouvrir le cours' : x.key === 'annales' ? 'Une annale complète' : 'Tout voir au moins une fois'} />)}</div>
              <div className="cg-mast">
                <div className="bar" role="progressbar" aria-valuenow={m2.pct} aria-valuemin={0} aria-valuemax={100} aria-label="Préparation au boss"><span style={{ width: `${m2.pct}%` }} /><i style={{ left: `${m2.master}%` }} /></div>
                <div className="lg"><span>Prêt à {m2.pct} %</span><span>{m2.pct >= m2.master ? 'Tu as l’air prêt' : `On conseille ${m2.master} % avant de tenter`}</span></div>
              </div>
              {b?.last && !b.passed && (
                <div className="cg-blast"><b>Dernière tentative : pas encore</b>
                  {b.last.weak.length > 0 && <span>À retravailler : {b.last.weak.join(' · ')}</span>}
                  {b.next_at && <span>Prochaine tentative : {new Date(b.next_at).toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}</span>}
                </div>
              )}
              {reward('finale')}
              {st.open && !b?.passed && (
                <div className="cg-row">
                  {b?.live ? <a className="cg-go boss" href={`/cours/${itemId}/boss`}>REPRENDRE LE COMBAT ›</a>
                    : b?.next_at ? <span className="cg-btn" aria-disabled="true">Boss au repos jusqu’à {new Date(b.next_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
                    : <a className="cg-go boss" href={`/cours/${itemId}/boss`}>AFFRONTER LE BOSS ›</a>}
                  {p.due > 0 && <a className="cg-btn" href={go('mode=revoir')}>Réviser d’abord · {p.due} à revoir</a>}
                </div>
              )}
            </Step>
          );
        })}
      </div>
    );
  };
  const hours = (sec: number) => { const h = Math.floor(sec / 3600), mn = Math.round((sec % 3600) / 60); return h ? `${h} h${mn ? ` ${String(mn).padStart(2, '0')}` : ''}` : `${mn} min`; };
  const nextStar = c ? (c.mastery.state === 'gold' || c.mastery.state === 'bri' ? null : { label: 'Éclat', at: c.mastery.bright }) : null;

  return (
    <div className="cp">
      <style>{STAR_CSS}</style>
      <style>{CSS}</style>
      <style>{CG_CSS}</style>
      <section className="n-card cp-hero">
        <div className="cp-star">
          <span className={`star s-${m.state} ${m.pale ? 'pale' : ''} ${m.state !== 'none' ? 'pulse' : ''} cp-hstar`} style={{ width: 76, height: 76 }} role={enrolled ? 'img' : undefined} aria-label={enrolled ? `${m.pct} % maîtrisé` : undefined}>
            {enrolled && <b>{m.pct}<small>%</small></b>}
          </span>
          <span className={`cp-chip s-${m.state}`}>{STAR_LABEL[m.state].toUpperCase()}</span>
        </div>
        <div className="cp-ttl">
          <nav className="cp-crumb" aria-label="Fil d'Ariane"><a href={`/holygraph?ue=${p.item.ue_id}`}>{p.item.ue_code} · {p.item.ue_title}</a><span>›</span><b style={{ color: p.item.color }}>{p.item.subject}</b></nav>
          <h1>{p.item.title}</h1>
          <p className="meta">{c && enrolled
            ? [c.enrolled_at && `Inscrit depuis le ${new Date(c.enrolled_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`,
               p.seconds_here > 60 && `${hours(p.seconds_here)} passées sur le projet`,
               c.live_count > 0 && `${c.live_count} étudiant${c.live_count > 1 ? 's' : ''} dessus en ce moment`].filter(Boolean).join(' · ')
            : <>Projet{p.enrolled_count ? ` · ${p.enrolled_count} inscrit${p.enrolled_count > 1 ? 's' : ''}` : ''}{enrolled ? ' · tu y es inscrit' : ''}</>}</p>
        </div>
        <div className="cp-cta">{!enrolled
          ? <Launch onClick={enroll} busy={joining} label={joining ? 'Inscription…' : 'S’inscrire au projet'} />
          : c ? (
            <div className="cg-chips">
              <div className="row"><span className={m.state !== 'none' ? 'on' : ''}>LUEUR</span><span className={m.state === 'bri' || m.state === 'gold' ? 'on' : ''}>ÉCLAT</span><span className={m.state === 'gold' ? 'on g' : ''}>NOVA</span></div>
              <p>Maîtrise {m.pct} %{nextStar ? <> · <b>{nextStar.label} à {nextStar.at} %</b>{nextStar.at > m.pct ? ` · encore ${nextStar.at - m.pct} points` : ''}</> : m.state === 'gold' ? ' · Nova ✦' : ' · Nova : bats le boss, puis 3 corrections par les pairs'}</p>
            </div>
          )
          : campOff && primary ? <Launch href={primary.href} onClick={primary.onClick} label={primary.label} />
          : campOff ? <span className="cp-dim">Les épreuves de ce projet arrivent bientôt.</span> : null}</div>
      </section>
      {!enrolled && <ProjectPulse itemId={itemId} />}
      {enrolled && p.settings.welcome && <div className="cp-welcome"><span aria-hidden="true">💬</span><p>{p.settings.welcome}</p><em>le bocal</em></div>}

      {enrolled && c && gained.length > 0 && (
        <div className="cg-toast" role="status">
          <b>+{gained.reduce((a, g) => a + g.xp, 0)} XP</b>
          <span>{gained.map((g) => `Étape « ${g.title} » terminée`).join(' · ')}{gained.some((g) => g.key === 'finale') ? ' · les corrections par les pairs s’ouvrent' : gained.some((g) => g.key === 'corrections') ? ' · Nova ✦' : c.steps.find((x) => x.key === 'finale')?.state === 'cur' && gained.some((g) => ['decouvrir', 'apprendre', 'entrainer', 'annales'].includes(g.key)) ? ' · le boss t’attend' : ''}</span>
          <span className="cg-sp" /><button type="button" className="cg-link" onClick={() => setGained([])} aria-label="Fermer">✕</button>
        </div>
      )}
      {enrolled && c && (
        <>
          <Duo c={c} itemId={itemId} sessionSize={p.settings.session_size} veille={veille} busy={partyBusy}
            onOpenCm={() => { const r = p.resources.find((x) => x.id === c.docs.cm); if (r) openRes(r); }}
            onParty={createParty} onDnd={setDnd} />
          {partyNote && <p className="cp-warn">{partyNote}</p>}
          <div className="cg-grid">
            {campaignView()}
            <aside className="cg-col">
              {docsOn && blockView('ressources')}
              <Veille on={veille} onChange={setVeilleSaved} />
              <Team team={c.team} />
              <CorrQueue />
              <Trophies t={c.trophies} />
              {side.map((b) => blockView(b.key))}
            </aside>
          </div>
        </>
      )}
      {enrolled && !c && !campOff && <section className="n-card" style={{ padding: 24 }}><p style={{ margin: 0, color: '#9DBDDC' }}>Ouverture de ta campagne…</p></section>}

      {enrolled && campOff && <div className="cp-grid">
        <div className="cp-col">{mainCol.map((b) => blockView(b.key))}</div>
        <aside className="cp-col">
          {docsOn && blockView('ressources')}
          {side.map((b) => blockView(b.key))}
        </aside>
      </div>}

      {reader && (
        <div className="cp-reader" role="dialog" aria-modal="true" aria-label={reader.title} onClick={(e) => { if (e.target === e.currentTarget) setReader(null); }}>
          <div className="cp-rbox">
            <div className="cp-rbar"><b>{reader.title}</b><a href={reader.url} target="_blank" rel="noreferrer" className="cp-btn sm">Ouvrir à part ↗</a><button type="button" className="cp-btn sm" onClick={() => setReader(null)} aria-label="Fermer">✕</button></div>
            {reader.kind === 'video'
              ? <video src={reader.url} controls autoPlay className="cp-video" />
              : <iframe src={reader.url} title={reader.title} />}
          </div>
        </div>
      )}
    </div>
  );
}

type Steps = { docs: { total: number; done: number; viewed: string[] }; qcm: { total: number; done: number }; annales: { total: number; done: number } };
type StepDef = { key: BlockKey; n: number; title: string; unit: string; verb: string; total: number; done: number };


/** Format d'une ressource en un coup d'œil : extension du fichier, ou nature du lien. */
function formatOf(r: { url: string | null; storage_path: string | null; kind: string }) {
  if (r.storage_path) {
    const ext = r.storage_path.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toUpperCase();
    return ext ?? (r.kind === 'pdf' ? 'PDF' : r.kind === 'audio' ? 'AUDIO' : r.kind === 'video' ? 'VIDÉO' : 'FICHIER');
  }
  if (r.url && /youtu\.?be/i.test(r.url)) return 'YOUTUBE';
  if (r.url && /vimeo/i.test(r.url)) return 'VIMEO';
  if (r.url && /\.pdf($|\?)/i.test(r.url)) return 'PDF';
  return 'WEB';
}

/** Bouton de commande du vaisseau : coins coupés, liseré lumineux, reflet qui balaie. */
function Launch({ label, href, onClick, busy }: { label: string; href?: string; onClick?: () => void; busy?: boolean }) {
  const inner = (<><span className="in" aria-hidden="true" /><span className="sheen" aria-hidden="true" /><span className="tx">{label}</span><span className="chev" aria-hidden="true"><i>›</i><i>›</i><i>›</i></span></>);
  return href
    ? <a href={href} className="cp-launch">{inner}</a>
    : <button type="button" className="cp-launch" onClick={onClick} disabled={busy}>{inner}</button>;
}

type Pulse = { enrolled: number; live: string[]; states: { app: number; bri: number; gold: number }; novas: string[];
  events: { pseudo: string; kind: 'inscrit' | 'session'; at: string; n: number; ok: number }[] };
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return 'à l’instant';
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'hier' : `il y a ${d} jours`;
};

/** Ce que voit un étudiant pas encore inscrit : la vie de la promo sur ce projet. */
function ProjectPulse({ itemId }: { itemId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [d, setD] = useState<Pulse | null>(null);
  const [off, setOff] = useState(false);
  useEffect(() => {
    const load = () => supabase.rpc('project_activity', { p_item: itemId }).then(({ data, error }) => { if (error) setOff(true); else setD(data as Pulse); });
    load();
    const t = window.setInterval(load, 60000);
    return () => window.clearInterval(t);
  }, [supabase, itemId]);
  if (off) return null;
  return (
    <section className="n-card cp-card cp-pulse">
      <div className="cp-ph"><span className="k">LA PROMO SUR CE PROJET</span>{d && d.live.length > 0 && <span className="cp-live"><i />{d.live.length} en train d&apos;y travailler</span>}</div>
      {!d ? <p className="cp-dim">Chargement…</p> : (
        <div className="cp-pg">
          <div className="cp-pstats">
            <div className="big"><b>{d.enrolled}</b><span>inscrit{d.enrolled > 1 ? 's' : ''}</span></div>
            <ul>
              <li><span className="star s-app" style={{ width: 16, height: 16 }} aria-hidden="true" /><span>Lueur</span><b>{d.states.app}</b></li>
              <li><span className="star s-bri" style={{ width: 16, height: 16 }} aria-hidden="true" /><span>Éclat</span><b>{d.states.bri}</b></li>
              <li><span className="star s-gold" style={{ width: 16, height: 16 }} aria-hidden="true" /><span>Nova</span><b>{d.states.gold}</b></li>
            </ul>
          </div>
          <div className="cp-pcol">
            <span className="sub">EN CE MOMENT</span>
            {d.live.length ? <div className="cp-chips">{d.live.map((p) => <span key={p} className="cp-pchip live"><i />{p}</span>)}</div> : <p className="cp-dim small">Personne pour l&apos;instant.</p>}
            <span className="sub">ONT ATTEINT NOVA</span>
            {d.novas.length ? <div className="cp-chips">{d.novas.map((p) => <span key={p} className="cp-pchip gold">{p}</span>)}</div> : <p className="cp-dim small">Personne encore : la première Nova est à prendre.</p>}
            <span className="sub">VALIDÉ PAR UN PAIR</span>
            <p className="cp-dim small">Bientôt, avec les corrections entre étudiants.</p>
          </div>
          <div className="cp-pcol">
            <span className="sub">DERNIÈRE ACTIVITÉ</span>
            {!d.events.length ? <p className="cp-dim small">Aucune activité pour l&apos;instant. Sois le premier à t&apos;y lancer.</p> : (
              <ul className="cp-feed">
                {d.events.map((e, i) => (
                  <li key={i}><b>{e.pseudo}</b> {e.kind === 'inscrit' ? 's’est inscrit' : `a joué ${e.n} question${e.n > 1 ? 's' : ''} · ${e.ok} juste${e.ok > 1 ? 's' : ''}`}<span>{ago(e.at)}</span></li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function RankRow({ r }: { r: Rank }) {
  return (
    <li className={`${r.me ? 'me' : ''} p${r.rank}`}>
      <span className="pos">{r.rank}</span>
      <span className="av" aria-hidden="true">{r.pseudo.slice(0, 2).toUpperCase()}</span>
      <span className="nm">{r.pseudo}{r.me ? ' · toi' : ''}</span>
      <span className="mt">{r.pct} %</span>
      <b>{r.points.toLocaleString('fr-FR')}</b>
    </li>
  );
}

const CSS = `
.cp-drow .ico{align-self:flex-start}
.cp-drow .meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.cp-drow .fmt{font:700 9px 'JetBrains Mono',monospace;font-style:normal;letter-spacing:.08em;padding:2px 6px;border-radius:3px;background:#06182B;color:var(--c);border:1px solid color-mix(in srgb,var(--c) 45%,transparent)}
.cp-thumb{all:unset;box-sizing:border-box;position:relative;display:block;width:100%;height:170px;cursor:pointer;overflow:hidden;border-radius:8px 8px 0 0;background:#E8EEF5;box-shadow:inset 3px 0 0 var(--c)}
.cp-thumb img{width:100%;height:100%;object-fit:cover;object-position:top;display:block;transition:transform .5s ease}
.cp-thumb:hover img{transform:scale(1.03)}
.cp-thumb:focus-visible{outline:2px solid #85B7EB}
.cp-thumb .sk{position:absolute;inset:0;background:linear-gradient(100deg,#17375A 30%,#24486E 50%,#17375A 70%);background-size:200% 100%;animation:cpsk 1.4s linear infinite}
@keyframes cpsk{to{background-position:-200% 0}}
.cp-thumb .pg{position:absolute;right:8px;bottom:8px;font:700 10px 'JetBrains Mono',monospace;padding:3px 7px;border-radius:4px;background:rgba(6,24,43,.85);color:#FFFFFF}
.cp-thumb::after{content:'';position:absolute;inset:0;background:linear-gradient(180deg,transparent 55%,rgba(16,48,79,.55));pointer-events:none}
.cp-ditem{gap:0!important}.cp-ditem .cp-audio{margin-top:6px}
.cp-drow.joined{border-radius:0 0 8px 8px}

.cp-res{gap:14px!important}
.cp-dgroup{display:flex;flex-direction:column;gap:6px}
.cp-dlabel{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.14em;color:var(--c)}
.cp-ditem{display:flex;flex-direction:column;gap:6px}
.cp-drow{box-sizing:border-box;width:100%;display:flex;align-items:flex-start;gap:12px;padding:12px;border-radius:8px;background:#10304F;box-shadow:inset 3px 0 0 var(--c)}
.cp-drow .acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.cp-drow .a{min-height:30px;padding:0 12px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;font:600 12px Inter,sans-serif;cursor:pointer;transition:border-color .2s,background .2s,color .2s}
.cp-drow .a:hover{border-color:var(--c);color:#FFFFFF}
.cp-drow .a.pri{background:color-mix(in srgb,var(--c) 22%,transparent);border-color:color-mix(in srgb,var(--c) 55%,transparent);color:#FFFFFF}
.cp-drow .a.pri:hover{background:color-mix(in srgb,var(--c) 35%,transparent)}
.cp-drow .a:focus-visible{outline:2px solid #85B7EB}
.cp-drow .ico{flex:none;width:34px;height:34px;border-radius:6px;display:flex;align-items:center;justify-content:center;font:700 10px 'JetBrains Mono',monospace;background:color-mix(in srgb,var(--c) 22%,transparent);color:var(--c)}
.cp-drow .t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.cp-drow{font-family:Inter,system-ui,sans-serif}.cp-drow .t b{font:600 14px/1.3 Inter,system-ui,sans-serif;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
.cp-drow .t span{font-size:12px;color:#9DBDDC}
.cp-audio{width:100%;height:36px;color-scheme:dark}
.cp-video{flex:1;width:100%;background:#000}

.cp-grid aside .cp-doc{grid-template-columns:64px minmax(0,1fr);gap:12px}
.cp-grid aside .cp-doc .cp-btn{display:none}
.cp-grid aside .thumb{height:46px}
.cp-sh{gap:12px}.cp-grid aside .cp-sh h2,.cg-col .cp-sh h2{font-size:18px}

.cp-sh{display:flex;align-items:center;gap:14px}
.cp-sh h2{font-size:21px;letter-spacing:-.01em;margin:0}
.cp-sh .num{flex:none;width:42px;height:42px;display:flex;align-items:center;justify-content:center;font:700 15px 'JetBrains Mono',monospace;color:#9DBDDC;border:1.5px solid #24486E;clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px)}
.cp-sh .cnt{font:700 12px 'JetBrains Mono',monospace;color:#6F8FB0}
.cp-sh.cur .num{background:#378ADD;border-color:#85B7EB;color:#FFFFFF;box-shadow:0 0 14px rgba(55,138,221,.7)}
.cp-sh.cur .cnt{color:#85B7EB}
.cp-sh.done .num{background:rgba(63,207,142,.16);border-color:#3FCF8E;color:#3FCF8E}
.cp-sh.done .cnt{color:#7FD3A8}
.cp-ann .cp-sh .num{border-color:rgba(239,159,39,.5)}
.cp-card.cp-cur{box-shadow:inset 0 0 0 1px rgba(133,183,235,.55),0 0 30px rgba(55,138,221,.18)}
.cp-ch{align-items:center!important}

.cp-hstar{display:flex;align-items:center;justify-content:center}
.cp-hstar b{font:700 18px 'JetBrains Mono',monospace;color:#FFFFFF;text-shadow:0 1px 6px rgba(6,24,43,.6)}.cp-hstar b small{font-size:11px;margin-left:1px}
.cp-hstar.s-bri b{color:#0B2540;text-shadow:none}.cp-hstar.s-gold b{color:#3A2405;text-shadow:none}
.cp-mission{display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr));gap:14px}
.cp a.cp-step{position:relative;display:flex;gap:14px;align-items:flex-start;padding:16px 18px;border-radius:10px;background:rgba(11,37,64,.86);border:1px solid #17375A;color:#FFFFFF;text-decoration:none;transition:border-color .25s,transform .2s}
.cp a.cp-step:hover{border-color:#378ADD;transform:translateY(-1px)}
.cp-step .link{position:absolute;left:-15px;top:50%;width:16px;height:2px;background:#24486E}
.cp-step.done .link,.cp-step.cur .link{background:linear-gradient(90deg,#3FCF8E,#378ADD)}
.cp-step .num{flex:none;width:40px;height:40px;display:flex;align-items:center;justify-content:center;font:700 14px 'JetBrains Mono',monospace;color:#9DBDDC;border:1.5px solid #24486E;clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px)}
.cp-step .txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.cp-step .lbl{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#6F8FB0}
.cp-step b{font-size:15px}.cp-step .det{font-size:12px;color:#9DBDDC}
.cp-step .bar{margin-top:6px}
.cp-step.cur{border-color:#85B7EB;background:linear-gradient(135deg,rgba(55,138,221,.25),rgba(11,37,64,.92) 60%);box-shadow:0 0 24px rgba(55,138,221,.25)}
.cp-step.cur .num{background:#378ADD;border-color:#85B7EB;color:#FFFFFF;box-shadow:0 0 14px rgba(55,138,221,.7)}
.cp-step.cur .lbl{color:#85B7EB}
.cp-step.done .num{background:rgba(63,207,142,.16);border-color:#3FCF8E;color:#3FCF8E}
.cp-step.done .lbl{color:#7FD3A8}.cp-step.done .bar>span{background:#3FCF8E}
.cp-step.next,.cp-step.empty{opacity:.75}
@media (max-width:900px){.cp-mission{grid-template-columns:1fr}.cp-step .link{display:none}}

.cp-launch{all:unset;box-sizing:border-box;position:relative;display:inline-flex;align-items:center;gap:16px;min-height:58px;padding:0 26px 0 30px;cursor:pointer;isolation:isolate;
  clip-path:polygon(16px 0,100% 0,100% calc(100% - 16px),calc(100% - 16px) 100%,0 100%,0 16px);background:linear-gradient(120deg,#85B7EB,#378ADD 45%,#85B7EB);
  font:700 13px 'JetBrains Mono',monospace;letter-spacing:.2em;text-transform:uppercase;color:#EAF4FF;text-shadow:0 0 12px rgba(133,183,235,.8);transition:filter .25s,transform .2s}
.cp-launch .in{position:absolute;inset:1.5px;z-index:-1;clip-path:polygon(15px 0,100% 0,100% calc(100% - 15px),calc(100% - 15px) 100%,0 100%,0 15px);
  background:radial-gradient(120% 140% at 50% 120%,rgba(55,138,221,.55),rgba(10,34,60,.96) 60%),repeating-linear-gradient(0deg,rgba(133,183,235,.06) 0 1px,transparent 1px 4px)}
.cp-launch .sheen{position:absolute;inset:0;z-index:-1;background:linear-gradient(100deg,transparent 30%,rgba(255,255,255,.28) 50%,transparent 70%);transform:translateX(-120%);animation:cpsheen 3.6s ease-in-out infinite}
@keyframes cpsheen{0%,55%{transform:translateX(-120%)}100%{transform:translateX(120%)}}
.cp-launch .chev{display:inline-flex;gap:1px;font-size:18px;letter-spacing:0}
.cp-launch .chev i{font-style:normal;opacity:.25;animation:cpchev 1.4s infinite}
.cp-launch .chev i:nth-child(2){animation-delay:.18s}.cp-launch .chev i:nth-child(3){animation-delay:.36s}
@keyframes cpchev{40%{opacity:1;color:#FFFFFF}}
.cp-launch:hover{filter:brightness(1.2) drop-shadow(0 0 14px rgba(133,183,235,.55));transform:translateY(-1px)}
.cp-launch:focus-visible{outline:2px solid #FFFFFF;outline-offset:3px}
.cp-launch:disabled{opacity:.6;cursor:default}
.cp a.cp-launch{color:#EAF4FF}
.cp-pulse{gap:16px!important}
.cp-ph{display:flex;justify-content:space-between;align-items:center;gap:12px}.cp-ph .cp-live{font-size:13px}
.cp-pg{display:grid;grid-template-columns:220px minmax(0,1fr) minmax(0,1.2fr);gap:28px;align-items:start}
.cp-pstats{display:flex;flex-direction:column;gap:14px}
.cp-pstats .big{display:flex;align-items:baseline;gap:8px}.cp-pstats .big b{font:700 44px 'JetBrains Mono',monospace}.cp-pstats .big span{color:#9DBDDC;font-size:14px}
.cp-pstats ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.cp-pstats li{display:flex;align-items:center;gap:10px;font-size:13px;color:#CFE3F7}.cp-pstats li span:nth-child(2){flex:1}.cp-pstats li b{font:700 13px 'JetBrains Mono',monospace}
.cp-pcol{display:flex;flex-direction:column;gap:8px}
.cp-pcol .sub{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#6F8FB0;margin-top:4px}
.cp-chips{display:flex;gap:6px;flex-wrap:wrap}
.cp-pchip{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:#17375A;font:600 12px 'JetBrains Mono',monospace;color:#CFE3F7}
.cp-pchip.live i{width:6px;height:6px;border-radius:50%;background:#3FCF8E;box-shadow:0 0 6px #3FCF8E}
.cp-pchip.gold{background:rgba(239,159,39,.16);color:#EF9F27}
.cp-feed{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.cp-feed li{display:flex;gap:6px;align-items:baseline;padding:7px 0;border-bottom:1px solid #12304F;font-size:13px;color:#CFE3F7}
.cp-feed b{font-family:'JetBrains Mono',monospace;color:#FFFFFF}.cp-feed span{margin-left:auto;font-size:11px;color:#6F8FB0;white-space:nowrap}
@media (max-width:1100px){.cp-pg{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){.cp-launch .sheen,.cp-launch .chev i{animation:none}}

.cp-btn:disabled{opacity:.6;cursor:default}
.cp-ladder li.soon{opacity:.55;border:1px dashed #24486E}
.cp-val{width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;border:1.5px dashed #85B7EB;color:#85B7EB;font-size:11px;font-weight:700;flex:none}

.cp a.cp-mode,.cp a.cp-tc{color:#FFFFFF}.cp a.cp-mode.pri{color:#0B2540}.cp a.cp-btn{color:#CFE3F7}.cp a.cp-btn:hover{color:#FFFFFF}.cp a.cp-btn.pri,.cp a.cp-btn.pri:hover{color:#0B2540}

.cp{display:flex;flex-direction:column;gap:18px;color:#FFFFFF;font-family:Inter,system-ui,sans-serif}
.cp .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#85B7EB}.cp .k.gold{color:#EF9F27}
.cp h1,.cp h2{margin:0}
.cp-dim{margin:0;font-size:13px;line-height:1.5;color:#9DBDDC}.cp .small{font-size:12px}.cp .w{color:#FFFFFF}
.cp-warn{margin:0;font-size:14px;color:#EF9F27}
.cp-btn{min-height:40px;padding:0 16px;border-radius:6px;border:1px solid #24486E;background:transparent;color:#CFE3F7;font:600 14px Inter,sans-serif;display:inline-flex;align-items:center;justify-content:center;gap:8px;cursor:pointer;white-space:nowrap;text-decoration:none;transition:border-color .2s,background .2s,color .2s}
.cp-btn:hover{border-color:#85B7EB;color:#FFFFFF}
.cp-btn.pri{background:#FFFFFF;border-color:#FFFFFF;color:#0B2540}.cp-btn.pri:hover{background:#CFE3F7}
.cp-btn.sm{min-height:32px;padding:0 12px;font-size:12px}.cp-btn.big{min-height:50px;padding:0 22px;font-size:15px;font-weight:700}
.cp-hero h1{overflow-wrap:anywhere}
@media (max-width:640px){.cp-hero{padding:18px!important;gap:16px!important}.cp-hero h1{font-size:26px!important}}
.cp-hero{display:grid!important;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:28px!important;padding:24px 28px!important}
.cp-star{display:flex;flex-direction:column;align-items:center;gap:10px}
.cp-chip{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;padding:4px 8px;border-radius:4px;background:#17375A;color:#9DBDDC}
.cp-chip.s-app{background:#378ADD;color:#FFFFFF}.cp-chip.s-bri{background:#CFE3F7;color:#0B2540}.cp-chip.s-gold{background:#EF9F27;color:#0B2540}
.cp-crumb{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:13px;color:#9DBDDC}
.cp-crumb a{color:#9DBDDC;text-decoration:none}.cp-crumb a:hover{color:#FFFFFF}.cp-crumb span{color:#4F6F90}
.cp-ttl h1{font-size:32px;letter-spacing:-.02em;margin:6px 0 4px}
.cp-ttl .meta{margin:0;font-size:13px;color:#9DBDDC}
.cp-welcome{display:flex;align-items:center;gap:12px;padding:12px 18px;border-radius:8px;background:rgba(239,159,39,.1);border:1px solid rgba(239,159,39,.3);color:#F5C77E}
.cp-welcome p{margin:0;flex:1;font-size:14px;line-height:1.5}.cp-welcome em{font:700 10px 'JetBrains Mono',monospace;font-style:normal;letter-spacing:.1em;color:#EF9F27;text-transform:uppercase}
.cp-grid{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:18px;align-items:start}
.cp-col{display:flex;flex-direction:column;gap:18px}
.cp-card{padding:20px!important;gap:12px!important}
.cp-ch{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}
.cp-ch h2{font-size:19px;letter-spacing:-.01em;margin:4px 0}.cp-ch p{margin:0;font-size:13px;line-height:1.5;color:#9DBDDC;max-width:560px}
.cp-ann{background:linear-gradient(160deg,rgba(239,159,39,.10),rgba(11,37,64,.9) 40%)!important}
.cp-xp2{font:700 12px 'JetBrains Mono',monospace;padding:6px 10px;border-radius:6px;background:#EF9F27;color:#0B2540;white-space:nowrap}
.cp-modes{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.cp-modes.two{grid-template-columns:repeat(2,1fr)}
.cp-io{display:flex;flex-direction:column;gap:12px;padding-top:16px;margin-top:4px;border-top:1px solid #17375A}.cp-io:first-of-type{border-top:none;padding-top:0}
.cp-ioh{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}
.cp-pa{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
@media (max-width:640px){.cp-pa{grid-template-columns:1fr}}
.cp-today.pa{border:none;cursor:pointer;text-align:left;font:inherit;color:inherit;width:100%;background:radial-gradient(ellipse at 0% 0%,rgba(159,122,234,.32),transparent 60%),#10304F;box-shadow:inset 0 0 0 1px rgba(159,122,234,.45)}
.cp-today.pa:disabled{opacity:.6;cursor:default}
.cp-today.fc{background:radial-gradient(ellipse at 0% 0%,rgba(55,138,221,.32),transparent 60%),#10304F;box-shadow:inset 0 0 0 1px rgba(133,183,235,.4)}
.cp-today.io{background:radial-gradient(ellipse at 0% 0%,rgba(239,159,39,.28),transparent 60%),#10304F;box-shadow:inset 0 0 0 1px rgba(239,159,39,.35)}
.cp-mode{display:flex;flex-direction:column;gap:3px;padding:14px 16px;border-radius:8px;background:#10304F;border:1px solid #24486E;color:#FFFFFF;text-decoration:none;transition:border-color .2s,transform .2s}
.cp-mode:hover{border-color:#85B7EB;transform:translateY(-2px)}
.cp-mode b{font-size:14px}.cp-mode span{font-size:12px;color:#9DBDDC}
.cp-mode.pri{background:#EF9F27;border-color:#EF9F27;color:#0B2540}.cp-mode.pri span{color:#5A3A07}
.cp-mode.off{opacity:.5;pointer-events:none}
.cp-al{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.cp-al li{display:grid;grid-template-columns:200px minmax(0,1fr) 54px 84px 96px;gap:14px;align-items:center;padding:12px 2px;border-top:1px solid #17375A}
.cp-al .yr{display:flex;flex-direction:column;gap:2px}.cp-al .yr b{font:700 15px 'JetBrains Mono',monospace}.cp-al .yr span{font-size:12px;color:#9DBDDC}
.bar{display:block;height:6px;border-radius:3px;background:#06182B;overflow:hidden}
.bar>span{display:block;height:100%;border-radius:3px;background:linear-gradient(90deg,#185FA5,#85B7EB);transition:width .8s ease}
.cp-al li.done .bar>span{background:linear-gradient(90deg,#B8730F,#EF9F27)}
.cp-al .cnt{font:600 12px 'JetBrains Mono',monospace;color:#9DBDDC;text-align:right}
.cp-al .best{font:700 13px 'JetBrains Mono',monospace;text-align:right}.cp-al .best.gold{color:#EF9F27}.cp-al .best i{font:500 11px Inter,sans-serif;color:#9DBDDC;font-style:normal}
.cp-th{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.cp-tc{display:flex;flex-direction:column;gap:4px;padding:14px;border-radius:8px;background:#10304F;border:1px solid transparent;color:#FFFFFF;text-decoration:none}
.cp-tc:hover{border-color:#24486E}.cp-tc b{font-size:14px}.cp-tc>span:not(.mini){font-size:12px;color:#9DBDDC}
.cp-tc .mini{height:4px;border-radius:2px;background:#06182B;margin-top:6px;overflow:hidden}.cp-tc .mini span{display:block;height:100%;background:#378ADD}
.cp-res{display:flex;flex-direction:column;gap:8px}
.cp-doc,.cp-link{all:unset;box-sizing:border-box;cursor:pointer;width:100%;border-radius:8px;background:#10304F;transition:background .2s}
.cp-doc:hover,.cp-link:hover{background:#17375A}.cp-doc:focus-visible,.cp-link:focus-visible{outline:2px solid #85B7EB}
.cp-doc{display:grid;grid-template-columns:84px minmax(0,1fr) auto;gap:16px;align-items:center;padding:12px}
.cp-doc b{display:block;font-size:14px;margin-bottom:3px}.cp-doc>span>span{font-size:12px;color:#9DBDDC}
.thumb{position:relative;height:56px;border-radius:4px;background:#E8EEF5;display:flex;flex-direction:column;gap:5px;padding:9px 8px;box-sizing:border-box}
.thumb i{display:block;height:4px;border-radius:2px;background:#9DB3C9}.thumb i:nth-child(1){width:70%;background:#24486E}.thumb i:nth-child(3){width:55%}
.thumb em{position:absolute;right:4px;bottom:4px;font:700 8px 'JetBrains Mono',monospace;font-style:normal;padding:2px 4px;border-radius:2px;background:#F09595;color:#0B2540}
.cp-link{display:flex;align-items:center;gap:12px;padding:12px;font-size:14px}.cp-link b{flex:1;font-weight:600}.cp-link>span:last-child{color:#9DBDDC}
.rk{font:700 9px 'JetBrains Mono',monospace;padding:3px 6px;border-radius:3px;color:#0B2540}.rk.video{background:#8B85F0}.rk.link{background:#85B7EB}
.cp-ladder{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.cp-ladder li{display:flex;align-items:center;gap:12px;padding:8px 10px;border-radius:8px}
.cp-ladder li>span:nth-child(2){display:flex;flex-direction:column;flex:1}.cp-ladder b{font-size:14px}.cp-ladder li>span>span{font-size:12px;color:#9DBDDC}
.cp-ladder li.cur{background:#10304F;box-shadow:inset 0 0 0 1px #378ADD}.cp-ladder li.past{opacity:.55}
.cp-ladder em{font:700 9px 'JetBrains Mono',monospace;font-style:normal;letter-spacing:.1em;color:#85B7EB}
.cp-next{display:flex;flex-direction:column;gap:8px;font-size:13px;color:#9DBDDC}.cp-next b{color:#FFFFFF}
.cp-fine{margin:0;font-size:12px;line-height:1.5;color:#6F8FB0}
.cp-due{box-shadow:inset 0 0 0 1px rgba(55,138,221,.5)}
.cp-drow{display:flex;align-items:center;gap:14px;font-size:13px;color:#CFE3F7;line-height:1.4}.cp-drow b{font:700 40px 'JetBrains Mono',monospace;color:#FFFFFF}
.cp-falls{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:9px}
.cp-falls li{display:grid;grid-template-columns:minmax(0,1fr) 80px 30px;gap:10px;align-items:center;font-size:13px}
.cp-falls li>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fb{height:6px;border-radius:3px;background:#06182B;overflow:hidden}.fb span{display:block;height:100%;background:#EF9F27}
.cp-falls b{font:700 12px 'JetBrains Mono',monospace;color:#EF9F27;text-align:right}
.cp-rh{display:flex;justify-content:space-between;align-items:center;gap:8px}
.cp-seg{display:inline-flex;padding:2px;border-radius:999px;border:1px solid #24486E}
.cp-seg button{all:unset;cursor:pointer;padding:4px 10px;border-radius:999px;font:600 11px Inter,sans-serif;color:#9DBDDC}
.cp-seg button.on{background:#FFFFFF;color:#0B2540}.cp-seg button:focus-visible{outline:2px solid #85B7EB}
.cp-rl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.cp-rl li{display:grid;grid-template-columns:22px 30px minmax(0,1fr) 42px 56px;gap:10px;align-items:center;padding:7px 8px;border-radius:8px;font-size:13px}
.cp-rl .pos{font:700 13px 'JetBrains Mono',monospace;color:#6F8FB0;text-align:center}
.cp-rl .p1 .pos{color:#EF9F27}.cp-rl .p2 .pos{color:#CFE3F7}.cp-rl .p3 .pos{color:#D49A6A}
.cp-rl .av{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:#24486E;font:700 10px Inter,sans-serif;color:#CFE3F7}
.cp-rl .p1 .av{background:#EF9F27;color:#0B2540}.cp-rl .me .av{background:#378ADD;color:#FFFFFF}
.cp-rl .nm{font-family:'JetBrains Mono',monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cp-rl .mt{font:600 11px 'JetBrains Mono',monospace;color:#9DBDDC;text-align:right}
.cp-rl b{font:700 13px 'JetBrains Mono',monospace;text-align:right}
.cp-rl .gap{display:block;text-align:center;color:#4F6F90}
.cp-rl .me{background:#10304F;box-shadow:inset 0 0 0 1px #378ADD}
.cp-live{display:inline-flex;align-items:center;gap:6px;color:#7FD3A8}
.cp-live i{width:7px;height:7px;border-radius:50%;background:#3FCF8E;box-shadow:0 0 8px #3FCF8E;animation:cpblink 1.6s ease-in-out infinite}
@keyframes cpblink{50%{opacity:.35}}
.cp-reader{position:fixed;inset:0;z-index:80;background:rgba(3,12,22,.8);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:24px}
.cp-rbox{width:min(1100px,100%);height:min(92vh,100%);display:flex;flex-direction:column;border-radius:10px;overflow:hidden;background:#0B2540;box-shadow:0 20px 60px rgba(0,0,0,.6)}
.cp-rbar{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #17375A}.cp-rbar b{flex:1;font-size:14px}
.cp-rbox iframe{flex:1;border:none;background:#FFFFFF}
@media (max-width:1100px){.cp-hero{grid-template-columns:auto minmax(0,1fr)}.cp-cta{grid-column:1/-1}.cp-grid{grid-template-columns:1fr}.cp-modes{grid-template-columns:1fr}.cp-al li{grid-template-columns:1fr 60px 80px}.cp-al .bar,.cp-al .cnt{display:none}}

.cp-train{gap:16px!important}
.cp a.cp-today{color:#FFFFFF}
.cp-today{display:flex;align-items:center;justify-content:space-between;gap:18px;padding:18px 20px;border-radius:10px;background:radial-gradient(ellipse at 0% 0%,rgba(55,138,221,.35),transparent 60%),#10304F;box-shadow:inset 0 0 0 1px rgba(133,183,235,.3);text-decoration:none;transition:transform .15s}
a.cp-today:hover{transform:translateY(-2px)}
.cp-today.done{background:#0E2C49;box-shadow:inset 0 0 0 1px rgba(63,207,142,.3)}
.cp-today .tl{display:flex;flex-direction:column;gap:5px}
.cp-today .tl b{font-size:19px}
.cp-today .go{min-height:46px;padding:0 20px;border-radius:9px;background:#FFFFFF;color:#0B2540;font-weight:700;font-size:15px;display:flex;align-items:center;white-space:nowrap}
.cp-mode.off{opacity:.5;pointer-events:none}
.cp-states{display:flex;flex-direction:column;gap:8px}
.cp-states .sbar,.cp-tl .sbar{display:flex;gap:2px;height:8px;border-radius:4px;overflow:hidden;background:#17375A}
.cp-states i,.cp-tl .sbar i,.cp-states .lg i{display:block}
.cp-train .a{background:#85B7EB}.cp-train .c{background:#378ADD;opacity:.75}.cp-train .n{background:#24486E}
.cp-states .lg{display:flex;gap:16px;flex-wrap:wrap;font-size:12px;color:#9DBDDC}
.cp-states .lg span{display:flex;align-items:center;gap:6px}.cp-states .lg i{width:9px;height:9px;border-radius:2px}
.cp-states .lg .tot{margin-left:auto;font:700 11px 'JetBrains Mono',monospace;color:#6F8FB0}
.cp-tl{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.cp-tl li{display:grid;grid-template-columns:34px minmax(0,180px) minmax(60px,1fr) auto;gap:14px;align-items:center;padding:9px 12px;border-radius:9px;background:#0E2C49}
.cp-tl .play{width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:#17375A;color:#CFE3F7}
.cp-tl .play:hover{background:#FFFFFF;color:#0B2540}
.cp-tl .tn{display:flex;flex-direction:column;gap:2px;min-width:0}.cp-tl .tn b{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cp-tl .tn span{font-size:11px;color:#6F8FB0}
.cp-tl .sbar{height:6px}
.cp-tl .hx{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:0 9px 0 5px;border-radius:6px;border:1px solid #24486E;font-size:12px;color:#CFE3F7;white-space:nowrap}
.cp-tl .hx:hover{border-color:#85B7EB;color:#FFFFFF}.cp-tl .hx:focus-visible{outline:2px solid #85B7EB}
.cp-tl .hx em{font:700 9.5px 'JetBrains Mono',monospace;font-style:normal;padding:2px 5px;border-radius:3px;background:#F09595;color:#0B2540}
@media (max-width:700px){.cp-tl li{grid-template-columns:34px minmax(0,1fr) auto}.cp-tl .sbar{display:none}.cp-today{flex-direction:column;align-items:stretch}}
`;

/** Entraînement · réviser à plusieurs (partie avec ses amis). */
function PartyBlock({ itemId }: { itemId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const create = async () => {
    setBusy(true); setErr('');
    const { data, error } = await supabase.rpc('party_create', { p_item: itemId });
    setBusy(false);
    if (error) { setErr(/function|schema cache|PGRST/i.test(error.message) ? 'Les parties arrivent : migration 0039 à lancer.' : error.message); return; }
    window.location.href = `/partie/${data}`;
  };
  return (
    <div className="cp-io cp-party">
      <div className="cp-ioh"><span className="k">À PLUSIEURS</span><span className="cp-dim small">Révise avec tes amis, chacun sur son écran</span></div>
      <div className="cp-pa">
        <button type="button" className="cp-today pa" onClick={create} disabled={busy}>
          <span className="tl"><span className="k">PARTIE DE RÉVISION</span><b>Créer une partie et inviter des étudiants en ligne</b>
            <span className="cp-dim small">Mêmes questions en même temps, la répartition des réponses, puis un débrief.</span></span>
          <span className="go">{busy ? '…' : '▶ Créer'}</span>
        </button>
      </div>
      {err && <p className="cp-warn small">{err}</p>}
    </div>
  );
}

/** Entraînement · flashcards (question / réponse à restituer). */
function FcBlock({ fc, href }: { fc: FcOverview; href: (mode: string) => string }) {
  const fresh = Math.min(20, fc.unseen);
  const today = fc.due + fresh;
  const nextDue = fc.next_due ? new Date(`${fc.next_due}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : null;
  return (
    <div className="cp-io">
      <div className="cp-ioh"><span className="k">FLASHCARDS</span><span className="cp-dim small">{fc.total} carte{fc.total > 1 ? 's' : ''} · question / réponse</span></div>
      {today > 0 ? (
        <a href={href('jour')} className="cp-today fc">
          <span className="tl"><span className="k">FLASHCARDS · DU JOUR</span>
            <b>{[fc.due && `${fc.due} carte${fc.due > 1 ? 's' : ''} à revoir`, fresh && `${fresh} nouvelle${fresh > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</b>
            <span className="cp-dim small">Réponds de tête, retourne la carte, puis dis si c’était bon.</span></span>
          <span className="go">▶ Commencer</span>
        </a>
      ) : (
        <div className="cp-today done"><span className="tl"><span className="k">FLASHCARDS · DU JOUR</span><b>Rien à revoir aujourd&apos;hui ✓</b>
          <span className="cp-dim small">{nextDue ? `Prochaine révision ${nextDue}.` : 'Toutes les cartes sont acquises.'}</span></span></div>
      )}
      <div className="cp-modes two">
        <a href={href('tout')} className="cp-mode"><b>Toutes les cartes</b><span>Le paquet entier, dans l&apos;ordre</span></a>
        <a href={href('partiel')} className="cp-mode"><b>Veille de partiel</b><span>Tout revoir, sans toucher au planning</span></a>
      </div>
      <div className="cp-states" aria-label={`${fc.acquired} acquises, ${fc.learning} en cours, ${fc.unseen} nouvelles`}>
        <span className="sbar">{fc.acquired > 0 && <i className="a" style={{ flex: fc.acquired }} />}{fc.learning > 0 && <i className="c" style={{ flex: fc.learning }} />}{fc.unseen > 0 && <i className="n" style={{ flex: fc.unseen }} />}</span>
        <span className="lg"><span><i className="a" />{fc.acquired} acquise{fc.acquired > 1 ? 's' : ''}</span><span><i className="c" />{fc.learning} en cours</span><span><i className="n" />{fc.unseen} nouvelle{fc.unseen > 1 ? 's' : ''}</span></span>
      </div>
    </div>
  );
}

/** Entraînement · images à légender (image occlusion). */
function IoBlock({ io, href }: { io: IoOverview; href: (mode: string) => string }) {
  const fresh = Math.min(20, io.unseen);
  const today = io.due + fresh;
  const nextDue = io.next_due ? new Date(`${io.next_due}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : null;
  return (
    <div className="cp-io">
      <div className="cp-ioh"><span className="k">IMAGES À LÉGENDER</span><span className="cp-dim small">{io.images} image{io.images > 1 ? 's' : ''} · {io.total} légende{io.total > 1 ? 's' : ''} masquée{io.total > 1 ? 's' : ''}</span></div>
      {today > 0 ? (
        <a href={href('jour')} className="cp-today io">
          <span className="tl"><span className="k">IMAGE OCCLUSION · DU JOUR</span>
            <b>{[io.due && `${io.due} légende${io.due > 1 ? 's' : ''} à revoir`, fresh && `${fresh} nouvelle${fresh > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}</b>
            <span className="cp-dim small">Clique sur le masque orange, puis dis si tu avais retrouvé.</span></span>
          <span className="go">▶ Commencer</span>
        </a>
      ) : (
        <div className="cp-today done"><span className="tl"><span className="k">IMAGE OCCLUSION · DU JOUR</span><b>Rien à revoir aujourd&apos;hui ✓</b>
          <span className="cp-dim small">{nextDue ? `Prochaine révision ${nextDue}.` : 'Toutes les légendes sont acquises.'}</span></span></div>
      )}
      <div className="cp-modes two">
        <a href={href('tout')} className="cp-mode"><b>Toutes les images</b><span>Chaque légende, dans l&apos;ordre</span></a>
        <a href={href('partiel')} className="cp-mode"><b>Veille de partiel</b><span>Tout revoir, sans toucher au planning</span></a>
      </div>
      <div className="cp-states" aria-label={`${io.acquired} acquises, ${io.learning} en cours, ${io.unseen} nouvelles`}>
        <span className="sbar">{io.acquired > 0 && <i className="a" style={{ flex: io.acquired }} />}{io.learning > 0 && <i className="c" style={{ flex: io.learning }} />}{io.unseen > 0 && <i className="n" style={{ flex: io.unseen }} />}</span>
        <span className="lg"><span><i className="a" />{io.acquired} acquise{io.acquired > 1 ? 's' : ''}</span><span><i className="c" />{io.learning} en cours</span><span><i className="n" />{io.unseen} nouvelle{io.unseen > 1 ? 's' : ''}</span></span>
      </div>
    </div>
  );
}
