import { redirect } from 'next/navigation';
import SemBoss from '@/components/intra/SemBoss';
import { getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

/** Le boss d'un semestre : combat dans les règles, ou défi direct avec ?direct=1. */
export default async function BossRoute({ params, searchParams }: { params: Promise<{ sem: string }>; searchParams: Promise<{ direct?: string }> }) {
  await getIntraUser();
  const [{ sem }, sp] = await Promise.all([params, searchParams]);
  const k = Number(sem);
  if (!Number.isInteger(k) || k < 1 || k > 12) redirect('/holygraph');
  return <SemBoss key={`${k}-${Date.now()}`} sem={k} direct={sp.direct === '1'} />;
}
