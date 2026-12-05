-- =====================================================================
-- 0038 · Flashcards au format « Internat · Restitution »
-- Champs en plus : images de la question (ImageRecto), schémas de la réponse (Schema),
-- piège et source. Les images sont des chemins « r2:… ».
-- À lancer une fois dans Supabase › SQL Editor (après 0037). Sans danger si relancé.
-- =====================================================================

alter table public.fc_notes add column if not exists front_imgs text[] not null default '{}';
alter table public.fc_notes add column if not exists back_imgs  text[] not null default '{}';
alter table public.fc_notes add column if not exists trap       text;
alter table public.fc_notes add column if not exists source     text;

create or replace function public.fc_start_unlocked(p_item uuid, p_mode text default 'jour')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_today date := public.today_paris(); v_cards jsonb;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Cours indisponible'; end if;
  if not exists (select 1 from public.project_enrollments where user_id = v_uid and item_id = p_item) then
    raise exception 'Inscris-toi au projet pour jouer';
  end if;
  if p_mode not in ('jour', 'tout', 'partiel') then raise exception 'Mode inconnu'; end if;

  with pool as (
    select n.id, n.front, n.back, n.extra, n.theme, n.slide, n.front_imgs, n.back_imgs, n.trap, n.source,
           n.position, n.created_at, c.due, c.box, c.seen, (c.note_id is null) as fresh
      from public.fc_notes n
      left join public.fc_reviews c on c.note_id = n.id and c.user_id = v_uid
     where n.item_id = p_item and n.status = 'validee'
  ), picked as (
    (select *, 0 as k from pool where p_mode = 'jour' and seen > 0 and due <= v_today order by due limit 80)
    union all
    (select *, 1 as k from pool where p_mode = 'jour' and fresh order by position, created_at limit 20)
    union all
    (select *, 2 as k from pool where p_mode in ('tout', 'partiel'))
  )
  select jsonb_agg(jsonb_build_object('id', p.id, 'front', p.front, 'back', p.back, 'extra', p.extra, 'theme', p.theme,
                   'slide', p.slide, 'front_imgs', to_jsonb(p.front_imgs), 'back_imgs', to_jsonb(p.back_imgs),
                   'trap', p.trap, 'source', p.source, 'box', coalesce(p.box, 0), 'fresh', p.fresh) order by p.k, p.position, p.created_at)
    into v_cards from picked p;
  if v_cards is null then raise exception 'Aucune carte à revoir'; end if;

  return jsonb_build_object(
    'mode', p_mode,
    'item', (select jsonb_build_object('id', it.id, 'title', it.title) from public.ue_items it where it.id = p_item),
    'pdf', (select storage_path from public.ue_resources where item_id = p_item and kind = 'pdf' and storage_path is not null
             order by (category = 'cm') desc, position limit 1),
    'cards', v_cards);
end $$;
revoke execute on function public.fc_start_unlocked(uuid, text) from public, anon, authenticated;

-- l'ancien stockage : une image citée par une carte compte comme utilisée
create or replace function public.files_orphans()
returns jsonb language plpgsql stable security definer set search_path = public, storage as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('path', o.name, 'size', coalesce((o.metadata->>'size')::bigint, 0)))
    from storage.objects o
    where o.bucket_id = 'ressources'
      and not exists (select 1 from public.ue_resources r where r.storage_path = o.name)
      and not exists (select 1 from public.io_images i where i.storage_path = o.name)
      and not exists (select 1 from public.fc_notes f
                       where strpos(f.front || f.back || coalesce(f.extra, '') || coalesce(f.trap, '')
                                    || array_to_string(f.front_imgs, ' ') || array_to_string(f.back_imgs, ' '), o.name) > 0)
      and not exists (select 1 from public.ues u where u.snapshot is not null and strpos(u.snapshot::text, to_jsonb(o.name)::text) > 0)
  ), '[]'::jsonb);
end $$;
