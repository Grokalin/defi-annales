-- =====================================================================
-- 0034 · Holy graph : le niveau des étudiants connectés (affiché au survol de leur hexagone).
-- À lancer une fois dans Supabase › SQL Editor (après 0033). Sans danger si relancé.
-- =====================================================================

-- Étudiants connectés : leur anneau, le projet sur lequel ils sont (s'il y en a un) et leur XP (pour afficher le niveau).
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
      select p.pseudo::text pseudo, coalesce(p.xp, 0) xp, public.ring_front(p.id) f,
             (select pr.item_id from public.presence pr where pr.user_id = p.id and pr.at > now() - interval '3 minutes') item
        from public.profiles p join (select distinct user_id from live) l on l.user_id = p.id
       where p.id <> v_uid and p.show_in_leaderboard and not p.is_admin and p.pseudo is not null)
    select jsonb_agg(jsonb_build_object('pseudo', pseudo, 'ring', f, 'item', item, 'xp', xp) order by f, pseudo)
      from (select *, row_number() over (partition by f order by pseudo) rn from fronts where f <= v_front) t
     where rn <= 40), '[]'::jsonb);
end $$;
revoke execute on function public.online_peers() from public, anon;
grant execute on function public.online_peers() to authenticated;
