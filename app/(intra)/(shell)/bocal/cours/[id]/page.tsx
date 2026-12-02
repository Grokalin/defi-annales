import { redirect } from 'next/navigation';
import CoursAdmin from '@/components/intra/bocal/CoursAdmin';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

export default async function CoursAdminPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getIntraUser();
  if (!user.isAdmin) redirect('/');
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect('/bocal?onglet=hg');
  return <CoursAdmin itemId={id} />;
}
