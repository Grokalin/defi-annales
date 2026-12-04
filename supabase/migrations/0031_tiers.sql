-- =====================================================================
-- 0031 · Taille des astres selon la difficulté du projet : Tier 1 (×1), Tier 2 (×1,5), Tier 3 (×2).
-- À lancer une fois dans Supabase › SQL Editor (après 0030). Sans danger si relancé.
-- =====================================================================

alter table public.ue_items add column if not exists tier smallint not null default 1;
alter table public.ue_items drop constraint if exists ue_items_tier_check;
alter table public.ue_items add constraint ue_items_tier_check check (tier between 1 and 3);

create or replace function public.ue_build_snapshot(p_ue uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'layout', (select coalesce(u.layout, '{}'::jsonb) from public.ues u where u.id = p_ue),
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'color', s.color) order by s.position)
                          from public.ue_subjects s where s.ue_id = p_ue), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                          'id', i.id, 'subject_id', i.subject_id, 'type', i.type, 'title', i.title, 'star_name', nullif(btrim(i.star_name), ''),
                          'beacon', i.beacon, 'requires', to_jsonb(i.requires), 'extra_ues', to_jsonb(i.extra_ues), 'tier', i.tier,
                          'teacher', i.teacher, 'description', i.description, 'parent_id', i.parent_id, 'course_id', i.course_id,
                          'resources', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'title', r.title, 'url', r.url, 'storage_path', r.storage_path) order by r.position)
                                                 from public.ue_resources r where r.item_id = i.id), '[]'::jsonb))
                        order by i.position)
                       from public.ue_items i where i.ue_id = p_ue and i.visible), '[]'::jsonb))
$$;
revoke execute on function public.ue_build_snapshot(uuid) from public, anon, authenticated;
