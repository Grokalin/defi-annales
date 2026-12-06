import ProfileView, { type PublicProfile } from '@/components/intra/ProfileView';
import type { CorrProfileData } from '@/components/intra/correction/CorrProfile';
import type { Star } from '@/lib/cours';
import { getIntraUser } from '@/lib/intra';
import { createClient } from '@/lib/supabase/server';
import type { PublishedUE } from '@/lib/ue';
import { DEMO_PEERS, hash } from '@/lib/universe';

export const dynamic = 'force-dynamic';

/** Page profil d'un étudiant (depuis le holy graph : clic sur un étudiant en orbite). */
export default async function ProfilPage({ params, searchParams }: { params: Promise<{ pseudo: string }>; searchParams: Promise<{ onglet?: string }> }) {
  const { pseudo } = await params;
  const { onglet } = await searchParams;
  const name = decodeURIComponent(pseudo);
  const supabase = await createClient();
  const [{ data, error }, cr] = await Promise.all([
    supabase.rpc('public_profile', { p_pseudo: name }),
    supabase.rpc('corr_profile', { p_pseudo: name }),
  ]);
  const profile = error ? null : ((data as PublicProfile | null) ?? null);
  const corr = cr.error ? null : ((cr.data as CorrProfileData | null) ?? null);  // null tant que 0045 n'est pas lancée

  // Étudiants fictifs du bouton « Étudiants fictifs » : un profil d'aperçu, pour le bocal seulement (rien en base)
  const demo = DEMO_PEERS.find((d) => d.pseudo === name);
  if (!profile && demo && (await getIntraUser()).isAdmin) {
    const { data: ues } = await supabase.rpc('published_ues');
    return <ProfileView pseudo={name} profile={demoProfile(demo, (ues as PublishedUE[] | null) ?? [])} off={false} demo />;
  }
  return <ProfileView pseudo={name} profile={profile} off={!!error} corr={corr} tab={onglet} />;
}

function demoProfile(d: (typeof DEMO_PEERS)[number], ues: PublishedUE[]): PublicProfile {
  const h = hash(d.pseudo);
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  const items = ues.flatMap((u) => (u.snapshot?.items ?? []).map((i) => ({ i, u, sub: u.snapshot?.subjects.find((s) => s.id === i.subject_id) })));
  const n = Math.min(items.length, 3 + (h % 5));
  const states: Star[] = ['gold', 'bri', 'app', 'gold', 'app', 'bri', 'app'];
  const projects = Array.from({ length: n }, (_, k) => {
    const { i, u, sub } = items[(h + k * 7) % items.length];
    const state = states[(h + k) % states.length];
    const pct = state === 'gold' ? 100 : state === 'bri' ? 60 + ((h + k) % 25) : (h * (k + 1)) % 55;
    return { id: i.id, title: i.title, color: sub?.color ?? '#85B7EB', subject: sub?.name ?? '', ue_code: u.code,
      mastery: { pct, state, seen: 3, pale: false, bright: 60, master: 85 } };
  }).filter((x, k, a) => a.findIndex((y) => y.id === x.id) === k);
  return {
    pseudo: d.pseudo, name: `${cap(d.pseudo.charAt(0))}. ${cap(d.pseudo.slice(1))}`, me: false, staff: false, xp: d.xp ?? 0,
    since: '2026-09-01', last_seen: new Date(Date.now() - 30_000).toISOString(), week_seconds: 3600 + (h % 9) * 2400,
    ring: d.ring, ring_name: d.ring === 1 ? 'Premier cycle' : d.ring === 2 ? 'Externat' : '6e année',
    clears: d.ring > 1 ? [{ ring: 1, name: 'Premier cycle' }, ...(d.ring > 2 ? [{ ring: 2, name: 'Externat' }] : [])] : [],
    projects,
  };
}
