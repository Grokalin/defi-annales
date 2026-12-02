-- =====================================================================
-- Logtime : temps passé sur l'intra, mesuré par un signal envoyé chaque minute
-- tant que l'onglet est visible et l'étudiant actif.
-- À lancer une fois dans Supabase › SQL Editor (après 0006). Sans danger si relancé.
-- =====================================================================
create table if not exists public.logtime_sessions (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  started_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists logtime_user_seen on public.logtime_sessions (user_id, last_seen_at desc);

alter table public.logtime_sessions enable row level security;
drop policy if exists own_logtime on public.logtime_sessions;
create policy own_logtime on public.logtime_sessions for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
-- Pas d'écriture directe : seulement via log_heartbeat (heure du serveur)

-- Signal d'activité : prolonge la session en cours, ou en ouvre une nouvelle après 3 min de silence
create or replace function public.log_heartbeat()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_last public.logtime_sessions%rowtype;
begin
  if auth.uid() is null or not public.feature_enabled('logtime') then return; end if;
  select * into v_last from public.logtime_sessions
   where user_id = auth.uid() order by last_seen_at desc limit 1;
  if found and v_last.last_seen_at > now() - interval '45 seconds' then
    return;                                   -- au plus un signal compté toutes les 45 s (plusieurs onglets = pas de double compte)
  elsif found and v_last.last_seen_at > now() - interval '3 minutes' then
    update public.logtime_sessions set last_seen_at = now() where id = v_last.id;
  else
    insert into public.logtime_sessions (user_id) values (auth.uid());
  end if;
end $$;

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

-- Temps de chaque étudiant cette semaine (lundi → aujourd'hui), pour le bocal
create or replace function public.bocal_logtime_week()
returns table (user_id uuid, seconds int)
language sql stable security definer set search_path = public as $$
  with w as (select (date_trunc('week', now() at time zone 'Europe/Paris'))::timestamp at time zone 'Europe/Paris' as start)
  select s.user_id,
         sum(greatest(0, extract(epoch from s.last_seen_at - greatest(s.started_at, w.start))))::int
  from public.logtime_sessions s, w
  where public.is_admin() and s.last_seen_at > w.start
  group by s.user_id
$$;

revoke execute on function public.log_heartbeat(), public.logtime_days(uuid, date, date), public.bocal_logtime_week() from public, anon;
grant execute on function public.log_heartbeat(), public.logtime_days(uuid, date, date), public.bocal_logtime_week() to authenticated;
