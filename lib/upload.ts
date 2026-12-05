'use client';
import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Fichiers de l'Holodex. Deux emplacements possibles, transparents pour le reste de l'intra :
 *  - « r2:… »  → Cloudflare R2 (liens fabriqués par /api/files, côté serveur) ;
 *  - sinon     → ancien stockage Supabase (bucket « ressources »), tant que le transfert n'est pas fait.
 * Les nouveaux fichiers vont sur R2 dès que R2 est configuré.
 */
const BUCKET = 'ressources';
export const isR2 = (p: string) => p.startsWith('r2:');

/** Taille maximale d'un fichier (R2 : 2 Go ; ancien stockage Supabase : 150 Mo et 50 Mo en offre gratuite). */
export const MAX_UPLOAD = 2 * 1024 * 1024 * 1024;
const MAX_SUPABASE = 150 * 1024 * 1024;
const TUS_FROM = 6 * 1024 * 1024;

async function api<T>(body: object): Promise<T> {
  const r = await fetch('/api/files', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
  return j as T;
}

let r2On: Promise<boolean> | null = null;
/** R2 est-il configuré côté serveur ? (réponse gardée pour la session) */
export function r2Enabled() {
  if (!r2On) r2On = api<{ r2: boolean }>({ op: 'status' }).then((j) => j.r2).catch(() => { r2On = null; return false; });
  return r2On;
}

/** Liens de lecture pour plusieurs fichiers (chemin → adresse). */
export async function fileUrls(supabase: SupabaseClient, paths: string[], ttl = 3600): Promise<Record<string, string>> {
  const uniq = [...new Set(paths.filter(Boolean))];
  const r2 = uniq.filter(isR2), sb = uniq.filter((p) => !isR2(p));
  const out: Record<string, string> = {};
  await Promise.all([
    r2.length ? api<{ urls: Record<string, string> }>({ op: 'get', paths: r2 }).then((j) => Object.assign(out, j.urls)).catch(() => {}) : null,
    sb.length ? supabase.storage.from(BUCKET).createSignedUrls(sb, ttl).then(({ data }) => {
      (data ?? []).forEach((d) => { if (d.path && d.signedUrl) out[d.path] = d.signedUrl; });
    }) : null,
  ]);
  return out;
}

/** Lien de lecture d'un fichier ; avec `download`, le navigateur l'enregistre sous ce nom. */
export async function fileUrl(supabase: SupabaseClient, path: string, opts: { download?: string; ttl?: number } = {}): Promise<{ url: string | null; error: string | null }> {
  if (isR2(path)) {
    try {
      const j = await api<{ urls: Record<string, string> }>({ op: 'get', paths: [path], download: opts.download });
      return { url: j.urls[path] ?? null, error: j.urls[path] ? null : 'Fichier introuvable' };
    } catch (e) { return { url: null, error: (e as Error).message }; }
  }
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, opts.ttl ?? 3600, opts.download ? { download: opts.download } : undefined);
  return { url: data?.signedUrl ?? null, error: error?.message ?? null };
}

/** Supprime des fichiers, où qu'ils soient. */
export async function removeFiles(supabase: SupabaseClient, paths: (string | null | undefined)[]) {
  const all = paths.filter((p): p is string => !!p);
  const r2 = all.filter(isR2), sb = all.filter((p) => !isR2(p));
  await Promise.all([
    r2.length ? api({ op: 'delete', paths: r2 }).catch(() => {}) : null,
    sb.length ? supabase.storage.from(BUCKET).remove(sb) : null,
  ]);
}

/** Message clair quand Supabase refuse un fichier trop lourd. */
export function uploadError(m: string) {
  return /exceeded the maximum|too large|payload|413|entity/i.test(m)
    ? 'Ce fichier dépasse la limite de l\'ancien stockage Supabase (50 Mo en offre gratuite). Configure R2 (variables R2_… dans Vercel) pour envoyer des fichiers lourds.'
    : m;
}

/** Envoi direct navigateur → R2 avec la progression. */
function putR2(url: string, file: Blob, type: string, onProgress?: (pct: number) => void): Promise<string | null> {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    x.setRequestHeader('content-type', type);
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)); };
    x.onload = () => resolve(x.status >= 200 && x.status < 300 ? null : `R2 a refusé l'envoi (${x.status}). Vérifie la règle CORS du bucket.`);
    x.onerror = () => resolve('Envoi interrompu (connexion ou règle CORS du bucket R2).');
    x.send(file);
  });
}

/** Envoie un blob dans R2 sous la clé donnée ; renvoie le chemin « r2:… ». */
export async function uploadR2(key: string, file: Blob, onProgress?: (pct: number) => void): Promise<{ error: string | null; path: string }> {
  const type = file.type || 'application/octet-stream';
  try {
    const s = await api<{ url: string; path: string; type: string }>({ op: 'put', key, type });
    const err = await putR2(s.url, file, s.type, onProgress);
    return { error: err, path: s.path };
  } catch (e) { return { error: (e as Error).message, path: '' }; }
}

/**
 * Envoie un fichier. `key` est le chemin voulu (ex. « ue/élément/123-cours.pdf ») ;
 * le chemin réellement enregistré est renvoyé dans `path` (préfixé « r2: » si le fichier est sur R2).
 */
export async function uploadFile(supabase: SupabaseClient, key: string, file: File, onProgress?: (pct: number) => void): Promise<{ error: string | null; path: string }> {
  if (await r2Enabled()) return uploadR2(key, file, onProgress);

  if (file.size > MAX_SUPABASE) return { error: 'Fichier trop lourd pour l\'ancien stockage (150 Mo max). Configure R2 pour les gros fichiers.', path: key };
  const contentType = file.type || 'application/octet-stream';
  if (file.size <= TUS_FROM) {
    const { error } = await supabase.storage.from(BUCKET).upload(key, file, { contentType });
    onProgress?.(100);
    return { error: error ? uploadError(error.message) : null, path: key };
  }
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { error: 'Session expirée : reconnecte-toi.', path: key };
  const { Upload } = await import('tus-js-client');
  return new Promise((resolve) => {
    const up = new Upload(file, {
      endpoint: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/upload/resumable`,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: { authorization: `Bearer ${token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, 'x-upsert': 'false' },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: { bucketName: BUCKET, objectName: key, contentType, cacheControl: '3600' },
      chunkSize: TUS_FROM, // Supabase impose des morceaux de 6 Mo exactement
      onError: (e) => resolve({ error: uploadError(e.message), path: key }),
      onProgress: (sent, total) => onProgress?.(Math.round((sent / total) * 100)),
      onSuccess: () => resolve({ error: null, path: key }),
    });
    up.findPreviousUploads().then((prev) => { if (prev.length) up.resumeFromPreviousUpload(prev[0]); up.start(); });
  });
}
