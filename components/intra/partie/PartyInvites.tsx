'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

type Inv = { room: string; code: string; item: string; from: string | null; mode?: string; kinds?: string[]; started: boolean; at: string };

const WHAT_K: Record<string, string> = { fc: 'les flashcards', io: 'les images', qcm: 'les QCM', annale: 'les annales' };
const LEG: Record<string, string[]> = { fc: ['fc'], io: ['io'], cartes: ['fc', 'io'], entrainement: ['qcm'], annale: ['annale'] };
/** « les flashcards et les QCM », d'après ce que la partie révise */
const what = (i: Inv) => {
  const l = (i.kinds?.length ? i.kinds : LEG[i.mode ?? ''] ?? []).map((k) => WHAT_K[k]).filter(Boolean);
  return l.length > 2 ? `${l.slice(0, -1).join(', ')} et ${l[l.length - 1]}` : l.join(' et ');
};
/** En pleine séance (QCM, flashcards, images) : une petite puce au lieu de la grande carte. */
const inSession = (p: string) => /^\/cours\/[0-9a-f-]{36}\/(session|flash|io|boss)/i.test(p) || /^\/correction\//.test(p);

/**
 * Invitations à une partie de révision, où que l'on soit dans l'intra :
 * une carte en bas à droite (avec le temps qui reste), une simple puce pendant une séance,
 * le nombre d'invitations dans le titre de l'onglet, et « Ne pas déranger » pour ne plus en recevoir.
 */
export default function PartyInvites() {
  const supabase = useMemo(() => createClient(), []);
  const path = usePathname();
  const router = useRouter();
  const [list, setList] = useState<Inv[]>([]);
  const [uid, setUid] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [quiet, setQuiet] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('party_my_invites');
    if (!error) setList((data ?? []) as Inv[]);
  }, [supabase]);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null));
    load();
    const t = window.setInterval(load, 15000);
    const c = window.setInterval(() => setNow(Date.now()), 20000);
    return () => { window.clearInterval(t); window.clearInterval(c); };
  }, [supabase, load]);
  useEffect(() => {
    if (!uid) return;
    const ch = supabase.channel(`invitations-${uid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'party_invites', filter: `user_id=eq.${uid}` }, () => { load(); })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, uid, load]);
  // « (1) » devant le titre de l'onglet tant qu'une invitation attend
  useEffect(() => {
    const strip = (t: string) => t.replace(/^\(\d+\)\s/, '');
    const apply = () => { const base = strip(document.title); document.title = list.length ? `(${list.length}) ${base}` : base; };
    apply();
    const t = window.setTimeout(apply, 400);   // après le titre posé par la nouvelle page
    return () => window.clearTimeout(t);
  }, [list.length, path]);

  const join = (i: Inv) => {
    setList((l) => l.filter((x) => x.room !== i.room));
    if (path === `/partie/${i.code}`) window.location.reload(); else router.push(`/partie/${i.code}`);
  };
  const decline = async (i: Inv) => { setList((l) => l.filter((x) => x.room !== i.room)); await supabase.rpc('party_decline', { p_room: i.room }); };
  const dnd = async () => { setList([]); setQuiet(true); await supabase.rpc('me_dnd', { p_on: true }); window.setTimeout(() => setQuiet(false), 6000); };
  const left = (i: Inv) => Math.max(1, Math.ceil((new Date(i.at).getTime() + 15 * 60000 - now) / 60000));

  if (quiet) return (
    <div className="pinv" role="status"><style>{CSS}</style>
      <div className="pinv-c sm"><p>Ne pas déranger : tu ne recevras plus d’invitation. Tu peux te remettre disponible sur la page d’un projet.</p></div>
    </div>
  );
  const shown = list.filter((i) => path !== `/partie/${i.code}`).slice(0, 2);
  if (!shown.length) return null;

  if (inSession(path)) {
    const i = shown[0];
    return (
      <div className="pinv-chip" role="status" aria-live="polite"><style>{CSS}</style>
        <span className="dot" aria-hidden="true" />
        <span className="tx"><b>{i.from ?? 'Quelqu’un'}</b> t’invite à réviser {what(i)} à plusieurs{list.length > 1 ? ` (+${list.length - 1})` : ''}</span>
        <button type="button" className="go" onClick={() => join(i)}>Rejoindre</button>
        <button type="button" className="x" onClick={() => decline(i)} aria-label="Refuser l’invitation">✕</button>
      </div>
    );
  }

  return (
    <div className="pinv" role="region" aria-label="Invitations à réviser">
      <style>{CSS}</style>
      {shown.map((i) => (
        <div key={i.room} className="pinv-c" role="alert">
          <span className="k">INVITATION · PARTIE DE RÉVISION</span>
          <p><b>{i.from ?? 'Quelqu’un'}</b> t’invite à réviser {what(i) ? <>{what(i)} de </> : null}<b>{i.item}</b>{i.started ? ' (déjà commencée : tu rejoins en cours)' : ''}.</p>
          <div className="a">
            <button type="button" className="go" onClick={() => join(i)}>REJOINDRE ›</button>
            <button type="button" className="no" onClick={() => decline(i)}>Pas maintenant</button>
            <span className="t">expire dans {left(i)} min</span>
          </div>
          <button type="button" className="dnd" onClick={dnd}>Ne pas déranger : ne plus recevoir d’invitation</button>
        </div>
      ))}
    </div>
  );
}

const CSS = `
.pinv{position:fixed;right:20px;bottom:20px;z-index:900;display:flex;flex-direction:column;gap:10px;width:min(380px,calc(100vw - 40px))}
.pinv-c{display:flex;flex-direction:column;gap:10px;padding:16px 18px;background:rgba(11,37,64,.97);box-shadow:inset 0 0 0 1px rgba(133,183,235,.55),0 20px 50px rgba(0,0,0,.5);color:#EAF3FC;font-family:Inter,sans-serif;
  clip-path:polygon(0 0,calc(100% - 16px) 0,100% 16px,100% 100%,16px 100%,0 calc(100% - 16px));animation:pinv .35s cubic-bezier(.2,.8,.2,1) both}
.pinv-c.sm{padding:12px 16px}.pinv-c.sm p{font-size:13px;color:#CFE3F7}
@keyframes pinv{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
.pinv-c .k{font:700 10px 'JetBrains Mono',monospace;letter-spacing:.14em;color:#FAC775}
.pinv-c p{margin:0;font-size:14px;line-height:1.5}
.pinv-c .a{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.pinv-c .no,.pinv-c .t{white-space:nowrap}
.pinv-c .go{min-height:40px;padding:0 18px;border:none;cursor:pointer;background:linear-gradient(180deg,#3FCF8E,#1F9E68);color:#04261A;font:700 12px 'JetBrains Mono',monospace;letter-spacing:.14em;clip-path:polygon(10px 0,100% 0,calc(100% - 10px) 100%,0 100%)}
.pinv-c .no{background:none;border:none;cursor:pointer;color:#9DBDDC;font:600 12.5px Inter,sans-serif}
.pinv-c .no:hover{color:#FFFFFF}
.pinv-c .t{margin-left:auto;font:600 11px 'JetBrains Mono',monospace;color:#6F8FB0}
.pinv-c .dnd{align-self:flex-start;background:none;border:none;padding:0;cursor:pointer;color:#6F8FB0;font:500 12px Inter,sans-serif;text-decoration:underline;text-underline-offset:3px}
.pinv-c .dnd:hover{color:#CFE3F7}
.pinv-c button:focus-visible,.pinv-chip button:focus-visible{outline:2px solid #FFFFFF;outline-offset:2px}
.pinv-chip{position:fixed;right:16px;bottom:16px;z-index:900;display:flex;align-items:center;gap:10px;max-width:min(520px,calc(100vw - 32px));padding:8px 8px 8px 14px;border-radius:999px;
  background:rgba(11,37,64,.95);box-shadow:inset 0 0 0 1px rgba(159,122,234,.6),0 10px 30px rgba(0,0,0,.45);color:#CFE3F7;font:500 12.5px Inter,sans-serif;animation:pinv .3s both}
.pinv-chip .dot{flex:none;width:8px;height:8px;border-radius:50%;background:#B79CF5;box-shadow:0 0 8px #B79CF5}
.pinv-chip .tx{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pinv-chip b{color:#FFFFFF}
.pinv-chip .go{flex:none;min-height:30px;padding:0 14px;border:none;border-radius:999px;cursor:pointer;background:#9F7AEA;color:#FFFFFF;font:700 12px Inter,sans-serif}
.pinv-chip .x{flex:none;width:30px;height:30px;border:none;border-radius:50%;cursor:pointer;background:transparent;color:#9DBDDC}
.pinv-chip .x:hover{color:#FFFFFF;background:#17375A}
`;
