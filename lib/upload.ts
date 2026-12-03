'use client';
import type { SupabaseClient } from '@supabase/supabase-js';

/** Taille maximale d'un fichier de l'Holodex (vidéos comprises). */
export const MAX_UPLOAD = 150 * 1024 * 1024;
const TUS_FROM = 6 * 1024 * 1024;

/** Message clair quand Supabase refuse un fichier trop lourd. */
export function uploadError(m: string) {
  return /exceeded the maximum|too large|payload|413|entity/i.test(m)
    ? 'Supabase refuse ce fichier : sa limite de taille est trop basse. Dans Supabase › Storage › Settings, mets « Global file size limit » à 150 MB (possible seulement avec le plan Pro : le plan gratuit est bloqué à 50 MB).'
    : m;
}

/**
 * Envoie un fichier dans le stockage. Au-delà de 6 Mo, envoi « reprenable » par morceaux (protocole TUS),
 * plus fiable pour les vidéos, avec la progression en pourcentage.
 */
export async function uploadFile(supabase: SupabaseClient, bucket: string, path: string, file: File, onProgress?: (pct: number) => void): Promise<{ error: string | null }> {
  const contentType = file.type || 'application/octet-stream';
  if (file.size <= TUS_FROM) {
    const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType });
    onProgress?.(100);
    return { error: error ? uploadError(error.message) : null };
  }
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { error: 'Session expirée : reconnecte-toi.' };
  const { Upload } = await import('tus-js-client');
  return new Promise((resolve) => {
    const up = new Upload(file, {
      endpoint: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/upload/resumable`,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: { authorization: `Bearer ${token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, 'x-upsert': 'false' },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: { bucketName: bucket, objectName: path, contentType, cacheControl: '3600' },
      chunkSize: TUS_FROM, // Supabase impose des morceaux de 6 Mo exactement
      onError: (e) => resolve({ error: uploadError(e.message) }),
      onProgress: (sent, total) => onProgress?.(Math.round((sent / total) * 100)),
      onSuccess: () => resolve({ error: null }),
    });
    up.findPreviousUploads().then((prev) => { if (prev.length) up.resumeFromPreviousUpload(prev[0]); up.start(); });
  });
}
