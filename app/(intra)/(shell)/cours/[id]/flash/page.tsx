import { redirect } from 'next/navigation';
import FcSession from '@/components/intra/cours/FcSession';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

const MODES = ['jour', 'revoir', 'tout', 'partiel'];

export default async function FlashRoute({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ mode?: string }> }) {
  await getIntraUser();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect('/holygraph');
  const mode = MODES.includes(sp.mode ?? '') ? (sp.mode as string) : 'jour';
  return <FcSession key={`${mode}-${Date.now()}`} itemId={id} mode={mode} />;
}
