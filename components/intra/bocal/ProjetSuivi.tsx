'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { QRow } from '@/lib/cours';
import { groupOf } from './QcmBase';

type Stats = {
  enrolled: number; active7: number; answers7: number; answers_prev7: number; rate30: number | null;
  counts: { live: number; review: number; hidden: number };
  themes: { theme: string; qcm: number; n: number; students: number; rate: number | null; rate7: number | null; rate_prev: number | null }[];
  suspects: { id: string; stem: string; kind: string; n: number; rate: number; wrong: string | null; wrong_pct: number | null }[];
  reports: { id: number; message: string; at: string; pseudo: string | null; question_id: string; stem: string; kind: string }[];
};

/** Nombre de pages du CM (pour la couverture), lu dans le navigateur. */
export function useCmPages(cm: { storage_path: string } | null) {
  const supabase = useMemo(() => createClient(), []);
  const [pages, setPages] = useState<number | null>(null);
  useEffect(() => {
    setPages(null);
    if (!cm) return;
    let alive = true;
    (async () => {
      try {
        const { data } = await supabase.storage.from('ressources').createSignedUrl(cm.storage_path, 600);
        if (!data) return;
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        const doc = await pdfjs.getDocument({ url: data.signedUrl }).promise;
        if (alive) setPages(doc.numPages);
        doc.destroy();
      } catch { /* pas de PDF lisible : la couverture se contente des diapos citées */ }
    })();
    return () => { alive = false; };
  }, [supabase, cm]);
  return pages;
}

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 60) return `il y a ${Math.max(1, m)} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'hier' : `il y a ${d} j`;
};

/** Suivi d'un projet pour le bocal : la promo, les thèmes qui coincent, les QCM suspects, les signalements, les trous du CM. */
export default function ProjetSuivi({ itemId, qs, pages, onOpen, onTheme, onNew }: {
  itemId: string; qs: QRow[]; pages: number | null;
  onOpen: (id: string) => void; onTheme: (theme: string) => void; onNew: (slide: number) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('bocal_project_stats', { p_item: itemId });
    if (error) { setErr(error.message); return; }
    setS(data as Stats);
  }, [supabase, itemId]);
  useEffect(() => { load(); }, [load]);

  // parties du CM sans QCM d'entraînement : plages de diapos consécutives
  const holes = useMemo(() => {
    const train = qs.filter((q) => q.kind === 'entrainement' && groupOf(q.status) !== 'hidden');
    const n = pages ?? Math.max(0, ...train.map((q) => q.slide ?? 0));
    const has = new Set(train.map((q) => q.slide).filter(Boolean) as number[]);
    const themeNear = (k: number) => {
      const near = train.filter((q) => q.slide && q.theme).sort((a, b) => Math.abs(a.slide! - k) - Math.abs(b.slide! - k))[0];
      return near?.theme ?? null;
    };
    const out: { from: number; to: number; theme: string | null }[] = [];
    for (let k = 1; k <= n; k++) {
      if (has.has(k)) continue;
      const last = out[out.length - 1];
      if (last && last.to === k - 1) last.to = k; else out.push({ from: k, to: k, theme: null });
    }
    out.forEach((h) => { h.theme = themeNear(Math.round((h.from + h.to) / 2)); });
    return { list: out.sort((a, b) => b.to - b.from - (a.to - a.from)), total: n, empty: out.reduce((a, h) => a + h.to - h.from + 1, 0) };
  }, [qs, pages]);

  const handle = async (id: number) => {
    const { error } = await supabase.from('reports').update({ status: 'corrige', handled_at: new Date().toISOString() }).eq('id', id);
    if (error) { setErr(error.message); return; }
    load();
  };

  if (err) return <p className="bc-warn">{/schema cache|could not find|does not exist/i.test(err) ? 'Lance la migration 0019_base_qcm.sql dans Supabase › SQL Editor pour voir le suivi.' : err}</p>;
  if (!s) return <p className="bc-dim">Calcul du suivi…</p>;
  const trend = s.answers_prev7 ? Math.round(((s.answers7 - s.answers_prev7) / s.answers_prev7) * 100) : null;

  return (
    <div className="ps">
      <style>{CSS}</style>
      <div className="ps-kpis">
        <div className="n-card ps-kp"><span className="k">INSCRITS</span><b>{s.enrolled}</b><span className="bc-dim small">dont {s.active7} actif{s.active7 > 1 ? 's' : ''} cette semaine</span></div>
        <div className="n-card ps-kp"><span className="k">RÉPONSES · 7 JOURS</span><b>{s.answers7.toLocaleString('fr-FR')}</b><span className="bc-dim small">{trend == null ? 'première semaine' : `${trend > 0 ? '+' : ''}${trend} % vs semaine passée`}</span></div>
        <div className="n-card ps-kp"><span className="k">RÉUSSITE · 30 JOURS</span><b>{s.rate30 == null ? '—' : `${s.rate30} %`}</b><span className="bc-dim small">annales et QCM</span></div>
        <div className="n-card ps-kp"><span className="k">QCM D&apos;ENTRAÎNEMENT</span><b>{s.counts.live}</b><span className="bc-dim small">en ligne · {s.counts.review} à relire · {s.counts.hidden} masqué{s.counts.hidden > 1 ? 's' : ''}</span></div>
      </div>
      <div className="ps-grid">
        <section className="n-card ps-card">
          <div className="ps-h"><span className="k">THÈMES · DU PLUS DIFFICILE AU PLUS RÉUSSI</span><span className="bc-dim small">30 derniers jours</span></div>
          {!s.themes.length ? <p className="bc-dim small">Pas encore de thème.</p> : (
            <ul className="ps-th">
              {s.themes.map((t) => {
                const c = t.rate == null ? '#4F6F90' : t.rate < 50 ? '#F09595' : t.rate < 65 ? '#EF9F27' : '#3FCF8E';
                const tr = t.rate7 != null && t.rate_prev != null ? t.rate7 - t.rate_prev : null;
                return (
                  <li key={t.theme}>
                    <span className="tn"><b>{t.theme}</b><span>{t.qcm} QCM · {t.students} étudiant{t.students > 1 ? 's' : ''}</span></span>
                    <span className="bar"><i style={{ width: `${t.rate ?? 0}%`, background: c }} /></span>
                    <b className="pv" style={{ color: c }}>{t.rate == null ? '—' : `${t.rate} %`}</b>
                    <span className={`tr ${tr == null ? '' : tr > 3 ? 'up' : tr < -3 ? 'down' : ''}`} title={tr == null ? '' : `${tr > 0 ? '+' : ''}${tr} points cette semaine`}>{tr == null ? '' : tr > 3 ? '↗' : tr < -3 ? '↘' : '→'}</span>
                    <button type="button" className="bc-mini" onClick={() => onTheme(t.theme)}>Voir</button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section className="n-card ps-card">
          <div className="ps-h"><span className="k red">QCM SUSPECTS</span><span className="bc-dim small">à partir de 10 réponses</span></div>
          {!s.suspects.length ? <p className="bc-dim small">Aucun QCM suspect pour l&apos;instant.</p> : (
            <ul className="ps-l">
              {s.suspects.map((q) => (
                <li key={q.id}>
                  <span className="tx"><b>{q.stem}</b><span>{q.rate} % de réussite sur {q.n} réponses{q.wrong && q.wrong_pct != null && q.wrong_pct >= 30 ? ` · ${q.wrong_pct} % cochent ${q.wrong}` : ''}</span></span>
                  <em>{q.wrong_pct != null && q.wrong_pct >= 60 ? 'Corrigé probablement faux' : q.rate < 25 ? 'Énoncé ambigu ?' : 'Trop facile'}</em>
                  <button type="button" className="bc-mini" onClick={() => onOpen(q.id)}>Ouvrir</button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="n-card ps-card">
          <div className="ps-h"><span className="k gold">SIGNALEMENTS{s.reports.length ? ` · ${s.reports.length} À TRAITER` : ''}</span></div>
          {!s.reports.length ? <p className="bc-dim small">Aucun signalement en attente.</p> : (
            <ul className="ps-l">
              {s.reports.map((r) => (
                <li key={r.id} className="rep">
                  <span className="who">{r.pseudo ?? '—'}</span>
                  <span className="tx"><b>« {r.message} »</b><span>{r.stem}</span></span>
                  <em className="dim">{ago(r.at)}</em>
                  <span className="acts"><button type="button" className="bc-mini" onClick={() => onOpen(r.question_id)}>Ouvrir</button><button type="button" className="bc-mini" onClick={() => handle(r.id)}>Traité ✓</button></span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="n-card ps-card">
          <div className="ps-h"><span className="k">PARTIES DU CM SANS QCM</span><span className="bc-dim small">{holes.total ? `${holes.empty} diapo${holes.empty > 1 ? 's' : ''} sur ${holes.total}` : ''}</span></div>
          {!holes.total ? <p className="bc-dim small">Ajoute le CM en PDF dans l&apos;Holodex et indique la diapo de chaque QCM.</p> : !holes.list.length ? <p className="bc-dim small">Tout le CM est couvert ✓</p> : (
            <ul className="ps-l">
              {holes.list.slice(0, 8).map((h) => (
                <li key={h.from} className="hole">
                  <b className="rg">{h.from === h.to ? `Diapo ${h.from}` : `Diapos ${h.from}–${h.to}`}</b>
                  <span className="tx"><span>{h.theme ? `près de « ${h.theme} »` : ''}</span></span>
                  <em className="dim">{h.to - h.from + 1} diapo{h.to > h.from ? 's' : ''}</em>
                  <button type="button" className="bc-mini" onClick={() => onNew(h.from)}>+ QCM</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

const CSS = `
.ps{display:flex;flex-direction:column;gap:16px}
.ps .small{font-size:12px}
.ps .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}.ps .k.red{color:#F09595}.ps .k.gold{color:#EF9F27}
.ps-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
.ps-kp{gap:6px!important;padding:18px!important}.ps-kp b{font:700 30px 'JetBrains Mono',monospace}
.ps-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:start}
.ps-card{gap:12px!important}
.ps-h{display:flex;align-items:center;justify-content:space-between;gap:10px}
.ps-th,.ps-l{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.ps-th li{display:grid;grid-template-columns:minmax(0,190px) minmax(0,1fr) 52px 18px auto;gap:12px;align-items:center;padding:10px 12px;border-radius:8px;background:#0E2C49}
.ps .tn{display:flex;flex-direction:column;gap:2px;min-width:0}.ps .tn b{font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ps .tn span{font-size:11px;color:#6F8FB0}
.ps .bar{height:8px;border-radius:4px;background:#17375A;overflow:hidden}.ps .bar i{display:block;height:100%;border-radius:4px}
.ps .pv{font:700 14px 'JetBrains Mono',monospace;text-align:right}
.ps .tr{color:#6F8FB0;font-weight:700}.ps .tr.up{color:#3FCF8E}.ps .tr.down{color:#F09595}
.ps-l li{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:12px;align-items:center;padding:10px 12px;border-radius:8px;background:#0E2C49}
.ps-l li.rep{grid-template-columns:auto minmax(0,1fr) auto auto}
.ps-l li.hole{grid-template-columns:120px minmax(0,1fr) auto auto}
.ps .tx{display:flex;flex-direction:column;gap:3px;min-width:0}.ps .tx b{font-size:13px;font-weight:600}.ps .tx span{font-size:12px;color:#9DBDDC;overflow:hidden;text-overflow:ellipsis}
.ps-l em{font-style:normal;font-size:12px;color:#F5C77E;white-space:nowrap}.ps-l em.dim{color:#6F8FB0}
.ps .who{font:700 12px 'JetBrains Mono',monospace;color:#85B7EB}
.ps .rg{font:700 12px 'JetBrains Mono',monospace;color:#F09595}
.ps .acts{display:flex;gap:6px}
@media (max-width:1100px){.ps-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.ps-grid{grid-template-columns:1fr}}
`;
