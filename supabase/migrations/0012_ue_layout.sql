-- =====================================================================
-- Disposition des holy graphs : modèle (rosace, galaxie, carte mentale), variante
-- et astres placés à la main dans le constructeur. Publiée avec l'UE.
-- À lancer une fois dans Supabase › SQL Editor (après 0011). Sans danger si relancé.
-- =====================================================================

alter table public.ues add column if not exists layout jsonb not null default '{}'::jsonb;

-- Changer la disposition compte comme une modification à publier
create or replace function public.ue_layout_pending()
returns trigger language plpgsql as $$
begin
  if new.layout is distinct from old.layout then
    new.pending := new.pending + 1;
    new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists ue_layout_pending on public.ues;
create trigger ue_layout_pending before update on public.ues for each row execute function public.ue_layout_pending();

-- La copie publiée emporte la disposition
create or replace function public.ue_build_snapshot(p_ue uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'layout', (select coalesce(u.layout, '{}'::jsonb) from public.ues u where u.id = p_ue),
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'color', s.color) order by s.position)
                          from public.ue_subjects s where s.ue_id = p_ue), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                          'id', i.id, 'subject_id', i.subject_id, 'type', i.type, 'title', i.title, 'teacher', i.teacher,
                          'description', i.description, 'parent_id', i.parent_id, 'course_id', i.course_id,
                          'resources', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'title', r.title, 'url', r.url, 'storage_path', r.storage_path) order by r.position)
                                                 from public.ue_resources r where r.item_id = i.id), '[]'::jsonb))
                        order by i.position)
                       from public.ue_items i where i.ue_id = p_ue and i.visible), '[]'::jsonb))
$$;
revoke execute on function public.ue_build_snapshot(uuid) from public, anon, authenticated;
