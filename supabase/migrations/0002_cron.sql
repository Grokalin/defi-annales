-- =====================================================================
-- Tirage automatique du défi du jour, chaque nuit
-- Avant : Supabase › Database › Extensions › activer « pg_cron »
-- =====================================================================
-- Tourne à 22:05 UTC, soit 23:05 (hiver) ou 00:05 (été) à Paris :
-- dans les deux cas on tire le défi de la date de Paris « dans une heure ».
-- (Le site tire aussi le défi à la première ouverture si la tâche n'a pas tourné.)
select cron.schedule(
  'defi-du-jour',
  '5 22 * * *',
  $$ select public.generate_daily_challenge(((now() at time zone 'Europe/Paris') + interval '1 hour')::date) $$
);
