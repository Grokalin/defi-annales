'use client';
import { useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

export type CorrLevel = { level: number; title: string; n: number; avg: number | null; pct: number; next: { level: number; title: string; n: number; avg: number; avg_ok: boolean } | null };
export type CorrReview = {
  id: string; at: string; item: string; author: { pseudo: string; name: string | null }; avg: number; tags: string[]; comment: string;
  hidden: boolean; reported: boolean; reports: number | null; mine: boolean;
};
export type CorrProfileData = {
  private?: boolean; pseudo: string; me: boolean; staff: boolean; admin: boolean; level: CorrLevel;
  students: number; projects: number; received: number; points: number | null;
  dev: { value: number; m: number } | null;
  crit: { rigor: number | null; clarity: number | null; respect: number | null; punctuality: number | null; n: number };
  tags: { tag: string; n: number }[];
  reviews: CorrReview[];
};

const CRIT: [keyof Omit<CorrProfileData['crit'], 'n'>, string][] = [['rigor', 'Rigueur'], ['clarity', 'Clarté des explications'], ['respect', 'Respect et bienveillance'], ['punctuality', 'Ponctualité']];
const fr = (x: number | null | undefined, d = 1) => (x == null ? '—' : Number(x).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const ago = (iso: string) => {
  const d = Math.round((Date.now() - new Date(iso).getTime()) / 86400000);
  return d <= 0 ? 'aujourd’hui' : d === 1 ? 'hier' : d < 30 ? `il y a ${d} jours` : new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
};
const ini = (p: { pseudo: string; name: string | null }) => ((p.name ?? '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 2) || p.pseudo.slice(0, 2)).toUpperCase();
const devLabel = (v: number) => (Math.abs(v) < 5 ? 'dans la moyenne des autres correcteurs' : v > 0 ? 'plus indulgent que les autres correcteurs' : 'plus sévère que les autres correcteurs');

/** Le résumé du correcteur, dans la colonne de droite du profil. */
export function CorrSummary({ c, href }: { c: CorrProfileData; href: string }) {
  const l = c.level;
  return (
    <section className="n-card cpf-sum">
      <style>{CSS}</style>
      <div className="n-ch"><h2 className="n-ct">Correcteur</h2>{c.reviews.length > 0 && <span className="cpf-n">{c.reviews.length} avis</span>}</div>
      <div className="cpf-lv"><span className={`cpf-badge l${l.level}`}>{l.level || '–'}</span><span><b>{l.title}</b><em>{l.n} correction{l.n > 1 ? 's' : ''} donnée{l.n > 1 ? 's' : ''}{l.avg != null ? ` · ★ ${fr(l.avg, 1)} / 4` : ''}</em></span></div>
      {c.reviews.find((r) => !r.hidden) && <p className="cpf-q">« {c.reviews.find((r) => !r.hidden)!.comment} »</p>}
      {!l.n && <p className="cpf-dim">{c.me ? 'Réussis l’épreuve machine d’un projet pour corriger les autres et gagner des points.' : `${c.pseudo} n’a encore corrigé personne.`}</p>}
      <a href={href} className="cpf-link">Voir le profil de correcteur ›</a>
    </section>
  );
}

/** L'onglet « Correcteur » du profil public. */
export default function CorrProfile({ c }: { c: CorrProfileData }) {
  const supabase = useMemo(() => createClient(), []);
  const [reviews, setReviews] = useState(c.reviews);
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const l = c.level;

  const report = async (id: string) => {
    setBusy(true); setNote('');
    const { error } = await supabase.rpc('corr_report', { p_session: id, p_reason: reason });
    setBusy(false);
    if (error) { setNote(error.message); return; }
    setReviews((rs) => rs.map((r) => (r.id === id ? { ...r, reported: true } : r)));
    setOpen(null); setReason(''); setNote('Merci : le Bocal va relire cet avis.');
  };
  const mod = async (id: string, action: 'hide' | 'restore') => {
    setBusy(true); setNote('');
    const { error } = await supabase.rpc('corr_mod_set', { p_session: id, p_action: action });
    setBusy(false);
    if (error) { setNote(error.message); return; }
    setReviews((rs) => rs.map((r) => (r.id === id ? { ...r, hidden: action === 'hide' } : r)));
  };

  return (
    <div className="cpf">
      <style>{CSS}</style>
      <div className="cpf-grid">
        <section className="n-card cpf-card">
          <span className={`cpf-badge big l${l.level}`}>{l.level || '–'}</span>
          <span className="n-lab">NIVEAU DE CORRECTEUR</span>
          <h2>{l.title}</h2>
          {l.next ? (
            <>
              <div className="cpf-track" role="progressbar" aria-valuenow={l.pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Vers ${l.next.title}`}><i style={{ width: `${l.pct}%` }} /></div>
              <p className="cpf-dim">{l.pct} % vers « {l.next.title} » : {l.next.n} corrections{l.next.avg > 0 ? ` et ${fr(l.next.avg, 1)} de moyenne` : ''}.
                {!l.next.avg_ok && l.avg != null && <> <b className="w">Moyenne actuelle {fr(l.avg, 1)} : c’est elle qui bloque.</b></>}</p>
            </>
          ) : <p className="cpf-dim">Le plus haut niveau de correcteur.</p>}
          {c.tags.length > 0 && <div className="cpf-tags">{c.tags.slice(0, 3).map((t) => <span key={t.tag}>{t.tag}</span>)}</div>}
          {c.me && c.points != null && <p className="cpf-dim sm">Tu as {c.points} point{c.points > 1 ? 's' : ''} de correction.</p>}
        </section>

        <div className="cpf-col">
          <div className="cpf-stats">
            <div className="n-card"><b>{l.n}</b><span>correction{l.n > 1 ? 's' : ''} donnée{l.n > 1 ? 's' : ''}</span></div>
            <div className="n-card"><b>{l.avg != null ? fr(l.avg, 1) : '—'}</b><span>moyenne des avis / 4</span></div>
            <div className="n-card"><b>{c.projects}</b><span>projet{c.projects > 1 ? 's' : ''} corrigé{c.projects > 1 ? 's' : ''}</span></div>
            <div className="n-card" title={c.dev ? devLabel(c.dev.value) : undefined}>
              <b>{c.dev ? (Math.abs(c.dev.value) < 5 ? '≈ 0' : `${c.dev.value > 0 ? '+' : '−'}${Math.abs(c.dev.value)}`) : '—'}</b>
              <span>{c.dev ? (Math.abs(c.dev.value) < 5 ? 'écart : comme les autres correcteurs' : c.dev.value > 0 ? 'points de plus que les autres correcteurs' : 'points de moins que les autres correcteurs') : 'écart : pas encore comparable'}</span></div>
          </div>

          <section className="n-card cpf-crit">
            <span className="n-lab vi">CE QUE DISENT SES CORRIGÉS{c.crit.n ? ` · ${c.crit.n} AVIS` : ''}</span>
            {CRIT.map(([k, label]) => {
              const x = c.crit[k];
              return (
                <div key={k} className="cpf-bar"><span>{label}</span><div className="tr"><i style={{ width: `${x ? (x / 4) * 100 : 0}%` }} /></div><b>{fr(x, 1)}</b></div>
              );
            })}
            <p className="cpf-dim sm">{c.dev
              ? <>L’écart compare la part de notions validées par {c.me ? 'toi' : c.pseudo} à celle des autres correcteurs du même étudiant, sur le même projet ({c.dev.m} correction{c.dev.m > 1 ? 's' : ''} comparée{c.dev.m > 1 ? 's' : ''}) : {Math.abs(c.dev.value) < 5 ? 'proche de 0, ni trop sévère ni trop indulgent' : devLabel(c.dev.value)}.</>
              : <>L’écart apparaîtra quand un étudiant corrigé par {c.me ? 'toi' : c.pseudo} aura aussi été corrigé par d’autres sur le même projet : proche de 0, ni trop sévère ni trop indulgent.</>}</p>
          </section>

          <span className="n-lab">DERNIERS AVIS</span>
          {note && <p className="cpf-note">{note}</p>}
          {!reviews.length && <p className="cpf-dim">Aucun avis pour l’instant. Les avis sont écrits par les étudiants corrigés, après chaque correction.</p>}
          {reviews.map((r) => (
            <article key={r.id} className={`n-card cpf-rv ${r.hidden ? 'hid' : ''}`}>
              <div className="h">
                <span className="hx" aria-hidden="true">{ini(r.author)}</span>
                <a href={`/profil/${encodeURIComponent(r.author.pseudo)}`}><b>{r.author.pseudo}</b></a>
                <span className="m">{r.item} · {ago(r.at)}</span>
                <span className="st">★ {Number(r.avg).toLocaleString('fr-FR', { maximumFractionDigits: 2 })}</span>
                <span className="sp" />
                {r.hidden && <em className="flag">MASQUÉ PAR LE BOCAL</em>}
                {c.admin && !!r.reports && <em className="flag o">{r.reports} SIGNALEMENT{r.reports > 1 ? 'S' : ''}</em>}
                {c.admin ? (
                  <button type="button" className="lk" disabled={busy} onClick={() => mod(r.id, r.hidden ? 'restore' : 'hide')}>{r.hidden ? 'Rétablir' : 'Masquer'}</button>
                ) : !r.mine && (r.reported ? <span className="m">Signalé</span>
                  : <button type="button" className="lk" onClick={() => { setOpen(open === r.id ? null : r.id); setReason(''); }} aria-expanded={open === r.id}>Signaler</button>)}
              </div>
              <p>{r.comment}</p>
              {r.tags.length > 0 && <div className="cpf-tags sm">{r.tags.map((t) => <span key={t}>{t}</span>)}</div>}
              {open === r.id && (
                <div className="cpf-rep">
                  <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Pourquoi ? (insultant, hors sujet, faux…)" aria-label="Raison du signalement" maxLength={300} />
                  <button type="button" className="cpf-btn" disabled={busy} onClick={() => report(r.id)}>Envoyer au Bocal</button>
                </div>
              )}
            </article>
          ))}
          <p className="cpf-dim sm">Les avis sont publics et sans réponse : un avis abusif se signale au Bocal, qui peut le masquer. Un avis masqué ne compte plus dans les moyennes.</p>
        </div>
      </div>
    </div>
  );
}

const CSS = `
.cpf-grid{display:grid;grid-template-columns:320px minmax(0,1fr);gap:20px;align-items:start}
@media (max-width:900px){.cpf-grid{grid-template-columns:1fr}}
.cpf-card{display:flex;flex-direction:column;align-items:flex-start;gap:10px}
.cpf-card h2{margin:0;font:700 22px 'Space Grotesk',Inter,sans-serif;color:#FFFFFF}
.cpf-badge{width:40px;height:36px;display:inline-flex;align-items:center;justify-content:center;clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%);background:#24486E;color:#CFE3F7;font:700 15px 'JetBrains Mono',monospace;flex-shrink:0}
.cpf-badge.big{width:84px;height:74px;font-size:30px}
.cpf-badge.l1{background:#378ADD;color:#FFFFFF}.cpf-badge.l2{background:#3FCF8E;color:#04261A}.cpf-badge.l3{background:#9F7AEA;color:#FFFFFF}
.cpf-badge.l4{background:linear-gradient(160deg,#EF9F27,#BA7517);color:#FFFFFF}.cpf-badge.l5{background:linear-gradient(160deg,#FAC775,#EF9F27);color:#3A2405;box-shadow:0 0 24px rgba(250,199,117,.5)}
.cpf-track{width:100%;height:10px;border-radius:5px;background:rgba(6,24,43,.8);overflow:hidden}.cpf-track i{display:block;height:100%;background:linear-gradient(90deg,#6B4FC4,#9F7AEA,#C9B3F5)}
.cpf-dim{margin:0;font-size:13.5px;line-height:1.5;color:#9DBDDC}.cpf-dim.sm{font-size:12.5px}.cpf-dim .w{color:#F5C77E;font-weight:600}
.cpf-note{margin:0;font-size:13px;color:#7FD3A8}
.cpf-tags{display:flex;flex-wrap:wrap;gap:6px}
.cpf-tags span{font:600 12.5px Inter,sans-serif;padding:6px 10px;border:1px solid rgba(159,122,234,.6);background:rgba(159,122,234,.16);color:#E4DBFA}
.cpf-tags.sm span{font-size:11.5px;padding:3px 8px}
.cpf-col{display:flex;flex-direction:column;gap:14px;min-width:0}
.cpf-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
@media (max-width:900px){.cpf-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
.cpf-stats .n-card{gap:2px;padding:14px 16px}.cpf-stats b{font:700 26px 'JetBrains Mono',monospace;color:#FFFFFF}.cpf-stats span{font-size:12px;color:#9DBDDC}
.cpf-crit{gap:12px}.n-lab.vi{color:#C9B3F5}
.cpf-bar{display:grid;grid-template-columns:190px minmax(0,1fr) 36px;gap:14px;align-items:center;font-size:13.5px;color:#EAF3FC}
.cpf-bar .tr{height:8px;background:#17375A;border-radius:4px;overflow:hidden}.cpf-bar .tr i{display:block;height:100%;background:#9F7AEA}
.cpf-bar b{font:700 13px 'JetBrains Mono',monospace;color:#C9B3F5;text-align:right}
.cpf-rv{gap:8px;padding:14px 16px}
.cpf-rv.hid{opacity:.6;border:1px dashed #E24B4A}
.cpf-rv .h{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cpf-rv .hx{width:28px;height:25px;display:inline-flex;align-items:center;justify-content:center;clip-path:polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%);background:#9F7AEA;color:#FFFFFF;font:700 10px Inter,sans-serif}
.cpf-rv a{color:#FFFFFF!important;text-decoration:none}.cpf-rv a:hover b{text-decoration:underline}
.cpf-rv b{font-size:15px}.cpf-rv .m{font-size:12.5px;color:#9DBDDC}.cpf-rv .st{font:700 12.5px 'JetBrains Mono',monospace;color:#C9B3F5}
.cpf-rv .sp{flex:1}
.cpf-rv .flag{font:700 9.5px 'JetBrains Mono',monospace;font-style:normal;letter-spacing:.08em;padding:3px 7px;background:#E24B4A;color:#FFFFFF}.cpf-rv .flag.o{background:#EF9F27;color:#3A2405}
.cpf-rv p{margin:0;font-size:14px;line-height:1.55;color:#EAF3FC}
.cpf-rv .lk{all:unset;cursor:pointer;font-size:12.5px;color:#9DBDDC;text-decoration:underline}.cpf-rv .lk:hover{color:#FFFFFF}.cpf-rv .lk:focus-visible{outline:2px solid #85B7EB}
.cpf-rep{display:flex;gap:8px;flex-wrap:wrap}
.cpf-rep input{flex:1;min-width:200px;min-height:36px;padding:0 10px;background:#06182B;border:1px solid #24486E;color:#EAF3FC;font:500 13.5px Inter,sans-serif}
.cpf-btn{min-height:36px;padding:0 14px;background:#EF9F27;border:none;color:#3A2405;font:700 12.5px Inter,sans-serif;cursor:pointer}.cpf-btn:disabled{opacity:.6}
.cpf-sum{gap:12px}
.cpf-n{font:700 11px 'JetBrains Mono',monospace;padding:3px 8px;border-radius:999px;background:#17375A;color:#CFE3F7}
.cpf-lv{display:flex;align-items:center;gap:12px}.cpf-lv>span:last-child{display:flex;flex-direction:column}.cpf-lv b{font-size:15px;color:#FFFFFF}.cpf-lv em{font-style:normal;font-size:12.5px;color:#9DBDDC}
.cpf-q{margin:0;font-size:13.5px;font-style:italic;line-height:1.5;color:#CFE3F7;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.cpf-link{font:700 12px 'JetBrains Mono',monospace;letter-spacing:.04em}
`;
