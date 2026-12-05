import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { R2_PREFIX, keyOf, r2Configured, removeKeys, signGet, signPut } from '@/lib/r2';

export const dynamic = 'force-dynamic';

const DEMO = process.env.NODE_ENV !== 'production' && process.env.INTRA_DEMO === '1';

type Body =
  | { op: 'status' }
  | { op: 'get'; paths: string[]; download?: string }
  | { op: 'put'; key: string; type?: string }
  | { op: 'delete'; paths: string[] };

/**
 * Fichiers de l'Holodex sur R2 : liens de lecture (étudiants connectés),
 * liens d'envoi et suppression (bocal seulement). Les clés R2 ne quittent jamais le serveur.
 */
export async function POST(req: NextRequest) {
  let body: Body;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Requête invalide' }, { status: 400 }); }

  const supabase = await createClient();
  let admin = DEMO;
  if (!DEMO) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Connexion requise' }, { status: 401 });
    if (body.op === 'put' || body.op === 'delete') {
      const { data } = await supabase.rpc('is_admin');
      admin = data === true;
      if (!admin) return NextResponse.json({ error: 'Réservé au bocal' }, { status: 403 });
    }
  }

  if (body.op === 'status') return NextResponse.json({ r2: r2Configured() });
  if (!r2Configured()) return NextResponse.json({ error: 'Stockage R2 pas encore configuré (variables R2_… dans Vercel).' }, { status: 501 });

  try {
    if (body.op === 'get') {
      const paths = Array.isArray(body.paths) ? body.paths.slice(0, 500) : [];
      const urls: Record<string, string> = {};
      await Promise.all(paths.map(async (p) => {
        const k = typeof p === 'string' ? keyOf(p) : null;
        if (k) urls[p] = await signGet(k, typeof body.download === 'string' ? body.download.slice(0, 200) : undefined);
      }));
      return NextResponse.json({ urls }, { headers: { 'cache-control': 'no-store' } });
    }
    if (body.op === 'put') {
      const k = keyOf(R2_PREFIX + String(body.key ?? ''));
      if (!k) return NextResponse.json({ error: 'Nom de fichier invalide' }, { status: 400 });
      const type = typeof body.type === 'string' && body.type ? body.type.slice(0, 120) : 'application/octet-stream';
      return NextResponse.json({ url: await signPut(k, type), path: R2_PREFIX + k, type });
    }
    if (body.op === 'delete') {
      const keys = (Array.isArray(body.paths) ? body.paths : []).map((p) => (typeof p === 'string' ? keyOf(p) : null)).filter((k): k is string => !!k);
      if (keys.length) await removeKeys(keys);
      return NextResponse.json({ ok: true });
    }
  } catch (e) {
    return NextResponse.json({ error: `R2 : ${(e as Error).message}` }, { status: 502 });
  }
  return NextResponse.json({ error: 'Opération inconnue' }, { status: 400 });
}
