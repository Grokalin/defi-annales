import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

import { FEATURES, type FeatureKey } from '@/lib/features-meta';

export { FEATURES };
export type FeatureState = Record<FeatureKey, boolean>;

/** État de chaque fonctionnalité et ordre des cartes de l'accueil. Tant que la table n'existe pas, tout reste actif. */
export async function getHomeLayout(): Promise<{ enabled: FeatureState; order: FeatureKey[] }> {
  const enabled = Object.fromEntries(FEATURES.map((f) => [f.key, true])) as FeatureState;
  const order = FEATURES.map((f) => f.key) as FeatureKey[];
  if (process.env.NODE_ENV !== 'production' && process.env.INTRA_DEMO === '1') return { enabled, order };
  const supabase = await createClient();
  let res = await supabase.from('features').select('key, enabled, position');
  if (res.error) res = await supabase.from('features').select('key, enabled') as typeof res; // avant la migration 0010
  if (res.error || !res.data) return { enabled, order };
  const pos: Record<string, number> = {};
  for (const row of res.data as { key: string; enabled: boolean; position?: number | null }[]) {
    if (row.key in enabled) { enabled[row.key as FeatureKey] = row.enabled; pos[row.key] = row.position ?? 99; }
  }
  order.sort((a, b) => (pos[a] ?? 99) - (pos[b] ?? 99) || FEATURES.findIndex((f) => f.key === a) - FEATURES.findIndex((f) => f.key === b));
  return { enabled, order };
}

/** État de chaque fonctionnalité. */
export async function getFeatures(): Promise<FeatureState> {
  return (await getHomeLayout()).enabled;
}

/** À appeler en tête de toute page d'une fonctionnalité : si le bocal l'a coupée, retour à l'accueil. */
export async function requireFeature(key: FeatureKey) {
  const f = await getFeatures();
  if (!f[key]) redirect('/');
}
