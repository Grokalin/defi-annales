-- =====================================================================
-- 0039 · Parties de révision à plusieurs (sans compétition)
-- Un meneur crée une partie depuis un projet et invite des étudiants en ligne (sur invitation seulement).
-- Déroulé de chaque question : question (chacun répond, peut changer d'avis) → répartition
-- (qui a coché quoi) → correction et débrief (chacun « réarme ») → question suivante.
-- Toute la logique est dans la base ; les navigateurs lisent l'état avec party_state().
-- À lancer une fois dans Supabase › SQL Editor (après 0038). Sans danger si relancé.
-- =====================================================================

create table if not exists public.party_rooms (
  id         uuid primary key default gen_random_uuid(),
  code       text not null,
  item_id    uuid not null references public.ue_items(id) on delete cascade,
  host       uuid references public.profiles(id) on delete set null,
  mode       text not null default 'annale' check (mode in ('annale', 'entrainement')),
  qcount     int  not null default 10 check (qcount between 1 and 50),
  reveal     text not null default 'auto' check (reveal in ('auto', 'host')),
  phase      text not null default 'lobby' check (phase in ('lobby', 'question', 'repart', 'correct', 'end')),
  idx        int  not null default 0,
  questions  uuid[] not null default '{}',
  pending    text check (pending in ('repart', 'correct', 'next')),   -- passage programmé…
  phase_at   timestamptz,                                              -- …à cette heure (décompte de 3 s)
  rev        bigint not null default 0,                                -- change à chaque action : les navigateurs se mettent à jour
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists party_rooms_code_live on public.party_rooms (code) where phase <> 'end';

create table if not exists public.party_members (
  room_id    uuid not null references public.party_rooms(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  joined_at  timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  ready      boolean not null default false,       -- « Prêt » dans le salon, « Réarmé » au débrief
  session_id uuid,                                 -- sa séance de révision personnelle (planning, XP)
  primary key (room_id, user_id)
);
create index if not exists party_members_user on public.party_members (user_id);

create table if not exists public.party_answers (
  room_id  uuid not null references public.party_rooms(id) on delete cascade,
  idx      int  not null,
  user_id  uuid not null references public.profiles(id) on delete cascade,
  selected text[] not null default '{}',
  at       timestamptz not null default now(),
  primary key (room_id, idx, user_id)
);

create table if not exists public.party_invites (
  room_id    uuid not null references public.party_rooms(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  invited_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index if not exists party_invites_user on public.party_invites (user_id, created_at desc);

alter table public.party_rooms   enable row level security;
alter table public.party_members enable row level security;
alter table public.party_answers enable row level security;
alter table public.party_invites enable row level security;
-- lecture directe seulement pour le temps réel : sa salle (membre) et ses invitations ; tout le reste passe par les fonctions
drop policy if exists party_rooms_read on public.party_rooms;
create policy party_rooms_read on public.party_rooms for select using (
  exists (select 1 from public.party_members m where m.room_id = party_rooms.id and m.user_id = auth.uid()));
drop policy if exists party_members_self on public.party_members;
create policy party_members_self on public.party_members for select using (user_id = auth.uid());
drop policy if exists party_invites_read on public.party_invites;
create policy party_invites_read on public.party_invites for select using (user_id = auth.uid());

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'party_rooms') then
      alter publication supabase_realtime add table public.party_rooms;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'party_invites') then
      alter publication supabase_realtime add table public.party_invites;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- outils internes
-- ---------------------------------------------------------------------
create or replace function public.party_name(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select initcap(btrim(regexp_replace(regexp_replace(split_part(u.email::text, '@', 1), '[0-9]+$', ''), '[._-]+', ' ', 'g')))
    from auth.users u where u.id = p_user;
$$;

create or replace function public.party_bump(p_room uuid)
returns void language sql security definer set search_path = public as $$
  update public.party_rooms set rev = rev + 1, updated_at = now() where id = p_room;
$$;

-- erreurs d'une réponse (même calcul que cours_answer)
create or replace function public.party_errors(p_q uuid, p_sel text[])
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.questions q, jsonb_array_elements(q.options) o
   where q.id = p_q and coalesce(o ->> 'text', '') <> ''
     and ((o ->> 'letter') = any (coalesce(p_sel, '{}'))) <> ((o ->> 'letter') = any (q.correct));
$$;

-- séance personnelle d'un membre (pour que ses réponses comptent dans sa révision espacée, comme seul)
create or replace function public.party_session_for(p_room uuid, p_user uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.party_rooms; v_sid uuid;
begin
  select * into r from public.party_rooms where id = p_room;
  select session_id into v_sid from public.party_members where room_id = p_room and user_id = p_user;
  if v_sid is not null and exists (select 1 from public.cours_sessions where id = v_sid and questions = r.questions) then return v_sid; end if;
  if coalesce(cardinality(r.questions), 0) = 0 then return null; end if;
  insert into public.project_enrollments (user_id, item_id) values (p_user, r.item_id) on conflict do nothing;
  insert into public.cours_sessions (user_id, item_id, mode, questions, mastery_before, rank_before)
  values (p_user, r.item_id, case when r.mode = 'annale' then 'express' else 'qcm' end, r.questions,
          (public.cours_mastery(p_user, r.item_id) ->> 'pct')::int, public.cours_rank_of(p_user, r.item_id, 'semaine'))
  returning id into v_sid;
  update public.party_members set session_id = v_sid where room_id = p_room and user_id = p_user;
  return v_sid;
end $$;

-- programme ou annule les passages automatiques
create or replace function public.party_check(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms; v_n int; v_ans int; v_ready int;
begin
  select * into r from public.party_rooms where id = p_room for update;
  if not found or r.phase in ('lobby', 'end') then return; end if;
  select count(*), count(*) filter (where ready) into v_n, v_ready from public.party_members where room_id = p_room;
  select count(*) into v_ans from public.party_answers a join public.party_members m on m.room_id = a.room_id and m.user_id = a.user_id
   where a.room_id = p_room and a.idx = r.idx;
  if r.phase = 'question' and r.reveal = 'auto' then
    if r.pending is null and v_n > 0 and v_ans >= v_n then
      update public.party_rooms set pending = 'repart', phase_at = now() + interval '3 seconds' where id = p_room;
    elsif r.pending = 'repart' and v_ans < v_n then
      update public.party_rooms set pending = null, phase_at = null where id = p_room;   -- quelqu'un vient d'arriver
    end if;
  elsif r.phase = 'correct' then
    if r.pending is null and v_n > 0 and v_ready >= v_n then
      update public.party_rooms set pending = 'next', phase_at = now() + interval '3 seconds' where id = p_room;
    elsif r.pending = 'next' and v_ready < v_n then
      update public.party_rooms set pending = null, phase_at = null where id = p_room;
    end if;
  end if;
end $$;

-- passe à la phase suivante, sans délai
create or replace function public.party_go(p_room uuid, p_to text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms;
begin
  select * into r from public.party_rooms where id = p_room for update;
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
    else
      update public.party_rooms set phase = 'question', idx = r.idx + 1, pending = null, phase_at = null where id = p_room;
      update public.party_members set ready = false where room_id = p_room;
    end if;
  elsif p_to = 'end' then
    update public.party_rooms set phase = 'end', pending = null, phase_at = null where id = p_room;
  end if;
  perform public.party_bump(p_room);
end $$;

-- ménage : les absents (plus de nouvelles depuis 25 s) sortent ; les décomptes échus s'appliquent
create or replace function public.party_tick(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms; v_gone int;
begin
  delete from public.party_members where room_id = p_room and last_seen < now() - interval '25 seconds';
  get diagnostics v_gone = row_count;
  select * into r from public.party_rooms where id = p_room for update;
  if not found or r.phase = 'end' then return; end if;
  if v_gone > 0 then
    if not exists (select 1 from public.party_members where room_id = p_room) then
      update public.party_rooms set phase = 'end', pending = null, phase_at = null where id = p_room;
      perform public.party_bump(p_room);
      return;
    end if;
    if not exists (select 1 from public.party_members where room_id = p_room and user_id = r.host) then
      update public.party_rooms set host = (select user_id from public.party_members where room_id = p_room order by joined_at limit 1) where id = p_room;
    end if;
    perform public.party_bump(p_room);
    perform public.party_check(p_room);
  end if;
  for i in 1..3 loop
    select * into r from public.party_rooms where id = p_room;
    exit when r.pending is null or r.phase_at > now();
    perform public.party_go(p_room, r.pending);
    perform public.party_check(p_room);
  end loop;
end $$;

create or replace function public.party_room_of(p_room uuid)
returns public.party_rooms language plpgsql security definer set search_path = public as $$
declare r public.party_rooms;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  select * into r from public.party_rooms where id = p_room;
  if not found then raise exception 'Partie introuvable'; end if;
  if not exists (select 1 from public.party_members where room_id = p_room and user_id = auth.uid()) then
    raise exception 'Tu ne fais plus partie de cette partie';
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- actions
-- ---------------------------------------------------------------------
create or replace function public.party_create(p_item uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_code text; v_id uuid; v_mode text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Cours indisponible'; end if;
  -- une seule partie à la fois
  delete from public.party_members where user_id = v_uid;
  v_mode := case when exists (select 1 from public.cours_playable(p_item) where kind = 'annale') then 'annale' else 'entrainement' end;
  loop
    v_code := (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') from generate_series(1, 4));
    exit when not exists (select 1 from public.party_rooms where code = v_code and phase <> 'end');
  end loop;
  insert into public.party_rooms (code, item_id, host, mode) values (v_code, p_item, v_uid, v_mode) returning id into v_id;
  insert into public.party_members (room_id, user_id, ready) values (v_id, v_uid, true);
  return v_code;
end $$;

create or replace function public.party_join(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); r public.party_rooms;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into r from public.party_rooms where code = upper(btrim(p_code)) and phase <> 'end' order by created_at desc limit 1;
  if not found then raise exception 'Aucune partie en cours avec ce code'; end if;
  if not exists (select 1 from public.party_members where room_id = r.id and user_id = v_uid) then
    -- on n'entre que sur invitation du meneur (aussi pour revenir après une coupure)
    if not exists (select 1 from public.party_invites where room_id = r.id and user_id = v_uid and created_at > now() - interval '15 minutes') then
      raise exception 'Il faut une invitation du meneur pour rejoindre cette partie';
    end if;
    if (select count(*) from public.party_members where room_id = r.id) >= 8 then raise exception 'La partie est complète (8 joueurs)'; end if;
    delete from public.party_members where user_id = v_uid and room_id <> r.id;   -- une seule partie à la fois
    insert into public.party_members (room_id, user_id) values (r.id, v_uid);
    if r.phase <> 'lobby' then perform public.party_session_for(r.id, v_uid); end if;
    perform public.party_bump(r.id);
    perform public.party_check(r.id);
  else
    update public.party_members set last_seen = now() where room_id = r.id and user_id = v_uid;
  end if;
  delete from public.party_invites where room_id = r.id and user_id = v_uid;
  return r.id;
end $$;

create or replace function public.party_leave(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  update public.party_members set last_seen = now() - interval '1 hour' where room_id = p_room and user_id = auth.uid();
  perform public.party_tick(p_room);
end $$;

create or replace function public.party_settings(p_room uuid, p_mode text, p_qcount int, p_reveal text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room);
begin
  if r.host <> auth.uid() then raise exception 'Réservé au meneur'; end if;
  if r.phase <> 'lobby' then raise exception 'La partie a déjà commencé'; end if;
  update public.party_rooms set mode = coalesce(p_mode, mode), qcount = coalesce(p_qcount, qcount), reveal = coalesce(p_reveal, reveal) where id = p_room;
  perform public.party_bump(p_room);
end $$;

create or replace function public.party_ready(p_room uuid, p_ready boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room);
begin
  if r.phase not in ('lobby', 'correct') then raise exception 'Pas maintenant'; end if;
  update public.party_members set ready = p_ready, last_seen = now() where room_id = p_room and user_id = auth.uid();
  perform public.party_bump(p_room);
  perform public.party_check(p_room);
end $$;

create or replace function public.party_start(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room); v_ids uuid[]; m record;
begin
  if r.host <> auth.uid() then raise exception 'Réservé au meneur'; end if;
  if r.phase <> 'lobby' then raise exception 'La partie a déjà commencé'; end if;
  -- d'abord les questions que le groupe a le moins vues
  select array_agg(id) into v_ids from (
    select q.id from public.cours_playable(r.item_id) q
     where q.kind = r.mode
     order by (select count(*) from public.cours_cards c join public.party_members pm on pm.user_id = c.user_id and pm.room_id = p_room
                where c.question_id = q.id and c.seen > 0), random()
     limit r.qcount) t;
  if coalesce(cardinality(v_ids), 0) = 0 then
    raise exception '%', case when r.mode = 'annale' then 'Pas encore d''annales en ligne dans ce projet' else 'Pas encore de QCM d''entraînement en ligne dans ce projet' end;
  end if;
  update public.party_rooms set questions = v_ids, phase = 'question', idx = 0, pending = null, phase_at = null where id = p_room;
  update public.party_members set ready = false where room_id = p_room;
  for m in select user_id from public.party_members where room_id = p_room loop
    perform public.party_session_for(p_room, m.user_id);
  end loop;
  perform public.party_bump(p_room);
end $$;

-- on peut changer de réponse jusqu'à la révélation
create or replace function public.party_answer(p_room uuid, p_selected text[])
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room);
begin
  if r.phase <> 'question' then raise exception 'Les réponses sont révélées'; end if;
  p_selected := coalesce(array(select distinct lower(x) from unnest(p_selected) x where x ~ '^[a-z]$' order by 1), '{}');
  if cardinality(p_selected) = 0 then
    delete from public.party_answers where room_id = p_room and idx = r.idx and user_id = auth.uid();
  else
    insert into public.party_answers (room_id, idx, user_id, selected) values (p_room, r.idx, auth.uid(), p_selected)
    on conflict (room_id, idx, user_id) do update set selected = excluded.selected, at = now();
  end if;
  update public.party_members set last_seen = now() where room_id = p_room and user_id = auth.uid();
  perform public.party_bump(p_room);
  perform public.party_check(p_room);
end $$;

-- le meneur : afficher la répartition, la correction, passer à la suite, terminer
create or replace function public.party_host(p_room uuid, p_action text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room);
begin
  if r.host <> auth.uid() then raise exception 'Réservé au meneur'; end if;
  if p_action = 'repart' and r.phase = 'question' then perform public.party_go(p_room, 'repart');
  elsif p_action = 'correct' and r.phase = 'repart' then perform public.party_go(p_room, 'correct');
  elsif p_action = 'next' and r.phase = 'correct' then perform public.party_go(p_room, 'next');
  elsif p_action = 'end' and r.phase <> 'end' then perform public.party_go(p_room, 'end');
  else raise exception 'Action impossible maintenant';
  end if;
  perform public.party_check(p_room);
end $$;

create or replace function public.party_invite(p_room uuid, p_pseudo text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room); v_to uuid;
begin
  if r.host <> auth.uid() then raise exception 'Seul le meneur invite'; end if;
  if r.phase = 'end' then raise exception 'La partie est terminée'; end if;
  select id into v_to from public.profiles where lower(pseudo) = lower(btrim(p_pseudo));
  if v_to is null then raise exception 'Étudiant introuvable'; end if;
  if exists (select 1 from public.party_members where room_id = p_room and user_id = v_to) then return; end if;
  insert into public.party_invites (room_id, user_id, invited_by) values (p_room, v_to, auth.uid())
  on conflict (room_id, user_id) do update set created_at = now(), invited_by = excluded.invited_by;
  perform public.party_bump(p_room);
end $$;

create or replace function public.party_decline(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.party_invites where room_id = p_room and user_id = auth.uid();
  perform public.party_bump(p_room);
end $$;

-- mes invitations en cours (moins de 15 minutes, partie pas terminée)
create or replace function public.party_my_invites()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('room', r.id, 'code', r.code, 'item', it.title, 'from', p.pseudo,
           'started', r.phase <> 'lobby', 'at', i.created_at) order by i.created_at desc), '[]'::jsonb)
    from public.party_invites i
    join public.party_rooms r on r.id = i.room_id and r.phase <> 'end'
    join public.ue_items it on it.id = r.item_id
    left join public.profiles p on p.id = i.invited_by
   where i.user_id = auth.uid() and i.created_at > now() - interval '15 minutes'
     and not exists (select 1 from public.party_members m where m.room_id = r.id and m.user_id = auth.uid());
$$;

-- étudiants connectés à inviter (hors ceux qui se cachent du classement)
create or replace function public.party_friends(p_room uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('pseudo', p.pseudo, 'xp', coalesce(p.xp, 0),
             'name', public.party_name(p.id),
             'where', (select it.title from public.presence pr join public.ue_items it on it.id = pr.item_id
                        where pr.user_id = p.id and pr.at > now() - interval '3 minutes'),
             'invited', exists (select 1 from public.party_invites i where i.room_id = p_room and i.user_id = p.id and i.created_at > now() - interval '15 minutes'))
             order by p.pseudo)
      from public.profiles p
     where p.id <> v_uid and p.pseudo is not null and p.show_in_leaderboard
       and (exists (select 1 from public.logtime_sessions s where s.user_id = p.id and s.last_seen_at > now() - interval '3 minutes')
            or exists (select 1 from public.presence pr where pr.user_id = p.id and pr.at > now() - interval '3 minutes'))
       and not exists (select 1 from public.party_members m where m.room_id = p_room and m.user_id = p.id)), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- l'état de la partie, vu par moi (réponses des autres cachées tant que ce n'est pas révélé)
-- ---------------------------------------------------------------------
create or replace function public.party_state(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); r public.party_rooms; v_q uuid; v_mine text[];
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
  v_q := case when r.phase in ('question', 'repart', 'correct') then r.questions[r.idx + 1] end;
  select selected into v_mine from public.party_answers where room_id = r.id and idx = r.idx and user_id = v_uid;

  return jsonb_build_object(
    'room', jsonb_build_object('id', r.id, 'code', r.code, 'phase', r.phase, 'idx', r.idx, 'mode', r.mode, 'qcount', r.qcount,
      'reveal', r.reveal, 'pending', r.pending, 'rev', r.rev,
      'total', case when r.phase = 'lobby' then r.qcount else cardinality(r.questions) end,
      'in_ms', case when r.phase_at is not null then greatest(0, (extract(epoch from (r.phase_at - now())) * 1000)::int) end,
      'available', (select count(*) from public.cours_playable(r.item_id) q where q.kind = r.mode),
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
    'question', (select jsonb_build_object('id', q.id, 'stem', q.stem, 'single', q.single, 'theme', q.theme, 'kind', q.kind,
                   'options', (select coalesce(jsonb_agg(o order by o ->> 'letter'), '[]'::jsonb) from jsonb_array_elements(q.options) o where coalesce(o ->> 'text', '') <> ''),
                   'source', case when q.kind = 'annale' then (select 'ANNALE ' || a.year || ' · ' || upper(a.label) from public.cours_annales a where a.id = q.annale_id) else 'QCM D''ENTRAÎNEMENT' end)
                 from public.questions q where q.id = v_q),
    'mine', coalesce(to_jsonb(v_mine), '[]'::jsonb),
    'answers', case when r.phase in ('repart', 'correct') then
                 (select coalesce(jsonb_agg(jsonb_build_object('id', a.user_id, 'pseudo', p.pseudo, 'selected', to_jsonb(a.selected),
                          'errors', case when r.phase = 'correct' then public.party_errors(v_q, a.selected) end) order by p.pseudo), '[]'::jsonb)
                    from public.party_answers a join public.profiles p on p.id = a.user_id where a.room_id = r.id and a.idx = r.idx) end,
    'correction', case when r.phase = 'correct' then
                 (select jsonb_build_object('correct', to_jsonb(q.correct), 'correction', q.correction, 'trap', q.trap, 'slide', q.slide)
                    from public.questions q where q.id = v_q) end,
    'pdf', (select storage_path from public.ue_resources where item_id = r.item_id and kind = 'pdf' and storage_path is not null
             order by (category = 'cm') desc, position limit 1),
    'summary', case when r.phase = 'end' then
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
revoke execute on function public.party_name(uuid), public.party_bump(uuid), public.party_errors(uuid, text[]), public.party_session_for(uuid, uuid),
  public.party_check(uuid), public.party_go(uuid, text), public.party_tick(uuid), public.party_room_of(uuid) from public, anon, authenticated;
revoke all on function public.party_create(uuid), public.party_join(text), public.party_leave(uuid), public.party_settings(uuid, text, int, text),
  public.party_ready(uuid, boolean), public.party_start(uuid), public.party_answer(uuid, text[]), public.party_host(uuid, text),
  public.party_invite(uuid, text), public.party_decline(uuid), public.party_my_invites(), public.party_friends(uuid), public.party_state(text) from public, anon;
grant execute on function public.party_create(uuid), public.party_join(text), public.party_leave(uuid), public.party_settings(uuid, text, int, text),
  public.party_ready(uuid, boolean), public.party_start(uuid), public.party_answer(uuid, text[]), public.party_host(uuid, text),
  public.party_invite(uuid, text), public.party_decline(uuid), public.party_my_invites(), public.party_friends(uuid), public.party_state(text) to authenticated;
grant select on public.party_rooms, public.party_invites, public.party_members to authenticated;
