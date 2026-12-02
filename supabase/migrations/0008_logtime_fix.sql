-- =====================================================================
-- Correctif logtime : un jour sans connexion comptait 24 h au lieu de 0
-- À lancer une fois dans Supabase › SQL Editor. Sans danger si relancé.
-- =====================================================================
-- Secondes passées par jour (heure de Paris), sessions à cheval sur minuit réparties entre les deux jours
create or replace function public.logtime_days(p_user uuid, p_from date, p_to date)
returns table (day date, seconds int)
language sql stable security definer set search_path = public as $$
  select d::date as day,
         -- jour sans session : 0 (attention, least/greatest ignorent les valeurs nulles)
         coalesce(sum(case when s.id is null then 0 else greatest(0, extract(epoch from
           least(s.last_seen_at, ((d + interval '1 day')::timestamp at time zone 'Europe/Paris'))
           - greatest(s.started_at, (d::timestamp at time zone 'Europe/Paris')))) end), 0)::int as seconds
  from generate_series(p_from, p_to, interval '1 day') d
  left join public.logtime_sessions s
    on s.user_id = p_user
   and s.last_seen_at > (d::timestamp at time zone 'Europe/Paris')
   and s.started_at < ((d + interval '1 day')::timestamp at time zone 'Europe/Paris')
  where p_user = auth.uid() or public.is_admin()
  group by d
  order by d
$$;
