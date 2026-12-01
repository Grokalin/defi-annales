'use client';
import { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

type Item = { href: string; label: string; svg: string };

const ON = { background: '#17375A', color: '#FFFFFF', boxShadow: 'inset 3px 0 0 #85B7EB' };

export default function Rail({ items }: { items: Item[] }) {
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
        const on = it.href !== '#' && it.href === path;
        return (
          <a key={it.label} href={it.href} aria-label={it.label} title={it.label} aria-current={on ? 'page' : undefined}
            data-soon={it.href === '#' ? '1' : undefined} style={{ transition: 'background .3s, box-shadow .3s', ...(on ? ON : {}) }}>
            <span style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: it.svg }} />
          </a>
        );
      })}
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
