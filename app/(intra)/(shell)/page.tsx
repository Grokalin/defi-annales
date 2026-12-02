import { CARDS } from '../_maquettes/accueil';
import ActivityCard from '@/components/intra/ActivityCard';
import LogtimeCard from '@/components/intra/LogtimeCard';
import { getFeatures } from '@/lib/features';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const features = await getFeatures();
  const cards = CARDS.filter((c) => features[c.key as keyof typeof features] !== false);
  if (!cards.length && !features.activite) {
    return (
      <section className="n-card" style={{ padding: 28, alignItems: 'flex-start' }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>L&apos;accueil est au calme</h2>
        <p style={{ margin: 0, fontSize: 14, color: '#9DBDDC' }}>Le bocal a mis les fonctionnalités en pause. Le holy graph reste accessible depuis le menu de gauche.</p>
      </section>
    );
  }
  return (
    <div className="n-grid">
      {features.activite && <ActivityCard />}
      {cards.map((c) => (c.key === 'logtime'
        ? <LogtimeCard key={c.key} />
        : <div key={c.key} style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: c.html }} />))}
    </div>
  );
}
