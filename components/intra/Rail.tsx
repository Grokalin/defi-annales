'use client';
import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

type Item = { href: string; label: string; svg: string };

const ON = { background: '#17375A', color: '#FFFFFF', boxShadow: 'inset 3px 0 0 #85B7EB' };

const BOCAL_SVG = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3h8"/><path d="M9 3v3.2A8 8 0 0 0 12 21a8 8 0 0 0 3-14.8V3"/><path d="M6.2 13h11.6"/><circle cx="10" cy="16.5" r=".9" fill="currentColor"/><circle cx="14" cy="15.8" r=".6" fill="currentColor"/></svg>';

export default function Rail({ items, isAdmin = false }: { items: Item[]; isAdmin?: boolean }) {
  const path = usePathname();
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function logout() {
    setBusy(true);
    await createClient().auth.signOut();
    router.replace('/connexion');
    router.refresh();
  }

  return (
    <nav className="n-rail" aria-label="Navigation">
      {items.map((it) => {
        const on = it.href !== '#' && (it.href === path || (it.href === '/holygraph' && path.startsWith('/cours/')));
        return (
          <a key={it.label} href={it.href} aria-label={it.label} title={it.label} aria-current={on ? 'page' : undefined}
            data-soon={it.href === '#' ? '1' : undefined} style={{ transition: 'background .3s, box-shadow .3s', ...(on ? ON : {}) }}>
            <span style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: it.svg }} />
          </a>
        );
      })}
      {isAdmin && (
        <a href="/bocal" aria-label="Bocal" title="Bocal · pilotage de l'intra" aria-current={path.startsWith('/bocal') ? 'page' : undefined}
          style={{ position: 'relative', transition: 'background .3s, box-shadow .3s', ...(path.startsWith('/bocal') ? { ...ON, boxShadow: 'inset 3px 0 0 #EF9F27' } : {}) }}>
          <span style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: BOCAL_SVG }} />
          <span aria-hidden="true" style={{ position: 'absolute', top: 9, right: 9, width: 7, height: 7, borderRadius: 4, background: '#EF9F27', boxShadow: '0 0 6px #EF9F27' }} />
        </a>
      )}
      <span aria-hidden="true" style={{ width: 28, height: 1, background: '#24486E', margin: '6px 0' }} />
      <button type="button" onClick={logout} disabled={busy} aria-label="Se déconnecter" title="Se déconnecter"
        style={{ width: 52, height: 52, borderRadius: 14, border: 'none', background: 'transparent', color: '#9DBDDC', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: busy ? 'wait' : 'pointer' }}
        onMouseEnter={(e) => { e.currentTarget.style.background = '#3A1F1C'; e.currentTarget.style.color = '#F5C4B3'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#9DBDDC'; }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h3" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" />
        </svg>
      </button>
    </nav>
  );
}
