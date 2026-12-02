import { redirect } from 'next/navigation';
import Bocal from '@/components/intra/Bocal';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

export default async function BocalPage() {
  const user = await getIntraUser();
  if (!user.isAdmin) redirect('/');
  return <Bocal />;
}
