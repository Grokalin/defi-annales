'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deckMatches, readIoApkg, type AnkiIo, type AnkiIoResult, type IoShape } from '@/lib/anki';
import { uploadFile } from '@/lib/upload';

type Status = 'brouillon' | 'validee' | 'archivee';
type Group = 'review' | 'live' | 'hidden';
export type IoImage = {
  id: string; item_id: string; title: string; storage_path: string; width: number | null; height: number | null; mode: 'all' | 'one';
  theme: string | null; slide: number | null; note: string | null; status: Status; external_ref: string | null; position: number; created_at: string;
};
type IoMask = { id: string; image_id: string; ord: number; label: string | null; shapes: IoShape[] };
type Tool = 'select' | 'draw' | 'group';
type Sel = { mask: string; i: number } | null;
type Drag = { kind: 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'draw'; mask?: string; i?: number; x0: number; y0: number; orig?: IoShape; cur?: IoShape } | null;

const I_COLS = 'id,item_id,title,storage_path,width,height,mode,theme,slide,note,status,external_ref,position,created_at';
const GROUPS: [Group, string][] = [['review', 'À relire'], ['live', 'En ligne'], ['hidden', 'Masquées']];
const groupOf = (s: Status): Group => (s === 'validee' ? 'live' : s === 'archivee' ? 'hidden' : 'review');
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const round = (s: IoShape): IoShape => ({ ...s, x: +s.x.toFixed(4), y: +s.y.toFixed(4), w: +s.w.toFixed(4), h: +s.h.toFixed(4) });
const box = (s: IoShape): React.CSSProperties => ({ left: `${s.x * 100}%`, top: `${s.y * 100}%`, width: `${s.w * 100}%`, height: `${s.h * 100}%`, borderRadius: s.e ? '50%' : undefined });
const extOf = (name: string, type: string) => (name.match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? type.split('/')[1] ?? 'png').toLowerCase().replace('jpeg', 'jpg').replace('svg+xml', 'svg');
async function dims(blob: Blob): Promise<{ w: number; h: number } | null> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise((res) => { const im = new Image(); im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => res(null); im.src = url; });
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

/** Bocal · image occlusion d'un projet : import des decks Anki, éditeur de masques, mise en ligne. */
export default function IoAdmin({ supabase, itemId, title, themes, onCount, onError }: {
  supabase: SupabaseClient; itemId: string; title: string; themes: string[]; onCount: (n: number) => void; onError: (m: string) => void;
}) {
  const [imgs, setImgs] = useState<IoImage[] | null>(null);
  const [masks, setMasks] = useState<IoMask[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [stats, setStats] = useState<Record<string, { n: number; rate: number }>>({});
  const [group, setGroup] = useState<Group>('review');
  const [sel, setSel] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState('');
  const apkg = useRef<HTMLInputElement>(null);
  const pic = useRef<HTMLInputElement>(null);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const sign = useCallback(async (list: IoImage[]) => {
    const paths = list.map((i) => i.storage_path).filter(Boolean);
    if (!paths.length) return;
    const { data } = await supabase.storage.from('ressources').createSignedUrls(paths, 3600);
    const byPath = Object.fromEntries((data ?? []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
    setUrls((u) => ({ ...u, ...Object.fromEntries(list.map((i) => [i.id, byPath[i.storage_path] ?? ''])) }));
  }, [supabase]);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('io_images').select(I_COLS).eq('item_id', itemId).order('position').order('created_at');
    if (error) { onError(error.message); setImgs([]); return; }
    const list = (data ?? []) as IoImage[];
    setImgs(list);
    if (list.length) {
      const { data: m, error: e2 } = await supabase.from('io_masks').select('id,image_id,ord,label,shapes').in('image_id', list.map((i) => i.id)).order('ord');
      if (e2) onError(e2.message); else setMasks((m ?? []) as IoMask[]);
      sign(list);
    } else setMasks([]);
    supabase.rpc('bocal_io_stats', { p_item: itemId }).then(({ data: s, error: e3 }) => { if (!e3) setStats((s ?? {}) as Record<string, { n: number; rate: number }>); });
  }, [supabase, itemId, onError, sign]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (imgs) onCount(imgs.length); }, [imgs, onCount]);

  const nMasks = useCallback((id: string) => masks.filter((m) => m.image_id === id).length, [masks]);
  const shown = useMemo(() => (imgs ?? []).filter((i) => groupOf(i.status) === group), [imgs, group]);
  const cur = imgs?.find((i) => i.id === sel) ?? shown[0] ?? null;
  const ready = shown.filter((i) => group === 'review' && nMasks(i.id) > 0);

  /* ---------- enregistrement ---------- */
  const later = (key: string, fn: () => Promise<{ error: { message: string } | null }>, ms = 600) => {
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(async () => { const { error } = await fn(); if (error) onError(error.message); }, ms);
  };
  const patchImg = (id: string, p: Partial<IoImage>, ms = 600) => {
    setImgs((l) => (l ?? []).map((i) => (i.id === id ? { ...i, ...p } : i)));
    later(`i-${id}-${Object.keys(p).join()}`, async () => supabase.from('io_images').update({ ...p, updated_at: new Date().toISOString() }).eq('id', id), ms);
  };
  const patchMask = (id: string, p: Partial<IoMask>, ms = 500) => {
    setMasks((l) => l.map((m) => (m.id === id ? { ...m, ...p } : m)));
    later(`m-${id}-${Object.keys(p).join()}`, async () => supabase.from('io_masks').update(p).eq('id', id), ms);
  };
  const addMask = async (imageId: string, shapes: IoShape[]) => {
    const ord = Math.max(0, ...masks.filter((m) => m.image_id === imageId).map((m) => m.ord)) + 1;
    const { data, error } = await supabase.from('io_masks').insert({ image_id: imageId, ord, shapes }).select('id,image_id,ord,label,shapes').single();
    if (error) { onError(error.message); return null; }
    setMasks((l) => [...l, data as IoMask]);
    return data as IoMask;
  };
  const removeMask = async (id: string) => {
    setMasks((l) => l.filter((m) => m.id !== id));
    const { error } = await supabase.from('io_masks').delete().eq('id', id);
    if (error) onError(error.message);
  };
  const setStatus = async (ids: string[], status: Status) => {
    setImgs((l) => (l ?? []).map((i) => (ids.includes(i.id) ? { ...i, status } : i)));
    const { error } = await supabase.from('io_images').update({ status, updated_at: new Date().toISOString() }).in('id', ids);
    if (error) onError(error.message);
  };
  const removeImg = async (im: IoImage) => {
    setImgs((l) => (l ?? []).filter((i) => i.id !== im.id));
    setMasks((l) => l.filter((m) => m.image_id !== im.id));
    setSel(null);
    const { error } = await supabase.from('io_images').delete().eq('id', im.id);
    if (error) { onError(error.message); return; }
    await supabase.storage.from('ressources').remove([im.storage_path]);
  };

  /* ---------- nouvelle image, import Anki ---------- */
  const storeImage = async (blob: Blob, name: string, extra: Partial<IoImage>, shapesByOrd?: { ord: number; label: string | null; shapes: IoShape[] }[], pixels?: boolean) => {
    const d = await dims(blob);
    if (!d) throw new Error(`Image illisible : ${name}`);
    const path = `io/${itemId}/${crypto.randomUUID()}.${extOf(name, blob.type)}`;
    const up = await uploadFile(supabase, 'ressources', path, new File([blob], name, { type: blob.type || 'image/png' }));
    if (up.error) throw new Error(up.error);
    const { data, error } = await supabase.from('io_images').insert({ item_id: itemId, title: name, storage_path: path, width: d.w, height: d.h, position: (imgs?.length ?? 0), ...extra }).select(I_COLS).single();
    if (error) { await supabase.storage.from('ressources').remove([path]); throw new Error(error.message); }
    const im = data as IoImage;
    if (shapesByOrd?.length) {
      const norm = (s: IoShape): IoShape => round(pixels ? { ...s, x: s.x / d.w, y: s.y / d.h, w: s.w / d.w, h: s.h / d.h } : s);
      const { data: ms, error: e2 } = await supabase.from('io_masks').insert(shapesByOrd.map((m) => ({ image_id: im.id, ord: m.ord, label: m.label, shapes: m.shapes.map(norm) }))).select('id,image_id,ord,label,shapes');
      if (e2) throw new Error(e2.message);
      setMasks((l) => [...l, ...((ms ?? []) as IoMask[])]);
    }
    setImgs((l) => [...(l ?? []), im]);
    sign([im]);
    return im;
  };
  const newImage = async (f: File) => {
    if (!f.type.startsWith('image/')) { onError('Choisis une image (PNG, JPG, WebP…).'); return; }
    setBusy('Envoi de l’image…');
    try {
      const im = await storeImage(f, f.name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[-_]+/g, ' '), { status: 'brouillon' });
      setGroup('review'); setSel(im.id);
    } catch (e) { onError((e as Error).message); }
    setBusy('');
  };
  const importDeck = async (list: AnkiIo[]) => {
    const refs = list.map((a) => `${a.ref}:${itemId.slice(0, 8)}`);
    const { data: have } = await supabase.from('io_images').select('external_ref').in('external_ref', refs);
    const known = new Set((have ?? []).map((h) => h.external_ref as string));
    let n = 0, skip = 0, fail = 0;
    for (const [k, a] of list.entries()) {
      const ref = refs[k];
      if (known.has(ref)) { skip++; continue; }
      if (!a.blob) { fail++; continue; }
      setBusy(`Import : image ${k + 1} sur ${list.length}…`);
      try { await storeImage(a.blob, a.title, { status: 'brouillon', mode: a.mode, note: a.note, external_ref: ref }, a.masks, a.pixels); n++; }
      catch (e) { fail++; onError((e as Error).message); }
    }
    setBusy('');
    setGroup('review'); setSel(null);
    return { n, skip, fail };
  };

  if (!imgs) return <p className="bc-dim">Chargement des images…</p>;
  const g = cur ? groupOf(cur.status) : 'review';
  const curMasks = cur ? masks.filter((m) => m.image_id === cur.id).sort((a, b) => a.ord - b.ord) : [];

  return (
    <div className="ioa">
      <style>{CSS}</style>
      <input ref={apkg} type="file" accept=".apkg,.colpkg" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f); e.target.value = ''; }} />
      <input ref={pic} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) newImage(f); e.target.value = ''; }} />

      <div className="ioa-bar">
        <div className="ioa-st" role="tablist" aria-label="Statut">
          {GROUPS.map(([id, l]) => (
            <button key={id} type="button" role="tab" aria-selected={group === id} className={`${id} ${group === id ? 'on' : ''}`} onClick={() => { setGroup(id); setSel(null); }}>
              <i />{l} · {imgs.filter((i) => groupOf(i.status) === id).length}
            </button>
          ))}
        </div>
        <span className="ioa-sp" />
        {busy && <span className="ioa-busy" aria-live="polite">{busy}</span>}
        {ready.length > 1 && <button type="button" className="bc-btn ioa-ok" onClick={() => setStatus(ready.map((i) => i.id), 'validee')}>Mettre en ligne les {ready.length} prêtes ✓</button>}
        <button type="button" className="bc-mini" onClick={() => apkg.current?.click()} disabled={!!busy}>Importer un deck Anki</button>
        <button type="button" className="bc-btn" onClick={() => pic.current?.click()} disabled={!!busy}>+ Nouvelle image</button>
      </div>

      {file ? (
        <section className="n-card ioa-panel"><ImportPanel file={file} title={title} onCancel={() => setFile(null)} onImport={importDeck} busy={busy} /></section>
      ) : !imgs.length ? (
        <section className="n-card ioa-empty">
          <span className="k">IMAGE OCCLUSION</span>
          <h2>Des schémas dont on cache les légendes</h2>
          <p className="bc-dim">Importe un deck d&apos;Anki fait avec le type de note « Image Occlusion » : chaque image arrive avec ses masques. Tu peux aussi déposer une image et dessiner les masques ici. Chaque masque devient une carte que l&apos;étudiant dévoile, puis note « À revoir » ou « Retrouvé ».</p>
          <div className="bc-filters"><button type="button" className="bc-btn" onClick={() => apkg.current?.click()}>Importer un deck Anki</button><button type="button" className="bc-mini" onClick={() => pic.current?.click()}>Déposer une image</button></div>
        </section>
      ) : (
        <div className="ioa-grid">
          <aside className="n-card ioa-list">
            <span className="k">IMAGES</span>
            {!shown.length && <p className="bc-dim small">{group === 'review' ? 'Rien à relire.' : group === 'live' ? 'Aucune image en ligne.' : 'Aucune image masquée.'}</p>}
            <ul>
              {shown.map((i) => {
                const n = nMasks(i.id), st = stats[i.id];
                return (
                  <li key={i.id}><button type="button" className={cur?.id === i.id ? 'on' : ''} onClick={() => setSel(i.id)}>
                    <span className="th">{urls[i.id] && <img src={urls[i.id]} alt="" />}</span>
                    <span className="tx"><b>{i.title}</b>
                      <span className="mt">{n} masque{n > 1 ? 's' : ''}{i.theme ? ` · ${i.theme}` : ''}</span>
                      <span className={`stt ${groupOf(i.status)}`}>{groupOf(i.status) === 'review' ? (n ? 'à relire' : 'sans masque') : groupOf(i.status) === 'live' ? `en ligne${st ? ` · ${st.rate} % retrouvées` : ''}` : 'masquée'}</span>
                    </span>
                  </button></li>
                );
              })}
            </ul>
          </aside>

          {cur ? (
            <Editor key={cur.id} img={cur} url={urls[cur.id] ?? ''} masks={curMasks}
              onShapes={(m, shapes) => (shapes.length ? patchMask(m, { shapes }, 300) : removeMask(m))}
              onAdd={(shapes) => addMask(cur.id, shapes)}
              head={(
                <div className="ioa-sbar">
                  <span className={`badge ${g}`}>{g === 'review' ? 'À RELIRE' : g === 'live' ? 'EN LIGNE' : 'MASQUÉE'}</span>
                  <input className="bc-input ioa-title" value={cur.title} aria-label="Titre de l'image" onChange={(e) => patchImg(cur.id, { title: e.target.value })} />
                  <span className="bc-dim small">{curMasks.length} masque{curMasks.length > 1 ? 's' : ''} = {curMasks.length} carte{curMasks.length > 1 ? 's' : ''}</span>
                  <span className="ioa-sp" />
                  {g !== 'live' && <button type="button" className="bc-btn ioa-ok" disabled={!curMasks.length} onClick={() => setStatus([cur.id], 'validee')}>{g === 'hidden' ? 'Remettre en ligne' : 'Valider · mettre en ligne'} ✓</button>}
                  {g === 'live' && <button type="button" className="bc-mini" onClick={() => setStatus([cur.id], 'archivee')}>Masquer</button>}
                  {g === 'live' && <button type="button" className="bc-mini" onClick={() => setStatus([cur.id], 'brouillon')}>Repasser à relire</button>}
                </div>
              )}
              side={(
                <aside className="n-card ioa-side">
                  <span className="k">MASQUES · RÉPONSE ATTENDUE</span>
                  {!curMasks.length && <p className="bc-dim small">Choisis l&apos;outil « Dessiner un masque » et trace un rectangle sur une légende.</p>}
                  <ol className="ioa-ans">
                    {curMasks.map((m) => (
                      <li key={m.id}>
                        <span className="n">{m.ord}</span>
                        <input className="bc-input" placeholder="Réponse (facultatif)" value={m.label ?? ''} aria-label={`Réponse du masque ${m.ord}`} onChange={(e) => patchMask(m.id, { label: e.target.value || null })} />
                        <button type="button" className="x" aria-label={`Supprimer le masque ${m.ord}`} onClick={() => removeMask(m.id)}>✕</button>
                      </li>
                    ))}
                  </ol>
                  <span className="k">MODE</span>
                  <div className="ioa-seg" role="radiogroup" aria-label="Mode">
                    {([['all', 'Tout masquer'], ['one', 'Un seul masque']] as const).map(([v, l]) => (
                      <button key={v} type="button" role="radio" aria-checked={cur.mode === v} className={cur.mode === v ? 'on' : ''} onClick={() => patchImg(cur.id, { mode: v }, 0)}>{l}</button>
                    ))}
                  </div>
                  <p className="bc-dim small">{cur.mode === 'all' ? 'Toutes les légendes sont cachées : on ne peut pas s’aider des voisines.' : 'Seule la légende à trouver est cachée : les autres servent de repères.'}</p>
                  <label className="ioa-f"><span>Thème</span><input className="bc-input" list="ioa-themes" value={cur.theme ?? ''} placeholder="Général" onChange={(e) => patchImg(cur.id, { theme: e.target.value || null })} /></label>
                  <datalist id="ioa-themes">{themes.map((t) => <option key={t} value={t} />)}</datalist>
                  <label className="ioa-f"><span>Diapo du CM</span><input className="bc-input" type="number" min={1} value={cur.slide ?? ''} onChange={(e) => patchImg(cur.id, { slide: e.target.value ? Number(e.target.value) : null })} /></label>
                  <label className="ioa-f"><span>Note après dévoilement</span><textarea className="bc-input" rows={3} value={cur.note ?? ''} placeholder="Facultatif : un rappel du cours" onChange={(e) => patchImg(cur.id, { note: e.target.value || null })} /></label>
                  <div className="ioa-del"><DeleteBtn onYes={() => removeImg(cur)} /></div>
                </aside>
              )} />
          ) : <section className="n-card ioa-none"><p className="bc-dim">Choisis une image dans la liste.</p></section>}
        </div>
      )}
    </div>
  );
}

function DeleteBtn({ onYes }: { onYes: () => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button type="button" className="bc-mini ioa-danger" onClick={() => setAsk(true)}>Supprimer l&apos;image</button>;
  return (
    <div className="ioa-confirm"><p>L&apos;image, ses masques et la progression des étudiants seront supprimés.</p>
      <div className="bc-filters"><button type="button" className="bc-mini ioa-danger" onClick={onYes}>Oui, supprimer</button><button type="button" className="bc-mini" onClick={() => setAsk(false)}>Annuler</button></div>
    </div>
  );
}

/* ---------------- éditeur de masques ---------------- */
function Editor({ img, url, masks, onShapes, onAdd, head, side }: {
  img: IoImage; url: string; masks: IoMask[]; head: React.ReactNode; side: React.ReactNode;
  onShapes: (mask: string, shapes: IoShape[]) => void; onAdd: (shapes: IoShape[]) => Promise<IoMask | null>;
}) {
  const [tool, setTool] = useState<Tool>(masks.length ? 'select' : 'draw');
  const [sel, setSel] = useState<Sel>(null);
  const [drag, setDrag] = useState<Drag>(null);
  const stage = useRef<HTMLDivElement>(null);
  const selMask = masks.find((m) => m.id === sel?.mask) ?? null;

  const pt = (e: React.PointerEvent) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const shapeAt = (m: IoMask, i: number): IoShape => (drag?.cur && drag.mask === m.id && drag.i === i ? drag.cur : m.shapes[i]);

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    const p = pt(e);
    const mId = t.dataset.m, i = t.dataset.i != null ? Number(t.dataset.i) : undefined, h = t.dataset.h as 'nw' | 'ne' | 'sw' | 'se' | undefined;
    if (tool === 'draw' && !h) {
      stage.current?.setPointerCapture(e.pointerId);
      setDrag({ kind: 'draw', x0: p.x, y0: p.y, cur: { x: p.x, y: p.y, w: 0, h: 0 } });
      return;
    }
    if (!mId || i == null) { setSel(null); return; }
    const m = masks.find((x) => x.id === mId);
    if (!m) return;
    if (tool === 'group') {
      // ajoute cette forme au masque sélectionné : les deux deviennent une seule carte
      if (selMask && selMask.id !== m.id) {
        const sh = m.shapes[i];
        onShapes(selMask.id, [...selMask.shapes, sh]);
        onShapes(m.id, m.shapes.filter((_, k) => k !== i));
        setSel({ mask: selMask.id, i: selMask.shapes.length });
      } else setSel({ mask: m.id, i });
      return;
    }
    setSel({ mask: m.id, i });
    stage.current?.setPointerCapture(e.pointerId);
    setDrag({ kind: h ?? 'move', mask: m.id, i, x0: p.x, y0: p.y, orig: m.shapes[i], cur: m.shapes[i] });
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = pt(e);
    const dx = p.x - drag.x0, dy = p.y - drag.y0;
    if (drag.kind === 'draw') {
      setDrag({ ...drag, cur: { x: Math.min(p.x, drag.x0), y: Math.min(p.y, drag.y0), w: Math.abs(dx), h: Math.abs(dy) } });
      return;
    }
    const o = drag.orig!;
    let n: IoShape = { ...o };
    if (drag.kind === 'move') n = { ...o, x: clamp(o.x + dx, 0, 1 - o.w), y: clamp(o.y + dy, 0, 1 - o.h) };
    else {
      const l = drag.kind.includes('w') ? clamp(o.x + dx, 0, o.x + o.w - 0.01) : o.x;
      const r = drag.kind.includes('e') ? clamp(o.x + o.w + dx, o.x + 0.01, 1) : o.x + o.w;
      const tp = drag.kind.includes('n') ? clamp(o.y + dy, 0, o.y + o.h - 0.01) : o.y;
      const b = drag.kind.includes('s') ? clamp(o.y + o.h + dy, o.y + 0.01, 1) : o.y + o.h;
      n = { ...o, x: l, y: tp, w: r - l, h: b - tp };
    }
    setDrag({ ...drag, cur: n });
  };
  const up = async () => {
    const d = drag;
    setDrag(null);
    if (!d?.cur) return;
    if (d.kind === 'draw') {
      if (d.cur.w < 0.01 || d.cur.h < 0.01) return;
      const m = await onAdd([round(d.cur)]);
      if (m) { setSel({ mask: m.id, i: 0 }); setTool('select'); }
      return;
    }
    const m = masks.find((x) => x.id === d.mask);
    if (!m || d.i == null || (d.cur.x === d.orig?.x && d.cur.y === d.orig?.y && d.cur.w === d.orig?.w && d.cur.h === d.orig?.h)) return;
    onShapes(m.id, m.shapes.map((s, k) => (k === d.i ? round(d.cur!) : s)));
  };
  const del = useCallback(() => {
    if (!selMask || sel == null) return;
    onShapes(selMask.id, selMask.shapes.filter((_, k) => k !== sel.i));
    setSel(null);
  }, [selMask, sel, onShapes]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); del(); }
      else if (e.key === 'Escape') setSel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sel, del]);

  const ratio = img.width && img.height ? `${img.width} / ${img.height}` : undefined;
  return (
    <>
      <section className="n-card ioa-ed">
        {head}
        <div className="ioa-tools" role="toolbar" aria-label="Outils">
          <button type="button" className={tool === 'select' ? 'on' : ''} onClick={() => setTool('select')} aria-pressed={tool === 'select'}>↖ Sélectionner</button>
          <button type="button" className={tool === 'draw' ? 'on' : ''} onClick={() => setTool('draw')} aria-pressed={tool === 'draw'}>▭ Dessiner un masque</button>
          <button type="button" className={tool === 'group' ? 'on' : ''} onClick={() => setTool('group')} aria-pressed={tool === 'group'} disabled={masks.length < 2}>⧉ Grouper</button>
          <button type="button" onClick={del} disabled={!sel}>🗑 Supprimer</button>
        </div>
        <p className="bc-dim small">
          {tool === 'draw' ? 'Trace un rectangle sur la légende à cacher : il devient une nouvelle carte.'
            : tool === 'group' ? (selMask ? `Clique sur un autre masque pour l’ajouter au masque ${selMask.ord} : ils seront dévoilés ensemble.` : 'Sélectionne d’abord le masque de départ, puis clique sur ceux à lui ajouter.')
              : 'Glisse un masque pour le déplacer, tire un coin pour le redimensionner. Suppr efface le masque sélectionné.'}
        </p>
        <div className={`ioa-stage tool-${tool}`} ref={stage} style={{ aspectRatio: ratio }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
          {url ? <img src={url} alt={img.title} draggable={false} /> : <div className="ioa-miss">Chargement de l&apos;image…</div>}
          {masks.flatMap((m) => m.shapes.map((_, i) => {
            const s = shapeAt(m, i), on = sel?.mask === m.id, me = on && sel?.i === i;
            return (
              <div key={`${m.id}-${i}`} data-m={m.id} data-i={i} className={`ioa-mask ${on ? 'on' : ''} ${me ? 'me' : ''}`} style={box(s)}>
                {i === 0 && <span className="num" aria-hidden="true">{m.ord}</span>}
                {me && tool === 'select' && (['nw', 'ne', 'sw', 'se'] as const).map((h) => <i key={h} data-m={m.id} data-i={i} data-h={h} className={`hd ${h}`} />)}
              </div>
            );
          }))}
          {drag?.kind === 'draw' && drag.cur && <div className="ioa-mask draft" style={box(drag.cur)} />}
        </div>
      </section>
      {side}
    </>
  );
}

/* ---------------- import d'un deck Anki ---------------- */
function ImportPanel({ file, title, onCancel, onImport, busy }: { file: File; title: string; onCancel: () => void; onImport: (l: AnkiIo[]) => Promise<{ n: number; skip: number; fail: number }>; busy: string }) {
  const [r, setR] = useState<AnkiIoResult | null>(null);
  const [err, setErr] = useState('');
  const [on, setOn] = useState<Record<string, boolean>>({});
  const [done, setDone] = useState<{ n: number; skip: number; fail: number } | null>(null);
  useEffect(() => {
    readIoApkg(file).then((x) => {
      setR(x);
      const match = x.decks.filter((d) => deckMatches(d.name, title));
      setOn(Object.fromEntries(x.decks.map((d) => [d.name, match.length ? match.some((m) => m.name === d.name) : true])));
    }).catch((e) => setErr((e as Error).message));
  }, [file, title]);
  if (err) return <div className="ioa-imp"><p className="bc-warn">Impossible de lire ce deck : {err}</p><button type="button" className="bc-mini" onClick={onCancel}>Fermer</button></div>;
  if (!r) return <div className="ioa-imp"><p className="bc-dim">Lecture de « {file.name} »…</p></div>;
  if (!r.images.length) return (
    <div className="ioa-imp">
      <p className="bc-warn">Aucune note « Image Occlusion » dans ce deck.</p>
      <p className="bc-dim small">L&apos;import reconnaît le type de note Image Occlusion intégré à Anki (depuis la version 23.10). Pour des QCM, passe par l&apos;onglet QCM d&apos;entraînement.</p>
      <button type="button" className="bc-mini" onClick={onCancel}>Fermer</button>
    </div>
  );
  const list = r.images.filter((i) => on[i.deck]);
  const nMasks = list.reduce((a, i) => a + i.masks.length, 0);
  return (
    <div className="ioa-imp">
      <div className="hd"><span className="k">IMPORT · {file.name.toUpperCase()}</span><span className="bc-dim small">{r.images.length} image{r.images.length > 1 ? 's' : ''} trouvée{r.images.length > 1 ? 's' : ''}{r.missing ? ` · ${r.missing} sans fichier image dans le deck` : ''}</span></div>
      <ul className="decks">
        {r.decks.map((d) => (
          <li key={d.name}><label><input type="checkbox" checked={!!on[d.name]} onChange={(e) => setOn((o) => ({ ...o, [d.name]: e.target.checked }))} /><b>{d.name}</b><span>{d.n} image{d.n > 1 ? 's' : ''}</span></label></li>
        ))}
      </ul>
      <p className="bc-dim small">Les images arrivent dans « À relire » avec leurs masques : un masque d&apos;Anki (c1, c2…) = une carte. Ajoute la réponse attendue de chaque masque si tu veux, puis mets en ligne. Une image déjà importée n&apos;est pas dupliquée.</p>
      {done ? (
        <div className="bc-filters"><span className="ok">{done.n} image{done.n > 1 ? 's' : ''} importée{done.n > 1 ? 's' : ''}{done.skip ? ` · ${done.skip} déjà là` : ''}{done.fail ? ` · ${done.fail} en échec` : ''}</span><button type="button" className="bc-mini" onClick={onCancel}>Fermer</button></div>
      ) : (
        <div className="bc-filters">
          <button type="button" className="bc-btn" disabled={!list.length || !!busy} onClick={async () => setDone(await onImport(list))}>{busy || `Importer ${list.length} image${list.length > 1 ? 's' : ''} · ${nMasks} carte${nMasks > 1 ? 's' : ''}`}</button>
          <button type="button" className="bc-mini" onClick={onCancel} disabled={!!busy}>Annuler</button>
        </div>
      )}
    </div>
  );
}

const CSS = `
.ioa{display:flex;flex-direction:column;gap:14px}
.ioa .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#85B7EB}
.ioa .small{font-size:12px}
.ioa-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ioa-st{display:flex;gap:6px}
.ioa-st button{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:8px;min-height:36px;padding:0 14px;border-radius:999px;border:1px solid #24486E;color:#9DBDDC;font:600 13px Inter,sans-serif}
.ioa-st button i{width:8px;height:8px;border-radius:50%}
.ioa-st .review i{background:#EF9F27}.ioa-st .live i{background:#3FCF8E}.ioa-st .hidden i{background:#6F8FB0}
.ioa-st button.on{background:#FFFFFF;border-color:#FFFFFF;color:#0B2540}.ioa-st button:focus-visible{outline:2px solid #85B7EB}
.ioa-sp{flex:1}
.ioa-busy{font-size:13px;color:#F5C77E}
.bc-btn.ioa-ok{background:#3FCF8E;border-color:#3FCF8E;color:#0B2540}
.ioa .bc-btn:disabled,.ioa .bc-mini:disabled{opacity:.35;cursor:default}
.ioa-panel{padding:20px!important}
.ioa-empty{padding:28px!important;gap:12px!important;max-width:760px}
.ioa-empty h2{margin:0;font-size:22px}
.ioa-grid{display:grid;grid-template-columns:270px minmax(0,1fr) 330px;gap:14px;align-items:start}
.ioa-list{padding:12px!important;gap:8px!important;max-height:calc(100vh - 200px);overflow:auto}
.ioa-list ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.ioa-list li button{all:unset;box-sizing:border-box;width:100%;cursor:pointer;display:grid;grid-template-columns:56px minmax(0,1fr);gap:10px;padding:8px;border-radius:8px;align-items:center}
.ioa-list li button:hover{background:#10304F}.ioa-list li button.on{background:#17375A;box-shadow:inset 3px 0 0 #85B7EB}
.ioa-list li button:focus-visible{outline:2px solid #85B7EB}
.ioa-list .th{width:56px;height:42px;border-radius:5px;overflow:hidden;background:#F6F3EC}
.ioa-list .th img{width:100%;height:100%;object-fit:cover;display:block}
.ioa-list .tx{display:flex;flex-direction:column;gap:3px;min-width:0}
.ioa-list .tx b{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ioa-list .mt{font-size:11px;color:#9DBDDC;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ioa-list .stt{font:700 9.5px 'JetBrains Mono',monospace}
.ioa-list .stt.review{color:#F5C77E}.ioa-list .stt.live{color:#7FD3A8}.ioa-list .stt.hidden{color:#6F8FB0}
.ioa-ed{gap:12px!important;padding:16px!important}
.ioa-sbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding-bottom:12px;border-bottom:1px solid #17375A}
.ioa .badge{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;padding:5px 9px;border-radius:4px}
.ioa .badge.review{background:rgba(239,159,39,.16);color:#F5C77E}.ioa .badge.live{background:rgba(63,207,142,.15);color:#7FD3A8}.ioa .badge.hidden{background:#17375A;color:#9DBDDC}
.ioa-title{flex:1 1 160px;min-width:140px;font-weight:700}
.ioa-tools{display:flex;gap:6px;flex-wrap:wrap}
.ioa-tools button{all:unset;cursor:pointer;min-height:34px;padding:0 12px;border-radius:6px;border:1px solid #24486E;color:#CFE3F7;font:600 12.5px Inter,sans-serif;display:inline-flex;align-items:center}
.ioa-tools button.on{background:#FFFFFF;color:#0B2540;border-color:#FFFFFF}
.ioa-tools button:disabled{opacity:.35;cursor:default}.ioa-tools button:focus-visible{outline:2px solid #85B7EB}
.ioa-stage{position:relative;border-radius:8px;overflow:hidden;background:#F6F3EC;user-select:none;touch-action:none;box-shadow:0 0 0 1px #24486E}
.ioa-stage img{display:block;width:100%;height:auto;pointer-events:none}
.ioa-stage.tool-draw{cursor:crosshair}
.ioa-miss{padding:80px;text-align:center;color:#6F8FB0}
.ioa-mask{position:absolute;box-sizing:border-box;background:rgba(239,159,39,.55);border:2px solid #EF9F27;border-radius:3px;cursor:move}
.ioa-stage.tool-draw .ioa-mask{cursor:crosshair}.ioa-stage.tool-group .ioa-mask{cursor:copy}
.ioa-mask.on{background:rgba(133,183,235,.55);border-color:#378ADD}
.ioa-mask.me{border-color:#FFFFFF;box-shadow:0 0 0 2px #378ADD}
.ioa-mask.draft{background:rgba(133,183,235,.35);border:2px dashed #378ADD;pointer-events:none}
.ioa-mask .num{position:absolute;left:3px;top:2px;font:700 11px 'JetBrains Mono',monospace;color:#3A1E00;pointer-events:none}
.ioa-mask.on .num{color:#0B2540}
.ioa-mask .hd{position:absolute;width:12px;height:12px;background:#FFFFFF;border:2px solid #378ADD;border-radius:2px;box-sizing:border-box}
.ioa-mask .hd.nw{left:-7px;top:-7px;cursor:nwse-resize}.ioa-mask .hd.se{right:-7px;bottom:-7px;cursor:nwse-resize}
.ioa-mask .hd.ne{right:-7px;top:-7px;cursor:nesw-resize}.ioa-mask .hd.sw{left:-7px;bottom:-7px;cursor:nesw-resize}
.ioa-side{padding:16px!important;gap:10px!important}
.ioa-ans{list-style:none;margin:0 0 6px;padding:0;display:flex;flex-direction:column;gap:6px;max-height:360px;overflow:auto}
.ioa-ans li{display:grid;grid-template-columns:28px minmax(0,1fr) 28px;gap:8px;align-items:center}
.ioa-ans .n{width:28px;height:28px;border-radius:6px;background:#EF9F27;color:#0B2540;font:700 12px 'JetBrains Mono',monospace;display:flex;align-items:center;justify-content:center}
.ioa-ans .x{all:unset;cursor:pointer;width:28px;height:28px;display:flex;align-items:center;justify-content:center;color:#6F8FB0;border-radius:6px}
.ioa-ans .x:hover{color:#F09595;background:#10304F}.ioa-ans .x:focus-visible{outline:2px solid #85B7EB}
.ioa-seg{display:flex;gap:4px;padding:4px;border-radius:999px;background:#06182B}
.ioa-seg button{all:unset;cursor:pointer;flex:1;text-align:center;min-height:32px;border-radius:999px;font:600 12.5px Inter,sans-serif;color:#9DBDDC}
.ioa-seg button.on{background:#FFFFFF;color:#0B2540}.ioa-seg button:focus-visible{outline:2px solid #85B7EB}
.ioa-f{display:flex;flex-direction:column;gap:6px}
.ioa-f>span{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.12em;color:#9DBDDC;text-transform:uppercase}
.ioa-f textarea{resize:vertical;font:500 13px/1.5 Inter,sans-serif}
.ioa-del{padding-top:10px;border-top:1px solid #17375A}
.bc-mini.ioa-danger{color:#F09595;border-color:rgba(240,149,149,.4)}
.ioa-confirm{display:flex;flex-direction:column;gap:8px}.ioa-confirm p{margin:0;font-size:12.5px;color:#F5C77E}
.ioa-none{padding:24px!important}
.ioa-imp{display:flex;flex-direction:column;gap:12px}
.ioa-imp .hd{display:flex;gap:14px;align-items:baseline;flex-wrap:wrap}
.ioa-imp .decks{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.ioa-imp .decks label{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:8px;background:#10304F;cursor:pointer;font-size:14px}
.ioa-imp .decks span{margin-left:auto;font-size:12px;color:#9DBDDC}
.ioa-imp .ok{color:#7FD3A8;font-weight:600;font-size:14px}
@media (max-width:1250px){.ioa-grid{grid-template-columns:240px minmax(0,1fr)}.ioa-side{grid-column:1/-1}}
`;
