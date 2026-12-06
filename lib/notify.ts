/** Prévient l'autre personne d'une correction par mail (sans attendre la réponse : un échec ne bloque rien). */
export function notifyCorr(id: string, event: 'accepted' | 'finished' | 'reviewed' | 'booked') {
  try {
    void fetch('/api/notify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, event }), keepalive: true }).catch(() => {});
  } catch { /* rien */ }
}
