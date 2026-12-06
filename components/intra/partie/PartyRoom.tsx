'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { levelOf } from '@/lib/cours';
import { fileUrl, fileUrls } from '@/lib/upload';
import PdfPage from '../cours/PdfPage';
import { shapeStyle } from '../cours/IoSession';
import type { IoShape } from '@/lib/anki';
import { cleanHtml, fmtLines, plain, r2Paths, withUrls } from '@/lib/fchtml';

type Member = { id: string; pseudo: string; name: string | null; xp: number; host: boolean; ready: boolean; answered: boolean };
type Opt = { letter: string; text: string };
type State = {
  gone?: boolean; phase?: string; code?: string; item?: { id: string; title: string };
  room: { id: string; code: string; phase: 'lobby' | 'question' | 'repart' | 'correct' | 'end'; idx: number; total: number; mode: Mode;
    qcount: number; reveal: 'auto' | 'host'; pending: string | null; in_ms: number | null; rev: number; available: number; item: { id: string; title: string };
    counts?: Partial<Record<Kind, number>>; kinds?: Kind[]; qkind?: Kind | null };
  me: { id: string; host: boolean; session: string | null };
  members: Member[]; invited: string[];
  question: { id: string; stem: string; single: boolean; theme: string | null; kind: string; options: Opt[]; source: string; front_imgs?: string[];
    image?: { id: string; title: string; path: string; width: number | null; height: number | null; mode: 'all' | 'one'; masks: { id: string; ord: number; shapes: IoShape[] }[] } } | null;
  mine: string[];
  answers: { id: string; pseudo: string; selected: string[]; errors: number | null }[] | null;
  correction: { correct: string[]; correction: string | null; trap: string | null; slide: number | null;
    back?: string; back_imgs?: string[]; extra?: string | null; source?: string | null; label?: string | null } | null;
  pdf: string | null;
  summary: { idx: number; stem: string; answered: number; ok: number; kind?: Kind }[] | null;
};
type Friend = { pseudo: string; name: string | null; xp: number; where: string | null; invited: boolean; dnd?: boolean };
type Mode = 'annale' | 'entrainement' | 'fc' | 'io' | 'cartes' | 'mix';
/** Ce qu'une partie révise : flashcards, images à légender, QCM d'entraînement, annales (au choix, mélangés). */
type Kind = 'fc' | 'io' | 'qcm' | 'annale';
const KINDS: { k: Kind; label: string; one: string; many: string }[] = [
  { k: 'fc', label: 'Flashcards', one: 'flashcard', many: 'flashcards' },
  { k: 'io', label: 'Images', one: 'image à légender', many: 'images à légender' },
  { k: 'qcm', label: 'QCM', one: 'QCM', many: 'QCM' },
  { k: 'annale', label: 'Annales', one: 'question d’annales', many: 'questions d’annales' },
];
const LEGACY: Record<Mode, Kind[]> = { fc: ['fc'], io: ['io'], cartes: ['fc', 'io'], entrainement: ['qcm'], annale: ['annale'], mix: ['fc', 'io', 'qcm', 'annale'] };
const isCard = (k: string | null | undefined) => k === 'fc' || k === 'io';
const kindsTitle = (ks: Kind[]) => KINDS.filter((x) => ks.includes(x.k)).map((x) => (x.k === 'io' && ks.length === 1 ? 'Images à légender' : x.k === 'qcm' && ks.length === 1 ? 'QCM d’entraînement' : x.label)).join(' + ');
/** Numéro de diapo d'une flashcard : champ dédié, sinon « diapo 12 » écrit dans la source ou le complément. */
const slideOfFc = (c: { slide: number | null; source?: string | null; extra?: string | null }) => {
  if (c.slide) return c.slide;
  const m = `${c.source ?? ''} ${plain(c.extra ?? '')}`.match(/\bdiapos?\s*(?:n[°o]\s*)?(\d{1,4})\b/i);
  return m ? Number(m[1]) : null;
};

const COLORS = ['', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];
const ini = (m: { name: string | null; pseudo: string }) =>
  (m.name ?? '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || m.pseudo.slice(0, 2).toUpperCase();
const L = (x: string) => x.toUpperCase();

/** Partie de révision à plusieurs : salon, question, répartition, correction + débrief, fin. */
export default function PartyRoom({ code }: { code: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [s, setS] = useState<State | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [pick, setPick] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [who, setWho] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [deadline, setDeadline] = useState<number | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const applied = useRef(new Set<string>());
  const lastKey = useRef('');
  const roomId = s?.room?.id;

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('party_state', { p_code: code });
    if (error) { setErr(error.message); return; }
    const d = data as State;
    setErr('');
    setS(d);
    if (d.room) setDeadline(d.room.in_ms != null ? Date.now() + d.room.in_ms : null);
  }, [supabase, code]);

  // entrer dans la partie, puis rester à jour : temps réel + battement toutes les 3 s
  useEffect(() => {
    let alive = true;
    (async () => {
      const { error } = await supabase.rpc('party_join', { p_code: code });
      if (!alive) return;
      if (error && !/introuvable|aucune partie/i.test(error.message)) setNote(error.message);
      await load();
    })();
    const t = window.setInterval(load, 3000);
    return () => { alive = false; window.clearInterval(t); };
  }, [supabase, code, load]);
  useEffect(() => {
    if (!roomId) return;
    const ch = supabase.channel(`partie-${roomId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'party_rooms', filter: `id=eq.${roomId}` }, () => { load(); })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, roomId, load]);
  // décompte affiché ; à zéro, on redemande l'état (la base fait le passage)
  useEffect(() => {
    if (!deadline) return;
    const t = window.setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= deadline + 150) { setDeadline(null); load(); }
    }, 200);
    return () => window.clearInterval(t);
  }, [deadline, load]);
  // quitter proprement en fermant l'onglet
  useEffect(() => {
    if (!roomId) return;
    const bye = () => { supabase.rpc('party_leave', { p_room: roomId }); };
    window.addEventListener('pagehide', bye);
    return () => window.removeEventListener('pagehide', bye);
  }, [supabase, roomId]);

  const r = s?.room;
  const key = r ? `${r.id}:${r.phase}:${r.idx}` : '';
  // nouvelle question : on repart de sa réponse enregistrée
  useEffect(() => {
    if (!s?.room || key === lastKey.current) return;
    const prev = lastKey.current;
    lastKey.current = key;
    if (s.room.phase === 'question' && !prev.endsWith(`:question:${s.room.idx}`)) setPick(s.mine ?? []);
  }, [key, s]);
  // à la correction, ma réponse compte dans ma révision espacée (comme en séance seul)
  useEffect(() => {
    if (!s?.room || s.room.phase !== 'correct' || !s.me.session || !s.question || !s.mine?.length || isCard(s.question.kind)) return;
    const k = `${s.room.id}:${s.room.idx}`;
    if (applied.current.has(k)) return;
    applied.current.add(k);
    supabase.rpc('cours_answer', { p_session: s.me.session, p_question: s.question.id, p_selected: s.mine }).then(() => {});
  }, [s, supabase]);
  // le cours (diapo de la correction)
  useEffect(() => {
    if (!s?.pdf || pdfUrl) return;
    fileUrl(supabase, s.pdf).then(({ url }) => setPdfUrl(url));
  }, [s?.pdf, pdfUrl, supabase]);
  // flashcards : les images (r2:…) de la carte en cours
  useEffect(() => {
    if (!s?.room || !isCard(s.question?.kind)) return;
    const q = s.question, c = s.correction;
    const paths = [...(q?.kind === 'fc' ? r2Paths(q?.stem, c?.back, c?.extra, c?.trap) : []), ...(q?.front_imgs ?? []), ...(c?.back_imgs ?? []), ...(q?.image ? [q.image.path] : [])].filter((x) => !urls[x]);
    if (!paths.length) return;
    fileUrls(supabase, [...new Set(paths)]).then((u) => setUrls((o) => ({ ...o, ...u })));
  }, [s?.room?.mode, s?.question, s?.correction, supabase, urls]);
  // amis en ligne (salon)
  useEffect(() => {
    if (!roomId || r?.phase === 'end' || !s?.me?.host) return;
    const f = () => supabase.rpc('party_friends', { p_room: roomId }).then(({ data }) => setFriends((data ?? []) as Friend[]));
    f();
    const t = window.setInterval(f, 12000);
    return () => window.clearInterval(t);
  }, [supabase, roomId, r?.phase, s?.me?.host]);

  const act = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true);
    const { error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) setNote(error.message.replace(/^.*?: /, ''));
    else setNote('');
    await load();
  };
  const invite = async (pseudo: string) => {
    if (!roomId || !pseudo.trim()) return;
    const { error } = await supabase.rpc('party_invite', { p_room: roomId, p_pseudo: pseudo.trim() });
    if (error) setNote(error.message); else { setNote(`Invitation envoyée à ${pseudo.trim()}.`); setWho(''); }
    supabase.rpc('party_friends', { p_room: roomId }).then(({ data }) => setFriends((data ?? []) as Friend[]));
    load();
  };

  const secs = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;

  if (err && !s) return <Shell><section className="pt-pn pt-msg"><p className="pt-warn">{/fonction|function|schema cache|PGRST/i.test(err) ? 'Les parties arrivent : le bocal doit encore lancer la migration 0039_parties.sql.' : err}</p><a className="pt-ghost" href="/holygraph">← RETOUR</a></section></Shell>;
  if (!s) return <Shell><section className="pt-pn pt-msg"><p className="pt-dim">Connexion à la partie {code}…</p></section></Shell>;
  if (s.gone) {
    const back = s.item ? `/cours/${s.item.id}` : '/holygraph';
    return (
      <Shell><section className="pt-pn pt-msg">
        <span className="pt-lab">PARTIE DE RÉVISION{s.item ? ` · ${s.item.title.toUpperCase()}` : ''}</span>
        <p>{s.phase === 'end' ? 'Cette partie est terminée.' : 'Tu n’es pas (ou plus) dans cette partie. Le meneur peut t’inviter : l’invitation s’affichera ici, et « Rejoindre » te fera entrer.'}</p>
        <div className="pt-row">
          {s.phase !== 'end' && <button type="button" className="pt-go" onClick={async () => { const { error } = await supabase.rpc('party_join', { p_code: code }); if (error) setNote(error.message); load(); }}>REJOINDRE LA PARTIE ›</button>}
          <a className="pt-ghost" href={back}>RETOUR AU PROJET</a>
        </div>
        {note && <p className="pt-warn">{note}</p>}
      </section></Shell>
    );
  }
  if (!r) return null;

  const color = (id: string) => COLORS[Math.max(0, s.members.findIndex((m) => m.id === id)) % COLORS.length];
  const hex = (m: Member | { id: string; pseudo: string; name: string | null }, size?: number, cls = '') =>
    <span className={`hx ${color(m.id)} ${cls}`} style={size ? { ['--s' as string]: `${size}px` } : undefined}>{ini(m)}</span>;
  const meM = s.members.find((m) => m.id === s.me.id);
  const host = s.me.host;
  const n = s.members.length;
  const nAns = s.members.filter((m) => m.answered).length;
  const nReady = s.members.filter((m) => m.ready).length;
  const back = `/cours/${r.item.id}`;
  const kinds: Kind[] = r.kinds?.length ? r.kinds : LEGACY[r.mode] ?? ['fc'];
  const fc = kinds.every(isCard);   // que des cartes : on parle de « cartes »
  const html = (h: string | null | undefined, lines = false) => ({ __html: withUrls(lines ? fmtLines(cleanHtml(h ?? '')) : cleanHtml(h ?? ''), urls) });
  const imgs = (l: string[] | undefined) => (l?.length ? <div className="pt-imgs">{l.map((p) => (urls[p] ? <img key={p} src={urls[p]} alt="" /> : null))}</div> : null);
  const again = async () => {
    const pseudos = s.members.filter((m) => m.id !== s.me.id).map((m) => m.pseudo);
    const { data, error } = await supabase.rpc('party_create', { p_item: r.item.id, p_mode: null, p_invite: pseudos, p_kinds: kinds });
    if (error) setNote(error.message); else window.location.href = `/partie/${data}`;
  };
  const top = (
    <div className="pt-top">
      <button type="button" className="pt-quit" onClick={async () => { await supabase.rpc('party_leave', { p_room: r.id }); window.location.href = back; }} aria-label="Quitter la partie">✕</button>
      <div className="pt-tt"><span className="pt-lab">PARTIE DE RÉVISION · {r.item.title.toUpperCase()}</span>
        <h1>{kindsTitle(kinds) || 'Révision'} · {r.total} {fc ? 'carte' : 'question'}{r.total > 1 ? 's' : ''}{r.phase !== 'lobby' && r.phase !== 'end' ? ` · ${fc ? 'carte' : 'question'} ${r.idx + 1}` : ''}</h1></div>
      <span className="pt-sp" />
      <span className="pt-live" title="Mis à jour en direct chez tout le monde"><i />EN DIRECT</span>
    </div>
  );

  /* ---------------- salon ---------------- */
  if (r.phase === 'lobby') {
    const others = s.members.filter((m) => !m.host);
    const allReady = others.every((m) => m.ready);
    return (
      <Shell>
        {top}
        <div className="pt-lobby">
          <div className="pt-col">
            <div className="pt-slots">
              {s.members.map((m) => (
                <div key={m.id} className={`pt-slot ${m.host || m.ready ? 'ready' : 'wait'}`}>
                  <span className="hxw">{m.host && <span className="crown">♛</span>}{hex(m, 96)}<span className="lv">{levelOf(m.xp).level}</span></span>
                  <span className="nm">{m.pseudo}{m.id === s.me.id ? ' (toi)' : ''}</span>
                  <span className="sub">{m.host ? 'Meneur' : `Niveau ${levelOf(m.xp).level}`}</span>
                  <span className="st">{m.host ? '♛ MENEUR' : m.ready ? '✓ PRÊT' : 'PAS PRÊT'}</span>
                </div>
              ))}
              {s.invited.map((p) => (
                <div key={p} className="pt-slot inv"><span className="hx dim" style={{ ['--s' as string]: '96px' }}>{p.slice(0, 2).toUpperCase()}</span><span className="nm">{p}</span><span className="sub">Invitation envoyée…</span><span className="st">EN ATTENTE</span></div>
              ))}
              {Array.from({ length: n + s.invited.length >= 8 ? 0 : Math.max(1, 5 - n - s.invited.length) }).map((_, i) => (
                <div key={`e${i}`} className="pt-slot empty"><b>+</b><span>Invite un ami</span></div>
              ))}
            </div>
            <div className="pt-pn">
              <span className="pt-lab">{host ? 'RÉGLAGES · TU ES LE MENEUR' : 'RÉGLAGES DU MENEUR'}</span>
              <div className="pt-set">
                <div className="pt-what"><span className="pt-k">RÉVISER · COCHE UN OU PLUSIEURS TYPES</span>
                  <div className="pt-badges" role="group" aria-label="Ce qu’on révise">
                    {KINDS.map(({ k, label }) => {
                      const n = r.counts?.[k] ?? 0;
                      const on = kinds.includes(k);
                      const toggle = () => act('party_kinds', { p_room: r.id, p_kinds: on ? kinds.filter((x) => x !== k) : [...kinds, k] });
                      return (
                        <button key={k} type="button" role="checkbox" aria-checked={on} className={`pt-badge ${on ? 'on' : ''}`}
                          disabled={!host || busy || (n === 0 && !on) || (on && kinds.length === 1)}
                          title={n === 0 ? 'Rien de ce type en ligne dans ce projet' : on && kinds.length === 1 ? 'Il faut au moins un type' : undefined}
                          onClick={toggle}>
                          <span className="bx" aria-hidden="true">{on ? '✓' : ''}</span><b>{label}</b><em>{n}</em>
                        </button>
                      );
                    })}
                  </div>
                  <small>{r.available} {fc ? 'carte' : 'question'}{r.available > 1 ? 's' : ''} au choix{kinds.length > 1 ? ', mélangées' : ''}. Celles que le groupe a le moins vues passent en premier.{!host ? ' Seul le meneur choisit.' : ''}</small>
                </div>
                <div><span className="pt-k">NOMBRE</span><div className="pt-seg">
                  {[5, 10, 20].map((k) => <button key={k} type="button" className={r.qcount === k ? 'on' : ''} disabled={!host || busy} onClick={() => act('party_settings', { p_room: r.id, p_mode: null, p_qcount: k, p_reveal: null })}>{k}</button>)}
                </div><small>{fc ? 'Compte 1 à 2 minutes par carte avec le débrief.' : kinds.some(isCard) ? '1 à 2 minutes par carte, 3 à 5 par QCM, débrief compris.' : 'Compte 3 à 5 minutes par question avec le débrief.'}</small></div>
                <div><span className="pt-k">RÉVÉLATION</span><div className="pt-seg">
                  <button type="button" className={r.reveal === 'auto' ? 'on' : ''} disabled={!host || busy} onClick={() => act('party_settings', { p_room: r.id, p_mode: null, p_qcount: null, p_reveal: 'auto' })}>Auto · 3 s</button>
                  <button type="button" className={r.reveal === 'host' ? 'on' : ''} disabled={!host || busy} onClick={() => act('party_settings', { p_room: r.id, p_mode: null, p_qcount: null, p_reveal: 'host' })}>Le meneur</button>
                </div><small>{fc ? (r.reveal === 'auto' ? 'Quand chacun a sa réponse en tête, la carte se retourne après 3 s.' : 'Le meneur retourne la carte quand le groupe est prêt.') : kinds.some(isCard) ? (r.reveal === 'auto' ? 'Dès que tout le monde a répondu, la suite arrive après 3 s : la carte se retourne, ou la répartition puis la correction d’un QCM.' : 'Le meneur fait avancer chaque question quand le groupe est prêt.') : r.reveal === 'auto' ? 'Quand tout le monde a répondu : la répartition après 3 s, puis la correction 3 s plus tard.' : 'Le meneur affiche la répartition, puis la correction, quand le groupe est prêt.'}</small></div>
              </div>
            </div>
            <div className="pt-launch">
              {note && <span className="pt-note">{note}</span>}
              {host ? (
                <>
                  <span className="pt-note">{n < 2 ? 'Il faut au moins 2 joueurs prêts : invite quelqu’un pour lancer la partie.' : allReady ? 'Tout le monde est prêt.' : `En attente : ${others.filter((m) => !m.ready).map((m) => m.pseudo).join(', ')}.`}</span>
                  <button type="button" className="pt-go" disabled={busy || n < 2 || !allReady || r.available === 0} onClick={() => act('party_start', { p_room: r.id })}>LANCER LA PARTIE ›</button>
                </>
              ) : (
                <>
                  <span className="pt-note">Le meneur lance la partie quand tout le monde est prêt.</span>
                  <button type="button" className={`pt-go ${meM?.ready ? 'green' : ''}`} disabled={busy} onClick={() => act('party_ready', { p_room: r.id, p_ready: !meM?.ready })}>{meM?.ready ? '✓ PRÊT' : 'JE SUIS PRÊT'}</button>
                </>
              )}
            </div>
          </div>
          {host ? <aside className="pt-pn pt-friends">
            <span className="pt-lab">INVITER DES ÉTUDIANTS EN LIGNE · {friends.length}</span>
            {!friends.length && <p className="pt-dim small">Personne d’autre en ligne pour l’instant.</p>}
            <ul>{friends.map((f) => (
              <li key={f.pseudo} className={f.dnd ? 'dnd' : ''}><span className="hx" style={{ ['--s' as string]: '38px' }}>{ini(f)}</span>
                <div className="who"><b>{f.pseudo}</b><span>{f.dnd ? 'Ne pas déranger' : f.where ? <><i>●</i> sur {f.where}</> : <><i>●</i> en ligne</>}</span></div>
                {!f.dnd && <button type="button" className={`pt-btn ${f.invited ? 'sent' : 'on'}`} disabled={f.invited} onClick={() => invite(f.pseudo)}>{f.invited ? 'Invité' : 'Inviter'}</button>}</li>
            ))}</ul>
            <form className="pt-inv" onSubmit={(e) => { e.preventDefault(); invite(who); }}>
              <input value={who} onChange={(e) => setWho(e.target.value)} placeholder="Inviter par pseudo" aria-label="Pseudo à inviter" />
              <button type="submit" className="pt-btn on" disabled={!who.trim()}>Inviter</button>
            </form>
            <p className="pt-dim small">L’invitation s’affiche aussitôt chez l’étudiant, où qu’il soit dans l’intra. Quelqu’un qui quitte la partie peut être réinvité, même en cours de partie.</p>
          </aside> : <aside className="pt-pn"><span className="pt-lab">INVITATIONS</span><p className="pt-dim small">C’est le meneur qui invite les étudiants en ligne.</p></aside>}
        </div>
      </Shell>
    );
  }

  /* ---------------- fin ---------------- */
  if (r.phase === 'end') {
    const sum = s.summary ?? [];
    const split = sum.filter((x) => x.ok < x.answered);
    return (
      <Shell>
        {top}
        <section className="pt-pn pt-end">
          <span className="pt-lab">PARTIE TERMINÉE</span>
          <h2>{sum.length} {fc ? 'carte' : 'question'}{sum.length > 1 ? 's' : ''} révisée{sum.length > 1 ? 's' : ''} ensemble</h2>
          <p className="pt-dim">{fc ? 'Chacun garde ses « Bon » et « Encore » dans sa révision espacée : les cartes « Encore » reviendront dans ta révision du jour.' : kinds.some(isCard) ? 'Chacun garde ses réponses et ses « Bon » / « Encore » dans sa révision espacée : ce que tu as raté revient dans ta révision du jour.' : 'Chacun garde ses réponses dans sa révision espacée : les questions ratées reviendront dans ta révision du jour.'}</p>
          {split.length > 0 && (
            <div className="pt-split"><span className="pt-lab a">{fc ? 'LES CARTES QUI ONT DIVISÉ' : 'LES QUESTIONS QUI ONT DIVISÉ'}</span>
              <ul>{split.map((x) => { const c = x.kind ? isCard(x.kind) : fc; return <li key={x.idx}><b>{c ? 'C' : 'Q'}{x.idx + 1}</b><span>{plain(x.stem)}</span><em>{x.ok}/{x.answered} {c ? 'bon' : 'juste'}</em></li>; })}</ul></div>
          )}
          <div className="pt-row">
            <button type="button" className="pt-go" onClick={again}>REJOUER AVEC LE MÊME GROUPE</button>
            <a className="pt-ghost" href={back}>RETOUR AU PROJET</a>
          </div>
          {note && <p className="pt-warn">{note}</p>}
        </section>
      </Shell>
    );
  }

  /* ---------------- question / répartition / correction ---------------- */
  const q = s.question;
  if (!q) return null;

  /* ---------------- flashcards : réponse de tête → carte retournée → chacun dit Bon / Encore ---------------- */
  if (isCard(q.kind)) {
    const mine = s.mine ?? [];
    const grade = mine[0] === 'ok' || mine[0] === 'ko' ? mine[0] : null;
    const ans = s.answers ?? [];
    const gradeOf = (id: string) => { const g = ans.find((a) => a.id === id)?.selected?.[0]; return g === 'ok' || g === 'ko' ? g : null; };
    const fcorr = s.correction;
    const isIo = q.kind === 'io';
    const slide = fcorr ? (isIo ? fcorr.slide : slideOfFc({ slide: fcorr.slide, source: fcorr.source, extra: fcorr.extra })) : null;
    const ko = s.members.filter((m) => gradeOf(m.id) === 'ko').map((m) => m.pseudo);
    return (
      <Shell>
        {top}
        <div className="pt-pn pt-party">
          {s.members.map((m) => {
            const g = gradeOf(m.id);
            const st = r.phase === 'question' ? (m.answered ? 'lock' : 'think') : g === 'ok' ? 'lock' : g === 'ko' ? 'ko' : 'think';
            const lab = r.phase === 'question' ? (m.answered ? '✓ EN TÊTE' : 'RÉFLÉCHIT…') : g === 'ok' ? '✓ BON' : g === 'ko' ? '↺ ENCORE' : 'COMPARE…';
            return <div key={m.id} className={`p ${st}`}>{hex(m, 44)}<div className="t"><b>{m.pseudo}{m.host ? ' ♛' : ''}</b><span>{lab}</span></div></div>;
          })}
          <span className="pt-sp" />
          {host && <InviteMenu friends={friends} onInvite={invite} />}
          <div className="cnt"><b>{r.phase === 'correct' ? `${nReady} / ${n}` : `${nAns} / ${n}`}</b><span>{r.phase === 'correct' ? 'ont noté' : 'ont leur réponse'}</span></div>
        </div>
        <div className="pt-arena">
          <main className="pt-main">
            <section className="pt-sheet">
              <div className="pt-meta"><span className="chip b">CARTE {r.idx + 1} / {r.total}</span><span className={`chip ${isIo ? 'o' : ''}`}>{isIo ? 'IMAGE OCCLUSION' : 'FLASHCARD'}</span>{q.theme && <span className="chip">{q.theme.toUpperCase()}</span>}</div>
              {isIo && q.image ? (
                <>
                  <p className="pt-ioq">Retrouve la structure masquée en <b>orange</b> · {q.image.title}</p>
                  <div className="pt-ioimg">
                    {urls[q.image.path] ? <img src={urls[q.image.path]} alt={q.image.title} draggable={false} /> : <div className="miss">Chargement de l’image…</div>}
                    {q.image.masks.filter((mk) => mk.id !== q.id && q.image!.mode === 'all').flatMap((mk) => mk.shapes.map((sh, k) => <span key={`${mk.id}-${k}`} className="mask other" style={shapeStyle(sh)} aria-hidden="true" />))}
                    {(q.image.masks.find((mk) => mk.id === q.id)?.shapes ?? []).map((sh, k) => <span key={k} className={`mask ${r.phase === 'correct' ? 'open' : 'target'}`} style={shapeStyle(sh)} aria-hidden="true">{r.phase !== 'correct' && k === 0 ? '?' : ''}</span>)}
                  </div>
                </>
              ) : (
                <>
                  <span className="pt-fk">QUESTION</span>
                  <div className="pt-front" dangerouslySetInnerHTML={html(q.stem)} />
                  {imgs(q.front_imgs)}
                </>
              )}
              {r.phase === 'correct' && fcorr && isIo ? (
                <div className="pt-back io">
                  <span className="pt-fk ok">RÉPONSE</span>
                  <b className="pt-iolab">{fcorr.label || 'Regarde la légende dévoilée'}</b>
                  {fcorr.extra && <p className="pt-ionote">{fcorr.extra}</p>}
                </div>
              ) : r.phase === 'correct' && fcorr ? (
                <div className="pt-back">
                  <span className="pt-fk ok">RÉPONSE</span>
                  <div className="pt-backtx" dangerouslySetInnerHTML={html(fcorr.back, true)} />
                  {imgs(fcorr.back_imgs)}
                  {fcorr.trap && <div className="pt-trap"><span>⚠ PIÈGE</span><div dangerouslySetInnerHTML={html(fcorr.trap, true)} /></div>}
                  {fcorr.extra && <div className="pt-expl" dangerouslySetInnerHTML={html(fcorr.extra, true)} />}
                  {fcorr.source && <span className="pt-src">{fcorr.source}</span>}
                </div>
              ) : <div className="pt-hidden">La réponse s’affichera ici, en même temps pour tout le monde.</div>}
            </section>
            {r.phase === 'question' ? (
              <div className="pt-lockbar">
                {mine.length ? <><span className="pt-locked">✓ TU AS TA RÉPONSE EN TÊTE</span>
                  <button type="button" className="pt-link" disabled={busy} onClick={() => act('party_answer', { p_room: r.id, p_selected: [] })}>Je réfléchis encore</button></>
                  : <button type="button" className="pt-go" disabled={busy} onClick={() => act('party_answer', { p_room: r.id, p_selected: ['x'] })}>J’AI MA RÉPONSE EN TÊTE ›</button>}
                <span className="pt-note">{isIo ? 'Trouve la légende de tête. Le masque se lève quand tout le monde est prêt.' : 'Réponds de tête, sans rien écrire. La carte se retourne quand tout le monde est prêt.'}</span>
              </div>
            ) : (
              <div className="pt-fb">
                <button type="button" className={`g again ${grade === 'ko' ? 'on' : ''}`} disabled={busy} onClick={() => act('party_grade', { p_room: r.id, p_ok: false })}><b>ENCORE ✕</b><span>je ne l’avais pas</span></button>
                <button type="button" className={`g easy ${grade === 'ok' ? 'on' : ''}`} disabled={busy} onClick={() => act('party_grade', { p_room: r.id, p_ok: true })}><b>BON ✓</b><span>je l’avais</span></button>
              </div>
            )}
          </main>
          <aside className="pt-side">
            {r.phase === 'question' && (
              <>
                <section className="pt-pn"><span className="pt-lab">{nAns >= n ? 'TOUT LE MONDE EST PRÊT' : `EN ATTENTE DE ${s.members.filter((m) => !m.answered).map((m) => m.pseudo.toUpperCase()).join(', ')}`}</span>
                  <div className="dial" style={{ ['--p' as string]: `${(nAns / Math.max(1, n)) * 100}%` }}><b>{nAns}/{n}</b><span>ont leur réponse</span></div>
                  {r.pending === 'repart' && secs != null ? <div className="pt-count"><b>{secs}</b><span>La carte<br />se retourne dans…</span></div>
                    : <span className="pt-note">{r.reveal === 'auto' ? 'Dès que tout le monde a sa réponse, la carte se retourne après 3 secondes.' : 'Le meneur retourne la carte quand le groupe est prêt.'}</span>}
                </section>
                {host && <section className="pt-pn"><span className="pt-lab a">MENEUR</span>
                  <button type="button" className="pt-btn on big" disabled={busy} onClick={() => act('party_host', { p_room: r.id, p_action: 'repart' })}>{nAns >= n ? 'Retourner la carte' : 'Retourner sans attendre'}</button>
                  <span className="pt-note">Pour ne pas bloquer le groupe si quelqu’un s’absente.</span></section>}
              </>
            )}
            {r.phase === 'correct' && (
              <>
                <section className="pt-pn"><span className="pt-lab">{ko.length ? 'DÉBRIEF' : 'LE GROUPE'}</span>
                  <span className="pt-note">{ko.length ? `${ko.join(' et ')} ${ko.length > 1 ? 'ont' : 'a'} dit « Encore » : c’est le moment de ${ko.length > 1 ? 'leur' : 'lui'} expliquer.` : 'Chacun dit honnêtement s’il avait la réponse, puis on passe à la suivante.'}</span>
                  <div className="pt-res">
                    {s.members.map((m) => { const g = gradeOf(m.id); return <div key={m.id} className={`r ${g === 'ok' ? 'y' : g === 'ko' ? 'n' : 'z'}`}>{hex(m, 30)}<div><b>{m.pseudo}</b></div><em>{g === 'ok' ? '✓ BON' : g === 'ko' ? '↺ ENCORE' : '…'}</em></div>; })}
                  </div>
                  {r.pending === 'next' && secs != null ? <div className="pt-count"><b>{secs}</b><span>Carte suivante<br />dans…</span></div>
                    : <span className="pt-note">{nReady} / {n} ont noté{grade ? ' · tu peux encore changer d’avis' : ''}</span>}
                  {host && r.pending !== 'next' && <button type="button" className="pt-link" onClick={() => act('party_host', { p_room: r.id, p_action: 'next' })}>{r.idx + 1 >= r.total ? 'Terminer la partie' : 'Passer à la suite sans attendre'}</button>}
                </section>
                {pdfUrl && slide ? (
                  <section className="pt-pn"><span className="pt-lab">DANS LE COURS · DIAPO {slide}</span>
                    <button type="button" className="pt-slide" onClick={() => setBig(true)} aria-label={`Agrandir la diapo ${slide}`}><PdfPage url={pdfUrl} page={slide} width={900} /></button>
                    <a className="pt-link" href={`${pdfUrl}#page=${slide}`} target="_blank" rel="noreferrer">Ouvrir le PDF à cette page ↗</a>
                  </section>
                ) : null}
                <span className="pt-note">Ton « Bon » ou « Encore » compte dans ta révision espacée, comme seul.</span>
              </>
            )}
            {note && <p className="pt-warn">{note}</p>}
          </aside>
        </div>
        {big && pdfUrl && slide ? (
          <div className="pt-zoom" role="dialog" aria-label="Diapo du cours" onClick={() => setBig(false)}>
            <div onClick={(e) => e.stopPropagation()}><PdfPage url={pdfUrl} page={slide} width={1500} /></div>
          </div>
        ) : null}
      </Shell>
    );
  }
  const answers = s.answers ?? [];
  const byLetter = (l: string) => answers.filter((a) => a.selected.includes(l));
  const corr = s.correction;
  const good = new Set(corr?.correct ?? []);
  const locked = s.mine ?? [];
  const same = locked.length === pick.length && locked.every((x) => pick.includes(x));
  const toggle = (l: string) => {
    if (r.phase !== 'question') return;
    setPick((p) => (q.single ? [l] : p.includes(l) ? p.filter((x) => x !== l) : [...p, l].sort()));
  };
  const party = (
    <div className="pt-pn pt-party">
      {s.members.map((m) => {
        const st = r.phase === 'question' ? (m.answered ? 'lock' : 'think') : r.phase === 'repart' ? 'lock' : (m.ready ? 'arm' : 'talk');
        const lab = { lock: '✓ A RÉPONDU', think: 'RÉFLÉCHIT…', arm: '✓ RÉARMÉ', talk: 'EN DÉBRIEF' }[st];
        return <div key={m.id} className={`p ${st}`}>{hex(m, 44)}<div className="t"><b>{m.pseudo}{m.host ? ' ♛' : ''}</b><span>{r.phase === 'repart' && !m.answered ? 'SANS RÉPONSE' : lab}</span></div></div>;
      })}
      <span className="pt-sp" />
      {host && <InviteMenu friends={friends} onInvite={invite} />}
      <div className="cnt"><b>{r.phase === 'correct' ? `${nReady} / ${n}` : `${nAns} / ${n}`}</b><span>{r.phase === 'correct' ? 'ont réarmé' : 'ont répondu'}</span></div>
    </div>
  );
  const errText = (a: { selected: string[] }) => {
    const extra = a.selected.filter((x) => !good.has(x)).map(L), miss = [...good].filter((x) => !a.selected.includes(x)).map(L);
    return [extra.length && `a coché ${extra.join(', ')}`, miss.length && `a oublié ${miss.join(', ')}`].filter(Boolean).join(' · ');
  };
  const divides = q.options.filter((o) => { const k = byLetter(o.letter).length; return k > 0 && k < answers.length; });

  return (
    <Shell>
      {top}
      {r.phase === 'correct' && (
        <div className="pt-sas">
          <div className="tx"><span className="pt-lab">SAS DE DÉBRIEF</span><b>Prenez le temps d’en parler</b>
            <span>{(() => { const ko = answers.filter((a) => (a.errors ?? 0) > 0).map((a) => a.pseudo); return ko.length ? `${ko.join(' et ')} ${ko.length > 1 ? 'se sont trompés' : 's’est trompé'} : c’est le moment de s’expliquer la notion.` : 'Tout le monde a juste : vérifiez que c’était pour les bonnes raisons.'; })()}</span></div>
          <div className="arm">{s.members.map((m) => <div key={m.id} className={`a ${m.ready ? 'y' : 'n'}`}>{hex(m, 42)}<span>{m.ready ? 'RÉARMÉ' : 'DÉBRIEF'}</span></div>)}</div>
          <div className="go">
            <button type="button" className={`pt-go ${meM?.ready ? 'green' : ''}`} disabled={busy} onClick={() => act('party_ready', { p_room: r.id, p_ready: !meM?.ready })}>{meM?.ready ? '✓ RÉARMÉ' : 'RÉARMER ›'}</button>
            <span className="pt-note">{r.pending === 'next' && secs != null ? `Question suivante dans ${secs} s…` : `${nReady} / ${n} prêts${host ? ' · tu peux passer à la suite' : ''}`}</span>
            {host && r.pending !== 'next' && <button type="button" className="pt-link" onClick={() => act('party_host', { p_room: r.id, p_action: 'next' })}>{r.idx + 1 >= r.total ? 'Terminer la partie' : 'Passer à la suite sans attendre'}</button>}
          </div>
        </div>
      )}
      {r.phase !== 'correct' && party}
      <div className="pt-arena">
        <main className="pt-main">
          <section className="pt-sheet">
            <div className="pt-meta"><span className="chip b">QUESTION {r.idx + 1} / {r.total}</span><span className="chip">{q.source}</span>{q.theme && <span className="chip">{q.theme.toUpperCase()}</span>}<span className="chip">{q.single ? 'UNE SEULE RÉPONSE' : 'PLUSIEURS RÉPONSES'}</span></div>
            <p className="pt-stem">{q.stem}</p>
            <ul className="pt-opts">
              {q.options.map((o) => {
                const who = byLetter(o.letter);
                const cls = r.phase === 'question' ? (pick.includes(o.letter) ? 'me' : '')
                  : r.phase === 'repart' ? (locked.includes(o.letter) ? 'me' : '')
                  : good.has(o.letter) ? 'ok' : who.length ? 'ko' : 'no';
                return (
                  <li key={o.letter}>
                    <button type="button" className={`pt-opt ${cls}`} onClick={() => toggle(o.letter)} disabled={r.phase !== 'question'} role={q.single ? 'radio' : 'checkbox'} aria-checked={pick.includes(o.letter)}>
                      <span className="l">{L(o.letter)}</span><span className="tx">{o.text}</span>
                      {r.phase !== 'question' && <span className="who">{who.map((a) => <span key={a.id} title={a.pseudo}>{hex({ id: a.id, pseudo: a.pseudo, name: s.members.find((m) => m.id === a.id)?.name ?? null }, 28)}</span>)}<span className="n">{who.length}/{answers.length}</span>
                        {r.phase === 'correct' && <span className="tag">{good.has(o.letter) ? 'VRAI' : 'FAUX'}</span>}</span>}
                      {r.phase !== 'question' && answers.length > 0 && <span className="bar" style={{ width: `${(who.length / answers.length) * 100}%` }} />}
                    </button>
                  </li>
                );
              })}
            </ul>
            {r.phase === 'correct' && corr?.correction && <div className="pt-expl">{corr.correction}</div>}
            {r.phase === 'correct' && corr?.trap && <div className="pt-trap"><span>⚠ PIÈGE</span>{corr.trap}</div>}
          </section>
          {r.phase === 'question' && (
            <div className="pt-lockbar">
              {locked.length > 0 && same ? <span className="pt-locked">✓ RÉPONSE ENVOYÉE · {locked.map(L).join(' ')}</span>
                : <button type="button" className="pt-go" disabled={busy || !pick.length} onClick={() => act('party_answer', { p_room: r.id, p_selected: pick })}>{locked.length ? 'ENVOYER MA NOUVELLE RÉPONSE' : 'VALIDER MA RÉPONSE'} ›</button>}
              <span className="pt-note">{locked.length ? 'Tu peux encore changer d’avis jusqu’à la révélation.' : 'Personne ne voit ta réponse avant la révélation.'}</span>
            </div>
          )}
        </main>
        <aside className="pt-side">
          {r.phase === 'question' && (
            <>
              <section className="pt-pn"><span className="pt-lab">{nAns >= n ? 'TOUT LE MONDE A RÉPONDU' : `EN ATTENTE DE ${s.members.filter((m) => !m.answered).map((m) => m.pseudo.toUpperCase()).join(', ')}`}</span>
                <div className="dial" style={{ ['--p' as string]: `${(nAns / Math.max(1, n)) * 100}%` }}><b>{nAns}/{n}</b><span>ont répondu</span></div>
                {r.pending === 'repart' && secs != null ? <div className="pt-count"><b>{secs}</b><span>La répartition<br />s’affiche dans…</span></div>
                  : <span className="pt-note">{r.reveal === 'auto' ? 'Dès que tout le monde a répondu, la répartition s’affiche après 3 secondes.' : 'Le meneur affiche la répartition quand le groupe est prêt.'}</span>}
              </section>
              {host && <section className="pt-pn"><span className="pt-lab a">MENEUR</span>
                <button type="button" className="pt-btn on big" disabled={busy || nAns === 0} onClick={() => act('party_host', { p_room: r.id, p_action: 'repart' })}>{nAns >= n ? 'Afficher la répartition' : 'Révéler sans attendre'}</button>
                <span className="pt-note">Pour ne pas bloquer le groupe si quelqu’un s’absente.</span></section>}
            </>
          )}
          {r.phase === 'repart' && (
            <>
              {r.pending === 'correct' && secs != null && <div className="pt-count"><b>{secs}</b><span>La correction<br />s’affiche dans…</span></div>}
              <section className="pt-pn"><span className="pt-lab">CE QUI DIVISE</span>
                {divides.length ? <ul className="pt-div">{divides.map((o) => { const w = byLetter(o.letter); return <li key={o.letter}><b>{L(o.letter)}</b> : {w.length} sur {answers.length} l’ont coché{w.length === 1 ? ` (${w[0].pseudo})` : ''}.</li>; })}</ul>
                  : <span className="pt-note">Tout le monde a coché la même chose.</span>}
              </section>
              {host && r.reveal === 'host' && <section className="pt-pn"><span className="pt-lab a">MENEUR</span>
                <button type="button" className="pt-btn on big" disabled={busy} onClick={() => act('party_host', { p_room: r.id, p_action: 'correct' })}>Afficher la correction</button>
                <span className="pt-note">Quand le groupe a fini d’en parler.</span></section>}
            </>
          )}
          {r.phase === 'correct' && (
            <>
              <section className="pt-pn"><span className="pt-lab">LES RÉPONSES DU GROUPE</span>
                <div className="pt-res">
                  {s.members.map((m) => {
                    const a = answers.find((x) => x.id === m.id);
                    const ok = a && (a.errors ?? 0) === 0;
                    return <div key={m.id} className={`r ${a ? (ok ? 'y' : 'n') : 'z'}`}>{hex(m, 30)}<div><b>{m.pseudo}</b> <span>{a ? a.selected.map(L).join(' ') : 'pas de réponse'}{a && !ok ? ` · ${errText(a)}` : ''}</span></div>
                      <em>{!a ? '—' : ok ? '✓ JUSTE' : `✕ ${a.errors} ERREUR${(a.errors ?? 0) > 1 ? 'S' : ''}`}</em></div>;
                  })}
                </div>
              </section>
              {pdfUrl && corr?.slide ? (
                <section className="pt-pn"><span className="pt-lab">DANS LE COURS · DIAPO {corr.slide}</span>
                  <button type="button" className="pt-slide" onClick={() => setBig(true)} aria-label={`Agrandir la diapo ${corr.slide}`}><PdfPage url={pdfUrl} page={corr.slide} width={900} /></button>
                  <a className="pt-link" href={`${pdfUrl}#page=${corr.slide}`} target="_blank" rel="noreferrer">Ouvrir le PDF à cette page ↗</a>
                </section>
              ) : null}
              <span className="pt-note">Ta réponse compte dans ta révision espacée, comme en séance seul.</span>
            </>
          )}
          {note && <p className="pt-warn">{note}</p>}
        </aside>
      </div>
      {big && pdfUrl && corr?.slide ? (
        <div className="pt-zoom" role="dialog" aria-label="Diapo du cours" onClick={() => setBig(false)}>
          <div onClick={(e) => e.stopPropagation()}><PdfPage url={pdfUrl} page={corr.slide} width={1500} /></div>
        </div>
      ) : null}
    </Shell>
  );
}

/** En cours de partie, le meneur peut (ré)inviter un étudiant en ligne. */
function InviteMenu({ friends, onInvite }: { friends: Friend[]; onInvite: (p: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pt-im">
      <button type="button" className="pt-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>+ Inviter</button>
      {open && (
        <div className="pt-im-m" role="menu">
          <form className="pt-inv" onSubmit={(e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('p') as HTMLInputElement).value; if (v.trim()) { onInvite(v); setOpen(false); } }}>
            <input name="p" placeholder="Pseudo" aria-label="Pseudo à inviter" /><button type="submit" className="pt-btn on">OK</button>
          </form>
          {!friends.length && <p className="pt-dim small">Personne d’autre en ligne.</p>}
          {friends.map((f) => (
            <button key={f.pseudo} type="button" role="menuitem" disabled={f.invited} onClick={() => { onInvite(f.pseudo); setOpen(false); }}>
              <b>{f.pseudo}</b><span>{f.invited ? 'invité' : f.where ?? 'en ligne'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="pt"><style>{CSS}</style>{children}</div>;
}

const CSS = `
.pt{position:relative;color:#EAF3FC;font-family:Inter,system-ui,sans-serif;display:flex;flex-direction:column;gap:16px;padding:4px 0 30px}
.pt-lab{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#85B7EB}.pt-lab.a{color:#FAC775}
.pt-k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#9DBDDC}
.pt-pn{background:rgba(11,37,64,.9);box-shadow:inset 0 0 0 1px #17375A;padding:16px 18px;display:flex;flex-direction:column;gap:12px;clip-path:polygon(0 0,calc(100% - 16px) 0,100% 16px,100% 100%,16px 100%,0 calc(100% - 16px))}
.pt-msg{max-width:640px;margin:40px auto;align-items:flex-start;gap:16px!important;padding:26px!important}
.pt-msg p{margin:0;font-size:16px;line-height:1.5}
.pt-row{display:flex;gap:12px;flex-wrap:wrap;align-items:center}
.pt-dim{color:#9DBDDC;margin:0}.pt-dim.small,.small{font-size:12.5px}.pt-dim .w{color:#FFFFFF;font-family:'JetBrains Mono',monospace;letter-spacing:.12em}
.pt-dim code{font-family:'JetBrains Mono',monospace;color:#CFE3F7}
.pt-warn{color:#F5C77E;font-size:13.5px;margin:0}
.pt-note{font-size:12.5px;color:#9DBDDC;line-height:1.45}
.pt-sp{flex:1}
.pt-top{display:flex;align-items:center;gap:16px}
.pt-tt{display:flex;flex-direction:column;gap:4px;min-width:0}
.pt-top h1{margin:0;font:700 21px 'Space Grotesk',Inter,sans-serif}
.pt-quit{width:38px;height:38px;flex:none;background:transparent;border:1px solid #24486E;color:#9DBDDC;cursor:pointer;font-size:14px}
.pt-quit:hover{border-color:#E24B4A;color:#FFFFFF}
.pt-live{display:inline-flex;align-items:center;gap:8px;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#7FD3A8}
.pt-live i{width:8px;height:8px;border-radius:50%;background:#3FCF8E;box-shadow:0 0 10px #3FCF8E;animation:ptpulse 1.6s infinite}
.pt-im{position:relative}
.pt-im-m{position:absolute;right:0;top:calc(100% + 6px);z-index:20;min-width:230px;max-height:300px;overflow:auto;padding:8px;background:#0B2540;box-shadow:inset 0 0 0 1px #24486E,0 16px 40px rgba(0,0,0,.5);display:flex;flex-direction:column;gap:4px}
.pt-im-m button{display:flex;justify-content:space-between;gap:10px;align-items:center;padding:8px 10px;background:transparent;border:none;color:#EAF3FC;cursor:pointer;text-align:left;font:500 13px Inter,sans-serif}
.pt-im-m button:hover:not(:disabled){background:#17375A}.pt-im-m button:disabled{opacity:.5;cursor:default}
.pt-im-m button span{font-size:11px;color:#9DBDDC}
.pt-code{display:flex;align-items:center;gap:10px;padding:8px 14px;background:#0B2540;border:1px solid #24486E;color:#9DBDDC;cursor:pointer;font:500 12px Inter,sans-serif}
.pt-code b{font:700 20px 'JetBrains Mono',monospace;letter-spacing:.3em;color:#FFFFFF}
.pt-code:hover{border-color:#85B7EB}
.hx{--s:56px;width:var(--s);height:calc(var(--s) * .88);clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%);display:inline-flex;align-items:center;justify-content:center;flex:none;
  font:700 calc(var(--s) * .3) 'Space Grotesk',Inter,sans-serif;color:#FFFFFF;background:linear-gradient(160deg,#378ADD,#185FA5)}
.hx.c2{background:linear-gradient(160deg,#9F7AEA,#6B46C1)}.hx.c3{background:linear-gradient(160deg,#EF9F27,#BA7517)}.hx.c4{background:linear-gradient(160deg,#3FCF8E,#1F9E68)}
.hx.c5{background:linear-gradient(160deg,#E24B4A,#A32D2D)}.hx.c6{background:linear-gradient(160deg,#5DCAA5,#0F6E56)}.hx.c7{background:linear-gradient(160deg,#F0997B,#C05A36)}.hx.c8{background:linear-gradient(160deg,#85B7EB,#378ADD)}
.hx.dim{filter:grayscale(.7) brightness(.55);animation:ptpulse 1.6s ease-in-out infinite}
@keyframes ptpulse{0%,100%{opacity:1}50%{opacity:.5}}
.hxw{position:relative;display:inline-flex}
.hxw .lv{position:absolute;right:-4px;bottom:-2px;min-width:26px;height:24px;display:flex;align-items:center;justify-content:center;clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%);background:#0B2540;color:#FFFFFF;font:700 11px 'JetBrains Mono',monospace;box-shadow:inset 0 0 0 2px #378ADD}
.crown{position:absolute;top:-14px;left:50%;transform:translateX(-50%);font-size:15px;color:#FAC775}
.pt-lobby{display:grid;grid-template-columns:minmax(0,1fr) 330px;gap:18px;align-items:start}
.pt-col{display:flex;flex-direction:column;gap:16px;min-width:0}
.pt-slots{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:12px}
.pt-slot{min-height:250px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:8px;padding:20px 10px 16px;background:linear-gradient(180deg,rgba(23,55,90,.35),rgba(11,37,64,.95));box-shadow:inset 0 0 0 1px #17375A;clip-path:polygon(0 0,calc(100% - 14px) 0,100% 14px,100% 100%,14px 100%,0 calc(100% - 14px))}
.pt-slot .nm{font:700 15px Inter,sans-serif;text-align:center;overflow-wrap:anywhere}.pt-slot .sub{font-size:12px;color:#9DBDDC}
.pt-slot .st{font:700 10.5px 'JetBrains Mono',monospace;letter-spacing:.14em;padding:5px 9px}
.pt-slot.ready{box-shadow:inset 0 0 0 1px #1D9E75}.pt-slot.ready .st{color:#04261A;background:#3FCF8E}
.pt-slot.wait .st{color:#FAC775;box-shadow:inset 0 0 0 1px rgba(239,159,39,.5)}
.pt-slot.inv .st{color:#85B7EB;box-shadow:inset 0 0 0 1px #24486E}
.pt-slot.empty{justify-content:center;background:rgba(6,24,43,.4);box-shadow:inset 0 0 0 1px #24486E;color:#6F8FB0;font-size:13px}
.pt-slot.empty b{font-size:32px;font-weight:300;color:#85B7EB}
.pt-set{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.pt-set>div{display:flex;flex-direction:column;gap:8px}.pt-set small{font-size:11.5px;color:#6F8FB0;line-height:1.45}
@media (max-width:900px){.pt-set{grid-template-columns:1fr}.pt-lobby{grid-template-columns:1fr}}
.pt-seg{display:flex;flex-wrap:wrap;gap:6px}.pt-seg button:disabled:not(.on){opacity:.4;cursor:not-allowed}
.pt-seg button,.pt-btn{min-height:34px;padding:0 14px;background:transparent;border:1px solid #24486E;color:#CFE3F7;font:700 12px Inter,sans-serif;cursor:pointer;white-space:nowrap}
.pt-seg button.on,.pt-btn.on{border-color:#378ADD;color:#FFFFFF;background:rgba(55,138,221,.18)}
.pt-seg button:disabled:not(.on){opacity:.45;cursor:default}.pt-seg button.on:disabled{cursor:default}
.pt-btn.sent{color:#6F8FB0;cursor:default}.pt-btn.big{min-height:44px;width:100%}
.pt-btn:disabled{opacity:.5}
.pt-launch{display:flex;align-items:center;gap:14px;justify-content:flex-end;flex-wrap:wrap}
.pt-go{min-height:56px;padding:0 30px;border:none;cursor:pointer;display:inline-flex;align-items:center;gap:10px;background:linear-gradient(180deg,#FFFFFF,#CFE3F7);color:#0B2540;font:700 13px 'JetBrains Mono',monospace;letter-spacing:.16em;clip-path:polygon(14px 0,100% 0,calc(100% - 14px) 100%,0 100%);text-decoration:none}
.pt-go:disabled{background:#17375A;color:#6F8FB0;cursor:default}
.pt-go.green{background:linear-gradient(180deg,#3FCF8E,#1F9E68);color:#04261A}
.pt-go:focus-visible,.pt-btn:focus-visible,.pt-opt:focus-visible{outline:2px solid #FFFFFF;outline-offset:2px}
.pt-ghost{min-height:56px;padding:0 24px;display:inline-flex;align-items:center;border:1px solid #24486E;color:#CFE3F7;font:700 12px 'JetBrains Mono',monospace;letter-spacing:.14em;text-decoration:none}
.pt-ghost:hover{border-color:#85B7EB;color:#FFFFFF}
.pt-link{background:none;border:none;padding:0;cursor:pointer;color:#85B7EB;font:600 12.5px Inter,sans-serif;text-decoration:none}.pt-link:hover{color:#FFFFFF;text-decoration:underline}
.pt-friends ul{list-style:none;margin:0;padding:0}
.pt-friends li{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid #17375A}
.pt-friends .who{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}.pt-friends .who b{font-size:13.5px}
.pt-friends .who span{font-size:11.5px;color:#9DBDDC;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pt-friends .who i{font-style:normal;color:#7FD3A8}
.pt-inv{display:flex;gap:6px}
.pt-inv input{flex:1;min-width:0;min-height:34px;padding:0 10px;background:#06182B;border:1px solid #24486E;color:#FFFFFF;font:500 13px Inter,sans-serif}
.pt-inv input:focus{outline:none;border-color:#378ADD}
.pt-party{clip-path:none!important;position:relative;z-index:5;flex-direction:row!important;align-items:center;gap:18px!important;flex-wrap:wrap;padding:12px 18px!important}
.pt-party .p{display:flex;align-items:center;gap:10px;min-width:150px}
.pt-party .t{display:flex;flex-direction:column;gap:3px}.pt-party .t b{font-size:13.5px}
.pt-party .t span{font:700 9.5px 'JetBrains Mono',monospace;letter-spacing:.12em}
.pt-party .p.lock .hx{filter:drop-shadow(0 0 10px rgba(63,207,142,.55))}.pt-party .p.lock .t span{color:#7FD3A8}
.pt-party .p.think .hx{filter:grayscale(.5) brightness(.7)}.pt-party .p.think .t span{color:#FAC775;animation:ptpulse 1.4s infinite}
.pt-party .cnt{display:flex;flex-direction:column;align-items:flex-end;gap:2px}.pt-party .cnt b{font:700 22px 'JetBrains Mono',monospace}.pt-party .cnt span{font-size:11px;color:#9DBDDC}
.pt-arena{display:grid;grid-template-columns:minmax(0,1fr) minmax(290px,380px);gap:18px;align-items:start}
@media (max-width:1000px){.pt-arena{grid-template-columns:1fr}}
.pt-main{display:flex;flex-direction:column;gap:14px;min-width:0}
.pt-sheet{padding:24px 28px;background:linear-gradient(160deg,#1A416A,#0B2540 70%);display:flex;flex-direction:column;gap:16px;clip-path:polygon(0 0,calc(100% - 22px) 0,100% 22px,100% 100%,22px 100%,0 calc(100% - 22px))}
.pt-meta{display:flex;flex-wrap:wrap;gap:8px}
.chip{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;padding:5px 10px;background:#17375A;color:#CFE3F7}.chip.b{background:#378ADD;color:#FFFFFF}
.pt-stem{margin:0;font:600 21px/1.45 'Space Grotesk',Inter,sans-serif;white-space:pre-line}
.pt-opts{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:9px}
.pt-opt{position:relative;width:100%;display:grid;grid-template-columns:34px minmax(0,1fr) auto;align-items:center;gap:14px;min-height:54px;padding:8px 14px;background:rgba(6,24,43,.6);border:none;box-shadow:inset 0 0 0 1px #24486E;color:#EAF3FC;font:500 15.5px/1.4 Inter,sans-serif;text-align:left;cursor:pointer;overflow:hidden}
.pt-opt:disabled{cursor:default}
.pt-opt:not(:disabled):hover{box-shadow:inset 0 0 0 1px #85B7EB}
.pt-opt .l{width:30px;height:30px;display:flex;align-items:center;justify-content:center;font:700 13px 'JetBrains Mono',monospace;box-shadow:inset 0 0 0 1px #3B6A9A;color:#9DBDDC}
.pt-opt.me{box-shadow:inset 0 0 0 2px #378ADD;background:rgba(55,138,221,.14)}.pt-opt.me .l{background:#378ADD;color:#FFFFFF;box-shadow:none}
.pt-opt.ok{box-shadow:inset 0 0 0 2px #3FCF8E;background:rgba(63,207,142,.1)}.pt-opt.ok .l{background:#3FCF8E;color:#04261A;box-shadow:none}
.pt-opt.ko{box-shadow:inset 0 0 0 1px rgba(226,75,74,.6);background:rgba(226,75,74,.08)}
.pt-opt.no{opacity:.75}
.pt-opt .who{display:flex;align-items:center;gap:5px}
.pt-opt .n{font:700 12px 'JetBrains Mono',monospace;color:#9DBDDC;min-width:32px;text-align:right}
.pt-opt .tag{font:700 9.5px 'JetBrains Mono',monospace;letter-spacing:.12em;padding:4px 7px;margin-left:4px}
.pt-opt.ok .tag{color:#04261A;background:#3FCF8E}.pt-opt.ko .tag,.pt-opt.no .tag{color:#FFFFFF;background:#A32D2D}
.pt-opt .bar{position:absolute;left:0;bottom:0;height:3px;background:#378ADD;transition:width .4s}
.pt-opt.ok .bar{background:#3FCF8E}.pt-opt.ko .bar{background:#E24B4A}
.pt-expl{padding:12px 16px;border-left:3px solid #378ADD;background:rgba(6,24,43,.45);font-size:15px;line-height:1.6;color:#CFE3F7;white-space:pre-line}
.pt-trap{padding:10px 14px;border-left:3px solid #EF9F27;background:rgba(239,159,39,.1);font-size:14.5px;line-height:1.55;color:#F7E3C2;white-space:pre-line}
.pt-trap span{display:block;font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#F5C77E;margin-bottom:4px}
.pt-lockbar{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.pt-locked{display:inline-flex;align-items:center;min-height:56px;padding:0 18px;box-shadow:inset 0 0 0 1px #1D9E75;color:#7FD3A8;font:700 12px 'JetBrains Mono',monospace;letter-spacing:.14em}
.pt-side{display:flex;flex-direction:column;gap:14px;position:sticky;top:16px}
.dial{--p:0%;width:116px;height:116px;border-radius:50%;margin:2px auto;display:flex;align-items:center;justify-content:center;flex-direction:column;position:relative;background:conic-gradient(#3FCF8E 0 var(--p),#17375A var(--p) 100%)}
.dial:before{content:'';position:absolute;inset:9px;border-radius:50%;background:#0B2540}
.dial b,.dial span{position:relative}.dial b{font:700 28px 'JetBrains Mono',monospace}.dial span{font-size:11px;color:#9DBDDC}
.pt-count{display:flex;align-items:center;justify-content:center;gap:14px;padding:14px;background:rgba(239,159,39,.1);box-shadow:inset 0 0 0 1px rgba(239,159,39,.45)}
.pt-count b{font:700 42px/1 'JetBrains Mono',monospace;color:#FAC775}.pt-count span{font-size:13px;color:#F7E3C2;line-height:1.4}
.pt-div{margin:0;padding-left:0;list-style:none;display:flex;flex-direction:column;gap:6px;font-size:13.5px;color:#CFE3F7}.pt-div b{color:#FAC775}
.pt-res{display:flex;flex-direction:column;gap:7px}
.pt-res .r{display:grid;grid-template-columns:30px minmax(0,1fr) auto;align-items:center;gap:10px;padding:7px 10px;background:rgba(6,24,43,.55)}
.pt-res .r b{font-size:13.5px}.pt-res .r div span{font-size:12px;color:#9DBDDC}
.pt-res .r em{font-style:normal;font:700 10.5px 'JetBrains Mono',monospace;white-space:nowrap}
.pt-res .r.y em{color:#7FD3A8}.pt-res .r.n em{color:#F09595}.pt-res .r.z em{color:#6F8FB0}
.pt-slide{all:unset;cursor:zoom-in;display:block}.pt-slide .pp{min-height:150px}
.pt-sas{display:grid;grid-template-columns:minmax(0,1.3fr) auto minmax(0,1fr);gap:20px;align-items:center;padding:16px 20px;background:linear-gradient(90deg,rgba(55,138,221,.16),rgba(11,37,64,.92) 45%);box-shadow:inset 0 0 0 1px rgba(133,183,235,.4)}
@media (max-width:1000px){.pt-sas{grid-template-columns:1fr}}
.pt-sas .tx{display:flex;flex-direction:column;gap:4px}.pt-sas .tx b{font:700 18px 'Space Grotesk',Inter,sans-serif}.pt-sas .tx>span:last-child{font-size:13px;color:#9DBDDC}
.pt-sas .arm{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
.pt-sas .arm .a{display:flex;flex-direction:column;align-items:center;gap:4px}
.pt-sas .arm .a span:last-child{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.12em}
.pt-sas .arm .a.y span:last-child{color:#7FD3A8}.pt-sas .arm .a.y .hx{filter:drop-shadow(0 0 10px rgba(63,207,142,.6))}
.pt-sas .arm .a.n span:last-child{color:#85B7EB}.pt-sas .arm .a.n .hx{filter:grayscale(.45) brightness(.8)}
.pt-sas .go{display:flex;flex-direction:column;align-items:flex-end;gap:6px}
.pt-end{align-items:flex-start;gap:14px!important;padding:26px 28px!important}
.pt-end h2{margin:0;font:700 30px 'Space Grotesk',Inter,sans-serif}
.pt-split{width:100%;display:flex;flex-direction:column;gap:8px}
.pt-split ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.pt-split li{display:grid;grid-template-columns:40px minmax(0,1fr) auto;gap:12px;align-items:center;padding:9px 12px;background:rgba(6,24,43,.55);font-size:13.5px}
.pt-split li b{font-family:'JetBrains Mono',monospace;color:#FAC775}.pt-split li em{font-style:normal;font:700 11px 'JetBrains Mono',monospace;color:#9DBDDC}
.pt-zoom{position:fixed;inset:0;z-index:1000;background:rgba(3,12,24,.9);display:flex;align-items:center;justify-content:center;padding:24px;cursor:zoom-out}
.pt-zoom>div{width:min(1200px,100%,calc((100vh - 60px) * 16 / 9));cursor:default}
.pp{position:relative;background:#FFFFFF}.pp canvas{display:block;width:100%;height:auto}.pp.load canvas,.pp.fail canvas{display:none}
.pp .sk{position:absolute;inset:0;background:#E8EEF5}.pp p{margin:0;padding:20px;color:#1B2B3C;font-size:13px}
.pp .pg{position:absolute;right:8px;bottom:8px;font:700 10px 'JetBrains Mono',monospace;padding:3px 7px;background:rgba(11,37,64,.85);color:#FFFFFF}

.pt-party .p.ko .t span{color:#F09595}.pt-party .p.ko .hx{filter:drop-shadow(0 0 10px rgba(226,75,74,.5))}
.pt-friends li.dnd{opacity:.55}
.pt-fk{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#85B7EB}.pt-fk.ok{color:#7FD3A8}
.pt-front{font:600 22px/1.45 'Space Grotesk',Inter,sans-serif;color:#FFFFFF;overflow-wrap:anywhere}
.pt-backtx{font:500 18px/1.55 Inter,sans-serif;color:#EAF3FC;overflow-wrap:anywhere}
.pt-backtx .fh,.pt-trap .fh,.pt-expl .fh{font-weight:700;color:#85B7EB;margin:12px 0 2px}.pt-backtx>.fh:first-child{margin-top:0}
.pt-backtx b,.pt-backtx strong{color:#FFFFFF}
.pt-front img,.pt-backtx img{max-width:100%;max-height:40vh;border-radius:8px;background:#F6F3EC;display:block;margin:8px auto}
.pt-front ul,.pt-backtx ul,.pt-trap ul,.pt-expl ul{margin:4px 0;padding-left:22px}
.pt-back{display:flex;flex-direction:column;gap:10px;padding-top:16px;border-top:1px solid #24486E}
.pt-back .pt-trap,.pt-back .pt-expl{white-space:normal}
.pt-hidden{margin-top:auto;padding:14px 18px;border:1px dashed #3B6A9A;color:#6F8FB0;font-size:13.5px;text-align:center}
.pt-src{font:500 12px 'JetBrains Mono',monospace;color:#7F9DBD}
.pt-imgs{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}
.pt-imgs img{display:block;max-width:100%;max-height:min(40vh,420px);object-fit:contain;border-radius:8px;background:#F6F3EC}
.pt-fb{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.pt-fb .g{min-height:66px;border:none;cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;clip-path:polygon(12px 0,100% 0,calc(100% - 12px) 100%,0 100%);transition:transform .15s,filter .15s,opacity .15s}
.pt-fb .g:hover{transform:translateY(-3px);filter:brightness(1.12)}.pt-fb .g:focus-visible{outline:3px solid #FFFFFF;outline-offset:2px}
.pt-fb .g:disabled{cursor:default}
.pt-fb .g b{font:700 14px 'JetBrains Mono',monospace;letter-spacing:.14em}.pt-fb .g span{font:600 11px Inter,sans-serif;opacity:.9}
.pt-fb .again{background:linear-gradient(180deg,#E24B4A,#A32D2D);color:#FFFFFF}
.pt-fb .easy{background:linear-gradient(180deg,#3FCF8E,#1F9E68);color:#04261A}
.pt-fb:has(.on) .g:not(.on){opacity:.45}
.pt-fb .g.on{box-shadow:inset 0 0 0 3px #FFFFFF}

.pt-meta .chip.o{background:#EF9F27;color:#0B2540}
.pt-ioq{margin:0;font:600 17px 'Space Grotesk',Inter,sans-serif;color:#EAF3FC}.pt-ioq b{color:#FFB347}
.pt-ioimg{position:relative;width:fit-content;max-width:100%;margin:0 auto;border-radius:8px;overflow:hidden;background:#F6F3EC;box-shadow:0 0 0 1px rgba(133,183,235,.3);user-select:none}
.pt-ioimg img{display:block;max-width:100%;max-height:min(50vh,580px);width:auto;height:auto}
.pt-ioimg .miss{padding:60px 80px;color:#6F8FB0}
.pt-ioimg .mask{position:absolute;box-sizing:border-box;border-radius:4px;display:flex;align-items:center;justify-content:center;font:700 13px 'JetBrains Mono',monospace;color:#3A1E00;transition:background .35s,box-shadow .35s}
.pt-ioimg .mask.other{background:#7C8A9C;box-shadow:inset 0 0 0 1px rgba(255,255,255,.25)}
.pt-ioimg .mask.target{background:#FF9A3C;box-shadow:0 0 0 3px rgba(255,154,60,.35),0 0 24px rgba(255,154,60,.6)}
.pt-ioimg .mask.open{background:transparent;box-shadow:inset 0 0 0 3px #3FCF8E,0 0 18px rgba(63,207,142,.55)}
.pt-iolab{font:700 22px 'Space Grotesk',Inter,sans-serif;color:#7FD3A8}
.pt-ionote{margin:0;font-size:14px;line-height:1.5;color:#CFE3F7;white-space:pre-line}

.pt-set>.pt-what{grid-column:1 / -1}
.pt-badges{display:flex;flex-wrap:wrap;gap:8px}
.pt-badge{display:inline-flex;align-items:center;gap:10px;min-height:42px;padding:0 14px 0 10px;background:rgba(6,24,43,.55);border:1px solid #24486E;color:#CFE3F7;cursor:pointer;font:600 13.5px Inter,sans-serif;transition:border-color .2s,background .2s}
.pt-badge:hover:not(:disabled){border-color:#85B7EB}
.pt-badge:focus-visible{outline:2px solid #FFFFFF;outline-offset:2px}
.pt-badge .bx{width:20px;height:20px;display:flex;align-items:center;justify-content:center;box-shadow:inset 0 0 0 2px #3B6A9A;font-size:12px;font-weight:800;color:#04261A}
.pt-badge em{font:700 11px 'JetBrains Mono',monospace;font-style:normal;color:#6F8FB0}
.pt-badge.on{border-color:#378ADD;background:rgba(55,138,221,.18);color:#FFFFFF}
.pt-badge.on .bx{background:#3FCF8E;box-shadow:none}.pt-badge.on em{color:#85B7EB}
.pt-badge:disabled{cursor:default}.pt-badge:disabled:not(.on){opacity:.4}
`;
