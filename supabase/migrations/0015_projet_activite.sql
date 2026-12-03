-- =====================================================================
-- Activité de la promo sur un projet : qui y travaille en ce moment, qui l'a fait briller,
-- les dernières inscriptions et sessions. C'est tout ce que voit un étudiant pas encore inscrit.
-- À lancer une fois dans Supabase › SQL Editor (après 0014). Sans danger si relancé.
-- =====================================================================

create or replace function public.project_activity(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Projet indisponible'; end if;
  with stars as (
    select p.pseudo::text pseudo, e.user_id, (public.cours_mastery(e.user_id, p_item) ->> 'state') st
    from public.project_enrollments e join public.profiles p on p.id = e.user_id
    where e.item_id = p_item
  ),
  ev as (
    (select p.pseudo::text pseudo, 'inscrit' kind, e.enrolled_at at, 0 n, 0 ok
     from public.project_enrollments e join public.profiles p on p.id = e.user_id
     where e.item_id = p_item order by e.enrolled_at desc limit 20)
    union all
    (select p.pseudo::text, 'session', s.last_at, s.answered, s.correct
     from public.cours_sessions s join public.profiles p on p.id = s.user_id
     where s.item_id = p_item and s.answered > 0 order by s.last_at desc limit 20)
  )
  select jsonb_build_object(
    'enrolled', (select count(*) from stars),
    'live', coalesce((select jsonb_agg(distinct p.pseudo::text) from public.cours_sessions s join public.profiles p on p.id = s.user_id
                      where s.item_id = p_item and s.last_at > now() - interval '10 minutes'), '[]'::jsonb),
    'states', jsonb_build_object(
       'app', (select count(*) from stars where st in ('app', 'none')),
       'bri', (select count(*) from stars where st = 'bri'),
       'gold', (select count(*) from stars where st = 'gold')),
    'novas', coalesce((select jsonb_agg(pseudo order by pseudo) from stars where st = 'gold'), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('pseudo', pseudo, 'kind', kind, 'at', at, 'n', n, 'ok', ok) order by at desc)
                        from (select * from ev order by at desc limit 15) t), '[]'::jsonb))
  into v;
  return v;
end $$;
revoke execute on function public.project_activity(uuid) from public, anon;
grant execute on function public.project_activity(uuid) to authenticated;
