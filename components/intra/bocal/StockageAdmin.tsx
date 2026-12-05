'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { ErrBox } from '../Bocal';
import { fileUrl, isR2, r2Enabled, removeFiles, uploadR2 } from '@/lib/upload';

type F = { path: string; size: number | null; title: string | null; src: 'ressource' | 'image' };
type O = { path: string; size: number };

const fmt = (b: number) => (b <= 0 ? "0 Mo" : b >= 1e9 ? `${(b / 1e9).toFixed(2).replace('.', ',')} Go` : b >= 1e6 ? `${(b / 1e6).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(b / 1e3))} Ko`);
const sum = (l: { size: number | null }[]) => l.reduce((a, f) => a + (f.size ?? 0), 0);

/** Bocal : où sont stockés les fichiers de l'Holodex, transfert vers Cloudflare R2, ménage de l'ancien stockage. */
export default function StockageAdmin() {
  const supabase = useMemo(() => createClient(), []);
  const [r2, setR2] = useState<boolean | null>(null);
  const [files, setFiles] = useState<F[] | null>(null);
  const [orph, setOrph] = useState<O[] | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [run, setRun] = useState<{ done: number; total: number; cur: string; pct: number; fails: string[] } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [inv, orp] = await Promise.all([supabase.rpc('files_inventory'), supabase.rpc('files_orphans')]);
    if (inv.error) { setErr(inv.error.message); return; }
    setErr('');
    setFiles((inv.data as F[]) ?? []);
    setOrph(orp.error ? [] : ((orp.data as O[]) ?? []));
  }, [supabase]);
  useEffect(() => { load(); r2Enabled().then(setR2); }, [load]);

  /** Envoie un petit fichier sur R2, le relit, puis le supprime : vérifie clés + CORS. */
  const runTest = async () => {
    setTest(null); setBusy(true);
    const stamp = `test-${Date.now()}`;
    const up = await uploadR2(`_tests/${stamp}.txt`, new Blob([stamp], { type: 'text/plain' }));
    if (up.error) { setBusy(false); setTest({ ok: false, text: up.error }); return; }
    const { url, error } = await fileUrl(supabase, up.path);
    let ok = false, text = error ?? '';
    if (url) {
      try {
        const t0 = performance.now();
        const r = await fetch(url, { cache: 'no-store' });
        const body = await r.text();
        ok = r.ok && body === stamp;
        text = ok ? `Envoi et lecture réussis (lecture en ${Math.round(performance.now() - t0)} ms).` : `Lecture refusée (${r.status}).`;
      } catch { text = 'Lecture bloquée : vérifie la règle CORS du bucket.'; }
    }
    await removeFiles(supabase, [up.path]);
    setBusy(false);
    setTest({ ok, text });
  };

  /** Copie chaque fichier de Supabase vers R2 (même chemin), puis met à jour l'intra. */
  const transfer = async () => {
    const todo = (files ?? []).filter((f) => !isR2(f.path));
    if (!todo.length) return;
    setMsg(''); setConfirm(false);
    const state = { done: 0, total: todo.length, cur: '', pct: 0, fails: [] as string[] };
    setRun({ ...state });
    let i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const f = todo[i++];
        state.cur = f.title || f.path; state.pct = 0; setRun({ ...state });
        try {
          const src = await fileUrl(supabase, f.path, { ttl: 900 });
          if (!src.url) throw new Error(src.error ?? 'introuvable dans Supabase');
          const res = await fetch(src.url);
          if (!res.ok) throw new Error(`lecture Supabase ${res.status}`);
          const blob = await res.blob();
          const up = await uploadR2(f.path, blob, (p) => { state.pct = p; setRun({ ...state }); });
          if (up.error) throw new Error(up.error);
          const { error } = await supabase.rpc('files_moved', { p_old: f.path, p_new: up.path });
          if (error) throw new Error(error.message);
        } catch (e) {
          state.fails.push(`${f.title || f.path} : ${(e as Error).message}`);
        }
        state.done++; setRun({ ...state });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    state.cur = ''; setRun({ ...state });
    await load();
    setMsg(state.fails.length ? `${state.total - state.fails.length} fichiers transférés, ${state.fails.length} en échec (tu peux relancer).` : `${state.total} fichiers transférés sur R2.`);
  };

  /** Supprime de Supabase les fichiers que plus rien n'utilise. */
  const purge = async () => {
    if (!orph?.length) return;
    setBusy(true); setConfirm(false);
    const paths = orph.map((o) => o.path);
    let fail = '';
    for (let k = 0; k < paths.length; k += 100) {
      const { error } = await supabase.storage.from('ressources').remove(paths.slice(k, k + 100));
      if (error) { fail = error.message; break; }
    }
    setBusy(false);
    setMsg(fail ? `Ménage interrompu : ${fail}` : `${paths.length} anciens fichiers supprimés de Supabase (${fmt(sum(orph))} libérés).`);
    load();
  };

  if (err) return <ErrBox err={err} hint="0036_stockage_r2.sql" />;
  const onR2 = (files ?? []).filter((f) => isR2(f.path));
  const onSb = (files ?? []).filter((f) => !isR2(f.path));
  const running = !!run && run.done < run.total;

  return (
    <section className="n-card bc-panel stA">
      <style>{CSS}</style>
      <div className="stA-h">
        <span className="stA-k">STOCKAGE DES FICHIERS</span>
        <p className="bc-dim">Les fichiers de l’Holodex (PDF, vidéos, audio, images des cartes à trous) sont stockés sur Cloudflare R2 : jusqu’à 2 Go par fichier, lecture gratuite. Les étudiants reçoivent des liens temporaires, seulement s’ils sont connectés.</p>
      </div>

      <div className={`stA-st ${files !== null && onSb.length === 0 ? 'one' : ''}`}>
        <div className={`stA-box ${r2 ? 'ok' : r2 === false ? 'ko' : ''}`}>
          <span className="k">CLOUDFLARE R2</span>
          <b>{r2 === null ? '…' : r2 ? 'Branché' : 'Pas encore branché'}</b>
          <em>{r2 ? `${onR2.length} fichiers · ${fmt(sum(onR2))}` : 'Ajoute R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY et R2_BUCKET dans Vercel, puis redéploie.'}</em>
          {r2 && <button type="button" className="bc-mini" disabled={busy || running} onClick={runTest}>Tester l’envoi et la lecture</button>}
          {test && <p className={test.ok ? 'stA-ok' : 'bc-warn'}>{test.ok ? '✓ ' : ''}{test.text}</p>}
        </div>
        {(files === null || onSb.length > 0) && <div className="stA-box">
          <span className="k">ANCIEN STOCKAGE SUPABASE</span>
          <b>{files === null ? '…' : `${onSb.length} fichiers à transférer`}</b>
          <em>{files === null ? '' : onSb.length ? `${fmt(sum(onSb))} (taille des images non comptée)` : 'Tout est sur R2.'}</em>
          {r2 && onSb.length > 0 && <button type="button" className="bc-btn" disabled={busy || running} onClick={transfer}>Transférer vers R2</button>}
        </div>}
      </div>

      {run && (
        <div className="stA-run">
          <div className="stA-bar"><i style={{ width: `${((run.done + (running ? run.pct / 100 : 0)) / run.total) * 100}%` }} /></div>
          <span>{run.done} / {run.total}{run.cur ? ` · ${run.cur} (${run.pct} %)` : ''}</span>
          {run.fails.length > 0 && <ul className="stA-fails">{run.fails.map((f) => <li key={f}>{f}</li>)}</ul>}
        </div>
      )}

      {orph && orph.length > 0 && !running && (
        <div className="stA-purge">
          <div><b>{orph.length} anciens fichiers inutilisés dans Supabase</b> <span className="bc-dim">({fmt(sum(orph))}) : leurs copies sont sur R2, ou ils ne sont plus utilisés nulle part.</span></div>
          {confirm ? (
            <span className="stA-go">
              <span className="bc-warn">Suppression définitive de Supabase. Continuer ?</span>
              <button type="button" className="bc-btn" disabled={busy} onClick={purge}>Oui, supprimer</button>
              <button type="button" className="bc-mini" onClick={() => setConfirm(false)}>Annuler</button>
            </span>
          ) : <button type="button" className="bc-mini" disabled={busy} onClick={() => setConfirm(true)}>Libérer l’ancien stockage</button>}
        </div>
      )}
      {msg && <p className="stA-ok" role="status">{msg}</p>}
    </section>
  );
}

const CSS = `
.stA{display:flex;flex-direction:column;gap:16px}
.stA-h{display:flex;flex-direction:column;gap:6px}
.stA-k,.stA-box .k{font:700 11px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#FAC775}
.stA-st{display:grid;grid-template-columns:1fr 1fr;gap:12px}.stA-st.one{grid-template-columns:1fr}
@media (max-width:800px){.stA-st{grid-template-columns:1fr}}
.stA-box{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:16px;background:#10304F;box-shadow:inset 0 0 0 1px #24486E}
.stA-box.ok{box-shadow:inset 0 0 0 1px #1D9E75}.stA-box.ko{box-shadow:inset 0 0 0 1px #BA7517}
.stA-box b{font-size:18px}.stA-box em{font-style:normal;font-size:13px;color:#CFE3F7}
.stA-ok{color:#9FE1CB;font-size:13px;margin:0}
.stA-run{display:flex;flex-direction:column;gap:8px;font-size:13px;color:#CFE3F7}
.stA-bar{height:10px;background:#17375A}.stA-bar i{display:block;height:100%;background:linear-gradient(90deg,#1D9E75,#5DCAA5);transition:width .3s}
.stA-fails{margin:0;padding-left:18px;color:#F0997B;font-size:12px}
.stA-purge{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:14px 16px;background:rgba(6,24,43,.6);box-shadow:inset 0 0 0 1px #24486E;font-size:13px}
.stA-go{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
`;
