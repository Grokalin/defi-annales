import Planning from '@/components/intra/correction/Planning';
import { getIntraUser } from '@/lib/intra';
import { requireFeature } from '@/lib/features';

export const dynamic = 'force-dynamic';

export default async function PlanningRoute() {
  await getIntraUser();
  await requireFeature('creneaux');
  return <Planning />;
}
