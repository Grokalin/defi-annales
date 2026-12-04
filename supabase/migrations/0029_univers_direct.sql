-- =====================================================================
-- 0029 · On construit directement dans l'univers.
-- · L'anneau d'un projet se déduit de sa place dans l'univers publié (au-delà du cercle de l'externat = externat).
--   Un projet qui n'est pas posé (resté dans le tiroir du constructeur) n'est pas dans l'univers des étudiants.
-- · Un seul lien : un projet s'ouvre quand les projets reliés avant lui sont en Nova ; un projet sans lien
--   s'ouvre dès que son anneau est découvert. Le projet de départ n'ouvre plus rien d'office.
-- · L'UE devient une étiquette ; les projets sans UE sont rangés dans une UE cachée.
-- · « Publier » publie tout d'un coup : les projets de toutes les UE et la disposition de l'univers.
-- À lancer une fois dans Supabase › SQL Editor (après 0028). Sans danger si relancé.
-- =====================================================================

alter table public.ues add column if not exists hidden boolean not null default false;

-- ---------- l'anneau de chaque projet publié, d'après sa position ----------
create or replace function public.hg_item_rings()
returns table (item uuid, ring int) language sql stable security definer set search_path = public as $$
  with lay as (select coalesce(published, '{}'::jsonb) p from public.hg_universe where id = 1),
       its as (select distinct (i ->> 'id')::uuid id
                 from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
                where u.status = 'published')
  select its.id,
         case
           when its.id::text = (select p ->> 'center' from lay) then (select min(r.ring)::int from public.hg_rings r)
           when (select p -> 'pos' -> (its.id::text) from lay) is null then null
           else coalesce(
             (select min(r.ring)::int from public.hg_rings r
               where r.radius >= sqrt(power(((select p -> 'pos' -> (its.id::text) from lay) ->> 'x')::float, 2)
                                    + power(((select p -> 'pos' -> (its.id::text) from lay) ->> 'y')::float, 2))),
             (select max(r.ring)::int from public.hg_rings r))
         end
    from its
$$;
revoke execute on function public.hg_item_rings() from public, anon, authenticated;

create or replace function public.ring_items(p_ring int)
returns setof uuid language sql stable security definer set search_path = public as $$
  select item from public.hg_item_rings() where ring = p_ring
$$;

create or replace function public.ring_content()
returns setof int language sql stable security definer set search_path = public as $$
  select distinct ring from public.hg_item_rings() where ring is not null order by 1
$$;

create or replace function public.ring_of_item(p_item uuid)
returns int language sql stable security definer set search_path = public as $$
  select ring from public.hg_item_rings() where item = p_item
$$;

-- le projet de départ n'ouvre plus rien d'office (sauf si le bocal le redemande explicitement : gate = true)
create or replace function public.cours_lock_parent(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_item jsonb; v_need uuid; v_title text; v_u jsonb; v_center uuid;
begin
  if p_user is null then return null; end if;
  select i into v_item from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and i ->> 'id' = p_item::text limit 1;
  if v_item is null then return null; end if;
  for v_need in
    select x::uuid from (
      select nullif(v_item ->> 'parent_id', '') x
      union all
      select jsonb_array_elements_text(coalesce(v_item -> 'requires', '[]'::jsonb))) t
     where x is not null
  loop
    if not exists (select 1 from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) pi
                    where u.status = 'published' and pi ->> 'id' = v_need::text) then continue; end if;
    if public.cours_mastery(p_user, v_need) ->> 'state' = 'gold' then continue; end if;
    select title into v_title from public.ue_items where id = v_need;
    return jsonb_build_object('parent_id', v_need, 'parent_title', v_title);
  end loop;
  select published into v_u from public.hg_universe where id = 1;
  v_center := nullif(v_u ->> 'center', '')::uuid;
  if v_center is not null and coalesce((v_u ->> 'gate')::boolean, false) and v_center <> p_item
     and nullif(v_item ->> 'parent_id', '') is null and jsonb_array_length(coalesce(v_item -> 'requires', '[]'::jsonb)) = 0
     and public.ring_of_item(p_item) = 1
     and coalesce(public.cours_mastery(p_user, v_center) ->> 'state', 'none') <> 'gold' then
    select title into v_title from public.ue_items where id = v_center;
    return jsonb_build_object('parent_id', v_center, 'parent_title', v_title, 'center', true);
  end if;
  return null;
end $$;

-- les projets grisés de l'étudiant : la brume (anneau pas encore atteint), puis les liens
create or replace function public.my_locked_items()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_front int; v jsonb;
begin
  if v_uid is null then return '[]'::jsonb; end if;
  v_front := public.ring_front(v_uid);
  select coalesce(jsonb_agg(r.item), '[]'::jsonb) into v
    from public.hg_item_rings() r
   where r.ring is not null
     and (r.ring > v_front or public.cours_lock_parent(v_uid, r.item) is not null);
  return v;
end $$;
grant execute on function public.my_locked_items() to authenticated;

-- ---------- tout publier d'un coup ----------
create or replace function public.bocal_publish_all()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  for r in select u.id from public.ues u where exists (select 1 from public.ue_items i where i.ue_id = u.id) loop
    update public.ues set snapshot = public.ue_build_snapshot(r.id), status = 'published', published_at = now(), pending = 0, updated_at = now()
     where id = r.id;
    n := n + 1;
  end loop;
  update public.hg_universe set published = draft, pending = 0, published_at = now() where id = 1;
  return jsonb_build_object('ues', n);
end $$;
revoke execute on function public.bocal_publish_all() from public, anon;
grant execute on function public.bocal_publish_all() to authenticated;

-- les UE (étiquettes) pour les étudiants, avec l'UE cachée signalée
create or replace function public.published_ues()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'title', title, 'subtitle', subtitle, 'ring', ring, 'hidden', hidden,
                                               'semester', semester, 'exam_date', exam_date, 'snapshot', snapshot)
                            order by ring, semester, position, code), '[]'::jsonb)
  from public.ues where status = 'published' and auth.uid() is not null
$$;
grant execute on function public.published_ues() to authenticated;

revoke execute on function public.ring_items(int), public.ring_content(), public.ring_of_item(uuid), public.cours_lock_parent(uuid, uuid)
  from public, anon, authenticated;
