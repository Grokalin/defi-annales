-- =====================================================================
-- 0023 · Nom dans l'astre : un nom court affiché dans l'astre du holy graph,
-- différent du vrai titre du projet (qui reste sur la page du cours et dans l'infobulle).
-- À lancer une fois dans Supabase › SQL Editor. Sans danger si relancé.
-- Le changement apparaît chez les étudiants à la prochaine publication de l'UE.
-- =====================================================================

alter table public.ue_items add column if not exists star_name text;
alter table public.ue_items drop constraint if exists ue_items_star_name_len;
alter table public.ue_items add constraint ue_items_star_name_len check (star_name is null or char_length(star_name) <= 60);

create or replace function public.ue_build_snapshot(p_ue uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'layout', (select coalesce(u.layout, '{}'::jsonb) from public.ues u where u.id = p_ue),
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'color', s.color) order by s.position)
                          from public.ue_subjects s where s.ue_id = p_ue), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                          'id', i.id, 'subject_id', i.subject_id, 'type', i.type, 'title', i.title, 'star_name', nullif(btrim(i.star_name), ''),
                          'teacher', i.teacher, 'description', i.description, 'parent_id', i.parent_id, 'course_id', i.course_id,
                          'resources', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'title', r.title, 'url', r.url, 'storage_path', r.storage_path) order by r.position)
                                                 from public.ue_resources r where r.item_id = i.id), '[]'::jsonb))
                        order by i.position)
                       from public.ue_items i where i.ue_id = p_ue and i.visible), '[]'::jsonb))
$$;
revoke execute on function public.ue_build_snapshot(uuid) from public, anon, authenticated;
