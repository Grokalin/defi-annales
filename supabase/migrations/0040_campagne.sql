-- =====================================================================
-- 0040 · La campagne d'un projet (page projet gamifiée), à plusieurs en avant
-- • 5 étapes dans l'ordre, verrouillées tant que la précédente n'est pas terminée :
--   Découvrir (ouvrir le cours) → Apprendre (flashcards + images) → S'entraîner (QCM) → Annales → Nova.
--   Une étape vide (pas de contenu) est sautée. Les révisions de ce que tu as déjà vu ne sont jamais bloquées.
-- • XP à la fin de chaque étape, série de jours, trophées, ton équipe sur le projet.
-- • Parties de flashcards (chacun répond de tête, on retourne la carte, chacun dit Bon / Encore).
-- • Invitations : statut « Ne pas déranger » ; la présence dit ce que fait chacun (flashcards, QCM…).
-- À lancer une fois dans Supabase › SQL Editor (après 0039). Sans danger si relancé.
-- =====================================================================

alter table public.profiles add column if not exists dnd boolean not null default false;
alter table public.presence add column if not exists what text;

alter table public.party_rooms drop constraint if exists party_rooms_mode_check;
alter table public.party_rooms add constraint party_rooms_mode_check check (mode in ('annale', 'entrainement', 'fc'));

-- XP : chaque étape d'un projet ne rapporte qu'une fois ; le bonus « réviser les cartes à plusieurs » aussi
create unique index if not exists xp_once_etape on public.xp_events (user_id, item_id, kind) where kind like 'etape:%';
create unique index if not exists xp_once_party_fc on public.xp_events (user_id, item_id) where kind = 'party_fc';

-- ---------------------------------------------------------------------
-- présence : le projet et ce qu'on y fait (projet, flash, io, qcm, partie)
-- ---------------------------------------------------------------------
drop function if exists public.presence_ping(uuid);
create or replace function public.presence_ping(p_item uuid default null, p_what text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_item uuid := p_item;
begin
  if auth.uid() is null then return; end if;
  if p_what = 'partie' then
    select r.item_id into v_item from public.party_members m join public.party_rooms r on r.id = m.room_id and r.phase <> 'end'
     where m.user_id = auth.uid() order by m.joined_at desc limit 1;
  end if;
  insert into public.presence(user_id, item_id, at, what)
  values (auth.uid(), v_item, now(), case when p_what in ('projet', 'flash', 'io', 'qcm', 'partie') then p_what end)
  on conflict (user_id) do update set item_id = excluded.item_id, at = excluded.at, what = excluded.what;
end $$;
revoke execute on function public.presence_ping(uuid, text) from public, anon;
grant execute on function public.presence_ping(uuid, text) to authenticated;

-- « Ne pas déranger » : plus d'invitation à une partie
create or replace function public.me_dnd(p_on boolean)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  update public.profiles set dnd = coalesce(p_on, false) where id = auth.uid();
  if coalesce(p_on, false) then delete from public.party_invites where user_id = auth.uid(); end if;
  return coalesce(p_on, false);
end $$;
revoke execute on function public.me_dnd(boolean) from public, anon;
grant execute on function public.me_dnd(boolean) to authenticated;

-- ---------------------------------------------------------------------
-- le cœur de la campagne : compteurs et état des étapes pour un étudiant
-- ---------------------------------------------------------------------
create or replace function public.proj_core(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := public.today_paris();
  d jsonb; f jsonb; i jsonb; q jsonb; a jsonb; m jsonb;
  v_cm uuid;
  v_steps jsonb := '[]'::jsonb; v_open boolean := true; v_n int := 0;
  k text; v_skip boolean; v_done boolean;
  c_total int; c_seen int; c_ok int;
begin
  -- 1. le cours : le PDF du CM s'il y en a un, sinon le premier document
  select r.id into v_cm from public.ue_resources r where r.item_id = p_item
   order by (r.kind = 'pdf' and r.storage_path is not null) desc, (r.category = 'cm') desc, r.position, r.id limit 1;
  select jsonb_build_object('total', count(r.id), 'seen', count(v.resource_id), 'cm', v_cm,
           'cm_title', (select title from public.ue_resources where id = v_cm),
           'cm_seen', exists (select 1 from public.resource_views where user_id = p_user and resource_id = v_cm))
    into d
    from public.ue_resources r left join public.resource_views v on v.resource_id = r.id and v.user_id = p_user
   where r.item_id = p_item;

  -- 2. les cartes : flashcards et images à légender
  select jsonb_build_object('total', count(n.id), 'seen', count(n.id) filter (where c.seen > 0),
           'ok', count(n.id) filter (where c.seen > 0 and c.box >= 1),
           'due', count(n.id) filter (where c.seen > 0 and c.due <= v_today),
           'new', count(n.id) filter (where c.note_id is null))
    into f
    from public.fc_notes n left join public.fc_reviews c on c.note_id = n.id and c.user_id = p_user
   where n.item_id = p_item and n.status = 'validee';
  select jsonb_build_object('total', count(mk.id), 'seen', count(mk.id) filter (where c.seen > 0),
           'ok', count(mk.id) filter (where c.seen > 0 and c.box >= 1),
           'due', count(mk.id) filter (where c.seen > 0 and c.due <= v_today),
           'new', count(mk.id) filter (where c.mask_id is null))
    into i
    from public.io_images im join public.io_masks mk on mk.image_id = im.id
    left join public.io_cards c on c.mask_id = mk.id and c.user_id = p_user
   where im.item_id = p_item and im.status = 'validee';

  -- 3. et 4. les QCM d'entraînement et les annales
  select jsonb_build_object('total', count(x.id), 'seen', count(x.id) filter (where c.seen > 0),
           'ok', count(x.id) filter (where c.seen > 0 and coalesce(c.last_errors, 1) = 0),
           'due', count(x.id) filter (where c.seen > 0 and c.due <= v_today),
           'new', count(x.id) filter (where coalesce(c.seen, 0) = 0))
    into q
    from public.cours_playable(p_item) x left join public.cours_cards c on c.question_id = x.id and c.user_id = p_user
   where x.kind = 'entrainement';
  select jsonb_build_object('total', count(x.id), 'seen', count(x.id) filter (where c.seen > 0),
           'ok', count(x.id) filter (where c.seen > 0 and coalesce(c.last_errors, 1) = 0),
           'due', count(x.id) filter (where c.seen > 0 and c.due <= v_today),
           'new', count(x.id) filter (where coalesce(c.seen, 0) = 0))
    into a
    from public.cours_playable(p_item) x left join public.cours_cards c on c.question_id = x.id and c.user_id = p_user
   where x.kind = 'annale';
  m := public.cours_mastery(p_user, p_item);

  c_total := (f ->> 'total')::int + (i ->> 'total')::int;
  c_seen  := (f ->> 'seen')::int + (i ->> 'seen')::int;
  c_ok    := (f ->> 'ok')::int + (i ->> 'ok')::int;

  -- les étapes, dans l'ordre : chacune s'ouvre quand la précédente est terminée
  foreach k in array array['decouvrir', 'apprendre', 'entrainer', 'annales', 'finale'] loop
    v_skip := case k when 'decouvrir' then (d ->> 'total')::int = 0
                     when 'apprendre' then c_total = 0
                     when 'entrainer' then (q ->> 'total')::int = 0
                     when 'annales'   then (a ->> 'total')::int = 0
                     else (q ->> 'total')::int + (a ->> 'total')::int = 0 end;
    v_done := case k when 'decouvrir' then (d ->> 'cm_seen')::boolean
                     when 'apprendre' then c_seen >= c_total and c_ok >= ceil(c_total * 0.75)
                     when 'entrainer' then (q ->> 'seen')::int >= (q ->> 'total')::int and (q ->> 'ok')::int * 100 >= (q ->> 'total')::int * 70
                     when 'annales'   then (a ->> 'seen')::int >= (a ->> 'total')::int
                     else m ->> 'state' = 'gold' end;
    if not v_skip then v_n := v_n + 1; end if;
    v_steps := v_steps || jsonb_build_object('key', k, 'n', case when v_skip then null else v_n end,
      'state', case when v_skip then 'skip' when not v_open then 'locked' when v_done then 'done' else 'cur' end,
      'done', v_done and not v_skip, 'open', v_open or v_skip);
    if not v_skip and not v_done then v_open := false; end if;
  end loop;

  return jsonb_build_object('docs', d, 'fc', f, 'io', i, 'qcm', q, 'ann', a, 'mastery', m, 'steps', v_steps,
    'cards', jsonb_build_object('total', c_total, 'seen', c_seen, 'ok', c_ok, 'need', ceil(c_total * 0.75)::int),
    'need_qcm', ceil((q ->> 'total')::int * 0.7)::int,
    'party_fc', exists (select 1 from public.xp_events where user_id = p_user and item_id = p_item and kind = 'party_fc'));
end $$;

create or replace function public.proj_step_title(p_key text)
returns text language sql immutable as $$
  select case p_key when 'decouvrir' then 'Découvrir' when 'apprendre' then 'Apprendre les notions'
                    when 'entrainer' then 'S''entraîner' when 'annales' then 'Annales' else 'Épreuve finale' end;
$$;

-- étape fermée ? → le message à afficher, sinon null
create or replace function public.proj_lock_msg(p_user uuid, p_item uuid, p_key text)
returns text language plpgsql stable security definer set search_path = public as $$
declare v jsonb := public.proj_core(p_user, p_item); s jsonb; v_cur text;
begin
  select x into s from jsonb_array_elements(v -> 'steps') x where x ->> 'key' = p_key;
  if s is null or (s ->> 'open')::boolean then return null; end if;
  select x ->> 'key' into v_cur from jsonb_array_elements(v -> 'steps') x where x ->> 'state' = 'cur' limit 1;
  return format('Étape « %s » verrouillée : termine d''abord « %s » sur la page du projet', public.proj_step_title(p_key), public.proj_step_title(v_cur));
end $$;

-- série de jours de révision (aujourd'hui ou hier compris)
create or replace function public.proj_streak(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_today date := public.today_paris(); v_days date[]; v_d date; v_n int := 0;
begin
  select array_agg(distinct x) into v_days from (
    select day x from public.xp_events where user_id = p_user and day > v_today - 400
    union all select (started_at at time zone 'Europe/Paris')::date from public.cours_sessions where user_id = p_user and started_at > now() - interval '400 days'
    union all select (last_at at time zone 'Europe/Paris')::date from public.fc_reviews where user_id = p_user
    union all select (last_at at time zone 'Europe/Paris')::date from public.io_cards where user_id = p_user) t;
  v_days := coalesce(v_days, '{}');
  v_d := case when v_today = any(v_days) then v_today when v_today - 1 = any(v_days) then v_today - 1 end;
  while v_d is not null and v_d = any(v_days) loop v_n := v_n + 1; v_d := v_d - 1; end loop;
  return jsonb_build_object('days', v_n, 'today', v_today = any(v_days));
end $$;

-- ---------------------------------------------------------------------
-- la page : campagne + XP des étapes terminées + à plusieurs (en ligne, dernière partie, équipe) + trophées
-- ---------------------------------------------------------------------
create or replace function public.proj_campaign(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_today date := public.today_paris();
  v_core jsonb; s jsonb; v_new jsonb := '[]'::jsonb; v_xp int; v_got int;
  v_enrolled timestamptz; v_last public.party_rooms; v_lp jsonb; v_state text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Projet indisponible'; end if;
  select enrolled_at into v_enrolled from public.project_enrollments where user_id = v_uid and item_id = p_item;
  v_core := public.proj_core(v_uid, p_item);

  -- une étape terminée rapporte son XP une seule fois
  if v_enrolled is not null then
    for s in select x from jsonb_array_elements(v_core -> 'steps') x where x ->> 'state' = 'done' loop
      v_xp := case s ->> 'key' when 'decouvrir' then 20 when 'apprendre' then 40 when 'entrainer' then 40 when 'annales' then 60 else 0 end;
      continue when v_xp = 0;
      insert into public.xp_events (user_id, item_id, kind, xp) values (v_uid, p_item, 'etape:' || (s ->> 'key'), v_xp) on conflict do nothing;
      get diagnostics v_got = row_count;
      if v_got > 0 then
        update public.profiles set xp = xp + v_xp where id = v_uid;
        v_new := v_new || jsonb_build_object('key', s ->> 'key', 'title', public.proj_step_title(s ->> 'key'), 'xp', v_xp);
      end if;
    end loop;
  end if;

  -- ma dernière partie sur ce projet
  select r.* into v_last from public.party_rooms r
   where r.item_id = p_item and exists (select 1 from public.party_answers pa where pa.room_id = r.id and pa.user_id = v_uid)
   order by r.created_at desc limit 1;
  if found then
    v_lp := jsonb_build_object('at', v_last.created_at, 'mode', v_last.mode, 'live', v_last.phase <> 'end',
      'played', (select count(distinct idx) from public.party_answers where room_id = v_last.id),
      'players', (select coalesce(jsonb_agg(distinct p.pseudo), '[]'::jsonb) from public.party_answers pa join public.profiles p on p.id = pa.user_id
                   where pa.room_id = v_last.id and pa.user_id <> v_uid and p.pseudo is not null),
      'divided', (select count(*) from (
                    select t.idx from (
                      select pa.idx, case when v_last.mode = 'fc' then pa.selected = '{ok}' else public.party_errors(v_last.questions[pa.idx + 1], pa.selected) = 0 end ok
                        from public.party_answers pa where pa.room_id = v_last.id and (v_last.mode <> 'fc' or pa.selected && '{ok,ko}')) t
                    group by t.idx having bool_or(t.ok) and bool_or(not t.ok)) g),
      'due', case when v_last.mode = 'fc'
               then (select count(*) from public.fc_reviews c where c.user_id = v_uid and c.note_id = any(v_last.questions) and c.seen > 0 and c.due <= v_today)
               else (select count(*) from public.cours_cards c where c.user_id = v_uid and c.question_id = any(v_last.questions) and c.seen > 0 and c.due <= v_today) end);
  end if;

  v_state := v_core -> 'mastery' ->> 'state';
  return v_core || jsonb_build_object(
    'enrolled_at', v_enrolled,
    'new_xp', v_new,
    'streak', public.proj_streak(v_uid),
    'me', (select jsonb_build_object('dnd', p.dnd, 'pseudo', p.pseudo) from public.profiles p where p.id = v_uid),
    -- qui travaille ce projet en ce moment
    'live', coalesce((select jsonb_agg(t.j) from (
              select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id), 'what', pr.what, 'dnd', p.dnd, 'xp', coalesce(p.xp, 0)) j
                from public.presence pr join public.profiles p on p.id = pr.user_id
               where pr.item_id = p_item and pr.at > now() - interval '3 minutes' and pr.user_id <> v_uid
                 and p.pseudo is not null and p.show_in_leaderboard
               order by p.dnd, pr.at desc limit 8) t), '[]'::jsonb),
    'live_count', (select count(*) from public.presence pr where pr.item_id = p_item and pr.at > now() - interval '3 minutes' and pr.user_id <> v_uid),
    -- ma partie en cours (pour y retourner)
    'hosting', (select jsonb_build_object('code', r.code, 'item', it.title, 'here', r.item_id = p_item)
                  from public.party_members pm join public.party_rooms r on r.id = pm.room_id and r.phase <> 'end'
                  join public.ue_items it on it.id = r.item_id
                 where pm.user_id = v_uid and pm.last_seen > now() - interval '25 seconds' order by pm.joined_at desc limit 1),
    'last_party', v_lp,
    -- ceux avec qui j'ai révisé ce projet
    'team', coalesce((select jsonb_agg(t.j order by t.n desc, t.pseudo) from (
              select p.pseudo, o.n, jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id), 'n', o.n,
                       'mastery', public.cours_mastery(p.id, p_item)) j
                from (select pa.user_id, count(distinct pa.room_id) n from public.party_answers pa
                       where pa.room_id in (select pa2.room_id from public.party_answers pa2 join public.party_rooms r on r.id = pa2.room_id
                                             where pa2.user_id = v_uid and r.item_id = p_item)
                         and pa.user_id <> v_uid group by pa.user_id) o
                join public.profiles p on p.id = o.user_id where p.pseudo is not null
               order by o.n desc limit 6) t), '[]'::jsonb),
    'trophies', jsonb_build_object(
      'lueur', v_enrolled is not null,
      'eclat', v_state in ('bri', 'gold'),
      'nova', v_state = 'gold',
      'equipe', exists (select 1 from public.party_answers pa join public.party_rooms r on r.id = pa.room_id
                         where pa.user_id = v_uid and r.item_id = p_item and r.phase = 'end'),
      'meneur', (select count(*) from public.party_rooms r where r.item_id = p_item and r.host = v_uid and r.phase = 'end'
                   and exists (select 1 from public.party_answers pa where pa.room_id = r.id))));
end $$;

-- ---------------------------------------------------------------------
-- séances : le mode « revoir » (seulement ce qui est à revoir) et les verrous d'étape
-- ---------------------------------------------------------------------
create or replace function public.fc_start_unlocked(p_item uuid, p_mode text default 'jour')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_today date := public.today_paris(); v_cards jsonb;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Cours indisponible'; end if;
  if not exists (select 1 from public.project_enrollments where user_id = v_uid and item_id = p_item) then
    raise exception 'Inscris-toi au projet pour jouer';
  end if;
  if p_mode not in ('jour', 'revoir', 'tout', 'partiel') then raise exception 'Mode inconnu'; end if;

  with pool as (
    select n.id, n.front, n.back, n.extra, n.theme, n.slide, n.front_imgs, n.back_imgs, n.trap, n.source,
           n.position, n.created_at, c.due, c.box, c.seen, (c.note_id is null) as fresh
      from public.fc_notes n
      left join public.fc_reviews c on c.note_id = n.id and c.user_id = v_uid
     where n.item_id = p_item and n.status = 'validee'
  ), picked as (
    (select *, 0 as k from pool where p_mode in ('jour', 'revoir') and seen > 0 and due <= v_today order by due limit 80)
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

create or replace function public.io_start_unlocked(p_item uuid, p_mode text default 'jour')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_today date := public.today_paris(); v_cards jsonb;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Cours indisponible'; end if;
  if not exists (select 1 from public.project_enrollments where user_id = v_uid and item_id = p_item) then
    raise exception 'Inscris-toi au projet pour jouer';
  end if;
  if p_mode not in ('jour', 'revoir', 'tout', 'partiel') then raise exception 'Mode inconnu'; end if;

  with pool as (
    select m.id, m.image_id, m.ord, i.position, i.created_at, c.due, c.box, c.seen, (c.mask_id is null) as fresh
      from public.io_images i
      join public.io_masks m on m.image_id = i.id
      left join public.io_cards c on c.mask_id = m.id and c.user_id = v_uid
     where i.item_id = p_item and i.status = 'validee'
  ), picked as (
    (select *, 0 as k from pool where p_mode in ('jour', 'revoir') and seen > 0 and due <= v_today order by due limit 60)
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
revoke execute on function public.fc_start_unlocked(uuid, text), public.io_start_unlocked(uuid, text) from public, anon, authenticated;

create or replace function public.fc_start(p_item uuid, p_mode text default 'jour')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item); v_msg text;
begin
  if v_lock is not null then raise exception '%', public.cours_lock_msg(v_lock); end if;
  if p_mode <> 'revoir' then
    v_msg := public.proj_lock_msg(auth.uid(), p_item, 'apprendre');
    if v_msg is not null then raise exception '%', v_msg; end if;
  end if;
  return public.fc_start_unlocked(p_item, p_mode);
end $$;

create or replace function public.io_start(p_item uuid, p_mode text default 'jour')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item); v_msg text;
begin
  if v_lock is not null then raise exception '%', public.cours_lock_msg(v_lock); end if;
  if p_mode <> 'revoir' then
    v_msg := public.proj_lock_msg(auth.uid(), p_item, 'apprendre');
    if v_msg is not null then raise exception '%', v_msg; end if;
  end if;
  return public.io_start_unlocked(p_item, p_mode);
end $$;

create or replace function public.cours_start(p_item uuid, p_mode text, p_annale uuid default null, p_theme text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item); v_msg text;
begin
  if v_lock is not null then raise exception '%', public.cours_lock_msg(v_lock); end if;
  -- les révisions (à revoir, ratés, erreurs) restent toujours ouvertes
  if p_mode in ('jour', 'nouveaux', 'partiel', 'qcm') then
    v_msg := public.proj_lock_msg(auth.uid(), p_item, 'entrainer');
  elsif p_mode in ('express', 'annale') then
    v_msg := public.proj_lock_msg(auth.uid(), p_item, 'annales');
  end if;
  if v_msg is not null then raise exception '%', v_msg; end if;
  return public.cours_start_unlocked(p_item, p_mode, p_annale, p_theme);
end $$;

-- ---------------------------------------------------------------------
-- parties : flashcards, création avec invitations, « ne pas déranger »
-- ---------------------------------------------------------------------
create or replace function public.party_session_for(p_room uuid, p_user uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.party_rooms; v_sid uuid;
begin
  select * into r from public.party_rooms where id = p_room;
  insert into public.project_enrollments (user_id, item_id) values (p_user, r.item_id) on conflict do nothing;
  if r.mode = 'fc' then return null; end if;   -- les cartes vont directement dans la révision de chacun (party_grade)
  select session_id into v_sid from public.party_members where room_id = p_room and user_id = p_user;
  if v_sid is not null and exists (select 1 from public.cours_sessions where id = v_sid and questions = r.questions) then return v_sid; end if;
  if coalesce(cardinality(r.questions), 0) = 0 then return null; end if;
  insert into public.cours_sessions (user_id, item_id, mode, questions, mastery_before, rank_before)
  values (p_user, r.item_id, case when r.mode = 'annale' then 'express' else 'qcm' end, r.questions,
          (public.cours_mastery(p_user, r.item_id) ->> 'pct')::int, public.cours_rank_of(p_user, r.item_id, 'semaine'))
  returning id into v_sid;
  update public.party_members set session_id = v_sid where room_id = p_room and user_id = p_user;
  return v_sid;
end $$;

-- fin d'une partie de flashcards : +20 XP (une fois par projet) à ceux qui ont noté au moins une carte
create or replace function public.party_award(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms; u uuid; v_got int;
begin
  select * into r from public.party_rooms where id = p_room;
  if r.mode <> 'fc' then return; end if;
  for u in select distinct user_id from public.party_answers where room_id = p_room and selected && '{ok,ko}' loop
    insert into public.xp_events (user_id, item_id, kind, xp) values (u, r.item_id, 'party_fc', 20) on conflict do nothing;
    get diagnostics v_got = row_count;
    if v_got > 0 then update public.profiles set xp = xp + 20 where id = u; end if;
  end loop;
end $$;

-- passe à la phase suivante, sans délai (flashcards : pas de répartition, on retourne la carte)
create or replace function public.party_go(p_room uuid, p_to text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms;
begin
  select * into r from public.party_rooms where id = p_room for update;
  if p_to = 'repart' and r.mode = 'fc' then p_to := 'correct'; end if;
  if p_to = 'repart' then
    update public.party_rooms set phase = 'repart',
           pending = case when r.reveal = 'auto' then 'correct' end,
           phase_at = case when r.reveal = 'auto' then now() + interval '3 seconds' end where id = p_room;
  elsif p_to = 'correct' then
    update public.party_rooms set phase = 'correct', pending = null, phase_at = null where id = p_room;
    update public.party_members set ready = false where room_id = p_room;
  elsif p_to = 'next' then
    if r.idx + 1 >= coalesce(cardinality(r.questions), 0) then
      update public.party_rooms set phase = 'end', pending = null, phase_at = null where id = p_room;
      perform public.party_award(p_room);
    else
      update public.party_rooms set phase = 'question', idx = r.idx + 1, pending = null, phase_at = null where id = p_room;
      update public.party_members set ready = false where room_id = p_room;
    end if;
  elsif p_to = 'end' then
    update public.party_rooms set phase = 'end', pending = null, phase_at = null where id = p_room;
    perform public.party_award(p_room);
  end if;
  perform public.party_bump(p_room);
end $$;

drop function if exists public.party_create(uuid);
create or replace function public.party_create(p_item uuid, p_mode text default null, p_invite text[] default null)
returns text language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_code text; v_id uuid; v_mode text := p_mode; v_core jsonb; v_cur text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Cours indisponible'; end if;
  if v_mode is null then
    -- par défaut : ce que demande l'étape en cours du meneur
    v_core := public.proj_core(v_uid, p_item);
    select x ->> 'key' into v_cur from jsonb_array_elements(v_core -> 'steps') x where x ->> 'state' = 'cur' limit 1;
    v_mode := case
      when v_cur in ('decouvrir', 'apprendre') and (v_core -> 'fc' ->> 'total')::int > 0 then 'fc'
      when v_cur = 'entrainer' then 'entrainement'
      when (v_core -> 'ann' ->> 'total')::int > 0 then 'annale'
      when (v_core -> 'qcm' ->> 'total')::int > 0 then 'entrainement'
      else 'fc' end;
  end if;
  if v_mode not in ('annale', 'entrainement', 'fc') then raise exception 'Mode inconnu'; end if;
  delete from public.party_members where user_id = v_uid;   -- une seule partie à la fois
  loop
    v_code := (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') from generate_series(1, 4));
    exit when not exists (select 1 from public.party_rooms where code = v_code and phase <> 'end');
  end loop;
  insert into public.party_rooms (code, item_id, host, mode) values (v_code, p_item, v_uid, v_mode) returning id into v_id;
  insert into public.party_members (room_id, user_id, ready) values (v_id, v_uid, true);
  if p_invite is not null then
    insert into public.party_invites (room_id, user_id, invited_by)
    select v_id, p.id, v_uid from public.profiles p
     where lower(p.pseudo) in (select lower(btrim(x)) from unnest(p_invite) x) and p.id <> v_uid and not p.dnd
    on conflict do nothing;
  end if;
  return v_code;
end $$;

create or replace function public.party_start(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room); v_ids uuid[]; m record; v_msg text;
begin
  if r.host <> auth.uid() then raise exception 'Réservé au meneur'; end if;
  if r.phase <> 'lobby' then raise exception 'La partie a déjà commencé'; end if;
  v_msg := public.proj_lock_msg(auth.uid(), r.item_id, case r.mode when 'fc' then 'apprendre' when 'entrainement' then 'entrainer' else 'annales' end);
  if v_msg is not null then raise exception '% (choisis d''autres questions)', v_msg; end if;
  if r.mode = 'fc' then
    -- d'abord les cartes que le groupe a le moins vues
    select array_agg(id) into v_ids from (
      select n.id from public.fc_notes n
       where n.item_id = r.item_id and n.status = 'validee'
       order by (select count(*) from public.fc_reviews c join public.party_members pm on pm.user_id = c.user_id and pm.room_id = p_room
                  where c.note_id = n.id and c.seen > 0), random()
       limit r.qcount) t;
  else
    select array_agg(id) into v_ids from (
      select q.id from public.cours_playable(r.item_id) q
       where q.kind = r.mode
       order by (select count(*) from public.cours_cards c join public.party_members pm on pm.user_id = c.user_id and pm.room_id = p_room
                  where c.question_id = q.id and c.seen > 0), random()
       limit r.qcount) t;
  end if;
  if coalesce(cardinality(v_ids), 0) = 0 then
    raise exception '%', case r.mode when 'annale' then 'Pas encore d''annales en ligne dans ce projet'
                                     when 'fc' then 'Pas encore de flashcards en ligne dans ce projet'
                                     else 'Pas encore de QCM d''entraînement en ligne dans ce projet' end;
  end if;
  update public.party_rooms set questions = v_ids, phase = 'question', idx = 0, pending = null, phase_at = null where id = p_room;
  update public.party_members set ready = false where room_id = p_room;
  for m in select user_id from public.party_members where room_id = p_room loop
    perform public.party_session_for(p_room, m.user_id);
  end loop;
  perform public.party_bump(p_room);
end $$;

-- flashcards : chacun dit Bon ou Encore une fois la carte retournée (ça compte dans sa révision, et ça le « réarme »)
create or replace function public.party_grade(p_room uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room); v_prev text[]; v_note uuid;
begin
  if r.mode <> 'fc' or r.phase <> 'correct' then raise exception 'Pas maintenant'; end if;
  v_note := r.questions[r.idx + 1];
  select selected into v_prev from public.party_answers where room_id = p_room and idx = r.idx and user_id = auth.uid();
  insert into public.party_answers (room_id, idx, user_id, selected) values (p_room, r.idx, auth.uid(), case when p_ok then '{ok}'::text[] else '{ko}'::text[] end)
  on conflict (room_id, idx, user_id) do update set selected = excluded.selected, at = now();
  if v_prev is null or not (v_prev && '{ok,ko}') then
    perform public.fc_answer_unlocked(v_note, p_ok, false);   -- une seule fois par carte
  end if;
  update public.party_members set ready = true, last_seen = now() where room_id = p_room and user_id = auth.uid();
  perform public.party_bump(p_room);
  perform public.party_check(p_room);
end $$;

create or replace function public.party_invite(p_room uuid, p_pseudo text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room); v_to uuid; v_dnd boolean;
begin
  if r.host <> auth.uid() then raise exception 'Seul le meneur invite'; end if;
  if r.phase = 'end' then raise exception 'La partie est terminée'; end if;
  select id, dnd into v_to, v_dnd from public.profiles where lower(pseudo) = lower(btrim(p_pseudo));
  if v_to is null then raise exception 'Étudiant introuvable'; end if;
  if v_dnd then raise exception '% ne veut pas être dérangé pour l''instant', btrim(p_pseudo); end if;
  if exists (select 1 from public.party_members where room_id = p_room and user_id = v_to) then return; end if;
  insert into public.party_invites (room_id, user_id, invited_by) values (p_room, v_to, auth.uid())
  on conflict (room_id, user_id) do update set created_at = now(), invited_by = excluded.invited_by;
  perform public.party_bump(p_room);
end $$;

create or replace function public.party_my_invites()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('room', r.id, 'code', r.code, 'item', it.title, 'from', p.pseudo,
           'mode', r.mode, 'started', r.phase <> 'lobby', 'at', i.created_at) order by i.created_at desc), '[]'::jsonb)
    from public.party_invites i
    join public.party_rooms r on r.id = i.room_id and r.phase <> 'end'
    join public.ue_items it on it.id = r.item_id
    left join public.profiles p on p.id = i.invited_by
   where i.user_id = auth.uid() and i.created_at > now() - interval '15 minutes'
     and not coalesce((select dnd from public.profiles where id = auth.uid()), false)
     and not exists (select 1 from public.party_members m where m.room_id = r.id and m.user_id = auth.uid());
$$;

create or replace function public.party_friends(p_room uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('pseudo', p.pseudo, 'xp', coalesce(p.xp, 0), 'dnd', p.dnd,
             'name', public.party_name(p.id),
             'where', (select it.title from public.presence pr join public.ue_items it on it.id = pr.item_id
                        where pr.user_id = p.id and pr.at > now() - interval '3 minutes'),
             'invited', exists (select 1 from public.party_invites i where i.room_id = p_room and i.user_id = p.id and i.created_at > now() - interval '15 minutes'))
             order by p.dnd, p.pseudo)
      from public.profiles p
     where p.id <> v_uid and p.pseudo is not null and p.show_in_leaderboard
       and (exists (select 1 from public.logtime_sessions s where s.user_id = p.id and s.last_seen_at > now() - interval '3 minutes')
            or exists (select 1 from public.presence pr where pr.user_id = p.id and pr.at > now() - interval '3 minutes'))
       and not exists (select 1 from public.party_members m where m.room_id = p_room and m.user_id = p.id)), '[]'::jsonb);
end $$;

-- l'état de la partie, vu par moi (flashcards : le verso n'arrive qu'une fois la carte retournée)
create or replace function public.party_state(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); r public.party_rooms; v_q uuid; v_mine text[]; v_fc boolean;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into r from public.party_rooms where code = upper(btrim(p_code)) order by (phase <> 'end') desc, created_at desc limit 1;
  if not found then raise exception 'Aucune partie avec ce code'; end if;
  update public.party_members set last_seen = now() where room_id = r.id and user_id = v_uid;
  perform public.party_tick(r.id);
  select * into r from public.party_rooms where id = r.id;
  if not exists (select 1 from public.party_members where room_id = r.id and user_id = v_uid) then
    return jsonb_build_object('gone', true, 'phase', r.phase, 'code', r.code,
      'item', (select jsonb_build_object('id', it.id, 'title', it.title) from public.ue_items it where it.id = r.item_id));
  end if;
  v_fc := r.mode = 'fc';
  v_q := case when r.phase in ('question', 'repart', 'correct') then r.questions[r.idx + 1] end;
  select selected into v_mine from public.party_answers where room_id = r.id and idx = r.idx and user_id = v_uid;

  return jsonb_build_object(
    'room', jsonb_build_object('id', r.id, 'code', r.code, 'phase', r.phase, 'idx', r.idx, 'mode', r.mode, 'qcount', r.qcount,
      'reveal', r.reveal, 'pending', r.pending, 'rev', r.rev,
      'total', case when r.phase = 'lobby' then r.qcount else cardinality(r.questions) end,
      'in_ms', case when r.phase_at is not null then greatest(0, (extract(epoch from (r.phase_at - now())) * 1000)::int) end,
      'available', case when v_fc then (select count(*) from public.fc_notes n where n.item_id = r.item_id and n.status = 'validee')
                        else (select count(*) from public.cours_playable(r.item_id) q where q.kind = r.mode) end,
      'counts', jsonb_build_object(
        'fc', (select count(*) from public.fc_notes n where n.item_id = r.item_id and n.status = 'validee'),
        'entrainement', (select count(*) from public.cours_playable(r.item_id) q where q.kind = 'entrainement'),
        'annale', (select count(*) from public.cours_playable(r.item_id) q where q.kind = 'annale')),
      'item', (select jsonb_build_object('id', it.id, 'title', it.title) from public.ue_items it where it.id = r.item_id)),
    'me', jsonb_build_object('id', v_uid, 'host', r.host = v_uid,
      'session', (select session_id from public.party_members where room_id = r.id and user_id = v_uid)),
    'members', (select jsonb_agg(jsonb_build_object('id', m.user_id, 'pseudo', p.pseudo, 'xp', coalesce(p.xp, 0),
                   'name', public.party_name(p.id),
                   'host', m.user_id = r.host, 'ready', m.ready,
                   'answered', exists (select 1 from public.party_answers a where a.room_id = r.id and a.idx = r.idx and a.user_id = m.user_id))
                   order by m.joined_at)
                from public.party_members m join public.profiles p on p.id = m.user_id where m.room_id = r.id),
    'invited', coalesce((select jsonb_agg(p.pseudo order by i.created_at) from public.party_invites i join public.profiles p on p.id = i.user_id
                          where i.room_id = r.id and i.created_at > now() - interval '15 minutes'), '[]'::jsonb),
    'question', case when v_fc then
                   (select jsonb_build_object('id', n.id, 'stem', n.front, 'front_imgs', to_jsonb(n.front_imgs), 'single', false, 'theme', n.theme,
                      'kind', 'fc', 'options', '[]'::jsonb, 'source', 'FLASHCARD')
                      from public.fc_notes n where n.id = v_q)
                 else
                   (select jsonb_build_object('id', q.id, 'stem', q.stem, 'single', q.single, 'theme', q.theme, 'kind', q.kind,
                      'options', (select coalesce(jsonb_agg(o order by o ->> 'letter'), '[]'::jsonb) from jsonb_array_elements(q.options) o where coalesce(o ->> 'text', '') <> ''),
                      'source', case when q.kind = 'annale' then (select 'ANNALE ' || a.year || ' · ' || upper(a.label) from public.cours_annales a where a.id = q.annale_id) else 'QCM D''ENTRAÎNEMENT' end)
                    from public.questions q where q.id = v_q) end,
    'mine', coalesce(to_jsonb(v_mine), '[]'::jsonb),
    'answers', case when r.phase in ('repart', 'correct') then
                 (select coalesce(jsonb_agg(jsonb_build_object('id', a.user_id, 'pseudo', p.pseudo, 'selected', to_jsonb(a.selected),
                          'errors', case when r.phase <> 'correct' then null
                                         when v_fc then case when a.selected = '{ok}' then 0 when a.selected = '{ko}' then 1 end
                                         else public.party_errors(v_q, a.selected) end) order by p.pseudo), '[]'::jsonb)
                    from public.party_answers a join public.profiles p on p.id = a.user_id where a.room_id = r.id and a.idx = r.idx) end,
    'correction', case when r.phase <> 'correct' then null
                   when v_fc then
                     (select jsonb_build_object('correct', '[]'::jsonb, 'back', n.back, 'back_imgs', to_jsonb(n.back_imgs), 'extra', n.extra,
                        'correction', null, 'trap', n.trap, 'source', n.source, 'slide', n.slide)
                        from public.fc_notes n where n.id = v_q)
                   else
                     (select jsonb_build_object('correct', to_jsonb(q.correct), 'correction', q.correction, 'trap', q.trap, 'slide', q.slide)
                        from public.questions q where q.id = v_q) end,
    'pdf', (select storage_path from public.ue_resources where item_id = r.item_id and kind = 'pdf' and storage_path is not null
             order by (category = 'cm') desc, position limit 1),
    'summary', case when r.phase <> 'end' then null
                 when v_fc then
                   (select coalesce(jsonb_agg(jsonb_build_object('idx', t.i - 1, 'stem', n.front, 'answered', t.n, 'ok', t.ok) order by t.i), '[]'::jsonb)
                      from (select g.i, g.qid,
                                   (select count(*) from public.party_answers a where a.room_id = r.id and a.idx = g.i - 1 and a.selected && '{ok,ko}') n,
                                   (select count(*) from public.party_answers a where a.room_id = r.id and a.idx = g.i - 1 and a.selected = '{ok}') ok
                              from unnest(r.questions) with ordinality g(qid, i)) t
                      join public.fc_notes n on n.id = t.qid
                     where t.n > 0)
                 else
                   (select coalesce(jsonb_agg(jsonb_build_object('idx', t.i - 1, 'stem', q.stem, 'answered', t.n, 'ok', t.ok) order by t.i), '[]'::jsonb)
                      from (select g.i, g.qid,
                                   (select count(*) from public.party_answers a where a.room_id = r.id and a.idx = g.i - 1) n,
                                   (select count(*) from public.party_answers a where a.room_id = r.id and a.idx = g.i - 1 and public.party_errors(g.qid, a.selected) = 0) ok
                              from unnest(r.questions) with ordinality g(qid, i)) t
                      join public.questions q on q.id = t.qid
                     where t.n > 0) end);
end $$;

-- ---------------------------------------------------------------------
-- droits
-- ---------------------------------------------------------------------
revoke execute on function public.proj_core(uuid, uuid), public.proj_lock_msg(uuid, uuid, text), public.proj_streak(uuid),
  public.party_award(uuid), public.party_session_for(uuid, uuid), public.party_go(uuid, text) from public, anon, authenticated;
revoke all on function public.proj_campaign(uuid), public.party_create(uuid, text, text[]), public.party_grade(uuid, boolean),
  public.party_start(uuid), public.party_invite(uuid, text), public.party_my_invites(), public.party_friends(uuid), public.party_state(text),
  public.fc_start(uuid, text), public.io_start(uuid, text), public.cours_start(uuid, text, uuid, text) from public, anon;
grant execute on function public.proj_campaign(uuid), public.party_create(uuid, text, text[]), public.party_grade(uuid, boolean),
  public.party_start(uuid), public.party_invite(uuid, text), public.party_my_invites(), public.party_friends(uuid), public.party_state(text),
  public.fc_start(uuid, text), public.io_start(uuid, text), public.cours_start(uuid, text, uuid, text) to authenticated;
