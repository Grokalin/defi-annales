import Link from 'next/link';

export function Logo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size * 1.15} viewBox="0 0 26 30" aria-hidden="true">
      <rect x="5" y="0" width="16" height="7" rx="2.5" fill="#378ADD" />
      <rect x="7" y="7" width="12" height="22" rx="6" fill="none" stroke="#85B7EB" strokeWidth="1.5" />
      <rect x="8.5" y="16" width="9" height="11.5" rx="4.5" fill="#378ADD" opacity=".35" />
    </svg>
  );
}

const icons = {
  home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  book: <><path d="M4 4h12l4 4v12H4z" /><path d="M8 12h8M8 16h5" /></>,
  chart: <path d="M6 20V10M12 20V4M18 20v-7" />,
};

export function Icon({ name, size = 22 }: { name: keyof typeof icons; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name]}</svg>
  );
}

export function Nav({ active }: { active: 'home' | 'annales' | 'classement' }) {
  return (
    <nav className="nav" aria-label="Navigation">
      <Link href="/" className={active === 'home' ? 'on' : ''}><Icon name="home" />Accueil</Link>
      <Link href="/#annales" className={active === 'annales' ? 'on' : ''}><Icon name="book" />Annales</Link>
      <Link href="/classement" className={active === 'classement' ? 'on' : ''}><Icon name="chart" />Classement</Link>
    </nav>
  );
}

export function Flame() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#BA7517" strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 1.6 1.2 2.6 2.5 3-.5-3 0-5.5 0-8z" />
    </svg>
  );
}

export function Arrow() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
  );
}
