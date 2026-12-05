import { redirect } from 'next/navigation';
import IoSession from '@/components/intra/cours/IoSession';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

const MODES = ['jour', 'revoir', 'tout', 'partiel'];

export default async function IoRoute({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ mode?: string }> }) {
  await getIntraUser();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect('/holygraph');
  const mode = MODES.includes(sp.mode ?? '') ? (sp.mode as string) : 'jour';
  return <IoSession key={`${mode}-${Date.now()}`} itemId={id} mode={mode} />;
}
