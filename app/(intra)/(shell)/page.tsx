import { CARDS } from '../_maquettes/accueil';
import ActivityCard from '@/components/intra/ActivityCard';
import LogtimeCard from '@/components/intra/LogtimeCard';
import ProjectsCard from '@/components/intra/ProjectsCard';
import { getHomeLayout } from '@/lib/features';

export const dynamic = 'force-dynamic';

const HTML = Object.fromEntries(CARDS.map((c) => [c.key, c.html]));

export default async function Home() {
  const { enabled, order } = await getHomeLayout();
  const keys = order.filter((k) => enabled[k]);
  if (!keys.length) {
    return (
      <section className="n-card" style={{ padding: 28, alignItems: 'flex-start' }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>L&apos;accueil est au calme</h2>
        <p style={{ margin: 0, fontSize: 14, color: '#9DBDDC' }}>Le bocal a mis les fonctionnalités en pause. Le holy graph reste accessible depuis le menu de gauche.</p>
      </section>
    );
  }
  // cartes dans l'ordre choisi par le bocal
  return (
    <div className="n-grid n-home">
      <style>{HOME_CSS}</style>
      {keys.map((k) => {
        if (k === 'activite') return <ActivityCard key={k} />;
        if (k === 'logtime') return <LogtimeCard key={k} />;
        if (k === 'projets') return <ProjectsCard key={k} />;
        return HTML[k] ? <div key={k} style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: HTML[k] }} /> : null;
      })}
    </div>
  );
}

/* Cartes carrées, même vides ; ce qui dépasse défile dans la carte. 4 par rangée sur un portable 13 pouces :
   on voit d'un coup le bandeau, la 1re rangée et le haut de la 2e. */
const HOME_CSS = `
.n-scope .n-grid.n-home{grid-template-columns:repeat(4,minmax(0,1fr));gap:18px;align-items:start}
@media (max-width:1250px){.n-scope .n-grid.n-home{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:920px){.n-scope .n-grid.n-home{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:560px){.n-scope .n-grid.n-home{grid-template-columns:1fr}}
.n-grid.n-home .n-card{aspect-ratio:1/1;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#24486E transparent}
@media (max-width:560px){.n-grid.n-home .n-card{aspect-ratio:auto}}
`;
