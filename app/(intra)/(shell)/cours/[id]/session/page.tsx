import { redirect } from 'next/navigation';
import CoursSession from '@/components/intra/cours/CoursSession';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

const MODES = ['express', 'annale', 'erreurs', 'revoir', 'qcm', 'jour', 'nouveaux', 'rates', 'partiel'];

export default async function SessionRoute({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ mode?: string; annale?: string; theme?: string }> }) {
  await getIntraUser();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect('/holygraph');
  const mode = MODES.includes(sp.mode ?? '') ? (sp.mode as string) : 'express';
  const annale = sp.annale && /^[0-9a-f-]{36}$/i.test(sp.annale) ? sp.annale : undefined;
  // une nouvelle session à chaque visite : la clé force un nouveau composant
  return <CoursSession key={`${mode}-${annale ?? ''}-${sp.theme ?? ''}-${Date.now()}`} itemId={id} mode={mode} annale={annale} theme={sp.theme || undefined} />;
}
