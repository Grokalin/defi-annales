-- =====================================================================
-- 0024 · Projets verrouillés : un projet qui « fait suite à » un autre reste fermé
-- tant que le projet précédent n'est pas validé (astre en Nova) par l'étudiant.
-- Le bocal (admin) n'est jamais bloqué. On suit l'UE publiée (ce que voient les étudiants).
--
-- Les fonctions d'entrée (page, séance, inscription, image occlusion) sont enveloppées :
-- l'ancienne version est renommée en *_unlocked et la nouvelle vérifie le verrou avant de l'appeler.
-- À lancer une fois dans Supabase › SQL Editor (après 0023). Sans danger si relancé.
-- Attention : si tu relances plus tard une migration plus ancienne qui recrée une de ces fonctions,
-- relance 0024 ensuite.
-- =====================================================================

-- projet précédent non validé (ou null si le projet est ouvert)
create or replace function public.cours_lock(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_parent uuid; v_title text;
begin
  if p_user is null or public.is_admin() then return null; end if;
  select (i ->> 'parent_id')::uuid into v_parent
    from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and i ->> 'id' = p_item::text and nullif(i ->> 'parent_id', '') is not null
     and exists (select 1 from jsonb_array_elements(u.snapshot -> 'items') pi where pi ->> 'id' = i ->> 'parent_id')
   limit 1;
  if v_parent is null then return null; end if;
  -- un projet précédent encore vide (aucun QCM ni annale en ligne) ne bloque pas la suite
  if not exists (select 1 from public.cours_playable(v_parent)) then return null; end if;
  if public.cours_mastery(p_user, v_parent) ->> 'state' = 'gold' then return null; end if;
  select title into v_title from public.ue_items where id = v_parent;
  return jsonb_build_object('parent_id', v_parent, 'parent_title', v_title);
end $$;
revoke execute on function public.cours_lock(uuid, uuid) from public, anon, authenticated;

-- projets verrouillés pour l'étudiant connecté (pour griser les astres du holy graph)
create or replace function public.my_locked_items()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(i ->> 'id'), '[]'::jsonb)
    from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and nullif(i ->> 'parent_id', '') is not null
     and public.cours_lock(auth.uid(), (i ->> 'id')::uuid) is not null
$$;
grant execute on function public.my_locked_items() to authenticated;

-- renommer les versions actuelles (une seule fois)
do $$
declare r record;
begin
  for r in select * from (values
      ('cours_page', 'p_item uuid', 'uuid'),
      ('cours_start', 'p_item uuid, p_mode text, p_annale uuid, p_theme text', 'uuid, text, uuid, text'),
      ('project_enroll', 'p_item uuid', 'uuid'),
      ('io_start', 'p_item uuid, p_mode text', 'uuid, text'),
      ('io_answer', 'p_mask uuid, p_ok boolean, p_partiel boolean', 'uuid, boolean, boolean')) as t(fn, args, types)
  loop
    if not exists (select 1 from pg_proc where proname = r.fn || '_unlocked' and pronamespace = 'public'::regnamespace) then
      execute format('alter function public.%I(%s) rename to %I', r.fn, r.types, r.fn || '_unlocked');
    end if;
    execute format('revoke execute on function public.%I(%s) from public, anon, authenticated', r.fn || '_unlocked', r.types);
  end loop;
end $$;

create or replace function public.cours_page(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item);
begin
  if v_lock is not null then
    return jsonb_build_object('locked', v_lock,
      'item', (select jsonb_build_object('id', it.id, 'title', it.title) from public.ue_items it where it.id = p_item));
  end if;
  return public.cours_page_unlocked(p_item);
end $$;

create or replace function public.cours_start(p_item uuid, p_mode text, p_annale uuid default null, p_theme text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item);
begin
  if v_lock is not null then raise exception 'Projet verrouillé : valide d''abord « % »', v_lock ->> 'parent_title'; end if;
  return public.cours_start_unlocked(p_item, p_mode, p_annale, p_theme);
end $$;

create or replace function public.project_enroll(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item);
begin
  if v_lock is not null then raise exception 'Projet verrouillé : valide d''abord « % »', v_lock ->> 'parent_title'; end if;
  return public.project_enroll_unlocked(p_item);
end $$;

create or replace function public.io_start(p_item uuid, p_mode text default 'jour')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item);
begin
  if v_lock is not null then raise exception 'Projet verrouillé : valide d''abord « % »', v_lock ->> 'parent_title'; end if;
  return public.io_start_unlocked(p_item, p_mode);
end $$;

create or replace function public.io_answer(p_mask uuid, p_ok boolean, p_partiel boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_item uuid; v_lock jsonb;
begin
  select i.item_id into v_item from public.io_masks m join public.io_images i on i.id = m.image_id where m.id = p_mask;
  v_lock := public.cours_lock(auth.uid(), v_item);
  if v_lock is not null then raise exception 'Projet verrouillé : valide d''abord « % »', v_lock ->> 'parent_title'; end if;
  return public.io_answer_unlocked(p_mask, p_ok, p_partiel);
end $$;

grant execute on function public.cours_page(uuid), public.cours_start(uuid, text, uuid, text), public.project_enroll(uuid),
  public.io_start(uuid, text), public.io_answer(uuid, boolean, boolean) to authenticated;
