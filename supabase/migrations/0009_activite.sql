-- =====================================================================
-- Activité de la promo : fil en direct sur l'accueil (preuve sociale)
-- Les activités sont écrites par la base elle-même, jamais par le navigateur.
-- À lancer une fois dans Supabase › SQL Editor (après 0007 et 0008). Sans danger si relancé.
-- =====================================================================

-- Chaque étudiant peut se retirer du fil (sa présence compte alors dans les totaux, sans son pseudo)
alter table public.profiles add column if not exists show_in_feed boolean not null default true;

create table if not exists public.activity_events (
  id         bigint generated always as identity primary key,
  user_id    uuid references public.profiles(id) on delete cascade,
  pseudo     text not null,
  kind       text not null,   -- join, online, hours, streak ; plus tard : revise, correction, statut, niveau, defi
  value      int  not null default 0,
  course_id  text,
  day        date not null default (now() at time zone 'Europe/Paris')::date,
  created_at timestamptz not null default now()
);
create index if not exists activity_recent on public.activity_events (created_at desc);
-- une même activité au plus une fois par jour et par étudiant (pas d'inondation)
create unique index if not exists activity_once on public.activity_events (user_id, kind, value, coalesce(course_id, ''), day);

alter table public.activity_events enable row level security;
drop policy if exists read_activity on public.activity_events;
create policy read_activity on public.activity_events for select to authenticated using (true);

-- Diffusion en temps réel des nouvelles activités
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'activity_events') then
    alter publication supabase_realtime add table public.activity_events;
  end if;
end $$;

-- Interrupteur du bocal
insert into public.features (key) values ('activite') on conflict (key) do nothing;

-- Écrit une activité (usage interne : appelée par les autres fonctions, jamais par le navigateur)
create or replace function public.push_activity(p_user uuid, p_kind text, p_value int default 0, p_course text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_pseudo text; v_show boolean;
begin
  if not public.feature_enabled('activite') then return; end if;
  select pseudo::text, show_in_feed into v_pseudo, v_show from public.profiles where id = p_user;
  if v_pseudo is null or not v_show then return; end if;
  insert into public.activity_events (user_id, pseudo, kind, value, course_id)
  values (p_user, v_pseudo, p_kind, coalesce(p_value, 0), p_course)
  on conflict do nothing;
  -- ménage : on ne garde qu'une semaine d'activité
  if random() < 0.02 then delete from public.activity_events where created_at < now() - interval '7 days'; end if;
end $$;
revoke execute on function public.push_activity(uuid, text, int, text) from public, anon, authenticated;

-- Nouvel inscrit
create or replace function public.activity_on_join()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.push_activity(new.id, 'join');
  return new;
end $$;
drop trigger if exists activity_join on public.profiles;
create trigger activity_join after insert on public.profiles for each row execute function public.activity_on_join();

-- Signal du logtime, enrichi : mise au travail du jour, série de jours, caps d'heures
create or replace function public.log_heartbeat()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_last   public.logtime_sessions%rowtype;
  v_today  date := (now() at time zone 'Europe/Paris')::date;
  v_start  timestamptz := (v_today::timestamp at time zone 'Europe/Paris');
  v_new    boolean := false;
  v_streak int := 1;
  v_sec    int;
  v_h      int;
begin
  if auth.uid() is null or not public.feature_enabled('logtime') then return; end if;
  select * into v_last from public.logtime_sessions
   where user_id = auth.uid() order by last_seen_at desc limit 1;
  if found and v_last.last_seen_at > now() - interval '45 seconds' then
    return;
  elsif found and v_last.last_seen_at > now() - interval '3 minutes' then
    update public.logtime_sessions set last_seen_at = now() where id = v_last.id;
  else
    insert into public.logtime_sessions (user_id) values (auth.uid());
    v_new := true;
  end if;

  if v_new and not exists (select 1 from public.logtime_sessions
                           where user_id = auth.uid() and last_seen_at >= v_start and started_at < now() - interval '1 second') then
    -- première session du jour : « se met au travail », et série de jours si elle dure
    perform public.push_activity(auth.uid(), 'online');
    while exists (select 1 from public.logtime_sessions
                  where user_id = auth.uid()
                    and last_seen_at >= ((v_today - v_streak)::timestamp at time zone 'Europe/Paris')
                    and started_at   <  ((v_today - v_streak + 1)::timestamp at time zone 'Europe/Paris')) and v_streak < 365 loop
      v_streak := v_streak + 1;
    end loop;
    if v_streak >= 3 then perform public.push_activity(auth.uid(), 'streak', v_streak); end if;
  elsif not v_new then
    -- caps de temps dans la journée : 1 h, 2 h, 3 h, 5 h
    select coalesce(sum(extract(epoch from last_seen_at - greatest(started_at, v_start))), 0)::int into v_sec
      from public.logtime_sessions where user_id = auth.uid() and last_seen_at > v_start;
    v_h := v_sec / 3600;
    if v_h in (1, 2, 3, 5) then perform public.push_activity(auth.uid(), 'hours', v_h); end if;
  end if;
end $$;

-- En direct : étudiants en ligne et temps cumulé par la promo aujourd'hui
create or replace function public.promo_live()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'online', (select count(distinct user_id) from public.logtime_sessions where last_seen_at > now() - interval '3 minutes'),
    'today_seconds', (select coalesce(sum(extract(epoch from last_seen_at
                        - greatest(started_at, ((now() at time zone 'Europe/Paris')::date::timestamp at time zone 'Europe/Paris')))), 0)::int
                      from public.logtime_sessions
                      where last_seen_at > ((now() at time zone 'Europe/Paris')::date::timestamp at time zone 'Europe/Paris'))
  ) where auth.uid() is not null
$$;

-- Apparaître ou non dans le fil
create or replace function public.set_show_in_feed(p_show boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  update public.profiles set show_in_feed = p_show where id = auth.uid();
  if not p_show then delete from public.activity_events where user_id = auth.uid(); end if;
end $$;

revoke execute on function public.promo_live(), public.set_show_in_feed(boolean) from public, anon;
grant execute on function public.promo_live(), public.set_show_in_feed(boolean) to authenticated;
