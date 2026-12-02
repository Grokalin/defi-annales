import { redirect } from 'next/navigation';
import CoursPage from '@/components/intra/cours/CoursPage';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

export default async function CoursRoute({ params }: { params: Promise<{ id: string }> }) {
  await getIntraUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect('/holygraph');
  return <CoursPage itemId={id} />;
}
