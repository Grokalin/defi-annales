import { redirect } from 'next/navigation';
import UEEditor from '@/components/intra/bocal/UEEditor';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

export default async function UEEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getIntraUser();
  if (!user.isAdmin) redirect('/');
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect('/bocal?onglet=hg');
  return <UEEditor id={id} />;
}
