-- =====================================================================
-- 0037 · Flashcards (question / réponse) dans les projets.
-- Une carte = un recto (question) et un verso (réponse à restituer de mémoire).
-- L'étudiant affiche la réponse puis dit « Bon » ou « Encore » ; même planning en boîtes
-- que les QCM et l'image occlusion (1, 1, 3, 7, 14, 30 jours).
-- À lancer une fois dans Supabase › SQL Editor (après 0036). Sans danger si relancé.
-- =====================================================================

create table if not exists public.fc_notes (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references public.ue_items(id) on delete cascade,
  front        text not null default '',         -- HTML nettoyé ; images : src="r2:…"
  back         text not null default '',
  extra        text,                             -- complément affiché avec la réponse
  theme        text,
  slide        int,
  status       text not null default 'brouillon' check (status in ('brouillon', 'validee', 'archivee')),
  external_ref text unique,                      -- anki:<id de la note>[:c<n>]:<projet>
  position     int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists fc_notes_item on public.fc_notes (item_id, status, position);

create table if not exists public.fc_reviews (   -- révision espacée : une boîte par carte et par étudiant
  user_id  uuid not null references public.profiles(id) on delete cascade,
  note_id  uuid not null references public.fc_notes(id) on delete cascade,
  item_id  uuid,
  box      int  not null default 0,
  due      date not null,
  seen     int  not null default 0,
  last_ok  boolean,
  last_at  timestamptz not null default now(),
  primary key (user_id, note_id)
);
create index if not exists fc_reviews_item on public.fc_reviews (user_id, item_id, due);

alter table public.fc_notes   enable row level security;
alter table public.fc_reviews enable row level security;
drop policy if exists admin_all on public.fc_notes;
create policy admin_all on public.fc_notes for all using (public.is_admin()) with check (public.is_admin());
-- révisions des étudiants : uniquement à travers les fonctions ci-dessous

-- XP : une carte ne rapporte qu'une fois par jour
create unique index if not exists xp_once_fc on public.xp_events (user_id, question_id, day) where kind = 'fc';

-- ---------- vue d'ensemble pour la page projet ----------
create or replace function public.fc_overview(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_today date := public.today_paris(); r jsonb;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then return null; end if;
  select jsonb_build_object(
      'total',    count(n.id),
      'due',      count(n.id) filter (where c.seen > 0 and c.due <= v_today),
      'unseen',   count(n.id) filter (where c.note_id is null),
      'learning', count(n.id) filter (where c.seen > 0 and c.box < 3),
      'acquired', count(n.id) filter (where c.seen > 0 and c.box >= 3),
      'next_due', min(c.due) filter (where c.due > v_today))
    into r
    from public.fc_notes n
    left join public.fc_reviews c on c.note_id = n.id and c.user_id = v_uid
   where n.item_id = p_item and n.status = 'validee';
  return r;
end $$;

-- ---------- lancer une séance ----------
-- p_mode : jour (à revoir puis 20 nouvelles) · tout (toutes, dans l'ordre) · partiel (tout, sans toucher au planning)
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
    select n.id, n.front, n.back, n.extra, n.theme, n.slide, n.position, n.created_at, c.due, c.box, c.seen, (c.note_id is null) as fresh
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
                   'slide', p.slide, 'box', coalesce(p.box, 0), 'fresh', p.fresh) order by p.k, p.position, p.created_at)
    into v_cards from picked p;
  if v_cards is null then raise exception 'Aucune carte à revoir'; end if;

  return jsonb_build_object(
    'mode', p_mode,
    'item', (select jsonb_build_object('id', it.id, 'title', it.title) from public.ue_items it where it.id = p_item),
    'pdf', (select storage_path from public.ue_resources where item_id = p_item and kind = 'pdf' and storage_path is not null
             order by (category = 'cm') desc, position limit 1),
    'cards', v_cards);
end $$;

-- ---------- réponse : bon ou encore ----------
create or replace function public.fc_answer_unlocked(p_note uuid, p_ok boolean, p_partiel boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_today date := public.today_paris();
  v_item uuid; v_box int; v_due date; v_xp int := 0; v_got int;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select item_id into v_item from public.fc_notes where id = p_note and status = 'validee';
  if v_item is null then raise exception 'Carte introuvable'; end if;
  if not exists (select 1 from public.project_enrollments where user_id = v_uid and item_id = v_item) then
    raise exception 'Inscris-toi au projet pour jouer';
  end if;

  select box, due into v_box, v_due from public.fc_reviews where user_id = v_uid and note_id = p_note;
  if not p_partiel then
    if p_ok and v_due is not null and v_due > v_today then
      null;                                            -- retrouvée avant l'heure : on garde boîte et échéance
    else
      v_box := case when p_ok then least(coalesce(v_box, 0) + 1, 5) else 0 end;
      v_due := case when p_ok then v_today + (array[1, 1, 3, 7, 14, 30])[v_box + 1] else v_today end;
    end if;
    insert into public.fc_reviews (user_id, note_id, item_id, box, due, seen, last_ok, last_at)
    values (v_uid, p_note, v_item, coalesce(v_box, 0), v_due, 1, p_ok, now())
    on conflict (user_id, note_id) do update
      set box = excluded.box, due = excluded.due, seen = fc_reviews.seen + 1, last_ok = excluded.last_ok, last_at = now();
  end if;

  if p_ok then
    insert into public.xp_events (user_id, item_id, question_id, kind, xp) values (v_uid, v_item, p_note, 'fc', 2) on conflict do nothing;
    get diagnostics v_got = row_count;
    if v_got > 0 then v_xp := 2; update public.profiles set xp = xp + 2 where id = v_uid; end if;
  end if;
  perform public.push_activity(v_uid, 'revise', 0, (select left(title, 60) from public.ue_items where id = v_item));

  return jsonb_build_object('xp', v_xp, 'box', coalesce(v_box, 0),
    'interval', case when p_partiel or v_due is null then null else v_due - v_today end,
    'total_xp', (select xp from public.profiles where id = v_uid));
end $$;

-- ---------- verrous (projet pas encore débloqué) ----------
create or replace function public.fc_start(p_item uuid, p_mode text default 'jour')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item);
begin
  if v_lock is not null then raise exception '%', public.cours_lock_msg(v_lock); end if;
  return public.fc_start_unlocked(p_item, p_mode);
end $$;

create or replace function public.fc_answer(p_note uuid, p_ok boolean, p_partiel boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_item uuid; v_lock jsonb;
begin
  select item_id into v_item from public.fc_notes where id = p_note;
  v_lock := public.cours_lock(auth.uid(), v_item);
  if v_lock is not null then raise exception '%', public.cours_lock_msg(v_lock); end if;
  return public.fc_answer_unlocked(p_note, p_ok, p_partiel);
end $$;

-- ---------- bocal : réussite par carte ----------
create or replace function public.bocal_fc_stats(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  return coalesce((select jsonb_object_agg(note_id, jsonb_build_object('n', n, 'rate', rate)) from (
    select c.note_id, count(*) as n, round(100 * avg((c.last_ok)::int))::int as rate
      from public.fc_reviews c
     where c.item_id = p_item and c.last_ok is not null group by c.note_id) t), '{}'::jsonb);
end $$;

-- ---------- stockage : les images des cartes comptent comme utilisées ----------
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
      and not exists (select 1 from public.fc_notes f where strpos(f.front || f.back || coalesce(f.extra, ''), o.name) > 0)
      and not exists (select 1 from public.ues u where u.snapshot is not null and strpos(u.snapshot::text, to_jsonb(o.name)::text) > 0)
  ), '[]'::jsonb);
end $$;

revoke execute on function public.fc_start_unlocked(uuid, text), public.fc_answer_unlocked(uuid, boolean, boolean) from public, anon, authenticated;
revoke all on function public.fc_overview(uuid), public.fc_start(uuid, text), public.fc_answer(uuid, boolean, boolean), public.bocal_fc_stats(uuid) from public, anon;
grant execute on function public.fc_overview(uuid), public.fc_start(uuid, text), public.fc_answer(uuid, boolean, boolean),
  public.bocal_fc_stats(uuid) to authenticated;
