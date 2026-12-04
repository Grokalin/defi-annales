-- =====================================================================
-- 0033 · Présence : sur quel projet travaille chaque étudiant connecté.
-- Sur le holy graph, un étudiant qui est sur la page d'un projet (ou dans ses QCM, annales, images) orbite autour
-- de cet astre ; un étudiant connecté ailleurs déambule dans son anneau.
-- À lancer une fois dans Supabase › SQL Editor (après 0032). Sans danger si relancé.
-- =====================================================================

create table if not exists public.presence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  item_id uuid,
  at timestamptz not null default now()
);
alter table public.presence enable row level security;   -- lue et écrite seulement par les fonctions ci-dessous

-- Le navigateur signale où se trouve l'étudiant (un projet, ou nulle part) : à chaque changement de page et chaque minute.
create or replace function public.presence_ping(p_item uuid default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  insert into public.presence(user_id, item_id, at) values (auth.uid(), p_item, now())
  on conflict (user_id) do update set item_id = excluded.item_id, at = excluded.at;
end $$;
revoke execute on function public.presence_ping(uuid) from public, anon;
grant execute on function public.presence_ping(uuid) to authenticated;

-- Étudiants connectés (vus il y a moins de 3 minutes), leur anneau, et le projet sur lequel ils sont (s'il y en a un).
create or replace function public.online_peers()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_front int;
begin
  if v_uid is null then return '[]'::jsonb; end if;
  v_front := case when public.is_admin() then 99 else public.ring_front(v_uid) end;
  return coalesce((
    with live as (
      select s.user_id from public.logtime_sessions s where s.last_seen_at > now() - interval '3 minutes'
      union
      select pr.user_id from public.presence pr where pr.at > now() - interval '3 minutes'),
    fronts as (
      select p.pseudo::text pseudo, public.ring_front(p.id) f,
             (select pr.item_id from public.presence pr where pr.user_id = p.id and pr.at > now() - interval '3 minutes') item
        from public.profiles p join (select distinct user_id from live) l on l.user_id = p.id
       where p.id <> v_uid and p.show_in_leaderboard and not p.is_admin and p.pseudo is not null)
    select jsonb_agg(jsonb_build_object('pseudo', pseudo, 'ring', f, 'item', item) order by f, pseudo)
      from (select *, row_number() over (partition by f order by pseudo) rn from fronts where f <= v_front) t
     where rn <= 40), '[]'::jsonb);
end $$;
revoke execute on function public.online_peers() from public, anon;
grant execute on function public.online_peers() to authenticated;
