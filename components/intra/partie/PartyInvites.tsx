'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

type Inv = { room: string; code: string; item: string; from: string | null; started: boolean; at: string };

/** Invitations à une partie de révision, affichées où que l'on soit dans l'intra. */
export default function PartyInvites() {
  const supabase = useMemo(() => createClient(), []);
  const path = usePathname();
  const router = useRouter();
  const [list, setList] = useState<Inv[]>([]);
  const [uid, setUid] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('party_my_invites');
    if (!error) setList((data ?? []) as Inv[]);
  }, [supabase]);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null));
    load();
    const t = window.setInterval(load, 15000);
    return () => window.clearInterval(t);
  }, [supabase, load]);
  useEffect(() => {
    if (!uid) return;
    const ch = supabase.channel(`invitations-${uid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'party_invites', filter: `user_id=eq.${uid}` }, () => { load(); })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, uid, load]);

  const shown = list.slice(0, 2);
  if (!shown.length) return null;
  return (
    <div className="pinv" role="region" aria-label="Invitations à réviser">
      <style>{CSS}</style>
      {shown.map((i) => (
        <div key={i.room} className="pinv-c" role="alert">
          <span className="k">INVITATION · PARTIE DE RÉVISION</span>
          <p><b>{i.from ?? 'Quelqu’un'}</b> t’invite à réviser <b>{i.item}</b>{i.started ? ' (déjà commencée : tu rejoins en cours)' : ''}.</p>
          <div className="a">
            <button type="button" className="go" onClick={() => { setList((l) => l.filter((x) => x.room !== i.room)); if (path === `/partie/${i.code}`) window.location.reload(); else router.push(`/partie/${i.code}`); }}>REJOINDRE ›</button>
            <button type="button" className="no" onClick={async () => { setList((l) => l.filter((x) => x.room !== i.room)); await supabase.rpc('party_decline', { p_room: i.room }); }}>Pas maintenant</button>
          </div>
        </div>
      ))}
    </div>
  );
}

const CSS = `
.pinv{position:fixed;right:20px;bottom:20px;z-index:900;display:flex;flex-direction:column;gap:10px;width:min(380px,calc(100vw - 40px))}
.pinv-c{display:flex;flex-direction:column;gap:10px;padding:16px 18px;background:rgba(11,37,64,.97);box-shadow:inset 0 0 0 1px rgba(133,183,235,.55),0 20px 50px rgba(0,0,0,.5);color:#EAF3FC;font-family:Inter,sans-serif;
  clip-path:polygon(0 0,calc(100% - 16px) 0,100% 16px,100% 100%,16px 100%,0 calc(100% - 16px));animation:pinv .35s cubic-bezier(.2,.8,.2,1) both}
@keyframes pinv{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
.pinv-c .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#FAC775}
.pinv-c p{margin:0;font-size:14px;line-height:1.5}
.pinv-c .a{display:flex;gap:10px;align-items:center}
.pinv-c .go{min-height:40px;padding:0 18px;border:none;cursor:pointer;background:linear-gradient(180deg,#3FCF8E,#1F9E68);color:#04261A;font:700 12px 'JetBrains Mono',monospace;letter-spacing:.14em;clip-path:polygon(10px 0,100% 0,calc(100% - 10px) 100%,0 100%)}
.pinv-c .no{background:none;border:none;cursor:pointer;color:#9DBDDC;font:600 12.5px Inter,sans-serif}
.pinv-c .no:hover{color:#FFFFFF}
.pinv-c button:focus-visible{outline:2px solid #FFFFFF;outline-offset:2px}
`;
