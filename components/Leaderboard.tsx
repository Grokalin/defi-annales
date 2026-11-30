'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { LeaderRow } from '@/lib/types';

// Classement du jour mis à jour en direct : chaque changement de score relance la lecture
export default function Leaderboard({ initial, limit = 100, compact = false }: {
  initial: LeaderRow[]; limit?: number; compact?: boolean;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<LeaderRow[]>(initial);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const prev = useRef<Map<string, number>>(new Map(initial.map((r) => [r.pseudo, r.points])));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    const { data } = await supabase.rpc('get_leaderboard', { p_limit: limit });
    if (!data) return;
    const next = data as LeaderRow[];
    const changed = new Set(next.filter((r) => prev.current.get(r.pseudo) !== r.points).map((r) => r.pseudo));
    prev.current = new Map(next.map((r) => [r.pseudo, r.points]));
    setRows(next);
    setFlash(changed);
    setTimeout(() => setFlash(new Set()), 1200);
  }, [supabase, limit]);

  useEffect(() => {
    const channel = supabase
      .channel('scores')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'daily_scores' }, () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(refresh, 400); // regroupe les rafales
      })
      .subscribe();
    const poll = setInterval(refresh, 60_000); // filet de sécurité
    return () => { supabase.removeChannel(channel); clearInterval(poll); };
  }, [supabase, refresh]);

  if (rows.length === 0) {
    return <p className="hint" style={{ margin: '10px 0' }}>Personne n&apos;a encore joué aujourd&apos;hui. Sois le premier !</p>;
  }

  const shown = compact ? topAndMe(rows) : rows;
  const colors = ['#BA7517', '#5F5E5A', '#993C1D'];
  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      {shown.map((r) => (
        <div key={r.pseudo} className={`row ${r.is_me ? 'me' : ''} ${flash.has(r.pseudo) ? 'flash' : ''}`}>
          <span className="rk" style={{ color: r.is_me ? 'var(--blue)' : colors[r.rank - 1] }}>{r.rank}</span>
          <span className="ps" style={r.is_me ? { fontWeight: 700 } : undefined}>{r.is_me ? `${r.pseudo} (toi)` : r.pseudo}</span>
          {!compact && <span className="hint">{r.perfect}/{r.answered}</span>}
          <span className="pt">{r.points}</span>
        </div>
      ))}
    </div>
  );
}

function topAndMe(rows: LeaderRow[]) {
  const top = rows.slice(0, 3);
  const me = rows.find((r) => r.is_me);
  return me && !top.includes(me) ? [...top, me] : top;
}
