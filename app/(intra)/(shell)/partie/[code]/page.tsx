import { redirect } from 'next/navigation';
import PartyRoom from '@/components/intra/partie/PartyRoom';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

export default async function PartieRoute({ params }: { params: Promise<{ code: string }> }) {
  await getIntraUser();
  const { code } = await params;
  const c = decodeURIComponent(code).toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(c)) redirect('/holygraph');
  return <PartyRoom code={c} />;
}
