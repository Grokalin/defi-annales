import ProfileView, { type PublicProfile } from '@/components/intra/ProfileView';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

/** Page profil d'un étudiant (depuis le holy graph : clic sur un étudiant en orbite). */
export default async function ProfilPage({ params }: { params: Promise<{ pseudo: string }> }) {
  const { pseudo } = await params;
  const name = decodeURIComponent(pseudo);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('public_profile', { p_pseudo: name });
  return <ProfileView pseudo={name} profile={error ? null : ((data as PublicProfile | null) ?? null)} off={!!error} />;
}
