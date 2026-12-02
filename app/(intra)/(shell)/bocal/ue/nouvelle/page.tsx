import { redirect } from 'next/navigation';
import UEImport from '@/components/intra/bocal/UEImport';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

export default async function UEImportPage() {
  const user = await getIntraUser();
  if (!user.isAdmin) redirect('/');
  return <UEImport />;
}
