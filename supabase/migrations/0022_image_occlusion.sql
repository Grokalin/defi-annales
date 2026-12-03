-- =====================================================================
-- 0022 · Image occlusion : des images dont on cache les légendes sous des masques.
-- Chaque numéro de masque (c1, c2… comme dans Anki) est une carte, revue par le même
-- planning en boîtes que les QCM. L'étudiant dévoile, puis dit s'il avait retrouvé.
-- À lancer une fois dans Supabase › SQL Editor (après 0021). Sans danger si relancé.
-- =====================================================================

create table if not exists public.io_images (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references public.ue_items(id) on delete cascade,
  title        text not null default 'Image',
  storage_path text not null,                    -- bucket « ressources »
  width        int,
  height       int,
  mode         text not null default 'all' check (mode in ('all', 'one')),  -- tout masquer / un seul masque
  theme        text,
  slide        int,
  note         text,                             -- texte affiché après le dévoilement (« Back Extra » d'Anki)
  status       text not null default 'brouillon' check (status in ('brouillon', 'validee', 'archivee')),
  external_ref text unique,                      -- anki:<id de la note>
  position     int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists io_images_item on public.io_images (item_id, status, position);

create table if not exists public.io_masks (
  id       uuid primary key default gen_random_uuid(),
  image_id uuid not null references public.io_images(id) on delete cascade,
  ord      int  not null,                        -- numéro de la carte (c1, c2…)
  label    text,                                 -- réponse attendue
  shapes   jsonb not null default '[]',          -- [{x, y, w, h, e?}] en fractions de l'image (0 à 1) ; e = ellipse
  unique (image_id, ord)
);

create table if not exists public.io_cards (     -- révision espacée : une boîte par masque
  user_id  uuid not null references public.profiles(id) on delete cascade,
  mask_id  uuid not null references public.io_masks(id) on delete cascade,
  item_id  uuid,
  box      int  not null default 0,
  due      date not null,
  seen     int  not null default 0,
  last_ok  boolean,
  last_at  timestamptz not null default now(),
  primary key (user_id, mask_id)
);
create index if not exists io_cards_item on public.io_cards (user_id, item_id, due);

alter table public.io_images enable row level security;
alter table public.io_masks  enable row level security;
alter table public.io_cards  enable row level security;
drop policy if exists admin_all on public.io_images;
drop policy if exists admin_all on public.io_masks;
create policy admin_all on public.io_images for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.io_masks  for all using (public.is_admin()) with check (public.is_admin());
-- cartes des étudiants : uniquement à travers les fonctions ci-dessous

-- XP : un masque ne rapporte qu'une fois par jour
create unique index if not exists xp_once_io on public.xp_events (user_id, question_id, day) where kind = 'io';

-- ---------- vue d'ensemble pour la page projet ----------
create or replace function public.io_overview(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_today date := public.today_paris(); r jsonb;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then return null; end if;
  select jsonb_build_object(
      'images',   count(distinct i.id),
      'total',    count(m.id),
      'due',      count(m.id) filter (where c.seen > 0 and c.due <= v_today),
      'unseen',   count(m.id) filter (where c.mask_id is null),
      'learning', count(m.id) filter (where c.seen > 0 and c.box < 3),
      'acquired', count(m.id) filter (where c.seen > 0 and c.box >= 3),
      'next_due', min(c.due) filter (where c.due > v_today))
    into r
    from public.io_images i
    join public.io_masks m on m.image_id = i.id
    left join public.io_cards c on c.mask_id = m.id and c.user_id = v_uid
   where i.item_id = p_item and i.status = 'validee';
  return r;
end $$;

-- ---------- lancer une séance ----------
-- p_mode : jour (à revoir puis 20 nouveaux) · tout (toutes les images, dans l'ordre) · partiel (tout, sans toucher au planning)
create or replace function public.io_start(p_item uuid, p_mode text default 'jour')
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
    select m.id, m.image_id, m.ord, i.position, i.created_at, c.due, c.box, c.seen, (c.mask_id is null) as fresh
      from public.io_images i
      join public.io_masks m on m.image_id = i.id
      left join public.io_cards c on c.mask_id = m.id and c.user_id = v_uid
     where i.item_id = p_item and i.status = 'validee'
  ), picked as (
    (select *, 0 as k from pool where p_mode = 'jour' and seen > 0 and due <= v_today order by due limit 60)
    union all
    (select *, 1 as k from pool where p_mode = 'jour' and fresh order by position, created_at, ord limit 20)
    union all
    (select *, 2 as k from pool where p_mode in ('tout', 'partiel'))
  )
  select jsonb_agg(jsonb_build_object('mask', p.id, 'image', p.image_id, 'ord', p.ord, 'box', coalesce(p.box, 0), 'fresh', p.fresh)
                   order by p.k, p.position, p.created_at, p.image_id, p.ord)
    into v_cards from picked p;
  if v_cards is null then raise exception 'Aucune carte à revoir'; end if;

  return jsonb_build_object(
    'mode', p_mode,
    'item', (select jsonb_build_object('id', it.id, 'title', it.title) from public.ue_items it where it.id = p_item),
    'pdf', (select storage_path from public.ue_resources where item_id = p_item and kind = 'pdf' and storage_path is not null
             order by (category = 'cm') desc, position limit 1),
    'cards', v_cards,
    'images', (select jsonb_agg(jsonb_build_object('id', i.id, 'title', i.title, 'path', i.storage_path, 'width', i.width, 'height', i.height,
                 'mode', i.mode, 'theme', i.theme, 'slide', i.slide, 'note', i.note,
                 'masks', (select jsonb_agg(jsonb_build_object('id', m.id, 'ord', m.ord, 'label', m.label, 'shapes', m.shapes) order by m.ord)
                             from public.io_masks m where m.image_id = i.id)))
               from public.io_images i
              where i.id in (select (c ->> 'image')::uuid from jsonb_array_elements(v_cards) c)));
end $$;

-- ---------- réponse : retrouvé ou à revoir ----------
create or replace function public.io_answer(p_mask uuid, p_ok boolean, p_partiel boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_today date := public.today_paris();
  v_item uuid; v_box int; v_due date; v_xp int := 0; v_got int;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select i.item_id into v_item from public.io_masks m join public.io_images i on i.id = m.image_id
   where m.id = p_mask and i.status = 'validee';
  if v_item is null then raise exception 'Carte introuvable'; end if;
  if not exists (select 1 from public.project_enrollments where user_id = v_uid and item_id = v_item) then
    raise exception 'Inscris-toi au projet pour jouer';
  end if;

  select box, due into v_box, v_due from public.io_cards where user_id = v_uid and mask_id = p_mask;
  if not p_partiel then
    if p_ok and v_due is not null and v_due > v_today then
      null;                                            -- retrouvée avant l'heure : on garde boîte et échéance
    else
      v_box := case when p_ok then least(coalesce(v_box, 0) + 1, 5) else 0 end;
      v_due := case when p_ok then v_today + (array[1, 1, 3, 7, 14, 30])[v_box + 1] else v_today end;
    end if;
    insert into public.io_cards (user_id, mask_id, item_id, box, due, seen, last_ok, last_at)
    values (v_uid, p_mask, v_item, coalesce(v_box, 0), v_due, 1, p_ok, now())
    on conflict (user_id, mask_id) do update
      set box = excluded.box, due = excluded.due, seen = io_cards.seen + 1, last_ok = excluded.last_ok, last_at = now();
  end if;

  if p_ok then
    insert into public.xp_events (user_id, item_id, question_id, kind, xp) values (v_uid, v_item, p_mask, 'io', 2) on conflict do nothing;
    get diagnostics v_got = row_count;
    if v_got > 0 then v_xp := 2; update public.profiles set xp = xp + 2 where id = v_uid; end if;
  end if;
  perform public.push_activity(v_uid, 'revise', 0, (select left(title, 60) from public.ue_items where id = v_item));

  return jsonb_build_object('xp', v_xp, 'box', coalesce(v_box, 0),
    'interval', case when p_partiel or v_due is null then null else v_due - v_today end,
    'total_xp', (select xp from public.profiles where id = v_uid));
end $$;

-- ---------- bocal : réussite par image ----------
create or replace function public.bocal_io_stats(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  return coalesce((select jsonb_object_agg(image_id, jsonb_build_object('n', n, 'rate', rate)) from (
    select m.image_id, count(*) as n, round(100 * avg((c.last_ok)::int))::int as rate
      from public.io_cards c join public.io_masks m on m.id = c.mask_id
     where c.item_id = p_item and c.last_ok is not null group by m.image_id) t), '{}'::jsonb);
end $$;

grant execute on function public.io_overview(uuid), public.io_start(uuid, text), public.io_answer(uuid, boolean, boolean),
  public.bocal_io_stats(uuid) to authenticated;
