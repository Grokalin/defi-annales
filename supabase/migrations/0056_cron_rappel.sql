-- =====================================================================
-- 0056 · Tâche planifiée : toutes les minutes, Supabase prévient le site
--         quand une correction arrive à sa révélation (15 minutes avant).
-- Avant : Supabase › Database › Extensions › activer « pg_cron » (déjà fait pour le défi du jour)
--         et « pg_net ».
-- À lancer après 0055, et après avoir mis CRON_SECRET dans Vercel. Sans danger si relancé.
-- L'appel ne part que s'il y a vraiment une correction à rappeler.
-- =====================================================================

select cron.unschedule(jobid) from cron.job where jobname = 'rappel-corrections';

select cron.schedule(
  'rappel-corrections',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://defi-annales.vercel.app/api/cron/rappel',
    headers := jsonb_build_object('content-type', 'application/json',
                                  'x-cron-secret', (select secret from private.cron_secret where id = 1)),
    body := '{}'::jsonb
  )
  where exists (
    select 1 from public.corr_sessions
    where status = 'booked' and slot_at > now() and slot_at <= now() + interval '15 minutes'
      and corrector is not null and not ('reveal' = any(mailed))
  )
  $$
);
