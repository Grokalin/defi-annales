'use client';
import { useState, type ReactNode } from 'react';
import { STAR_LABEL, type Mastery } from '@/lib/cours';
import { suiteHref } from './SuiteLink';

export type Cnt = { total: number; seen: number; ok: number; due: number; new: number };
export type StepKey = 'decouvrir' | 'apprendre' | 'entrainer' | 'annales' | 'finale' | 'corrections';
export type StepState = { key: StepKey; n: number | null; state: 'skip' | 'locked' | 'done' | 'cur'; done: boolean; open: boolean };
export type Peer = { pseudo: string; name: string | null; what: string | null; dnd: boolean; xp: number };
export type Camp = {
  docs: { total: number; seen: number; cm: string | null; cm_title: string | null; cm_seen: boolean };
  fc: Cnt; io: Cnt; qcm: Cnt; ann: Cnt;
  mastery: Mastery & { bright: number; master: number };
  steps: StepState[];
  cards: { total: number; seen: number; ok: number; need: number };
  need_qcm: number; party_fc: boolean; corr?: number; ann_done?: number;
  boss?: { passed: boolean; passed_at: string | null; tries: number; live: string | null; next_at: string | null; n: number; per_q: number; pass: number; wait_h: number;
    last: { at: string; passed: boolean; weak: string[] } | null };
  enrolled_at: string | null;
  new_xp: { key: StepKey; title: string; xp: number }[];
  streak: { days: number; today: boolean };
  me: { dnd: boolean; pseudo: string | null } | null;
  live: Peer[]; live_count: number;
  hosting: { code: string; item: string; here: boolean } | null;
  last_party: { at: string; mode: string; kinds?: string[]; live: boolean; played: number; players: string[]; divided: number; due: number } | null;
  team: { pseudo: string; name: string | null; n: number; mastery: Mastery }[];
  trophies: { lueur: boolean; eclat: boolean; nova: boolean; equipe: boolean; meneur: number };
};

export const STEP_TITLE: Record<StepKey, string> = {
  decouvrir: 'Découvrir', apprendre: 'Apprendre les notions', entrainer: 'S’entraîner', annales: 'Annales', finale: 'Le boss', corrections: 'Corrections par les pairs',
};
export const STEP_XP: Partial<Record<StepKey, number>> = { decouvrir: 20, apprendre: 40, entrainer: 40, annales: 60, finale: 60, corrections: 100 };
const WHAT: Record<string, string> = { flash: 'FLASHCARDS', io: 'IMAGES', qcm: 'QCM', projet: 'SUR LE PROJET', partie: 'EN PARTIE' };
const LEG: Record<string, string[]> = { fc: ['fc'], io: ['io'], cartes: ['fc', 'io'], entrainement: ['qcm'], annale: ['annale'] };
const kindsOf = (lp: { mode: string; kinds?: string[] }) => (lp.kinds?.length ? lp.kinds : LEG[lp.mode] ?? []);
/** « 10 annales », « 8 cartes », « 12 questions » selon ce qu'on a révisé */
const unit = (lp: { mode: string; kinds?: string[] }, n: number) => {
  const k = kindsOf(lp);
  if (k.length === 1 && k[0] === 'annale') return n > 1 ? 'annales' : 'annale';
  if (k.length === 1 && k[0] === 'qcm') return 'QCM';
  if (k.every((x) => x === 'fc' || x === 'io')) return n > 1 ? 'cartes' : 'carte';
  return n > 1 ? 'questions' : 'question';
};
const HX = ['', 'c2', 'c3', 'c4', 'c5', 'c6'];

export const initials = (p: { name: string | null; pseudo: string }) =>
  (p.name ?? '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || p.pseudo.slice(0, 2).toUpperCase();
const hxc = (s: string) => HX[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % HX.length];
export const Hex = ({ p, size, dim }: { p: { name: string | null; pseudo: string }; size: number; dim?: boolean }) =>
  <span className={`cg-hx ${hxc(p.pseudo)} ${dim ? 'dim' : ''}`} style={{ ['--s' as string]: `${size}px`, fontSize: Math.round(size * 0.32) }} aria-hidden="true">{initials(p)}</span>;

const when = (iso: string) => {
  const d = new Date(iso), now = new Date();
  const days = Math.round((new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400000);
  const part = d.getHours() >= 18 ? 'soir' : d.getHours() >= 12 ? 'après-midi' : 'matin';
  if (days === 0) return `Ce ${part}`;
  if (days === 1) return part === 'soir' ? 'Hier soir' : `Hier ${part === 'matin' ? 'matin' : 'après-midi'}`;
  return `Il y a ${days} jours`;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/** Ce que contient la session du jour, selon les étapes ouvertes ; et la veille de partiel. */
export function dayPlan(c: Camp, sessionSize: number, veille: boolean) {
  const open = (k: StepKey) => c.steps.find((s) => s.key === k)?.open ?? false;
  const oA = open('apprendre'), oE = open('entrainer');
  if (veille) {
    const segs = [oA && c.fc.seen > 0 && 'flash:partiel', oA && c.io.seen > 0 && 'io:partiel', oE && c.qcm.seen > 0 && 'qcm:partiel'].filter(Boolean) as string[];
    return { segs, due: 0, fresh: 0, qcm: 0, total: 0, min: 0 };
  }
  const fcN = c.fc.due + (oA ? Math.min(20, c.fc.new) : 0);
  const ioN = c.io.due + (oA ? Math.min(20, c.io.new) : 0);
  const qRev = c.qcm.due + c.ann.due;
  const qNew = oE ? Math.min(sessionSize, c.qcm.new) : 0;
  const segs = [fcN > 0 && `flash:${oA ? 'jour' : 'revoir'}`, ioN > 0 && `io:${oA ? 'jour' : 'revoir'}`, qRev > 0 && 'qcm:revoir', qNew > 0 && 'qcm:nouveaux'].filter(Boolean) as string[];
  const due = c.fc.due + c.io.due + qRev;
  const fresh = fcN + ioN - c.fc.due - c.io.due;
  const total = due + fresh + qNew;
  return { segs, due, fresh, qcm: qNew, total, min: Math.max(1, Math.round((c.fc.due + c.io.due + fresh) * 0.35 + (qRev + qNew) * 0.75)) };
}

/** En haut de la page : seul (ta session du jour) et à plusieurs (une partie de révision), côte à côte. */
export function Duo({ c, itemId, sessionSize, veille, onOpenCm, onParty, onDnd, busy }: {
  c: Camp; itemId: string; sessionSize: number; veille: boolean; onOpenCm: () => void;
  onParty: (kinds: string[] | null, invite: string[]) => void; onDnd: (on: boolean) => void; busy: boolean;
}) {
  const plan = dayPlan(c, sessionSize, veille);
  const cur = c.steps.find((s) => s.state === 'cur');
  const lp = c.last_party;
  const live = c.live;
  return (
    <div className="cg-duo">
      <section className={`cg-solo ${veille ? 'veille' : ''}`}>
        <span className="cg-k">{veille ? 'SEUL · VEILLE DE PARTIEL' : 'SEUL · TA SESSION DU JOUR'}</span>
        {veille ? (
          <>
            <h2>Tout revoir, au hasard</h2>
            <p className="cg-dim">Ce que tu as déjà ouvert, sans toucher à ton planning : ni « à revoir », ni progression.</p>
          </>
        ) : plan.total > 0 ? (
          <>
            <h2>{plural(plan.total, 'élément')} · {plan.min} min</h2>
            <p className="cg-dim">Ce qui est à revoir d’abord, puis les nouveautés de ton étape en cours. Tu peux t’arrêter quand tu veux.</p>
            <div className="cg-mix">
              {plan.due > 0 && <span><b>{plan.due}</b> à revoir</span>}
              {plan.fresh > 0 && <span><b>{plan.fresh}</b> nouvelle{plan.fresh > 1 ? 's' : ''} carte{plan.fresh > 1 ? 's' : ''}</span>}
              {plan.qcm > 0 && <span><b>{plan.qcm}</b> QCM</span>}
            </div>
          </>
        ) : cur?.key === 'decouvrir' ? (
          <>
            <h2>Commence par le cours</h2>
            <p className="cg-dim">Ouvre « {c.docs.cm_title ?? 'le cours'} » dans l’Holodex : ta première étape, et tes premières cartes juste après.</p>
          </>
        ) : (
          <>
            <h2>Tout est à jour ✓</h2>
            <p className="cg-dim">Rien à revoir aujourd’hui. Reviens demain, ou avance dans ta campagne juste en dessous.</p>
          </>
        )}
        <div className="cg-row">
          <div className={`cg-fire ${c.streak.today ? 'on' : ''}`} title={c.streak.today ? 'Tu as révisé aujourd’hui' : 'Révise aujourd’hui pour garder ta série'}>
            <span aria-hidden="true">🔥</span><b>{c.streak.days}</b><em>{c.streak.days > 1 ? 'JOURS' : 'JOUR'}</em>
          </div>
          {!c.streak.today && c.streak.days > 0 && <span className="cg-dim sm">Révise aujourd’hui pour garder ta série.</span>}
          <span className="cg-sp" />
          {plan.segs.length > 0 ? <a className="cg-go" href={suiteHref(itemId, plan.segs)}>▶ {veille ? 'RÉVISER' : 'LANCER'}</a>
            : !veille && cur?.key === 'decouvrir' ? <button type="button" className="cg-go" onClick={onOpenCm}>OUVRIR LE COURS</button> : null}
        </div>
      </section>

      <section className="cg-group">
        <span className="cg-k vi">À PLUSIEURS · PARTIE DE RÉVISION</span>
        <h2>{live.length ? `${plural(live.length, 'étudiant')} ${live.length > 1 ? 'travaillent' : 'travaille'} ce projet en ce moment` : 'Révise ce projet avec d’autres étudiants'}</h2>
        {live.length > 0 ? (
          <div className="cg-live">
            {live.map((p) => (
              <div key={p.pseudo} className={`cg-pl ${p.dnd ? 'dnd' : ''}`}>
                <Hex p={p} size={52} dim={p.dnd} />
                <b>{p.pseudo}</b>
                <span>{p.dnd ? 'NE PAS DÉRANGER' : WHAT[p.what ?? ''] ?? 'EN LIGNE'}</span>
                {!p.dnd && !c.hosting && <button type="button" className="cg-inv" disabled={busy} onClick={() => onParty(null, [p.pseudo])}>Inviter</button>}
              </div>
            ))}
          </div>
        ) : <p className="cg-dim">Personne d’autre sur ce projet pour l’instant. Crée une partie : tu inviteras les étudiants en ligne, ou quelqu’un par son pseudo.</p>}
        <div className="cg-cta">
          {c.hosting ? <a className="cg-go vi" href={`/partie/${c.hosting.code}`}>↩ RETOURNER DANS TA PARTIE</a>
            : <button type="button" className="cg-go vi" disabled={busy} onClick={() => onParty(null, [])}>⚔ CRÉER UNE PARTIE</button>}
          <span className="cg-dim sm">{c.hosting && !c.hosting.here ? `Ta partie en cours porte sur « ${c.hosting.item} ».` : 'Mêmes questions en même temps, la répartition des réponses, puis un débrief.'}</span>
        </div>
        {lp && (
          <div className="cg-last">
            <span className="hxs">{lp.players.slice(0, 3).map((p) => <Hex key={p} p={{ pseudo: p, name: null }} size={26} />)}</span>
            <span className="tx"><b>{when(lp.at)} · {lp.played} {unit(lp, lp.played)}{lp.players.length ? ` avec ${lp.players.slice(0, 2).join(' et ')}${lp.players.length > 2 ? ` +${lp.players.length - 2}` : ''}` : ''}</b>
              <span>{lp.divided ? `${plural(lp.divided, 'question a divisé', 'questions ont divisé')} le groupe` : 'Le groupe était d’accord sur tout'}{lp.due ? ` · ${lp.due} ${lp.due > 1 ? 'sont' : 'est'} dans ta révision du jour` : ''}</span></span>
            {!c.hosting && <button type="button" className="cg-link vi" disabled={busy} onClick={() => onParty(kindsOf(lp), lp.players)}>REJOUER ›</button>}
          </div>
        )}
        <div className="cg-me">
          {c.me?.dnd ? <><i className="off" />Tu es en « Ne pas déranger » : personne ne peut t’inviter. <button type="button" onClick={() => onDnd(false)}>Me remettre disponible</button></>
            : <><i />Tu es disponible : les autres peuvent t’inviter. <button type="button" onClick={() => onDnd(true)}>Ne pas déranger</button></>}
        </div>
      </section>
    </div>
  );
}

/** Un objectif d'étape : une case, un libellé, un compteur. */
export function Obj({ ok, label, sub, have, need, group, xp }: { ok: boolean; label: string; sub?: string; have?: number; need?: number; group?: boolean; xp?: number }) {
  return (
    <div className={`cg-o ${ok ? 'ok' : ''} ${group ? 'grp' : ''}`}>
      <span className="c" aria-hidden="true">{ok ? '✓' : ''}</span>
      <span className="t"><b>{group ? '⚔ ' : ''}{label}</b>{sub && <span>{sub}</span>}</span>
      <em>{xp ? `+${xp} XP` : have != null && need != null ? `${Math.min(have, need)} / ${need}` : ''}</em>
    </div>
  );
}

/** Une étape de la campagne : son nœud sur le rail et sa carte. */
export function Step({ s, last, title, sub, children, aside, lockedBy, collapsed }: {
  s: StepState; last: boolean; title: string; sub?: string; children?: ReactNode; aside?: ReactNode; lockedBy?: string; collapsed?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const label = s.state === 'done' ? 'TERMINÉE' : s.state === 'cur' ? 'OUVERTE' : 'VERROUILLÉE';
  const isFinal = s.key === 'corrections', isBoss = s.key === 'finale';
  return (
    <div className={`cg-st ${s.state}`} id={`etape-${s.key}`}>
      <div className="rail" aria-hidden="true"><span className="nd">{s.state === 'done' ? '✓' : s.n}</span>{!last && <span className="ln" />}</div>
      <section className="box">
        <div className="sh">
          <span className="cg-k">{isFinal ? 'VALIDATION' : isBoss ? 'BOSS' : `ÉTAPE ${s.n}`} · {label}</span>
          <h3>{title}{sub && <span> · {sub}</span>}</h3>
          <span className="cg-sp" />
          {aside}
          {s.state === 'done' && collapsed !== undefined && <button type="button" className="cg-btn sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>{open ? 'Replier' : 'Revoir'}</button>}
        </div>
        {(s.state !== 'done' || open) && children}
        {s.state === 'done' && !open && collapsed}
        {s.state === 'locked' && lockedBy && (
          <p className="cg-lock"><span aria-hidden="true">🔒</span>{lockedBy}{STEP_XP[s.key] ? ` · +${STEP_XP[s.key]} XP à la clé` : ''}</p>
        )}
      </section>
    </div>
  );
}

/** Colonne de droite : la veille de partiel. */
export function Veille({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" className={`cg-veille ${on ? 'on' : ''}`} role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span className="tx"><b>Mode veille de partiel</b><span>{on ? 'Ta session du jour devient « tout revoir »' : 'Tout revoir sans toucher au planning'}</span></span>
      <span className="sw" aria-hidden="true"><i /></span>
    </button>
  );
}

/** Colonne de droite : ceux avec qui tu as révisé ce projet. */
export function Team({ team }: { team: Camp['team'] }) {
  return (
    <section className="cg-side cg-crew">
      <span className="cg-k">TON ÉQUIPE SUR CE PROJET</span>
      {!team.length ? <p className="cg-dim sm">Après ta première partie, tes partenaires de révision apparaissent ici, avec leur maîtrise du projet.</p> : (
        <>
          <ul>{team.map((t) => (
            <li key={t.pseudo}><Hex p={t} size={32} /><span className="t"><b>{t.pseudo}</b><span>{plural(t.n, 'partie')} ensemble · {STAR_LABEL[t.mastery.state]}</span></span><em>{t.mastery.pct} %</em></li>
          ))}</ul>
          <p className="cg-dim sm">Le pourcentage, c’est la maîtrise du projet : on voit qui peut aider sur quoi.</p>
        </>
      )}
    </section>
  );
}

/** Colonne de droite : les trophées du projet. */
export function Trophies({ t }: { t: Camp['trophies'] }) {
  const list = [
    { k: 'lueur', on: t.lueur, label: 'LUEUR', cls: 's-app' },
    { k: 'eclat', on: t.eclat, label: 'ÉCLAT', cls: 's-bri' },
    { k: 'nova', on: t.nova, label: 'NOVA', cls: 's-gold' },
    { k: 'equipe', on: t.equipe, label: 'EN ÉQUIPE', cls: 'vi' },
    { k: 'meneur', on: t.meneur >= 3, label: 'MENEUR', cls: 'or' },
  ];
  const next = !t.equipe ? '« En équipe » : termine une partie à plusieurs.'
    : t.meneur < 3 ? `« Meneur » : lance et termine 3 parties (${t.meneur} / 3).`
    : !t.nova ? '« Nova » : bats le boss puis réussis 3 corrections par les pairs.' : 'Tous les trophées du projet sont à toi.';
  return (
    <section className="cg-side">
      <span className="cg-k">TROPHÉES DU PROJET</span>
      <div className="cg-tro">{list.map((x) => <div key={x.k} className={`b ${x.on ? 'on' : ''} ${x.cls}`}><i /><span>{x.label}</span></div>)}</div>
      <p className="cg-dim sm">Prochain : {next}</p>
    </section>
  );
}

export const CG_CSS = `
.cg-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.cp a.cg-go.boss,.cg-camp .cg-go.boss{background:linear-gradient(180deg,#FAC775,#EF9F27);color:#3A2405!important}
.cg-blast{display:flex;flex-direction:column;gap:4px;padding:10px 14px;background:rgba(55,138,221,.1);box-shadow:inset 0 0 0 1px rgba(133,183,235,.35);font-size:13px;color:#CFE3F7}.cg-blast b{color:#FFFFFF;font-size:13.5px}

.cg-k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.16em;color:#FAC775}.cg-k.vi{color:#C9B3F5}
.cg-dim{margin:0;font-size:13px;line-height:1.5;color:#9DBDDC}.cg-dim.sm{font-size:12px}
.cg-sp{flex:1}
.cg-go{all:unset;box-sizing:border-box;cursor:pointer;min-height:52px;padding:0 26px;display:inline-flex;align-items:center;gap:10px;background:linear-gradient(180deg,#FFFFFF,#CFE3F7);color:#0B2540;font:700 13px 'JetBrains Mono',monospace;letter-spacing:.16em;clip-path:polygon(14px 0,100% 0,calc(100% - 14px) 100%,0 100%);white-space:nowrap;transition:filter .2s,transform .15s}
.cg-go:hover{filter:brightness(1.08);transform:translateY(-1px)}.cg-go:focus-visible{outline:2px solid #FFFFFF;outline-offset:3px}
.cg-go:disabled{opacity:.6;cursor:default;transform:none}
.cp a.cg-go{color:#0B2540}.cp a.cg-go.vi,.cg-go.vi{background:linear-gradient(180deg,#C9B3F5,#9F7AEA);color:#1B1340}
.cg-btn{all:unset;box-sizing:border-box;cursor:pointer;min-height:34px;padding:0 14px;display:inline-flex;align-items:center;border:1px solid #24486E;color:#CFE3F7;font:600 13px Inter,sans-serif;white-space:nowrap;transition:border-color .2s,color .2s}
.cg-btn:hover{border-color:#85B7EB;color:#FFFFFF}.cg-btn.sm{min-height:30px;padding:0 12px;font-size:12px}.cg-btn:focus-visible{outline:2px solid #85B7EB}
.cg-btn.vi{border-color:rgba(159,122,234,.6);color:#E4DBFA}.cg-btn.vi:hover{border-color:#C9B3F5;color:#FFFFFF}
.cp a.cg-btn{color:#CFE3F7}.cp a.cg-btn:hover{color:#FFFFFF}
.cg-link{all:unset;cursor:pointer;font:700 10.5px 'JetBrains Mono',monospace;letter-spacing:.1em;color:#85B7EB}.cg-link.vi{color:#C9B3F5}.cg-link:hover{color:#FFFFFF}.cg-link:focus-visible{outline:2px solid #FFFFFF}

.cg-hx{--s:40px;flex:none;width:var(--s);height:calc(var(--s) * .88);clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%);display:inline-flex;align-items:center;justify-content:center;font-family:'Space Grotesk',Inter,sans-serif;font-weight:700;letter-spacing:0;color:#FFFFFF!important;background:linear-gradient(160deg,#378ADD,#185FA5)}
.cg-hx.c2{background:linear-gradient(160deg,#9F7AEA,#6B46C1)}.cg-hx.c3{background:linear-gradient(160deg,#EF9F27,#BA7517)}.cg-hx.c4{background:linear-gradient(160deg,#3FCF8E,#1F9E68)}
.cg-hx.c5{background:linear-gradient(160deg,#E26B8A,#A83A5A)}.cg-hx.c6{background:linear-gradient(160deg,#4FC3D9,#1F8AA0)}
.cg-hx.dim{filter:grayscale(.85) brightness(.6)}

.cg-duo{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.3fr);gap:16px}
.cg-solo{display:flex;flex-direction:column;gap:10px;padding:20px 22px;background:linear-gradient(160deg,#1A416A,#0B2540 75%);clip-path:polygon(0 0,calc(100% - 18px) 0,100% 18px,100% 100%,18px 100%,0 calc(100% - 18px))}
.cg-solo.veille{background:radial-gradient(ellipse at 100% 0%,rgba(239,159,39,.28),transparent 60%),linear-gradient(160deg,#1A416A,#0B2540 75%)}
.cg-solo h2,.cg-group h2{margin:2px 0 0;font:700 22px 'Space Grotesk',Inter,sans-serif;letter-spacing:-.01em}
.cg-mix{display:flex;gap:8px;flex-wrap:wrap}
.cg-mix span{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 12px;border:1px solid #24486E;font:600 12.5px Inter,sans-serif;color:#CFE3F7}.cg-mix b{color:#FAC775;font-family:'JetBrains Mono',monospace}
.cg-row{display:flex;align-items:center;gap:12px;margin-top:auto;padding-top:10px;flex-wrap:wrap}
.cg-fire{display:flex;align-items:center;gap:6px;opacity:.65}.cg-fire.on{opacity:1}
.cg-fire span{font-size:22px}.cg-fire b{font:700 24px 'JetBrains Mono',monospace;color:#FAC775}.cg-fire em{font:700 9px 'JetBrains Mono',monospace;font-style:normal;letter-spacing:.12em;color:#9DBDDC;align-self:flex-end;margin-bottom:4px}

.cg-group{position:relative;display:flex;flex-direction:column;gap:14px;padding:20px 22px;overflow:hidden;
  background:radial-gradient(ellipse at 100% 0%,rgba(159,122,234,.45),transparent 60%),radial-gradient(ellipse at 0% 100%,rgba(63,207,142,.16),transparent 55%),linear-gradient(160deg,#2A2458,#0B2540 80%);
  box-shadow:inset 0 0 0 1px rgba(159,122,234,.55);clip-path:polygon(0 0,calc(100% - 22px) 0,100% 22px,100% 100%,22px 100%,0 calc(100% - 22px))}
.cg-live{display:flex;gap:14px;flex-wrap:wrap}
.cg-pl{display:flex;flex-direction:column;align-items:center;gap:5px;width:82px;text-align:center}
.cg-pl .cg-hx{filter:drop-shadow(0 0 10px rgba(159,122,234,.5))}.cg-pl.dnd .cg-hx{filter:grayscale(.85) brightness(.6)}
.cg-pl b{font-size:12px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cg-pl span{font:700 9px 'JetBrains Mono',monospace;letter-spacing:.08em;color:#C9B3F5}.cg-pl.dnd span{color:#6F8FB0}
.cg-inv{all:unset;cursor:pointer;font:700 10.5px Inter,sans-serif;padding:4px 9px;box-shadow:inset 0 0 0 1px rgba(201,179,245,.6);color:#FFFFFF;transition:background .2s}
.cg-inv:hover{background:rgba(159,122,234,.35)}.cg-inv:focus-visible{outline:2px solid #FFFFFF}.cg-inv:disabled{opacity:.5;cursor:default}
.cg-cta{display:flex;align-items:center;gap:14px;flex-wrap:wrap}.cg-cta .cg-dim{flex:1;min-width:200px}
.cg-last{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:12px;align-items:center;padding:10px 12px;background:rgba(6,24,43,.55);box-shadow:inset 0 0 0 1px rgba(159,122,234,.3)}
.cg-last .hxs{display:flex;min-width:20px}.cg-last .hxs .cg-hx{margin-right:-4px}
.cg-last .tx{display:flex;flex-direction:column;gap:2px}.cg-last b{font-size:13px}.cg-last .tx span{font-size:12px;color:#9DBDDC}
.cg-me{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:#9DBDDC}
.cg-me i{width:8px;height:8px;border-radius:50%;background:#3FCF8E;box-shadow:0 0 6px #3FCF8E}.cg-me i.off{background:#E24B4A;box-shadow:0 0 6px #E24B4A}
.cg-me button{all:unset;cursor:pointer;color:#C9B3F5;font-weight:600;text-decoration:underline;text-underline-offset:3px}.cg-me button:hover{color:#FFFFFF}.cg-me button:focus-visible{outline:2px solid #FFFFFF}

.cg-camp{display:flex;flex-direction:column}
.cg-st{display:grid;grid-template-columns:56px minmax(0,1fr);gap:18px}
.cg-st .rail{display:flex;flex-direction:column;align-items:center}
.cg-st .nd{width:56px;height:56px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font:700 18px 'Space Grotesk',Inter,sans-serif;background:#0B2540;box-shadow:inset 0 0 0 2px #24486E;color:#6F8FB0}
.cg-st .ln{flex:1;width:3px;background:#17375A;min-height:18px}
.cg-st.done .nd{background:linear-gradient(160deg,#85B7EB,#378ADD);color:#FFFFFF;box-shadow:0 0 18px rgba(55,138,221,.6)}
.cg-st.done .ln{background:linear-gradient(180deg,#378ADD,#FAC775)}
.cg-st.cur .nd{color:#FFFFFF;box-shadow:inset 0 0 0 3px #FAC775,0 0 0 8px rgba(239,159,39,.14),0 0 30px rgba(239,159,39,.35)}
.cg-st .box{margin-bottom:16px;display:flex;flex-direction:column;gap:14px;padding:18px 20px;background:rgba(11,37,64,.86);box-shadow:inset 0 0 0 1px #17375A;clip-path:polygon(0 0,calc(100% - 16px) 0,100% 16px,100% 100%,16px 100%,0 calc(100% - 16px))}
.cg-st.cur .box{box-shadow:inset 0 0 0 1px rgba(250,199,117,.45),0 0 30px rgba(239,159,39,.08)}
.cg-st.locked .box{opacity:.62}
.cg-st.done .box{padding:14px 20px}
.cg-st .sh{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.cg-st .sh .cg-k{color:#6F8FB0}.cg-st.cur .sh .cg-k{color:#FAC775}.cg-st.done .sh .cg-k{color:#7FD3A8}
.cg-st .sh h3{margin:0;font:700 19px 'Space Grotesk',Inter,sans-serif}.cg-st .sh h3 span{font-weight:500;color:#CFE3F7}
.cg-st.done .sh h3{font-size:17px}
.cg-obj{display:flex;flex-direction:column;gap:8px}
.cg-o{display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:12px;align-items:center;padding:10px 12px;background:rgba(6,24,43,.5)}
.cg-o .c{width:22px;height:22px;display:flex;align-items:center;justify-content:center;box-shadow:inset 0 0 0 2px #3B6A9A;font-size:13px;font-weight:700;color:#04261A}
.cg-o.ok .c{background:#3FCF8E;box-shadow:none}
.cg-o .t{display:flex;flex-direction:column;gap:2px}.cg-o b{font-size:14px;font-weight:600}.cg-o .t span{font-size:12px;color:#9DBDDC}
.cg-o em{font-style:normal;font:700 12px 'JetBrains Mono',monospace;color:#CFE3F7;white-space:nowrap}.cg-o.ok em{color:#7FD3A8}
.cg-o.grp .c{box-shadow:inset 0 0 0 2px #9F7AEA}.cg-o.grp.ok .c{background:#9F7AEA}.cg-o.grp b{color:#E4DBFA}.cg-o.grp em{color:#C9B3F5}
.cg-rew{display:flex;align-items:center;gap:14px;padding:10px 14px;background:rgba(55,138,221,.12);box-shadow:inset 0 0 0 1px rgba(133,183,235,.4);font-size:13px;color:#CFE3F7}
.cg-rew b{font:700 13px 'JetBrains Mono',monospace;color:#85B7EB}
.cg-multi{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 14px;background:rgba(159,122,234,.1);box-shadow:inset 0 0 0 1px rgba(159,122,234,.45)}
.cg-multi .t{display:flex;flex-direction:column;gap:2px}.cg-multi b{font-size:14px;color:#E4DBFA}.cg-multi .t span{font-size:12px;color:#C9B3F5}
.cg-lock{margin:0;display:flex;align-items:center;gap:10px;font-size:13px;color:#9DBDDC}.cg-lock span{font-size:12px}
.cg-sum{margin:0;font-size:13px;color:#9DBDDC}
.cg-mast{display:flex;flex-direction:column;gap:8px}
.cg-mast .bar{height:10px;border-radius:5px;background:#06182B;overflow:hidden;position:relative}
.cg-mast .bar>span{display:block;height:100%;background:linear-gradient(90deg,#185FA5,#85B7EB 70%,#FAC775)}
.cg-mast .bar>i{position:absolute;top:-3px;bottom:-3px;width:2px;background:#FAC775}
.cg-mast .lg{display:flex;justify-content:space-between;font:600 12px 'JetBrains Mono',monospace;color:#9DBDDC}

.cg-side{display:flex;flex-direction:column;gap:12px;padding:18px 20px;background:rgba(11,37,64,.86);box-shadow:inset 0 0 0 1px #17375A;clip-path:polygon(0 0,calc(100% - 14px) 0,100% 14px,100% 100%,14px 100%,0 calc(100% - 14px))}
.cg-side .cg-k{color:#85B7EB}
.cg-veille{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px 16px;border:1px solid rgba(239,159,39,.45);background:rgba(239,159,39,.07);transition:background .2s}
.cg-veille:hover{background:rgba(239,159,39,.13)}.cg-veille:focus-visible{outline:2px solid #FAC775;outline-offset:2px}
.cg-veille .tx{display:flex;flex-direction:column;gap:2px}.cg-veille b{font-size:14px;color:#FAC775}.cg-veille .tx span{font-size:12px;color:#CFE3F7}
.cg-veille .sw{flex:none;width:52px;height:30px;border-radius:15px;background:#17375A;position:relative;transition:background .2s}
.cg-veille .sw i{position:absolute;left:4px;top:4px;width:22px;height:22px;border-radius:50%;background:#CFE3F7;transition:left .2s}
.cg-veille.on .sw{background:#EF9F27}.cg-veille.on .sw i{left:26px;background:#FFFFFF}
.cg-crew ul{list-style:none;margin:0;padding:0}
.cg-crew li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid #17375A}
.cg-crew .t{display:flex;flex-direction:column;gap:1px}.cg-crew b{font-size:13px}.cg-crew .t span{font-size:11.5px;color:#9DBDDC}
.cg-crew em{font-style:normal;font:700 11px 'JetBrains Mono',monospace;color:#C9B3F5}
.cg-tro{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}
.cg-tro .b{display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px 2px;background:rgba(6,24,43,.5);text-align:center}
.cg-tro .b i{width:32px;height:32px;border-radius:50%;background:#17375A;box-shadow:inset 0 0 0 2px #24486E}
.cg-tro .b span{font:700 8.5px 'JetBrains Mono',monospace;letter-spacing:.06em;color:#6F8FB0}
.cg-tro .b.on span{color:#FFFFFF}
.cg-tro .b.on.s-app i{background:radial-gradient(circle at 35% 30%,#FFFFFF,#85B7EB 40%,#185FA5);box-shadow:0 0 14px rgba(133,183,235,.6)}
.cg-tro .b.on.s-bri i{background:radial-gradient(circle at 35% 30%,#FFFFFF,#CFE3F7 45%,#85B7EB);box-shadow:0 0 16px rgba(207,227,247,.7)}
.cg-tro .b.on.s-gold i{background:radial-gradient(circle at 35% 30%,#FFF6DD,#FAC775 40%,#BA7517);box-shadow:0 0 16px rgba(239,159,39,.7)}
.cg-tro .b.on.vi i{background:radial-gradient(circle at 35% 30%,#FFFFFF,#C9B3F5 40%,#6B46C1);box-shadow:0 0 14px rgba(159,122,234,.7)}
.cg-tro .b.on.or i{background:radial-gradient(circle at 35% 30%,#FFFFFF,#F5A36B 40%,#B5532A);box-shadow:0 0 14px rgba(245,163,107,.6)}
.cg-chips{display:flex;flex-direction:column;align-items:flex-end;gap:8px}
.cg-chips .row{display:flex;gap:6px}
.cg-chips .row span{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.1em;padding:5px 9px;box-shadow:inset 0 0 0 1px #24486E;color:#6F8FB0}
.cg-chips .row span.on{box-shadow:inset 0 0 0 1px #85B7EB;color:#FFFFFF}.cg-chips .row span.on.g{box-shadow:inset 0 0 0 1px #FAC775;color:#FAC775}
.cg-chips p{margin:0;font-size:12.5px;color:#9DBDDC}.cg-chips p b{color:#FAC775}
.cg-toast{display:flex;align-items:center;gap:14px;padding:12px 18px;background:linear-gradient(90deg,rgba(63,207,142,.2),rgba(11,37,64,.9));box-shadow:inset 0 0 0 1px rgba(63,207,142,.5);animation:cgin .5s both}
.cg-toast b{font:700 14px 'JetBrains Mono',monospace;color:#7FD3A8}.cg-toast span{font-size:14px;color:#EAF3FC}
@keyframes cgin{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
.cg-grid{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:22px;align-items:start}
.cg-col{display:flex;flex-direction:column;gap:16px;position:sticky;top:16px}
@media (max-width:1100px){.cg-duo,.cg-grid{grid-template-columns:minmax(0,1fr)}.cg-col{position:static}}
@media (max-width:640px){.cg-chips{flex-direction:row;flex-wrap:wrap;align-items:flex-start}.cg-cta{flex-direction:column;align-items:flex-start}.cg-cta .cg-dim{min-width:0}.cg-camp,.cg-st .box,.cg-duo>*,.cg-grid>*{min-width:0}}
@media (max-width:640px){.cg-st{grid-template-columns:36px minmax(0,1fr);gap:10px}.cg-st .nd{width:36px;height:36px;font-size:14px}.cg-tro{grid-template-columns:repeat(3,minmax(0,1fr))}}
`;
