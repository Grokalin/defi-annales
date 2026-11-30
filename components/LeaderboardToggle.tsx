'use client';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

export default function LeaderboardToggle({ initial, pseudo }: { initial: boolean; pseudo: string }) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    const { error } = await supabase.rpc('set_show_in_leaderboard', { p_show: !on });
    setBusy(false);
    if (!error) { setOn(!on); router.refresh(); }
  }

  return (
    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 52, fontSize: 14 }}>
      <span>Apparaître dans le classement <span className="hint">(pseudo {pseudo})</span></span>
      <input type="checkbox" checked={on} disabled={busy} onChange={toggle}
        style={{ width: 22, height: 22, accentColor: 'var(--blue)' }} />
    </label>
  );
}
