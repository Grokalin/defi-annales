import { HG_BANNER, HG_CSS, HG_RAIL, HG_TOP } from '../_maquettes/holygraph-shell';
import Constellation from '@/components/intra/Constellation';
import { fillUser, getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

export default async function HolyGraphPage() {
  const user = await getIntraUser();
  const html = (s: string) => ({ __html: fillUser(s, user) });
  return (
    <>
      <style>{HG_CSS}</style>
      <div className="n-scope">
        <div className="n-root-n" style={{ minHeight: '100dvh', background: '#06182B', fontFamily: 'Inter, system-ui, sans-serif', color: '#FFFFFF', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'contents' }} dangerouslySetInnerHTML={html(HG_TOP)} />
          <div className="n-shell">
            <div style={{ display: 'contents' }} dangerouslySetInnerHTML={html(HG_RAIL)} />
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'contents' }} dangerouslySetInnerHTML={html(HG_BANNER)} />
              <main><Constellation /></main>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
