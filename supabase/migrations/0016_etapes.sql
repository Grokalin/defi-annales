-- =====================================================================
-- Parcours d'un projet en 3 étapes : 1. lire la documentation, 2. QCM d'entraînement, 3. annales.
-- On retient quelles ressources chaque inscrit a ouvertes ; les étapes 2 et 3 se lisent dans les cartes de révision.
-- À lancer une fois dans Supabase › SQL Editor (après 0015). Sans danger si relancé.
-- =====================================================================

create table if not exists public.resource_views (
  user_id     uuid not null references public.profiles(id) on delete cascade,
  resource_id uuid not null references public.ue_resources(id) on delete cascade,
  first_at    timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  views       int not null default 1,
  primary key (user_id, resource_id)
);
alter table public.resource_views enable row level security;
-- lecture et écriture uniquement à travers les fonctions ci-dessous

create or replace function public.project_view_resource(p_resource uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_item uuid;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  select item_id into v_item from public.ue_resources where id = p_resource;
  if v_item is null or not public.cours_visible(v_item) then raise exception 'Ressource indisponible'; end if;
  insert into public.resource_views (user_id, resource_id) values (auth.uid(), p_resource)
  on conflict (user_id, resource_id) do update set last_at = now(), views = resource_views.views + 1;
end $$;

-- Où en est l'inscrit sur les 3 étapes du projet
create or replace function public.project_steps(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Projet indisponible'; end if;
  return jsonb_build_object(
    'docs', jsonb_build_object(
      'total', (select count(*) from public.ue_resources where item_id = p_item),
      'done', (select count(*) from public.ue_resources r join public.resource_views v on v.resource_id = r.id and v.user_id = v_uid where r.item_id = p_item),
      'viewed', coalesce((select jsonb_agg(r.id) from public.ue_resources r join public.resource_views v on v.resource_id = r.id and v.user_id = v_uid where r.item_id = p_item), '[]'::jsonb)),
    'qcm', jsonb_build_object(
      'total', (select count(*) from public.cours_playable(p_item) q where q.kind = 'entrainement'),
      'done', (select count(*) from public.cours_playable(p_item) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid where q.kind = 'entrainement' and c.seen > 0)),
    'annales', jsonb_build_object(
      'total', (select count(*) from public.cours_playable(p_item) q where q.kind = 'annale'),
      'done', (select count(*) from public.cours_playable(p_item) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid where q.kind = 'annale' and c.seen > 0)));
end $$;

revoke execute on function public.project_view_resource(uuid), public.project_steps(uuid) from public, anon;
grant execute on function public.project_view_resource(uuid), public.project_steps(uuid) to authenticated;
