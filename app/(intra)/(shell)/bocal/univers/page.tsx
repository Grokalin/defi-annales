import { redirect } from 'next/navigation';
import UniverseBuilder from '@/components/intra/bocal/UniverseBuilder';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

/** Constructeur de l'univers (holy graph unique) : réservé au bocal. */
export default async function UniversPage() {
  const user = await getIntraUser();
  if (!user.isAdmin) redirect('/');
  return <UniverseBuilder />;
}
