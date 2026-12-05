import 'server-only';
import { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Stockage des fichiers de l'Holodex sur Cloudflare R2 (compatible S3).
 * Les clés restent côté serveur (variables d'environnement Vercel, jamais NEXT_PUBLIC_).
 * Dans la base, un fichier R2 a un chemin préfixé par « r2: » ; sans préfixe, il est encore dans Supabase.
 */
export const R2_PREFIX = 'r2:';

const env = () => ({
  account: process.env.R2_ACCOUNT_ID,
  key: process.env.R2_ACCESS_KEY_ID,
  secret: process.env.R2_SECRET_ACCESS_KEY,
  bucket: process.env.R2_BUCKET,
  endpoint: process.env.R2_ENDPOINT, // facultatif (tests, juridiction UE)
});

export function r2Configured() {
  const e = env();
  return !!(e.key && e.secret && e.bucket && (e.account || e.endpoint));
}

let client: S3Client | null = null;
function s3() {
  if (client) return client;
  const e = env();
  client = new S3Client({
    region: 'auto',
    endpoint: e.endpoint || `https://${e.account}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: e.key!, secretAccessKey: e.secret! },
    forcePathStyle: !!e.endpoint,
    // R2 ne gère pas les sommes de contrôle automatiques des SDK récents sur les liens présignés
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  return client;
}

/** Retire le préfixe « r2: » ; refuse les clés bizarres. */
export function keyOf(path: string): string | null {
  if (!path.startsWith(R2_PREFIX)) return null;
  const k = path.slice(R2_PREFIX.length);
  if (!k || k.length > 512 || k.startsWith('/') || k.includes('..')) return null;
  return k;
}

const WINDOW = 6 * 3600; // un lien reste identique pendant 6 h → le navigateur garde le fichier en cache

/**
 * Lien de lecture temporaire. Signé à partir d'une heure arrondie : le même fichier reçoit la même adresse
 * pendant 6 h, ce qui permet au navigateur de le réutiliser sans le retélécharger.
 */
export async function signGet(key: string, download?: string) {
  const now = Math.floor(Date.now() / 1000);
  const start = now - (now % WINDOW);
  const cmd = new GetObjectCommand({
    Bucket: env().bucket,
    Key: key,
    ResponseCacheControl: 'private, max-age=21600',
    ...(download ? { ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(download)}` } : {}),
  });
  // valable jusqu'à la fin de la fenêtre suivante : au moins 6 h devant soi
  return getSignedUrl(s3(), cmd, { signingDate: new Date(start * 1000), expiresIn: WINDOW * 2 });
}

/** Lien d'envoi temporaire (10 min) ; le navigateur envoie le fichier directement à R2. */
export async function signPut(key: string, contentType: string) {
  const cmd = new PutObjectCommand({ Bucket: env().bucket, Key: key, ContentType: contentType });
  return getSignedUrl(s3(), cmd, { expiresIn: 600 });
}

export async function removeKeys(keys: string[]) {
  for (let i = 0; i < keys.length; i += 1000) {
    const chunk = keys.slice(i, i + 1000);
    await s3().send(new DeleteObjectsCommand({ Bucket: env().bucket, Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true } }));
  }
}
