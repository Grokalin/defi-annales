-- =====================================================================
-- 0025 · Holy graph : les projets verrouillés restent grisés pour tout le monde,
-- y compris le bocal (qui garde quand même l'accès aux pages et aux séances).
-- Un projet qui fait suite à un autre est verrouillé tant que le précédent n'est pas en Nova,
-- même si le précédent n'a encore aucun QCM (il faudra le remplir pour ouvrir la suite).
-- À lancer une fois dans Supabase › SQL Editor (après 0024). Sans danger si relancé.
-- =====================================================================

-- le verrou, sans exception pour le bocal
create or replace function public.cours_lock_raw(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_parent uuid; v_title text;
begin
  if p_user is null then return null; end if;
  select (i ->> 'parent_id')::uuid into v_parent
    from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and i ->> 'id' = p_item::text and nullif(i ->> 'parent_id', '') is not null
     and exists (select 1 from jsonb_array_elements(u.snapshot -> 'items') pi where pi ->> 'id' = i ->> 'parent_id')
   limit 1;
  if v_parent is null then return null; end if;
  if public.cours_mastery(p_user, v_parent) ->> 'state' = 'gold' then return null; end if;
  select title into v_title from public.ue_items where id = v_parent;
  return jsonb_build_object('parent_id', v_parent, 'parent_title', v_title);
end $$;
revoke execute on function public.cours_lock_raw(uuid, uuid) from public, anon, authenticated;

-- l'accès : le bocal passe toujours
create or replace function public.cours_lock(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if p_user is null or public.is_admin() then return null; end if;
  return public.cours_lock_raw(p_user, p_item);
end $$;
revoke execute on function public.cours_lock(uuid, uuid) from public, anon, authenticated;

-- l'affichage : grisé pour tout le monde
create or replace function public.my_locked_items()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(i ->> 'id'), '[]'::jsonb)
    from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and nullif(i ->> 'parent_id', '') is not null
     and public.cours_lock_raw(auth.uid(), (i ->> 'id')::uuid) is not null
$$;
grant execute on function public.my_locked_items() to authenticated;
