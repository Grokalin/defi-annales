-- =====================================================================
-- 0044 · Corrections par les pairs (comme à 42)
-- • Après l'épreuve machine (maîtrise ≥ seuil), 3 corrections orales par 3 correcteurs différents
--   valident le projet (Nova). Les tuteurs du Bocal peuvent corriger aussi.
-- • Le correcteur suit une grille de notions (question + points attendus), préparée dans le Bocal
--   (proposée à partir des flashcards). Il note chaque notion : expliquée / approximative / absente.
-- • Le résultat est verrouillé à la fin ; le corrigé doit alors évaluer son correcteur pour que la
--   correction compte. Les notions approximatives ou absentes reviennent dans sa révision du jour.
-- • Points de correction : demander coûte 1 point, corriger en rapporte 1 (+15 XP). On commence avec 3.
-- À lancer une fois dans Supabase › SQL Editor (après 0043). Sans danger si relancé.
-- =====================================================================

alter table public.profiles add column if not exists corr_points int not null default 3;

create table if not exists public.corr_grids (      -- la grille de notions d'un projet
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references public.ue_items(id) on delete cascade,
  position   int  not null default 0,
  theme      text,
  question   text not null,
  points     text[] not null default '{}',          -- les points attendus, à cocher
  source     text,
  slide      int,
  note_id    uuid references public.fc_notes(id) on delete set null,   -- la flashcard d'origine
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists corr_grids_item on public.corr_grids (item_id, position);
alter table public.corr_grids enable row level security;
drop policy if exists admin_all on public.corr_grids;
create policy admin_all on public.corr_grids for all using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.corr_grids to authenticated;

create table if not exists public.corr_sessions (   -- une correction
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references public.ue_items(id) on delete cascade,
  student     uuid not null references public.profiles(id) on delete cascade,
  corrector   uuid references public.profiles(id) on delete set null,
  status      text not null default 'requested' check (status in ('requested', 'booked', 'live', 'done', 'cancelled')),
  slot_at     timestamptz,                          -- quand le corrigé est disponible (null = dès que possible)
  grid        jsonb,                                -- les notions tirées pour cette correction (figées au départ)
  marks       jsonb not null default '{}',          -- { "0": { "m": "g|a|r", "pts": [0, 2] }, … }
  cur         int not null default 0,               -- la notion affichée au corrigé
  comment     text,
  passed      boolean,
  reviewed    boolean not null default false,
  created_at  timestamptz not null default now(),
  accepted_at timestamptz,
  started_at  timestamptz,
  finished_at timestamptz
);
create index if not exists corr_sessions_student on public.corr_sessions (student, item_id);
create index if not exists corr_sessions_open on public.corr_sessions (status, item_id);
alter table public.corr_sessions enable row level security;
drop policy if exists admin_all on public.corr_sessions;
create policy admin_all on public.corr_sessions for all using (public.is_admin()) with check (public.is_admin());

create table if not exists public.corr_reviews (    -- l'avis du corrigé sur son correcteur
  session_id  uuid primary key references public.corr_sessions(id) on delete cascade,
  rigor       smallint not null check (rigor between 1 and 4),
  clarity     smallint not null check (clarity between 1 and 4),
  respect     smallint not null check (respect between 1 and 4),
  punctuality smallint not null check (punctuality between 1 and 4),
  tags        text[] not null default '{}',
  comment     text not null,
  hidden      boolean not null default false,       -- masqué par le Bocal après signalement
  created_at  timestamptz not null default now()
);
alter table public.corr_reviews enable row level security;
drop policy if exists admin_all on public.corr_reviews;
create policy admin_all on public.corr_reviews for all using (public.is_admin()) with check (public.is_admin());

-- corrections réussies et évaluées d'un étudiant sur un projet
create or replace function public.corr_count(p_user uuid, p_item uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.corr_sessions
   where student = p_user and item_id = p_item and status = 'done' and passed and reviewed;
$$;

-- peut corriger (ou demander) : a réussi l'épreuve machine du projet, ou fait partie du Bocal
create or replace function public.corr_eligible(p_user uuid, p_item uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = p_user), false)
      or public.cours_mastery(p_user, p_item) ->> 'state' = 'gold';
$$;

-- ---------------------------------------------------------------------
-- la campagne : une 6e étape « Corrections par les pairs » après l'épreuve machine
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
  foreach k in array array['decouvrir', 'apprendre', 'entrainer', 'annales', 'finale', 'corrections'] loop
    v_skip := case k when 'decouvrir' then (d ->> 'total')::int = 0
                     when 'apprendre' then c_total = 0
                     when 'entrainer' then (q ->> 'total')::int = 0
                     when 'annales'   then (a ->> 'total')::int = 0
                     else (q ->> 'total')::int + (a ->> 'total')::int = 0 end;   -- finale et corrections : il faut des QCM ou des annales
    v_done := case k when 'decouvrir' then (d ->> 'cm_seen')::boolean
                     when 'apprendre' then c_seen >= c_total and c_ok >= ceil(c_total * 0.75)
                     when 'entrainer' then (q ->> 'seen')::int >= (q ->> 'total')::int and (q ->> 'ok')::int * 100 >= (q ->> 'total')::int * 70
                     when 'annales'   then (a ->> 'seen')::int >= (a ->> 'total')::int
                     when 'finale'    then m ->> 'state' = 'gold'
                     else public.corr_count(p_user, p_item) >= 3 end;
    if not v_skip then v_n := v_n + 1; end if;
    v_steps := v_steps || jsonb_build_object('key', k, 'n', case when v_skip then null else v_n end,
      'state', case when v_skip then 'skip' when not v_open then 'locked' when v_done then 'done' else 'cur' end,
      'done', v_done and not v_skip, 'open', v_open or v_skip);
    if not v_skip and not v_done then v_open := false; end if;
  end loop;

  return jsonb_build_object('docs', d, 'fc', f, 'io', i, 'qcm', q, 'ann', a, 'mastery', m, 'steps', v_steps,
    'cards', jsonb_build_object('total', c_total, 'seen', c_seen, 'ok', c_ok, 'need', ceil(c_total * 0.75)::int),
    'need_qcm', ceil((q ->> 'total')::int * 0.7)::int,
    'corr', public.corr_count(p_user, p_item),
    'party_fc', exists (select 1 from public.xp_events where user_id = p_user and item_id = p_item and kind = 'party_fc'));
end $$;

create or replace function public.proj_step_title(p_key text)
returns text language sql immutable as $$
  select case p_key when 'decouvrir' then 'Découvrir' when 'apprendre' then 'Apprendre les notions'
                    when 'entrainer' then 'S''entraîner' when 'annales' then 'Annales' when 'finale' then 'Épreuve machine'
                    else 'Corrections par les pairs' end;
$$;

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
      v_xp := case s ->> 'key' when 'decouvrir' then 20 when 'apprendre' then 40 when 'entrainer' then 40 when 'annales' then 60 when 'finale' then 60 when 'corrections' then 100 else 0 end;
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
                      select pa.idx, case when pa.selected && '{ok,ko}' then pa.selected = '{ok}' else public.party_errors(v_last.questions[pa.idx + 1], pa.selected) = 0 end ok
                        from public.party_answers pa where pa.room_id = v_last.id and pa.selected <> '{x}') t
                    group by t.idx having bool_or(t.ok) and bool_or(not t.ok)) g),
      'kinds', to_jsonb(public.party_kinds_of(v_last.mode, v_last.kinds)),
      'due', (select count(*) from public.fc_reviews c where c.user_id = v_uid and c.note_id = any(v_last.questions) and c.seen > 0 and c.due <= v_today)
           + (select count(*) from public.io_cards c where c.user_id = v_uid and c.mask_id = any(v_last.questions) and c.seen > 0 and c.due <= v_today)
           + (select count(*) from public.cours_cards c where c.user_id = v_uid and c.question_id = any(v_last.questions) and c.seen > 0 and c.due <= v_today));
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
      'nova', public.corr_count(v_uid, p_item) >= 3,
      'equipe', exists (select 1 from public.party_answers pa join public.party_rooms r on r.id = pa.room_id
                         where pa.user_id = v_uid and r.item_id = p_item and r.phase = 'end'),
      'meneur', (select count(*) from public.party_rooms r where r.item_id = p_item and r.host = v_uid and r.phase = 'end'
                   and exists (select 1 from public.party_answers pa where pa.room_id = r.id))));
end $$;
-- ---------------------------------------------------------------------
-- côté corrigé : où j'en suis sur ce projet
-- ---------------------------------------------------------------------
create or replace function public.corr_mine(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_today date := public.today_paris();
  v_gold boolean; v_grid int; v_counted int; v_pts int; v_open boolean; v_unrev boolean; v_last date; v_reason text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  v_gold := public.cours_mastery(v_uid, p_item) ->> 'state' = 'gold';
  select count(*) into v_grid from public.corr_grids where item_id = p_item and active;
  v_counted := public.corr_count(v_uid, p_item);
  select coalesce(corr_points, 0) into v_pts from public.profiles where id = v_uid;
  v_open := exists (select 1 from public.corr_sessions where student = v_uid and item_id = p_item and status in ('requested', 'booked', 'live'));
  v_unrev := exists (select 1 from public.corr_sessions where student = v_uid and item_id = p_item and status = 'done' and not reviewed);
  select max((finished_at at time zone 'Europe/Paris')::date) into v_last from public.corr_sessions
   where student = v_uid and item_id = p_item and status = 'done';
  v_reason := case
    when not v_gold then 'Réussis d''abord l''épreuve machine'
    when v_grid < 3 then 'La grille de notions de ce projet n''est pas encore prête'
    when v_counted >= 3 then 'Tes 3 corrections sont validées'
    when v_unrev then 'Évalue d''abord ton dernier correcteur'
    when v_open then 'Une correction est déjà en cours'
    when v_last is not null and v_last >= v_today then 'Prochaine correction possible demain : laisse au moins une journée entre deux'
    when v_pts < 1 then 'Il te faut 1 point de correction : corrige un camarade pour en gagner'
  end;
  return jsonb_build_object(
    'eligible', v_gold, 'grid', v_grid, 'counted', v_counted, 'points', v_pts,
    'can_request', v_reason is null, 'reason', v_reason,
    'sessions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'status', s.status, 'slot_at', s.slot_at, 'created_at', s.created_at, 'finished_at', s.finished_at,
        'passed', s.passed, 'reviewed', s.reviewed, 'comment', case when s.status = 'done' then s.comment end,
        'corrector', (select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id), 'bocal', p.is_admin) from public.profiles p where p.id = s.corrector),
        'tally', case when s.status = 'done' then (select jsonb_build_object(
            'g', count(*) filter (where v ->> 'm' = 'g'), 'a', count(*) filter (where v ->> 'm' = 'a'), 'r', count(*) filter (where v ->> 'm' = 'r'))
            from jsonb_each(s.marks) e(k, v)) end,
        'n', coalesce(jsonb_array_length(s.grid), 0)) order by s.created_at)
      from public.corr_sessions s where s.student = v_uid and s.item_id = p_item and s.status <> 'cancelled'), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------
-- côté correcteur : ceux qui attendent, et mes corrections à venir
-- ---------------------------------------------------------------------
create or replace function public.corr_queue()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  return jsonb_build_object(
    'points', (select coalesce(corr_points, 0) from public.profiles where id = v_uid),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'status', s.status, 'slot_at', s.slot_at,
        'item', it.title, 'item_id', it.id,
        'student', (select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id)) from public.profiles p where p.id = s.student),
        'k', public.corr_count(s.student, s.item_id) + 1) order by coalesce(s.slot_at, s.accepted_at))
      from public.corr_sessions s join public.ue_items it on it.id = s.item_id
     where s.corrector = v_uid and s.status in ('booked', 'live')), '[]'::jsonb),
    'waiting', coalesce((select jsonb_agg(t.j order by t.at) from (
      select coalesce(s.slot_at, s.created_at) at, jsonb_build_object('id', s.id, 'slot_at', s.slot_at, 'created_at', s.created_at,
        'item', it.title, 'item_id', it.id,
        'student', (select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id)) from public.profiles p where p.id = s.student),
        'k', public.corr_count(s.student, s.item_id) + 1) j
        from public.corr_sessions s join public.ue_items it on it.id = s.item_id
       where s.status = 'requested' and s.student <> v_uid
         and public.corr_eligible(v_uid, s.item_id)
         and not exists (select 1 from public.corr_sessions o where o.student = s.student and o.item_id = s.item_id
                          and o.corrector = v_uid and o.status = 'done')
       limit 30) t), '[]'::jsonb));
end $$;

create or replace function public.corr_request(p_item uuid, p_at timestamptz default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_m jsonb; v_id uuid;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  perform 1 from public.profiles where id = v_uid for update;
  v_m := public.corr_mine(p_item);
  if not (v_m ->> 'can_request')::boolean then raise exception '%', v_m ->> 'reason'; end if;
  if p_at is not null and p_at < now() - interval '5 minutes' then raise exception 'Choisis un moment à venir'; end if;
  update public.profiles set corr_points = corr_points - 1 where id = v_uid;
  insert into public.corr_sessions (item_id, student, slot_at) values (p_item, v_uid, p_at) returning id into v_id;
  return v_id;
end $$;

create or replace function public.corr_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found then raise exception 'Correction introuvable'; end if;
  if s.student = v_uid and s.status in ('requested', 'booked') then
    update public.corr_sessions set status = 'cancelled' where id = p_id;
    update public.profiles set corr_points = corr_points + 1 where id = v_uid;   -- point rendu
  elsif s.corrector = v_uid and s.status = 'booked' then
    update public.corr_sessions set status = 'requested', corrector = null, accepted_at = null where id = p_id;   -- retourne dans la file
  else
    raise exception 'Cette correction ne peut plus être annulée';
  end if;
end $$;

create or replace function public.corr_accept(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found or s.status <> 'requested' then raise exception 'Quelqu''un a déjà pris cette correction'; end if;
  if s.student = v_uid then raise exception 'Tu ne peux pas te corriger toi-même'; end if;
  if not public.corr_eligible(v_uid, s.item_id) then raise exception 'Réussis d''abord l''épreuve machine de ce projet pour le corriger'; end if;
  if exists (select 1 from public.corr_sessions o where o.student = s.student and o.item_id = s.item_id and o.corrector = v_uid and o.status = 'done') then
    raise exception 'Tu as déjà corrigé cet étudiant sur ce projet : il lui faut trois correcteurs différents';
  end if;
  update public.corr_sessions set status = 'booked', corrector = v_uid, accepted_at = now() where id = p_id;
end $$;

-- le correcteur lance l'oral : on tire jusqu'à 12 notions, d'abord celles que l'étudiant n'a pas encore eues
create or replace function public.corr_start(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_grid jsonb;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found or s.corrector is distinct from v_uid then raise exception 'Réservé au correcteur'; end if;
  if s.status = 'live' then return; end if;
  if s.status <> 'booked' then raise exception 'Cette correction n''est pas réservée'; end if;
  select jsonb_agg(jsonb_build_object('id', t.id, 'theme', t.theme, 'question', t.question, 'points', to_jsonb(t.points),
           'source', t.source, 'slide', t.slide, 'note_id', t.note_id) order by t.position, t.created_at)
    into v_grid
    from (select g.* from public.corr_grids g
           where g.item_id = s.item_id and g.active
           order by exists (select 1 from public.corr_sessions o, jsonb_array_elements(coalesce(o.grid, '[]'::jsonb)) x
                             where o.student = s.student and o.item_id = s.item_id and o.status = 'done' and x ->> 'id' = g.id::text),
                    random()
           limit 12) t;
  if coalesce(jsonb_array_length(v_grid), 0) < 3 then raise exception 'La grille de notions de ce projet n''est pas prête'; end if;
  update public.corr_sessions set status = 'live', started_at = now(), grid = v_grid, marks = '{}'::jsonb, cur = 0 where id = p_id;
end $$;

-- l'état de la correction, vu par le correcteur ou par le corrigé
create or replace function public.corr_state(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_role text; v_n int;
begin
  select * into s from public.corr_sessions where id = p_id;
  if not found then raise exception 'Correction introuvable'; end if;
  v_role := case when s.corrector = v_uid then 'corrector' when s.student = v_uid then 'student'
                 when coalesce((select is_admin from public.profiles where id = v_uid), false) then 'admin' end;
  if v_role is null then raise exception 'Cette correction ne te concerne pas'; end if;
  v_n := coalesce(jsonb_array_length(s.grid), 0);
  return jsonb_build_object(
    'id', s.id, 'role', v_role, 'status', s.status, 'slot_at', s.slot_at, 'started_at', s.started_at, 'finished_at', s.finished_at,
    'now', now(), 'n', v_n, 'cur', s.cur, 'passed', s.passed, 'reviewed', s.reviewed,
    'k', public.corr_count(s.student, s.item_id) + case when s.status = 'done' and s.passed and s.reviewed then 0 else 1 end,
    'item', (select jsonb_build_object('id', it.id, 'title', it.title) from public.ue_items it where it.id = s.item_id),
    'student', (select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id)) from public.profiles p where p.id = s.student),
    'corrector', (select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id), 'bocal', p.is_admin) from public.profiles p where p.id = s.corrector),
    'tally', (select jsonb_build_object('g', count(*) filter (where v ->> 'm' = 'g'), 'a', count(*) filter (where v ->> 'm' = 'a'),
                'r', count(*) filter (where v ->> 'm' = 'r')) from jsonb_each(s.marks) e(k, v)),
    'marks', case when v_role <> 'student' or s.status = 'done' then s.marks end,
    -- la grille : en entier pour le correcteur ; pour le corrigé, seulement la question en cours, puis tout à la fin
    'grid', case when v_role <> 'student' or s.status = 'done' then s.grid end,
    'current', case when s.status = 'live' and s.cur < v_n then jsonb_build_object('theme', s.grid -> s.cur ->> 'theme', 'question', s.grid -> s.cur ->> 'question') end,
    'comment', case when v_role <> 'student' or s.status = 'done' then s.comment end,
    'review', case when s.status = 'done' and (v_role = 'student' or s.reviewed) then
                (select jsonb_build_object('rigor', r.rigor, 'clarity', r.clarity, 'respect', r.respect, 'punctuality', r.punctuality,
                   'tags', to_jsonb(r.tags), 'comment', r.comment) from public.corr_reviews r where r.session_id = s.id) end);
end $$;

create or replace function public.corr_mark(p_id uuid, p_idx int, p_mark text, p_pts int[] default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found or s.corrector is distinct from v_uid then raise exception 'Réservé au correcteur'; end if;
  if s.status <> 'live' then raise exception 'La correction n''est pas en cours'; end if;
  if p_idx < 0 or p_idx >= jsonb_array_length(s.grid) then raise exception 'Notion inconnue'; end if;
  if p_mark is null then
    update public.corr_sessions set marks = marks - p_idx::text, cur = p_idx where id = p_id;
  elsif p_mark in ('g', 'a', 'r') then
    update public.corr_sessions set marks = marks || jsonb_build_object(p_idx::text, jsonb_build_object('m', p_mark, 'pts', to_jsonb(coalesce(p_pts, '{}'::int[])))),
           cur = p_idx where id = p_id;
  else raise exception 'Note inconnue'; end if;
end $$;

create or replace function public.corr_focus(p_id uuid, p_idx int)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.corr_sessions set cur = greatest(0, p_idx) where id = p_id and corrector = auth.uid() and status = 'live';
end $$;

-- fin de l'oral : le résultat est verrouillé ; le correcteur gagne 1 point et 15 XP ;
-- les notions approximatives ou absentes reviennent dans la révision du jour du corrigé
create or replace function public.corr_finish(p_id uuid, p_comment text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_n int; v_g int; v_a int; v_r int; v_ok boolean; v_today date := public.today_paris();
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found or s.corrector is distinct from v_uid then raise exception 'Réservé au correcteur'; end if;
  if s.status <> 'live' then raise exception 'La correction n''est pas en cours'; end if;
  v_n := jsonb_array_length(s.grid);
  select count(*) filter (where v ->> 'm' = 'g'), count(*) filter (where v ->> 'm' = 'a'), count(*) filter (where v ->> 'm' = 'r')
    into v_g, v_a, v_r from jsonb_each(s.marks) e(k, v);
  if v_g + v_a + v_r < v_n then raise exception 'Il reste % notion(s) à noter', v_n - (v_g + v_a + v_r); end if;
  if length(btrim(coalesce(p_comment, ''))) < 20 then raise exception 'Écris un commentaire d''au moins 20 caractères'; end if;
  v_ok := (v_g + v_a) * 100 >= 80 * v_n;
  update public.corr_sessions set status = 'done', finished_at = now(), comment = btrim(p_comment), passed = v_ok where id = p_id;
  update public.profiles set corr_points = corr_points + 1, xp = xp + 15 where id = v_uid;
  insert into public.xp_events (user_id, item_id, session_id, kind, xp) values (v_uid, s.item_id, s.id, 'correction', 15);
  -- les notions à retravailler (liées à une flashcard) reviennent aujourd'hui
  insert into public.fc_reviews (user_id, note_id, item_id, box, due, seen)
  select s.student, (x ->> 'note_id')::uuid, s.item_id, 0, v_today, 0
    from jsonb_array_elements(s.grid) with ordinality t(x, o)
   where x ->> 'note_id' is not null and s.marks -> (o - 1)::text ->> 'm' in ('a', 'r')
     and exists (select 1 from public.fc_notes n where n.id = (x ->> 'note_id')::uuid)
  on conflict (user_id, note_id) do update set box = 0, due = v_today;
  return jsonb_build_object('passed', v_ok, 'g', v_g, 'a', v_a, 'r', v_r, 'n', v_n);
end $$;

-- le corrigé évalue son correcteur : obligatoire pour que la correction compte
create or replace function public.corr_review(p_id uuid, p_rigor int, p_clarity int, p_respect int, p_punctuality int, p_tags text[], p_comment text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found or s.student is distinct from v_uid then raise exception 'Seul le corrigé évalue son correcteur'; end if;
  if s.status <> 'done' then raise exception 'La correction n''est pas terminée'; end if;
  if s.reviewed then raise exception 'Tu as déjà évalué ce correcteur'; end if;
  if length(btrim(coalesce(p_comment, ''))) < 20 then raise exception 'Écris un avis d''au moins 20 caractères'; end if;
  insert into public.corr_reviews (session_id, rigor, clarity, respect, punctuality, tags, comment)
  values (p_id, p_rigor, p_clarity, p_respect, p_punctuality,
          coalesce((select array_agg(t) from unnest(p_tags) t where length(t) between 1 and 40), '{}'), btrim(p_comment));
  update public.corr_sessions set reviewed = true where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- droits
-- ---------------------------------------------------------------------
revoke execute on function public.corr_count(uuid, uuid), public.corr_eligible(uuid, uuid) from public, anon, authenticated;
revoke all on function public.corr_mine(uuid), public.corr_queue(), public.corr_request(uuid, timestamptz), public.corr_cancel(uuid),
  public.corr_accept(uuid), public.corr_start(uuid), public.corr_state(uuid), public.corr_mark(uuid, int, text, int[]),
  public.corr_focus(uuid, int), public.corr_finish(uuid, text), public.corr_review(uuid, int, int, int, int, text[], text),
  public.proj_campaign(uuid) from public, anon;
grant execute on function public.corr_mine(uuid), public.corr_queue(), public.corr_request(uuid, timestamptz), public.corr_cancel(uuid),
  public.corr_accept(uuid), public.corr_start(uuid), public.corr_state(uuid), public.corr_mark(uuid, int, text, int[]),
  public.corr_focus(uuid, int), public.corr_finish(uuid, text), public.corr_review(uuid, int, int, int, int, text[], text),
  public.proj_campaign(uuid) to authenticated;
revoke execute on function public.proj_core(uuid, uuid) from public, anon, authenticated;
