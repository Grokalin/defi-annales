-- =====================================================================
-- 1. Fil d'activité : tout le monde voit tout le monde (plus d'option pour se masquer)
-- 2. Le bocal choisit l'ordre des cartes de l'accueil
-- À lancer une fois dans Supabase › SQL Editor (après 0009). Sans danger si relancé.
-- =====================================================================

create or replace function public.push_activity(p_user uuid, p_kind text, p_value int default 0, p_course text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_pseudo text;
begin
  if not public.feature_enabled('activite') then return; end if;
  select pseudo::text into v_pseudo from public.profiles where id = p_user;
  if v_pseudo is null then return; end if;
  insert into public.activity_events (user_id, pseudo, kind, value, course_id)
  values (p_user, v_pseudo, p_kind, coalesce(p_value, 0), p_course)
  on conflict do nothing;
  if random() < 0.02 then delete from public.activity_events where created_at < now() - interval '7 days'; end if;
end $$;
revoke execute on function public.push_activity(uuid, text, int, text) from public, anon, authenticated;

drop function if exists public.set_show_in_feed(boolean);
alter table public.profiles drop column if exists show_in_feed;

-- Ordre des cartes de l'accueil
alter table public.features add column if not exists position int;
update public.features set position = case key
  when 'activite' then 0 when 'agenda' then 1 when 'evaluations' then 2 when 'logtime' then 3
  when 'projets' then 4 when 'defi' then 5 when 'expertises' then 6 else 99 end
where position is null;

create or replace function public.bocal_set_feature_order(p_keys text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  update public.features f set position = array_position(p_keys, f.key) - 1 where f.key = any(p_keys);
end $$;
revoke execute on function public.bocal_set_feature_order(text[]) from public, anon;
grant execute on function public.bocal_set_feature_order(text[]) to authenticated;
