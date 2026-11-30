import { createClient } from '@/lib/supabase/server';
import type { Challenge, LeaderRow } from '@/lib/types';
import Leaderboard from '@/components/Leaderboard';
import { Nav } from '@/components/ui';

export const dynamic = 'force-dynamic';

export default async function Classement() {
  const supabase = await createClient();
  const [{ data: board }, { data: challenge }] = await Promise.all([
    supabase.rpc('get_leaderboard', { p_limit: 200 }),
    supabase.rpc('get_today_challenge'),
  ]);
  const c = challenge as Challenge | null;
  const closeAt = c ? new Date(c.closes_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }) : '';
  return (
    <div className="shell">
      <div className="page">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h1 style={{ margin: 0, fontSize: 26, letterSpacing: '-0.02em' }}>Classement du jour</h1>
          <span className="pill" style={{ background: 'var(--red-50)', color: 'var(--red-ink)', padding: '6px 10px' }}><span className="live-dot" />En direct</span>
        </div>
        <p className="hint" style={{ margin: '4px 0 16px', fontSize: 14 }}>
          {c?.closed ? 'Défi du jour clôturé' : `Défi du jour clôturé à ${closeAt}`} · concordances parfaites / questions faites
        </p>
        <div className="card"><Leaderboard initial={(board ?? []) as LeaderRow[]} limit={200} /></div>
      </div>
      <Nav active="classement" />
    </div>
  );
}
