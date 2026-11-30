import Link from 'next/link';

export default function Charte() {
  return (
    <div className="shell"><div className="page" style={{ lineHeight: 1.6 }}>
      <Link href="/inscription">← Retour</Link>
      <h1 style={{ fontSize: 26 }}>Charte d&apos;utilisation</h1>
      <p><strong>[À COMPLÉTER AVEC LE TUTORAT OU LA FAC]</strong></p>
      <h2 style={{ fontSize: 18 }}>Ce que le site conserve</h2>
      <p>Ton adresse mail étudiante (pour te connecter, jamais affichée), ton pseudo, et tes réponses aux questions
        (pour ta progression et le classement).</p>
      <h2 style={{ fontSize: 18 }}>Ce que les autres voient</h2>
      <p>Uniquement ton pseudo et tes points du jour, si tu acceptes d&apos;apparaître au classement.</p>
      <h2 style={{ fontSize: 18 }}>Les questions</h2>
      <p>Les annales restent la propriété de la faculté et de leurs auteurs. Les questions « Entraînement » sont
        rédigées d&apos;après les cours et relues avant publication. En cas d&apos;erreur, utilise « Signaler une erreur ».</p>
      <h2 style={{ fontSize: 18 }}>Supprimer ton compte</h2>
      <p>Écris à <strong>[ADRESSE DE CONTACT]</strong> : ton compte et tes réponses seront supprimés.</p>
    </div></div>
  );
}
