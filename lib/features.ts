import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

import { FEATURES, type FeatureKey } from '@/lib/features-meta';

export { FEATURES };
export type FeatureState = Record<FeatureKey, boolean>;

/** État de chaque fonctionnalité. Tant que la table n'existe pas, tout reste actif. */
export async function getFeatures(): Promise<FeatureState> {
  const all = Object.fromEntries(FEATURES.map((f) => [f.key, true])) as FeatureState;
  if (process.env.NODE_ENV !== 'production' && process.env.INTRA_DEMO === '1') return all;
  const supabase = await createClient();
  const { data, error } = await supabase.from('features').select('key, enabled');
  if (error || !data) return all;
  for (const row of data as { key: string; enabled: boolean }[]) if (row.key in all) all[row.key as FeatureKey] = row.enabled;
  return all;
}

/** À appeler en tête de toute page d'une fonctionnalité : si le bocal l'a coupée, retour à l'accueil. */
export async function requireFeature(key: FeatureKey) {
  const f = await getFeatures();
  if (!f[key]) redirect('/');
}
