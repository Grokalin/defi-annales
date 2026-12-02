-- =====================================================================
-- Constructeur d'UE : UE → matières → éléments (cours, TP, ED, e-learning) → ressources
-- Le bocal construit en brouillon ; « Publier » fige une copie que voient les étudiants.
-- À lancer une fois dans Supabase › SQL Editor (après 0010). Sans danger si relancé.
-- =====================================================================

create table if not exists public.ues (
  id           uuid primary key default gen_random_uuid(),
  code         text not null,                       -- ex. UE1
  title        text not null,                       -- ex. Le patient
  subtitle     text,
  cursus       text not null default 'DFGSO3',
  status       text not null default 'draft' check (status in ('draft', 'published')),
  position     int  not null default 0,
  pending      int  not null default 0,             -- modifications depuis la dernière publication
  snapshot     jsonb,                               -- copie publiée, lue par les étudiants
  published_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.ue_subjects (
  id         uuid primary key default gen_random_uuid(),
  ue_id      uuid not null references public.ues(id) on delete cascade,
  name       text not null,
  color      text not null default '#378ADD',
  position   int  not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.ue_items (
  id          uuid primary key default gen_random_uuid(),
  ue_id       uuid not null references public.ues(id) on delete cascade,
  subject_id  uuid not null references public.ue_subjects(id) on delete cascade,
  type        text not null default 'cm' check (type in ('cm', 'tp', 'ed', 'el')),
  title       text not null,
  teacher     text,
  description text,
  parent_id   uuid references public.ue_items(id) on delete set null,   -- « fait suite à »
  position    int  not null default 0,
  visible     boolean not null default true,
  course_id   text references public.courses(id) on delete set null,   -- banque de questions liée
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.ue_resources (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references public.ue_items(id) on delete cascade,
  kind         text not null check (kind in ('pdf', 'video', 'link')),
  title        text not null,
  url          text,
  storage_path text,
  size_bytes   bigint,
  position     int not null default 0,
  created_at   timestamptz not null default now()
);

create index if not exists ue_subjects_ue on public.ue_subjects (ue_id, position);
create index if not exists ue_items_ue on public.ue_items (ue_id, subject_id, position);
create index if not exists ue_resources_item on public.ue_resources (item_id, position);

alter table public.ues          enable row level security;
alter table public.ue_subjects  enable row level security;
alter table public.ue_items     enable row level security;
alter table public.ue_resources enable row level security;
drop policy if exists admin_all on public.ues;
drop policy if exists admin_all on public.ue_subjects;
drop policy if exists admin_all on public.ue_items;
drop policy if exists admin_all on public.ue_resources;
create policy admin_all on public.ues          for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.ue_subjects  for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.ue_items     for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.ue_resources for all using (public.is_admin()) with check (public.is_admin());

-- Compteur de modifications non publiées
create or replace function public.ue_mark_pending()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_ue uuid;
begin
  if tg_table_name = 'ue_resources' then
    select ue_id into v_ue from public.ue_items
     where id = case when tg_op = 'DELETE' then old.item_id else new.item_id end;
  elsif tg_op = 'DELETE' then
    v_ue := old.ue_id;
  else
    v_ue := new.ue_id;
  end if;
  update public.ues set pending = pending + 1, updated_at = now() where id = v_ue;
  return null;
end $$;

drop trigger if exists ue_pending on public.ue_subjects;
drop trigger if exists ue_pending on public.ue_items;
drop trigger if exists ue_pending on public.ue_resources;
create trigger ue_pending after insert or update or delete on public.ue_subjects  for each row execute function public.ue_mark_pending();
create trigger ue_pending after insert or update or delete on public.ue_items     for each row execute function public.ue_mark_pending();
create trigger ue_pending after insert or update or delete on public.ue_resources for each row execute function public.ue_mark_pending();

drop trigger if exists ue_items_touch on public.ue_items;
create trigger ue_items_touch before update on public.ue_items for each row execute function public.touch_updated_at();
drop trigger if exists ue_subjects_touch on public.ue_subjects;
create trigger ue_subjects_touch before update on public.ue_subjects for each row execute function public.touch_updated_at();

-- Copie publiée d'une UE (matières, éléments visibles, ressources)
create or replace function public.ue_build_snapshot(p_ue uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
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

create or replace function public.bocal_publish_ue(p_ue uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  update public.ues set snapshot = public.ue_build_snapshot(p_ue), status = 'published',
         published_at = now(), pending = 0, updated_at = now()
   where id = p_ue;
end $$;

create or replace function public.bocal_unpublish_ue(p_ue uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  update public.ues set status = 'draft', snapshot = null, published_at = null, updated_at = now() where id = p_ue;
end $$;

-- Aperçu « comme un étudiant » d'une UE en brouillon (bocal seulement)
create or replace function public.bocal_preview_ue(p_ue uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  return (select jsonb_build_object('id', id, 'code', code, 'title', title, 'subtitle', subtitle, 'snapshot', public.ue_build_snapshot(id))
          from public.ues where id = p_ue);
end $$;

-- Holy graphs publiés, pour les étudiants
create or replace function public.published_ues()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'title', title, 'subtitle', subtitle, 'snapshot', snapshot)
                            order by position, code), '[]'::jsonb)
  from public.ues where status = 'published' and auth.uid() is not null
$$;

revoke execute on function public.ue_build_snapshot(uuid) from public, anon, authenticated;
revoke execute on function public.bocal_publish_ue(uuid), public.bocal_unpublish_ue(uuid), public.bocal_preview_ue(uuid), public.published_ues() from public, anon;
grant execute on function public.bocal_publish_ue(uuid), public.bocal_unpublish_ue(uuid), public.bocal_preview_ue(uuid), public.published_ues() to authenticated;

-- Fichiers des ressources (diaporamas PDF) : déposés par le bocal, lisibles par les étudiants connectés
insert into storage.buckets (id, name, public) values ('ressources', 'ressources', false) on conflict (id) do nothing;
drop policy if exists ressources_read   on storage.objects;
drop policy if exists ressources_write  on storage.objects;
drop policy if exists ressources_update on storage.objects;
drop policy if exists ressources_delete on storage.objects;
create policy ressources_read   on storage.objects for select to authenticated using (bucket_id = 'ressources');
create policy ressources_write  on storage.objects for insert to authenticated with check (bucket_id = 'ressources' and public.is_admin());
create policy ressources_update on storage.objects for update to authenticated using (bucket_id = 'ressources' and public.is_admin());
create policy ressources_delete on storage.objects for delete to authenticated using (bucket_id = 'ressources' and public.is_admin());
