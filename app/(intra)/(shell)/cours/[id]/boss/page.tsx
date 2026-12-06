import { redirect } from 'next/navigation';
import ProjBoss from '@/components/intra/cours/ProjBoss';
import { getIntraUser } from '@/lib/intra';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function BossRoute({ params }: { params: Promise<{ id: string }> }) {
  await getIntraUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect('/holygraph');
  const supabase = await createClient();
  const { data } = await supabase.from('ue_items').select('title').eq('id', id).maybeSingle();
  return <ProjBoss itemId={id} title={(data?.title as string | undefined) ?? 'Le boss du projet'} />;
}
