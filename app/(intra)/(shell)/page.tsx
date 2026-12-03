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
    <div className="n-grid">
      {keys.map((k) => {
        if (k === 'activite') return <ActivityCard key={k} />;
        if (k === 'logtime') return <LogtimeCard key={k} />;
        if (k === 'projets') return <ProjectsCard key={k} />;
        return HTML[k] ? <div key={k} style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: HTML[k] }} /> : null;
      })}
    </div>
  );
}
