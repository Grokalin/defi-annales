import { redirect } from 'next/navigation';
import Bocal from '@/components/intra/Bocal';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

export default async function BocalPage({ searchParams }: { searchParams: Promise<{ onglet?: string }> }) {
  const user = await getIntraUser();
  if (!user.isAdmin) redirect('/');
  const { onglet } = await searchParams;
  return <Bocal initialTab={onglet} />;
}
