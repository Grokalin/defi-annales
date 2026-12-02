import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

import { levelOf } from './cours';

export type IntraUser = { pseudo: string; name: string; initials: string; isAdmin: boolean; xp: number };

function nameFromEmail(email: string) {
  const local = (email.split('@')[0] ?? '').replace(/[0-9]+$/, '');
  const parts = local.split(/[._-]+/).filter(Boolean);
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  return parts.length ? parts.map(cap).join(' ') : local;
}

/** Étudiant connecté, sinon renvoi vers la connexion de l'intranet. */
export async function getIntraUser(): Promise<IntraUser> {
  // Aperçu local uniquement (npm run dev avec INTRA_DEMO=1), jamais en production
  if (process.env.NODE_ENV !== 'production' && process.env.INTRA_DEMO === '1') return { pseudo: 'mleroy', name: 'Mathieu Leroy', initials: 'ML', isAdmin: true, xp: 740 };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/connexion');
  const [{ data: profile }, xpRes] = await Promise.all([
    supabase.from('profiles').select('pseudo, is_admin').eq('id', user.id).single(),
    // colonne ajoutée par 0013_cours.sql : lue à part pour ne rien casser tant que la migration n'est pas lancée
    supabase.from('profiles').select('xp').eq('id', user.id).single(),
  ]);
  const name = nameFromEmail(user.email ?? '');
  const pseudo = (profile?.pseudo as string | undefined) ?? name.toLowerCase().replace(/\s+/g, '');
  const initials = name.split(' ').map((w) => w.charAt(0)).join('').slice(0, 2).toUpperCase() || pseudo.slice(0, 2).toUpperCase();
  return { pseudo, name, initials, isAdmin: !!profile?.is_admin, xp: xpRes.error ? 0 : ((xpRes.data as { xp?: number } | null)?.xp ?? 0) };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Remplace les repères de la maquette par les infos de l'étudiant. */
export function fillUser(html: string, u: IntraUser) {
  const lv = levelOf(u.xp);
  return html.replaceAll('%%PSEUDO%%', esc(u.pseudo)).replaceAll('%%NAME%%', esc(u.name)).replaceAll('%%INI%%', esc(u.initials))
    .replaceAll('%%LVL%%', String(lv.level)).replaceAll('%%NEXT%%', String(lv.level + 1)).replaceAll('%%PCT%%', String(lv.pct));
}
