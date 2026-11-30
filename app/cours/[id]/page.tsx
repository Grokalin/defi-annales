import { createClient } from '@/lib/supabase/server';
import type { PublicQuestion } from '@/lib/types';
import Quiz from '@/components/Quiz';

export const dynamic = 'force-dynamic';

export default async function Cours({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const [{ data }, { data: course }] = await Promise.all([
    supabase.rpc('get_course_questions', { p_course: id, p_limit: 20 }),
    supabase.from('courses').select('name').eq('id', id).single(),
  ]);
  return <Quiz questions={(data ?? []) as PublicQuestion[]} mode="libre" title={course?.name ?? 'Annales'} />;
}
