import { createClient } from '@/lib/supabase/server';
import type { Challenge } from '@/lib/types';
import Quiz from '@/components/Quiz';

export const dynamic = 'force-dynamic';

export default async function Defi() {
  const supabase = await createClient();
  const { data } = await supabase.rpc('get_today_challenge');
  const c = data as Challenge | null;
  const qs = c?.questions ?? [];
  const pts = qs.reduce((s, q) => s + (q.answer?.points ?? 0), 0);
  return <Quiz questions={qs} mode="defi" title="Défi du jour" initialPoints={pts} closed={!!c?.closed} />;
}
