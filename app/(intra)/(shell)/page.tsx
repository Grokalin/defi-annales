import { CARDS } from '../_maquettes/accueil';

export default function Home() {
  return <div dangerouslySetInnerHTML={{ __html: CARDS }} />;
}
