'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deckMatches, readFcApkg, type AnkiFc, type AnkiFcResult } from '@/lib/anki';
import { fileUrls, removeFiles, uploadFile } from '@/lib/upload';
import { cleanHtml, plain, r2Paths, textToHtml, withUrls } from '@/lib/fchtml';

type Status = 'brouillon' | 'validee' | 'archivee';
type Group = 'review' | 'live' | 'hidden';
export type FcNote = {
  id: string; item_id: string; front: string; back: string; extra: string | null; theme: string | null; slide: number | null;
  front_imgs: string[]; back_imgs: string[]; trap: string | null; source: string | null; status: Status; external_ref: string | null; position: number; created_at: string;
};
const COLS = 'id,item_id,front,back,extra,theme,slide,front_imgs,back_imgs,trap,source,status,external_ref,position,created_at';
/** Tous les chemins d'images d'une carte (dans le texte et dans les champs images). */
const pathsOf = (n: Pick<FcNote, 'front' | 'back' | 'extra' | 'trap' | 'front_imgs' | 'back_imgs'>) => [...r2Paths(n.front, n.back, n.extra, n.trap), ...(n.front_imgs ?? []), ...(n.back_imgs ?? [])];
const GROUPS: [Group, string][] = [['review', 'À relire'], ['live', 'En ligne'], ['hidden', 'Masquées']];
const groupOf = (s: Status): Group => (s === 'validee' ? 'live' : s === 'archivee' ? 'hidden' : 'review');
const complete = (n: FcNote) => (!!plain(n.front) || !!n.front_imgs?.length) && (!!plain(n.back) || /<img/i.test(n.back) || !!n.back_imgs?.length);
const extOf = (name: string, type: string) => (name.match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? type.split('/')[1] ?? 'png').toLowerCase().replace('jpeg', 'jpg').replace('svg+xml', 'svg');

/** Bocal · flashcards d'un projet : import des decks Anki, édition recto / verso, mise en ligne. */
export default function FcAdmin({ supabase, itemId, title, themes, onCount, onError }: {
  supabase: SupabaseClient; itemId: string; title: string; themes: string[]; onCount: (n: number) => void; onError: (m: string) => void;
}) {
  const [notes, setNotes] = useState<FcNote[] | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [stats, setStats] = useState<Record<string, { n: number; rate: number }>>({});
  const [group, setGroup] = useState<Group>('review');
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState('');
  const apkg = useRef<HTMLInputElement>(null);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const sign = useCallback(async (list: FcNote[]) => {
    const paths = Array.from(new Set(list.flatMap(pathsOf)));
    if (!paths.length) return;
    const got = await fileUrls(supabase, paths);
    setUrls((u) => ({ ...u, ...got }));
  }, [supabase]);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('fc_notes').select(COLS).eq('item_id', itemId).order('position').order('created_at');
    if (error) { onError(error.message); setNotes([]); return; }
    const list = (data ?? []) as FcNote[];
    setNotes(list);
    sign(list);
    supabase.rpc('bocal_fc_stats', { p_item: itemId }).then(({ data: s, error: e }) => { if (!e) setStats((s ?? {}) as Record<string, { n: number; rate: number }>); });
  }, [supabase, itemId, onError, sign]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (notes) onCount(notes.length); }, [notes, onCount]);

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (notes ?? []).filter((n) => groupOf(n.status) === group && (!k || `${plain(n.front)} ${plain(n.back)} ${n.theme ?? ''}`.toLowerCase().includes(k)));
  }, [notes, group, q]);
  const cur = notes?.find((n) => n.id === sel) ?? shown[0] ?? null;
  const ready = (notes ?? []).filter((n) => groupOf(n.status) === 'review' && complete(n));

  /* ---------- enregistrement ---------- */
  const patch = (id: string, p: Partial<FcNote>, ms = 600) => {
    setNotes((l) => (l ?? []).map((n) => (n.id === id ? { ...n, ...p } : n)));
    const key = `${id}-${Object.keys(p).join()}`;
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(async () => {
      const { error } = await supabase.from('fc_notes').update({ ...p, updated_at: new Date().toISOString() }).eq('id', id);
      if (error) onError(error.message);
    }, ms);
  };
  /** Champs images : enregistre la liste, et retire de R2 une image que plus aucune carte n'utilise. */
  const patchImgs = (n: FcNote, key: 'front_imgs' | 'back_imgs', list: string[]) => {
    const removed = (n[key] ?? []).filter((p) => !list.includes(p));
    patch(n.id, { [key]: list } as Partial<FcNote>, 0);
    if (removed.length) {
      const still = new Set((notes ?? []).flatMap((x) => pathsOf(x.id === n.id ? { ...x, [key]: list } : x)));
      const gone = removed.filter((p) => !still.has(p));
      if (gone.length) removeFiles(supabase, gone);
    }
  };
  const setStatus = async (ids: string[], status: Status) => {
    setNotes((l) => (l ?? []).map((n) => (ids.includes(n.id) ? { ...n, status } : n)));
    const { error } = await supabase.from('fc_notes').update({ status, updated_at: new Date().toISOString() }).in('id', ids);
    if (error) onError(error.message);
  };
  const remove = async (n: FcNote) => {
    const rest = (notes ?? []).filter((x) => x.id !== n.id);
    setNotes(rest); setSel(null);
    const { error } = await supabase.from('fc_notes').delete().eq('id', n.id);
    if (error) { onError(error.message); return; }
    // images que plus aucune carte n'utilise
    const still = new Set(rest.flatMap(pathsOf));
    const gone = pathsOf(n).filter((p) => !still.has(p));
    if (gone.length) removeFiles(supabase, gone);
  };
  const create = async () => {
    const pos = Math.max(-1, ...(notes ?? []).map((n) => n.position)) + 1;
    const { data, error } = await supabase.from('fc_notes').insert({ item_id: itemId, front: '', back: '', status: 'brouillon', position: pos }).select(COLS).single();
    if (error && /column|schema cache/i.test(error.message)) { onError(`Lance la migration 0038_flashcards_restitution.sql dans Supabase › SQL Editor. (${error.message})`); return; }
    if (error) { onError(error.message); return; }
    setNotes((l) => [...(l ?? []), data as FcNote]);
    setGroup('review'); setQ(''); setSel((data as FcNote).id);
  };
  /** Image collée ou choisie dans un champ : envoyée sur R2, renvoie son chemin. */
  const uploadImg = async (f: Blob, name = 'image.png') => {
    const up = await uploadFile(supabase, `fc/${itemId}/${crypto.randomUUID()}.${extOf(name, f.type)}`, new File([f], name, { type: f.type || 'image/png' }));
    if (up.error) { onError(up.error); return null; }
    const got = await fileUrls(supabase, [up.path]);
    setUrls((u) => ({ ...u, ...got }));
    return { path: up.path, url: got[up.path] ?? '' };
  };

  /* ---------- import Anki ---------- */
  const importDeck = async (r: AnkiFcResult, list: AnkiFc[], live: boolean, refresh: boolean) => {
    const tag = itemId.slice(0, 8);
    const byRef = new Map((notes ?? []).filter((n) => n.external_ref).map((n) => [n.external_ref as string, n]));
    const fresh = list.filter((c) => !byRef.has(`${c.ref}:${tag}`));
    const again = refresh ? list.filter((c) => byRef.has(`${c.ref}:${tag}`)) : [];
    // images : envoyées une seule fois, même si plusieurs cartes les utilisent
    const names = Array.from(new Set([...fresh, ...again].flatMap((c) => c.media))).filter((n) => r.media[n]);
    const map: Record<string, string> = {};
    let fail = 0;
    for (const [k, name] of names.entries()) {
      setBusy(`Import : image ${k + 1} sur ${names.length}…`);
      const up = await uploadFile(supabase, `fc/${itemId}/${crypto.randomUUID()}.${extOf(name, r.media[name].type)}`, new File([r.media[name]], name, { type: r.media[name].type }));
      if (up.error) { fail++; onError(up.error); } else map[name] = up.path;
    }
    const fix = (h: string) => cleanHtml(h, (el) => map[el.getAttribute('src') ?? ''] ?? null);
    const fields = (c: AnkiFc) => ({
      front: fix(c.front), back: fix(c.back), extra: c.extra ? fix(c.extra) || null : null,
      theme: c.theme, slide: c.slide, trap: c.trap ? fix(c.trap) || null : null, source: c.source,
      front_imgs: c.frontImgs.map((x) => map[x]).filter(Boolean), back_imgs: c.backImgs.map((x) => map[x]).filter(Boolean),
    });
    let pos = Math.max(-1, ...(notes ?? []).map((n) => n.position)) + 1;
    const rows = fresh.map((c) => ({ item_id: itemId, ...fields(c), status: live ? 'validee' : 'brouillon', external_ref: `${c.ref}:${tag}`, position: pos++ }));
    let n = 0, upd = 0;
    for (let i = 0; i < rows.length; i += 200) {
      setBusy(`Import : cartes ${i + 1} à ${Math.min(i + 200, rows.length)} sur ${rows.length}…`);
      const { error } = await supabase.from('fc_notes').insert(rows.slice(i, i + 200));
      if (error) { onError(error.message); fail += Math.min(200, rows.length - i); } else n += Math.min(200, rows.length - i);
    }
    // cartes déjà là : texte, images, piège, source remis à jour (statut et progression des étudiants gardés)
    const oldPaths: string[] = [];
    for (const [k, c] of again.entries()) {
      setBusy(`Mise à jour : carte ${k + 1} sur ${again.length}…`);
      const prev = byRef.get(`${c.ref}:${tag}`)!;
      oldPaths.push(...pathsOf(prev));
      const { error } = await supabase.from('fc_notes').update({ ...fields(c), updated_at: new Date().toISOString() }).eq('id', prev.id);
      if (error) { onError(error.message); fail++; } else upd++;
    }
    setBusy('');
    await load();
    if (oldPaths.length) {
      const { data } = await supabase.from('fc_notes').select(COLS).eq('item_id', itemId);
      const still = new Set(((data ?? []) as FcNote[]).flatMap(pathsOf));
      const gone = Array.from(new Set(oldPaths)).filter((p) => !still.has(p));
      if (gone.length) removeFiles(supabase, gone);
    }
    setGroup(live || (!n && upd) ? 'live' : 'review'); setSel(null);
    return { n, upd, skip: list.length - fresh.length - again.length, fail };
  };

  if (!notes) return <p className="bc-dim">Chargement des flashcards…</p>;
  const g = cur ? groupOf(cur.status) : 'review';
  const idx = cur ? shown.findIndex((n) => n.id === cur.id) : -1;
  const st = cur ? stats[cur.id] : null;

  return (
    <div className="fca">
      <style>{CSS}</style>
      <input ref={apkg} type="file" accept=".apkg,.colpkg" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = ''; }} />

      <div className="fca-bar">
        <div className="fca-st" role="tablist" aria-label="Statut">
          {GROUPS.map(([id, l]) => (
            <button key={id} type="button" role="tab" aria-selected={group === id} className={`${id} ${group === id ? 'on' : ''}`} onClick={() => { setGroup(id); setSel(null); }}>
              <i />{l} · {notes.filter((n) => groupOf(n.status) === id).length}
            </button>
          ))}
        </div>
        <span className="fca-sp" />
        {busy && <span className="fca-busy" aria-live="polite">{busy}</span>}
        {ready.length > 1 && <button type="button" className="bc-btn fca-ok" onClick={() => setStatus(ready.map((n) => n.id), 'validee')}>Mettre en ligne les {ready.length} prêtes ✓</button>}
        <button type="button" className="bc-mini" onClick={() => apkg.current?.click()} disabled={!!busy}>Importer un deck Anki</button>
        <button type="button" className="bc-btn" onClick={create} disabled={!!busy}>+ Nouvelle carte</button>
      </div>

      {file ? (
        <section className="n-card fca-panel"><ImportPanel file={file} title={title} known={new Set((notes ?? []).map((n) => n.external_ref ?? ''))} tag={itemId.slice(0, 8)} onCancel={() => setFile(null)} onImport={importDeck} busy={busy} /></section>
      ) : !notes.length ? (
        <section className="n-card fca-empty">
          <span className="k">FLASHCARDS</span>
          <h2>Une question, une réponse à restituer de mémoire</h2>
          <p className="bc-dim">Importe un deck Anki : les cartes question / réponse (Basique ou tes propres types de note) et les textes à trous arrivent avec leurs images. Les QCM et les images occlusion du deck sont laissés de côté : ils ont leurs onglets. Tu peux aussi écrire une carte ici. L&apos;étudiant lit la question, affiche la réponse, puis dit « Bon » ou « Encore ».</p>
          <div className="bc-filters"><button type="button" className="bc-btn" onClick={() => apkg.current?.click()}>Importer un deck Anki</button><button type="button" className="bc-mini" onClick={create}>Écrire une carte</button></div>
        </section>
      ) : (
        <div className="fca-grid">
          <aside className="n-card fca-list">
            <input className="bc-input" type="search" placeholder="Chercher dans les cartes…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Chercher dans les cartes" />
            {!shown.length && <p className="bc-dim small">{q ? 'Aucune carte trouvée.' : group === 'review' ? 'Rien à relire.' : group === 'live' ? 'Aucune carte en ligne.' : 'Aucune carte masquée.'}</p>}
            <ul>
              {shown.map((n) => {
                const s = stats[n.id];
                return (
                  <li key={n.id}><button type="button" className={cur?.id === n.id ? 'on' : ''} onClick={() => setSel(n.id)}>
                    <b>{plain(n.front) || <em>Carte vide</em>}</b>
                    <span className="mt">{[n.theme, n.slide ? `diapo ${n.slide}` : null].filter(Boolean).join(' · ') || plain(n.back).slice(0, 60)}</span>
                    <span className={`stt ${groupOf(n.status)}`}>{groupOf(n.status) === 'review' ? (complete(n) ? 'à relire' : 'incomplète') : groupOf(n.status) === 'live' ? `en ligne${s ? ` · ${s.rate} % bon` : ''}` : 'masquée'}</span>
                  </button></li>
                );
              })}
            </ul>
          </aside>

          {cur ? (
            <section key={cur.id} className="n-card fca-ed">
              <div className="fca-sbar">
                <span className={`badge ${g}`}>{g === 'review' ? 'À RELIRE' : g === 'live' ? 'EN LIGNE' : 'MASQUÉE'}</span>
                <span className="bc-dim small">Carte {idx + 1} / {shown.length}{st ? ` · ${st.n} révision${st.n > 1 ? 's' : ''}, ${st.rate} % bon` : ''}</span>
                <span className="fca-sp" />
                <button type="button" className="bc-mini" disabled={idx <= 0} onClick={() => setSel(shown[idx - 1]?.id ?? null)} aria-label="Carte précédente">←</button>
                <button type="button" className="bc-mini" disabled={idx < 0 || idx >= shown.length - 1} onClick={() => setSel(shown[idx + 1]?.id ?? null)} aria-label="Carte suivante">→</button>
                {g !== 'live' && <button type="button" className="bc-btn fca-ok" disabled={!complete(cur)} onClick={() => { setStatus([cur.id], 'validee'); setSel(shown[idx + 1]?.id ?? null); }}>{g === 'hidden' ? 'Remettre en ligne' : 'Valider · mettre en ligne'} ✓</button>}
                {g === 'live' && <button type="button" className="bc-mini" onClick={() => setStatus([cur.id], 'archivee')}>Masquer</button>}
                {g === 'live' && <button type="button" className="bc-mini" onClick={() => setStatus([cur.id], 'brouillon')}>Repasser à relire</button>}
              </div>
              <div className="fca-side q"><span className="sd">RECTO</span>
                <Rich label="Question" value={cur.front} urls={urls} upload={uploadImg} onChange={(h) => patch(cur.id, { front: h })} placeholder="La question, la notion à définir…" />
                <ImgStrip label="Image de la question" hint="cas clinique, radio, photo…" paths={cur.front_imgs ?? []} urls={urls} upload={uploadImg} onChange={(l) => patchImgs(cur, 'front_imgs', l)} />
              </div>
              <div className="fca-side a"><span className="sd">VERSO</span>
                <Rich label="Réponse attendue" value={cur.back} urls={urls} upload={uploadImg} onChange={(h) => patch(cur.id, { back: h })} placeholder="Ce que l’étudiant doit restituer de mémoire" tall
                  tip="« - » puce · « -- » sous-puce · « + » numéro · « # » intertitre · **gras** : mis en forme automatiquement" />
                <ImgStrip label="Schéma de la réponse" hint="schéma, tableau, photo annotée…" paths={cur.back_imgs ?? []} urls={urls} upload={uploadImg} onChange={(l) => patchImgs(cur, 'back_imgs', l)} />
                <Rich label="Piège" value={cur.trap ?? ''} urls={urls} upload={uploadImg} onChange={(h) => patch(cur.id, { trap: h || null })} placeholder="Ce qu’on confond souvent, la question qui tombe…" small />
                <Rich label="Complément (facultatif)" value={cur.extra ?? ''} urls={urls} upload={uploadImg} onChange={(h) => patch(cur.id, { extra: h || null })} placeholder="Moyen mnémotechnique, précision du cours…" small />
              </div>
              <div className="fca-row">
                <label className="fca-f"><span>Thème</span><input className="bc-input" list="fca-themes" value={cur.theme ?? ''} placeholder="Général" onChange={(e) => patch(cur.id, { theme: e.target.value || null })} /></label>
                <datalist id="fca-themes">{themes.map((t) => <option key={t} value={t} />)}</datalist>
                <label className="fca-f"><span>Source</span><input className="bc-input" value={cur.source ?? ''} placeholder="Cours Pr …, diapo, annale 2023-2024" onChange={(e) => patch(cur.id, { source: e.target.value || null })} /></label>
                <label className="fca-f sm"><span>Diapo du CM</span><input className="bc-input" type="number" min={1} value={cur.slide ?? ''} onChange={(e) => patch(cur.id, { slide: e.target.value ? Number(e.target.value) : null })} /></label>
                <span className="fca-sp" />
                <DeleteBtn onYes={() => remove(cur)} />
              </div>
            </section>
          ) : <section className="n-card fca-none"><p className="bc-dim">Choisis une carte dans la liste.</p></section>}
        </div>
      )}
    </div>
  );
}

/** Champ mis en forme (gras, italique, souligné, images collées), enregistré nettoyé. */
function Rich({ label, value, urls, onChange, upload, placeholder, tall, small, tip }: {
  label: string; value: string; urls: Record<string, string>; onChange: (html: string) => void;
  upload: (f: Blob, name?: string) => Promise<{ path: string; url: string } | null>; placeholder: string; tall?: boolean; small?: boolean; tip?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pic = useRef<HTMLInputElement>(null);
  const t = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [empty, setEmpty] = useState(!plain(value) && !/<img/i.test(value));
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || document.activeElement === el) return;
    const h = withUrls(value, urls);
    if (el.innerHTML !== h) el.innerHTML = h;
  }, [value, urls]);

  const commit = () => {
    const el = ref.current;
    if (!el) return;
    const h = cleanHtml(el.innerHTML);
    setEmpty(!plain(h) && !/<img/i.test(h));
    if (h !== value) onChange(h);
  };
  const later = () => { clearTimeout(t.current); t.current = setTimeout(commit, 700); };
  const insertImg = async (f: Blob, name?: string) => {
    setSending(true);
    const r = await upload(f, name);
    setSending(false);
    if (!r) return;
    ref.current?.focus();
    document.execCommand('insertHTML', false, `<img src="${r.url.replace(/"/g, '%22')}" data-src="${r.path}" alt="">`);
    commit();
  };
  const cmd = (c: string) => { ref.current?.focus(); document.execCommand(c); later(); };

  return (
    <div className={`fca-rich ${tall ? 'tall' : ''} ${small ? 'small' : ''}`}>
      <div className="hd">
        <span className="lb">{label}</span>
        <span className="tools">
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd('bold')} aria-label="Gras"><b>G</b></button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd('italic')} aria-label="Italique"><i>I</i></button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd('underline')} aria-label="Souligné"><u>S</u></button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd('insertUnorderedList')} aria-label="Liste à puces">•</button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd('removeFormat')} aria-label="Effacer la mise en forme">⌫</button>
          <button type="button" onClick={() => pic.current?.click()} disabled={sending}>{sending ? 'Envoi…' : '+ Image'}</button>
        </span>
        <input ref={pic} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) insertImg(f, f.name); e.target.value = ''; }} />
      </div>
      <div ref={ref} className={`ed ${empty ? 'empty' : ''}`} contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={label} data-ph={placeholder}
        onInput={() => { setEmpty(!ref.current?.textContent?.trim() && !ref.current?.querySelector('img')); later(); }}
        onBlur={() => { clearTimeout(t.current); commit(); }}
        onPaste={(e) => {
          const img = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'));
          e.preventDefault();
          if (img) { insertImg(img, img.name || 'image.png'); return; }
          const html = e.clipboardData.getData('text/html');
          const txt = e.clipboardData.getData('text/plain');
          document.execCommand('insertHTML', false, html ? cleanHtml(html, () => null) : textToHtml(txt));
          later();
        }}
        onDrop={(e) => {
          const img = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
          if (img) { e.preventDefault(); insertImg(img, img.name); }
        }} />
      {tip && <span className="tip">{tip}</span>}
    </div>
  );
}

/** Champ images (ImageRecto / Schema) : vignettes, ajout par bouton, collage ou glisser-déposer. */
function ImgStrip({ label, hint, paths, urls, upload, onChange }: {
  label: string; hint: string; paths: string[]; urls: Record<string, string>;
  upload: (f: Blob, name?: string) => Promise<{ path: string; url: string } | null>; onChange: (l: string[]) => void;
}) {
  const pic = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(0);
  const [over, setOver] = useState(false);
  const add = async (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;
    setSending(imgs.length);
    const got: string[] = [];
    for (const f of imgs) { const r = await upload(f, f.name || 'image.png'); if (r) got.push(r.path); setSending((n) => n - 1); }
    if (got.length) onChange([...paths, ...got]);
  };
  const move = (i: number, d: -1 | 1) => { const l = [...paths]; const j = i + d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; onChange(l); };
  return (
    <div className={`fca-imgs ${over ? 'over' : ''}`} tabIndex={0} aria-label={`${label} : colle une image ou glisse-la ici`}
      onPaste={(e) => { const f = Array.from(e.clipboardData.files); if (f.length) { e.preventDefault(); add(f); } }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { setOver(false); const f = Array.from(e.dataTransfer.files); if (f.length) { e.preventDefault(); add(f); } }}>
      <div className="hd"><span className="lb">{label}</span><span className="hint">{hint}</span>
        <button type="button" className="add" onClick={() => pic.current?.click()} disabled={sending > 0}>{sending ? 'Envoi…' : '+ Image'}</button>
        <input ref={pic} type="file" accept="image/*" multiple hidden onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
      </div>
      {paths.length ? (
        <ul>
          {paths.map((p, i) => (
            <li key={p}>
              {urls[p] ? <img src={urls[p]} alt="" /> : <span className="miss">image</span>}
              <span className="ops">
                {paths.length > 1 && <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Déplacer à gauche">←</button>}
                {paths.length > 1 && <button type="button" onClick={() => move(i, 1)} disabled={i === paths.length - 1} aria-label="Déplacer à droite">→</button>}
                <button type="button" className="x" onClick={() => onChange(paths.filter((x) => x !== p))} aria-label="Retirer l'image">✕</button>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="empty">Glisse une image ici, colle-la (⌘V) ou clique sur « + Image ».</p>}
    </div>
  );
}

function DeleteBtn({ onYes }: { onYes: () => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button type="button" className="bc-mini fca-danger" onClick={() => setAsk(true)}>Supprimer la carte</button>;
  return (
    <div className="fca-confirm"><span>La carte et la progression des étudiants seront supprimées.</span>
      <button type="button" className="bc-mini fca-danger" onClick={onYes}>Oui, supprimer</button><button type="button" className="bc-mini" onClick={() => setAsk(false)}>Annuler</button>
    </div>
  );
}

function ImportPanel({ file, title, known, tag, onCancel, onImport, busy }: {
  file: File; title: string; known: Set<string>; tag: string; onCancel: () => void; busy: string;
  onImport: (r: AnkiFcResult, l: AnkiFc[], live: boolean, refresh: boolean) => Promise<{ n: number; upd: number; skip: number; fail: number }>;
}) {
  const [r, setR] = useState<AnkiFcResult | null>(null);
  const [err, setErr] = useState('');
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [live, setLive] = useState(false);
  const [refresh, setRefresh] = useState(true);
  const [done, setDone] = useState<{ n: number; upd: number; skip: number; fail: number } | null>(null);
  useEffect(() => {
    readFcApkg(file).then((x) => {
      setR(x);
      const match = x.decks.filter((d) => deckMatches(d.name, title));
      setOn(Object.fromEntries(x.decks.map((d) => [d.name, match.length ? match.some((m) => m.name === d.name) : true])));
    }).catch((e) => setErr((e as Error).message));
  }, [file, title]);
  if (err) return <div className="fca-imp"><p className="bc-warn">Impossible de lire ce deck : {err}</p><button type="button" className="bc-mini" onClick={onCancel}>Fermer</button></div>;
  if (!r) return <div className="fca-imp"><p className="bc-dim">Lecture de « {file.name} »…</p></div>;
  const others = [r.skipped.qcm && `${r.skipped.qcm} QCM`, r.skipped.io && `${r.skipped.io} image${r.skipped.io > 1 ? 's' : ''} occlusion`].filter(Boolean).join(' et ');
  if (!r.cards.length) return (
    <div className="fca-imp">
      <p className="bc-warn">Aucune carte question / réponse dans ce deck.</p>
      {others && <p className="bc-dim small">Le deck contient {others} : importe-les depuis leurs onglets.</p>}
      <button type="button" className="bc-mini" onClick={onCancel}>Fermer</button>
    </div>
  );
  const list = r.cards.filter((c) => on[c.deck]);
  const nImg = new Set(list.flatMap((c) => c.media)).size;
  const nKnown = list.filter((c) => known.has(`${c.ref}:${tag}`)).length;
  const nNew = list.length - nKnown;
  return (
    <div className="fca-imp">
      <div className="hd"><span className="k">IMPORT · {file.name.toUpperCase()}</span>
        <span className="bc-dim small">{r.cards.length} carte{r.cards.length > 1 ? 's' : ''} trouvée{r.cards.length > 1 ? 's' : ''}{others ? ` · ${others} laissé${r.skipped.qcm + r.skipped.io > 1 ? 's' : ''} de côté` : ''}{r.skipped.empty ? ` · ${r.skipped.empty} note${r.skipped.empty > 1 ? 's' : ''} vide${r.skipped.empty > 1 ? 's' : ''}` : ''}{r.missing ? ` · ${r.missing} image${r.missing > 1 ? 's' : ''} absente${r.missing > 1 ? 's' : ''} du deck` : ''}</span></div>
      <ul className="decks">
        {r.decks.map((d) => (
          <li key={d.name}><label><input type="checkbox" checked={!!on[d.name]} onChange={(e) => setOn((o) => ({ ...o, [d.name]: e.target.checked }))} /><b>{d.name}</b><span>{d.n} carte{d.n > 1 ? 's' : ''}</span></label></li>
        ))}
      </ul>
      {list[0] && (
        <div className="fca-peek" aria-label="Aperçu de la première carte">
          <span className="k">APERÇU</span>
          <div><em>Recto</em><p>{plain(list[0].front).slice(0, 220)}</p></div>
          <div><em>Verso</em><p>{plain(list[0].back).slice(0, 220)}</p></div>
        </div>
      )}
      {nNew > 0 && <label className="fca-live"><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> Mettre en ligne tout de suite <span className="bc-dim small">(sinon, les nouvelles cartes arrivent dans « À relire »)</span></label>}
      {nKnown > 0 && <label className="fca-live"><input type="checkbox" checked={refresh} onChange={(e) => setRefresh(e.target.checked)} /> Mettre à jour les {nKnown} carte{nKnown > 1 ? 's' : ''} déjà importée{nKnown > 1 ? 's' : ''} <span className="bc-dim small">(texte, images, piège, source, diapo · leur statut et la progression des étudiants sont gardés)</span></label>}
      <p className="bc-dim small">Un texte à trous donne une carte par trou (c1, c2…). Une carte déjà importée dans ce projet n&apos;est jamais dupliquée.</p>
      {done ? (
        <div className="bc-filters"><span className="ok">{done.n} carte{done.n > 1 ? 's' : ''} importée{done.n > 1 ? 's' : ''}{done.upd ? ` · ${done.upd} mise${done.upd > 1 ? 's' : ''} à jour` : ''}{done.skip ? ` · ${done.skip} déjà là` : ''}{done.fail ? ` · ${done.fail} en échec` : ''}</span><button type="button" className="bc-mini" onClick={onCancel}>Fermer</button></div>
      ) : (
        <div className="bc-filters">
          <button type="button" className="bc-btn" disabled={!(nNew || (nKnown && refresh)) || !!busy} onClick={async () => setDone(await onImport(r, list, live, refresh))}>{busy || [nNew && `Importer ${nNew} carte${nNew > 1 ? 's' : ''}`, nKnown && refresh && `mettre à jour ${nKnown}`].filter(Boolean).join(' · ').replace(/^m/, 'M') || 'Rien de nouveau'}{!busy && nImg ? ` · ${nImg} image${nImg > 1 ? 's' : ''}` : ''}</button>
          <button type="button" className="bc-mini" onClick={onCancel} disabled={!!busy}>Annuler</button>
        </div>
      )}
    </div>
  );
}

const CSS = `
.fca{display:flex;flex-direction:column;gap:14px}
.fca .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.fca .small{font-size:12px}
.fca-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.fca-st{display:flex;gap:6px}
.fca-st button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:8px;min-height:36px;padding:0 14px;border-radius:999px;border:1px solid #24486E;color:#9DBDDC;font:600 13px Inter,sans-serif}
.fca-st button i{width:8px;height:8px;border-radius:50%}
.fca-st .review i{background:#EF9F27}.fca-st .live i{background:#3FCF8E}.fca-st .hidden i{background:#6F8FB0}
.fca-st button.on{background:#FFFFFF;border-color:#FFFFFF;color:#0B2540}.fca-st button:focus-visible{outline:2px solid #85B7EB}
.fca-sp{flex:1}
.fca-busy{font-size:13px;color:#F5C77E}
.bc-btn.fca-ok{background:#3FCF8E;border-color:#3FCF8E;color:#0B2540}
.fca .bc-btn:disabled,.fca .bc-mini:disabled{opacity:.35;cursor:default}
.fca-panel{padding:20px!important}
.fca-empty{padding:28px!important;gap:12px!important;max-width:780px}
.fca-empty h2{margin:0;font-size:22px}
.fca-grid{display:grid;grid-template-columns:320px minmax(0,1fr);gap:14px;align-items:start}
@media (max-width:1000px){.fca-grid{grid-template-columns:1fr}}
.fca-list{padding:12px!important;gap:8px!important;max-height:calc(100vh - 200px);overflow:auto}
.fca-list ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:3px}
.fca-list li button{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:flex;flex-direction:column;gap:3px;padding:9px 10px;border-radius:8px}
.fca-list li button:hover{background:#10304F}.fca-list li button.on{background:#17375A;box-shadow:inset 3px 0 0 #85B7EB}
.fca-list li button:focus-visible{outline:2px solid #85B7EB}
.fca-list b{font-size:13px;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.fca-list b em{font-style:italic;color:#6F8FB0;font-weight:500}
.fca-list .mt{font-size:11px;color:#9DBDDC;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fca-list .stt{font:700 9.5px 'JetBrains Mono',monospace}
.fca-list .stt.review{color:#F5C77E}.fca-list .stt.live{color:#7FD3A8}.fca-list .stt.hidden{color:#6F8FB0}
.fca-ed{gap:14px!important;padding:16px 18px!important}
.fca-sbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid #17375A}
.fca .badge{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;padding:5px 9px;border-radius:4px}
.fca .badge.review{background:rgba(239,159,39,.16);color:#F5C77E}.fca .badge.live{background:rgba(63,207,142,.15);color:#7FD3A8}.fca .badge.hidden{background:#17375A;color:#9DBDDC}
.fca-rich{display:flex;flex-direction:column;gap:6px}
.fca-rich .hd{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.fca-rich .lb{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#9DBDDC;text-transform:uppercase}
.fca-rich .tools{margin-left:auto;display:flex;gap:4px}
.fca-rich .tools button{all:unset;cursor:pointer;min-width:28px;height:26px;padding:0 7px;box-sizing:border-box;border-radius:5px;border:1px solid #24486E;color:#CFE3F7;font:600 12px Inter,sans-serif;display:inline-flex;align-items:center;justify-content:center}
.fca-rich .tools button:hover{border-color:#85B7EB;color:#FFFFFF}.fca-rich .tools button:focus-visible{outline:2px solid #85B7EB}
.fca-rich .tools button:disabled{opacity:.4;cursor:default}
.fca-rich .ed{min-height:70px;padding:12px 14px;border-radius:8px;background:#06182B;box-shadow:inset 0 0 0 1px #24486E;font:500 15px/1.55 Inter,sans-serif;color:#EAF3FC;outline:none;overflow-wrap:anywhere}
.fca-rich.tall .ed{min-height:120px}.fca-rich.small .ed{min-height:46px;font-size:13.5px}
.fca-rich .ed:focus{box-shadow:inset 0 0 0 2px #378ADD}
.fca-rich .ed.empty:before{content:attr(data-ph);color:#4E6E8E;pointer-events:none}
.fca-rich .ed img{max-width:100%;max-height:260px;border-radius:6px;background:#F6F3EC;vertical-align:middle}
.fca-rich .ed .cz,.fca-peek .cz{color:#FFB347;font-weight:700}
.fca-rich .ed ul,.fca-rich .ed ol{margin:4px 0;padding-left:22px}
.fca-rich .ed table{border-collapse:collapse}.fca-rich .ed td,.fca-rich .ed th{border:1px solid #24486E;padding:4px 8px}
.fca-side{display:flex;flex-direction:column;gap:12px;padding:14px 14px 16px;border-radius:10px;background:rgba(6,24,43,.35);box-shadow:inset 3px 0 0 #378ADD}
.fca-side.a{box-shadow:inset 3px 0 0 #3FCF8E}
.fca-side .sd{font:700 11px 'JetBrains Mono',monospace;letter-spacing:.18em;color:#85B7EB}.fca-side.a .sd{color:#7FD3A8}
.fca-rich .tip{font-size:11.5px;color:#6F8FB0}
.fca-imgs{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:8px;border:1px dashed #24486E;outline:none}
.fca-imgs:focus-visible{border-color:#85B7EB}.fca-imgs.over{border-color:#3FCF8E;background:rgba(63,207,142,.08)}
.fca-imgs .hd{display:flex;align-items:center;gap:8px}
.fca-imgs .lb{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#9DBDDC;text-transform:uppercase}
.fca-imgs .hint{font-size:11.5px;color:#6F8FB0}
.fca-imgs .add{all:unset;cursor:pointer;margin-left:auto;height:26px;padding:0 9px;border-radius:5px;border:1px solid #24486E;color:#CFE3F7;font:600 12px Inter,sans-serif;display:inline-flex;align-items:center}
.fca-imgs .add:hover{border-color:#85B7EB}.fca-imgs .add:disabled{opacity:.5}
.fca-imgs ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:10px}
.fca-imgs li{position:relative;width:170px;height:120px;border-radius:8px;overflow:hidden;background:#F6F3EC;box-shadow:0 0 0 1px #24486E}
.fca-imgs li img{width:100%;height:100%;object-fit:contain;display:block}
.fca-imgs .miss{display:flex;height:100%;align-items:center;justify-content:center;color:#6F8FB0;font-size:12px}
.fca-imgs .ops{position:absolute;top:4px;right:4px;display:flex;gap:3px}
.fca-imgs .ops button{all:unset;cursor:pointer;width:22px;height:22px;border-radius:5px;background:rgba(11,37,64,.85);color:#FFFFFF;font-size:11px;display:flex;align-items:center;justify-content:center}
.fca-imgs .ops button:disabled{opacity:.3}.fca-imgs .ops .x:hover{background:#A32D2D}
.fca-imgs .empty{margin:0;font-size:12px;color:#4E6E8E}
.fca-row{display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap;padding-top:12px;border-top:1px solid #17375A}
.fca-f{display:flex;flex-direction:column;gap:6px;flex:1 1 220px}.fca-f.sm{flex:0 0 130px}
.fca-f>span{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#9DBDDC;text-transform:uppercase}
.bc-mini.fca-danger{color:#F09595;border-color:rgba(240,149,149,.4)}
.fca-confirm{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.fca-confirm span{font-size:12.5px;color:#F5C77E}
.fca-none{padding:24px!important}
.fca-imp{display:flex;flex-direction:column;gap:12px}
.fca-imp .hd{display:flex;gap:14px;align-items:baseline;flex-wrap:wrap}
.fca-imp .decks{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.fca-imp .decks label{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:8px;background:#10304F;cursor:pointer;font-size:14px}
.fca-imp .decks span{margin-left:auto;font-size:12px;color:#9DBDDC}
.fca-imp .ok{color:#7FD3A8;font-weight:600;font-size:14px}
.fca-peek{display:grid;grid-template-columns:auto 1fr 1fr;gap:14px;align-items:start;padding:12px 14px;border-radius:8px;background:#06182B;box-shadow:inset 0 0 0 1px #24486E}
.fca-peek em{display:block;font:700 9.5px 'JetBrains Mono',monospace;font-style:normal;color:#9DBDDC;letter-spacing:.1em;text-transform:uppercase;margin-bottom:4px}
.fca-peek p{margin:0;font-size:13px;line-height:1.45}
@media (max-width:800px){.fca-peek{grid-template-columns:1fr}}
.fca-live{display:flex;align-items:center;gap:8px;font-size:14px;cursor:pointer}
`;
