import { BANNER, RAIL, SHELL_CSS, SHELL_TOP } from '../_maquettes/accueil';
import BannerBox from '@/components/intra/BannerBox';
import LogtimeBeacon from '@/components/intra/LogtimeBeacon';
import { getFeatures } from '@/lib/features';
import Rail from '@/components/intra/Rail';
import WarpStage from '@/components/intra/WarpStage';
import { fillUser, getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

/** Cadre commun (barre du haut, menu, bandeau du profil) : il reste en place, seul le contenu change. */
export default async function ShellLayout({ children }: { children: React.ReactNode }) {
  const [user, features] = await Promise.all([getIntraUser(), getFeatures()]);
  return (
    <>
      <style>{SHELL_CSS}</style>
      <div className="n-scope">
        <div className="n-root-n" style={{ minHeight: '100dvh', background: '#06182B', fontFamily: 'Inter, system-ui, sans-serif', color: '#FFFFFF', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: fillUser(SHELL_TOP, user) }} />
          <div className="n-shell">
            <Rail items={RAIL.filter((r) => r.label !== 'Ma banque')} isAdmin={user.isAdmin} />
            <main style={{ flex: '999 1 560px', minWidth: 0, maxWidth: 1360, margin: '0 auto', padding: 24, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 20 }}>
              <BannerBox html={fillUser(BANNER, user)} />
              <WarpStage>{children}</WarpStage>
              <LogtimeBeacon enabled={features.logtime} />
            </main>
          </div>
        </div>
      </div>
    </>
  );
}
