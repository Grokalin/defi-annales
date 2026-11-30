import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import type { Challenge, LeaderRow } from '@/lib/types';
import Leaderboard from '@/components/Leaderboard';
import { Arrow, Flame, Logo, Nav } from '@/components/ui';

export const dynamic = 'force-dynamic';

const SEG = { ok: '#1D9E75', mid: '#EF9F27', bad: '#D9534F', none: '#94A9BF' } as const;

export default async function Home() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/inscription');

  const [{ data: profile }, { data: challenge }, { data: board }, { data: progress }] = await Promise.all([
    supabase.from('profiles').select('pseudo, current_streak, is_admin').eq('id', user.id).single(),
    supabase.rpc('get_today_challenge'),
    supabase.rpc('get_leaderboard', { p_limit: 100 }),
    supabase.rpc('get_course_progress'),
  ]);

  const c = challenge as Challenge | null;
  const qs = c?.questions ?? [];
  const doneN = qs.filter((q) => q.answer).length;
  const pts = qs.reduce((s, q) => s + (q.answer?.points ?? 0), 0);
  const annales = qs.filter((q) => q.kind === 'annale').length;
  const closeAt = c ? new Date(c.closes_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }) : '';
  const d = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  const today = d.charAt(0).toUpperCase() + d.slice(1);
  const courses = ((progress ?? []) as { course_id: string; name: string; total: number; mastered: number }[])
    .sort((a, b) => Number(b.total) - Number(a.total) || a.name.localeCompare(b.name));
  const totalQ = courses.reduce((s, x) => s + Number(x.total), 0);

  return (
    <div className="shell">
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 20px 6px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Logo /><span style={{ fontWeight: 700, fontSize: 18 }}>Défi Annales</span></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {profile?.is_admin && <Link href="/admin" className="pill" style={{ background: '#fff', border: '1px solid var(--line)' }}>Admin</Link>}
          <span className="pill" style={{ background: '#fff', border: '1px solid var(--line)', color: 'var(--amber-ink)', fontSize: 14, padding: '7px 10px' }}>
            <Flame />{profile?.current_streak ?? 0} j
          </span>
        </div>
      </header>

      <div className="page" style={{ paddingTop: 6 }}>
        <p style={{ margin: 0, fontSize: 14, color: 'var(--muted)' }}>{today}</p>
        <h1 style={{ margin: '2px 0 0', fontSize: 26, fontWeight: 700, letterSpacing: '-0.02em' }}>Bonjour {profile?.pseudo}</h1>

        <section style={{ marginTop: 16, background: 'var(--navy)', color: '#fff', borderRadius: 24, padding: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="mono-label" style={{ color: '#85B7EB' }}>Défi du jour</span>
            <span style={{ fontSize: 13, color: '#CFE3F7' }}>{c?.closed ? 'clôturé' : `clôture ${closeAt}`}</span>
          </div>
          <h2 style={{ margin: '10px 0 4px', fontSize: 24, fontWeight: 700 }}>{qs.length} questions sur toute l&apos;UE1</h2>
          <p style={{ margin: 0, fontSize: 14, color: '#CFE3F7' }}>Les mêmes pour toute la promo</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
            <span className="pill" style={{ background: '#FAEEDA', color: '#633806' }}>{annales} annales</span>
            <span className="pill" style={{ background: '#EEEDFE', color: '#3C3489' }}>{qs.length - annales} entraînement</span>
          </div>
          <div className="segs" aria-hidden="true" style={{ marginTop: 18 }}>
            {qs.map((q, j) => {
              const e = q.answer?.errors;
              const k = !q.answer ? null : e == null ? 'none' : e === 0 ? 'ok' : e === 1 ? 'mid' : 'bad';
              return <span key={j} className="seg" style={{ background: k ? SEG[k] : '#2A4D74' }} />;
            })}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8, fontSize: 13, color: '#CFE3F7' }}>
            <span>{doneN} / {qs.length} faites</span><span><strong style={{ color: '#fff' }}>{pts} pts</strong> aujourd&apos;hui</span>
          </div>
          {!c?.closed && doneN < qs.length && (
            <Link href="/defi" className="btn" style={{ marginTop: 16, background: '#fff', color: 'var(--navy)' }}>
              {doneN === 0 ? 'Commencer le défi' : 'Continuer le défi'} <Arrow />
            </Link>
          )}
          {doneN === qs.length && qs.length > 0 && <p style={{ margin: '14px 0 0', fontWeight: 600 }}>Défi terminé, bravo. Prochain défi demain !</p>}
        </section>

        <section className="card" style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0, fontSize: 17 }}>Classement du jour</h2>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--red-ink)' }}><span className="live-dot" />En direct</span>
          </div>
          <Leaderboard initial={(board ?? []) as LeaderRow[]} compact />
          <Link href="/classement" style={{ display: 'flex', alignItems: 'center', minHeight: 44, fontSize: 14, fontWeight: 600 }}>Voir tout le classement →</Link>
        </section>

        <div id="annales" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', margin: '22px 0 10px' }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>Annales par cours</h2>
          <span className="hint">UE1 · {totalQ} questions</span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
          {courses.map((x) => {
            const pct = x.total ? Math.round((Number(x.mastered) / Number(x.total)) * 100) : 0;
            const col = pct >= 70 ? '#1D9E75' : pct >= 50 ? '#378ADD' : '#EF9F27';
            return (
              <Link key={x.course_id} href={`/cours/${x.course_id}`} className="card" style={{ color: 'var(--ink)', display: 'flex', flexDirection: 'column', gap: 10, padding: 14, borderRadius: 18 }}>
                <span style={{ fontWeight: 700, fontSize: 15 }}>{x.name}</span>
                <span className="hint">{x.total} question{Number(x.total) > 1 ? 's' : ''} · {pct} %</span>
                <span style={{ height: 6, borderRadius: 3, background: 'var(--bg)', display: 'block' }}>
                  <span style={{ display: 'block', width: `${pct}%`, height: 6, borderRadius: 3, background: col }} />
                </span>
              </Link>
            );
          })}
        </div>
      </div>
      <Nav active="home" />
    </div>
  );
}
