import { redirect } from 'next/navigation';
import CorrectionRoom from '@/components/intra/correction/CorrectionRoom';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

export default async function CorrectionRoute({ params }: { params: Promise<{ id: string }> }) {
  await getIntraUser();
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) redirect('/holygraph');
  return <CorrectionRoom id={id.toLowerCase()} />;
}
