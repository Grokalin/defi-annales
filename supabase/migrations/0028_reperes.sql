-- =====================================================================
-- 0028 · Repères de la fac dans l'univers : chaque UE a son semestre (S3 à S12) et la date
-- de son partiel ; un projet peut aussi compter pour d'autres UE. Les étudiants s'en servent
-- comme d'une lentille : les projets d'une année, d'un semestre ou d'une UE restent allumés, le reste s'éteint.
-- À lancer une fois dans Supabase › SQL Editor (après 0027). Sans danger si relancé.
-- =====================================================================

alter table public.ues add column if not exists semester smallint not null default 5;
alter table public.ues drop constraint if exists ues_semester_check;
alter table public.ues add constraint ues_semester_check check (semester between 1 and 12);
alter table public.ues add column if not exists exam_date date;
alter table public.ue_items add column if not exists extra_ues uuid[] not null default '{}';

create or replace function public.ue_build_snapshot(p_ue uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'layout', (select coalesce(u.layout, '{}'::jsonb) from public.ues u where u.id = p_ue),
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'color', s.color) order by s.position)
                          from public.ue_subjects s where s.ue_id = p_ue), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                          'id', i.id, 'subject_id', i.subject_id, 'type', i.type, 'title', i.title, 'star_name', nullif(btrim(i.star_name), ''),
                          'beacon', i.beacon, 'requires', to_jsonb(i.requires), 'extra_ues', to_jsonb(i.extra_ues),
                          'teacher', i.teacher, 'description', i.description, 'parent_id', i.parent_id, 'course_id', i.course_id,
                          'resources', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'title', r.title, 'url', r.url, 'storage_path', r.storage_path) order by r.position)
                                                 from public.ue_resources r where r.item_id = i.id), '[]'::jsonb))
                        order by i.position)
                       from public.ue_items i where i.ue_id = p_ue and i.visible), '[]'::jsonb))
$$;
revoke execute on function public.ue_build_snapshot(uuid) from public, anon, authenticated;

-- le semestre et la date du partiel sont lus en direct : pas besoin de republier pour les changer
create or replace function public.published_ues()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'title', title, 'subtitle', subtitle, 'ring', ring,
                                               'semester', semester, 'exam_date', exam_date, 'snapshot', snapshot)
                            order by ring, semester, position, code), '[]'::jsonb)
  from public.ues where status = 'published' and auth.uid() is not null
$$;
grant execute on function public.published_ues() to authenticated;
