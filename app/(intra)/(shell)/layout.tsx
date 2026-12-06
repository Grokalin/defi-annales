import { BANNER, RAIL, SHELL_CSS, SHELL_TOP } from '../_maquettes/accueil';
import BannerBox from '@/components/intra/BannerBox';
import LogtimeBeacon from '@/components/intra/LogtimeBeacon';
import PartyInvites from '@/components/intra/partie/PartyInvites';
import { getFeatures } from '@/lib/features';
import Rail from '@/components/intra/Rail';
import WarpStage from '@/components/intra/WarpStage';
import { fillUser, getIntraUser } from '@/lib/intra';
import { createClient } from '@/lib/supabase/server';
import type { CountdownItem } from '@/components/intra/Countdown';

/** Emplacements du compte à rebours dans le bandeau : à droite de la barre de niveau, et en bas. */
const withCountdownSlots = (html: string) => html.replace(/<\/div>\n<\/div>\n<\/section>$/, '</div>\n<div class="n-cdside"></div>\n</div>\n<div class="n-cdbar"></div>\n</section>');

/** Échéances programmées par le bocal (partiels…), encore à venir ou du jour. */
async function getCountdowns(): Promise<CountdownItem[]> {
  try {
    const supabase = await createClient();
    const since = new Date(Date.now() - 36 * 3_600_000).toISOString();
    const { data, error } = await supabase.from('countdowns').select('id,title,at,show_days').gte('at', since).order('at');
    return error ? [] : ((data as CountdownItem[]) ?? []);
  } catch { return []; }
}

export const dynamic = 'force-dynamic';

/** Cadre commun (barre du haut, menu, bandeau du profil) : il reste en place, seul le contenu change. */
export default async function ShellLayout({ children }: { children: React.ReactNode }) {
  const [user, features, countdowns] = await Promise.all([getIntraUser(), getFeatures(), getCountdowns()]);
  return (
    <>
      <style>{SHELL_CSS}</style>
      <style>{ZOOM_CSS}</style>
      <div className="n-scope n-zoom">
        <div className="n-root-n" style={{ minHeight: 'calc(100dvh / var(--z, 1))', background: '#06182B', fontFamily: 'Inter, system-ui, sans-serif', color: '#FFFFFF', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: fillUser(SHELL_TOP, user) }} />
          <div className="n-shell">
            <Rail items={RAIL.filter((r) => r.label !== 'Ma banque')} isAdmin={user.isAdmin} />
            <main style={{ flex: '999 1 560px', minWidth: 0, width: '100%', maxWidth: 1360, margin: '0 auto', padding: 24, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 20 }}>
              <BannerBox html={withCountdownSlots(fillUser(BANNER, user))} countdowns={countdowns} />
              <WarpStage>{children}</WarpStage>
              <LogtimeBeacon enabled={features.logtime} />
              <PartyInvites />
            </main>
          </div>
        </div>
      </div>
    </>
  );
}

/* Taille de l'interface selon l'écran (comme un zoom navigateur). Les unités d'écran (dvh, vh) sont divisées par --z
   pour que la page tienne toujours dans la fenêtre.
   Écran peu haut (portable 13 pouces) : on réduit, pour voir d'un coup le bandeau, la 1re rangée de cartes et le haut de la 2e.
   Grand écran : on agrandit. */
const ZOOM_CSS = `
.n-zoom{zoom:var(--z,1)}
@media (min-width:1100px) and (max-height:900px){.n-zoom{--z:.9}}
@media (min-width:1280px) and (min-height:901px){.n-zoom{--z:1.06}}
@media (min-width:1600px) and (min-height:1060px){.n-zoom{--z:1.2}}
@media (max-height:900px) and (min-width:900px){.n-grid{gap:16px!important}.n-shell>main{gap:16px!important;padding-top:18px!important}}
`;
