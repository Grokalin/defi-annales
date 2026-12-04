-- =====================================================================
-- 0032 · Social : les étudiants connectés sur le holy graph, et la page profil d'un étudiant.
-- À lancer une fois dans Supabase › SQL Editor (après 0031). Sans danger si relancé.
-- =====================================================================

-- Étudiants connectés à l'intra (vus il y a moins de 3 minutes), sur l'anneau où ils se trouvent.
-- On ne voit que son anneau et ceux qu'on a déjà traversés : la brume cache les autres (le bocal voit tout).
create or replace function public.online_peers()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_front int;
begin
  if v_uid is null then return '[]'::jsonb; end if;
  v_front := case when public.is_admin() then 99 else public.ring_front(v_uid) end;
  return coalesce((
    with live as (
      select distinct s.user_id from public.logtime_sessions s where s.last_seen_at > now() - interval '3 minutes'),
    fronts as (
      select p.pseudo::text pseudo, public.ring_front(p.id) f
        from public.profiles p join live l on l.user_id = p.id
       where p.id <> v_uid and p.show_in_leaderboard and not p.is_admin and p.pseudo is not null)
    select jsonb_agg(jsonb_build_object('pseudo', pseudo, 'ring', f) order by f, pseudo)
      from (select *, row_number() over (partition by f order by pseudo) rn from fronts where f <= v_front) t
     where rn <= 30), '[]'::jsonb);
end $$;
revoke execute on function public.online_peers() from public, anon;
grant execute on function public.online_peers() to authenticated;

-- La page profil d'un étudiant : identité, niveau, temps de connexion, anneau, projets.
-- Un étudiant qui s'est retiré du classement ne montre que son pseudo (sauf à lui-même et au bocal).
create or replace function public.public_profile(p_pseudo text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  p record;
  v_week timestamptz := (date_trunc('week', now() at time zone 'Europe/Paris')) at time zone 'Europe/Paris';
  v_front int;
begin
  if v_uid is null then return null; end if;
  select pr.id, pr.pseudo::text pseudo, coalesce(pr.xp, 0) xp, pr.is_admin, pr.show_in_leaderboard, u.email::text email, u.created_at
    into p
    from public.profiles pr join auth.users u on u.id = pr.id
   where lower(pr.pseudo::text) = lower(btrim(p_pseudo))
   limit 1;
  if not found then return null; end if;

  if not p.show_in_leaderboard and p.id <> v_uid and not public.is_admin() then
    return jsonb_build_object('pseudo', p.pseudo, 'private', true);
  end if;

  v_front := public.ring_front(p.id);
  return jsonb_build_object(
    'pseudo', p.pseudo,
    'name', initcap(btrim(regexp_replace(regexp_replace(split_part(p.email, '@', 1), '[0-9]+$', ''), '[._-]+', ' ', 'g'))),
    'me', p.id = v_uid,
    'staff', p.is_admin,
    'xp', p.xp,
    'since', p.created_at,
    'last_seen', (select max(s.last_seen_at) from public.logtime_sessions s where s.user_id = p.id),
    'week_seconds', coalesce((select sum(greatest(0, extract(epoch from s.last_seen_at - greatest(s.started_at, v_week))))::int
                                from public.logtime_sessions s where s.user_id = p.id and s.last_seen_at > v_week), 0),
    'ring', v_front,
    'ring_name', (select r.name from public.hg_rings r where r.ring = v_front),
    'clears', coalesce((select jsonb_agg(jsonb_build_object('ring', c.ring, 'name', r.name) order by c.ring)
                          from public.ring_clears c left join public.hg_rings r on r.ring = c.ring where c.user_id = p.id), '[]'::jsonb),
    'projects', coalesce((
      select jsonb_agg(x order by (x -> 'mastery' ->> 'pct')::int desc, x ->> 'title')
        from (select jsonb_build_object('id', i.id, 'title', i.title, 'color', sb.color, 'subject', sb.name, 'ue_code', u.code,
                                        'mastery', public.cours_mastery(p.id, i.id)) x
                from public.project_enrollments e
                join public.ue_items i on i.id = e.item_id
                join public.ue_subjects sb on sb.id = i.subject_id
                join public.ues u on u.id = i.ue_id
               where e.user_id = p.id and public.cours_visible(i.id)) t), '[]'::jsonb));
end $$;
revoke execute on function public.public_profile(text) from public, anon;
grant execute on function public.public_profile(text) to authenticated;
