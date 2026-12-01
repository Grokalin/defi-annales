import { ACCUEIL_CSS, ACCUEIL_HTML } from './_maquettes/accueil';
import { fillUser, getIntraUser } from '@/lib/intra';

export const dynamic = 'force-dynamic';

export default async function IntraHome() {
  const user = await getIntraUser();
  return (
    <>
      <style>{ACCUEIL_CSS + '.n-scope .n-root-n{min-height:100dvh!important}'}</style>
      <div className="n-scope" dangerouslySetInnerHTML={{ __html: fillUser(ACCUEIL_HTML, user) }} />
    </>
  );
}
