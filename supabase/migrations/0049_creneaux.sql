-- =====================================================================
-- 0049 · Créneaux de correction
-- • Chaque étudiant pose ses disponibilités de correcteur sur un planning (blocs de 30 min, jusqu'à 15 jours).
-- • Le corrigé choisit un créneau libre sans savoir qui corrige ; l'intra attribue un correcteur disponible :
--   le Bocal en dernier recours, puis le moins proche (parties en commun, corrections déjà échangées),
--   puis le moins chargé de la semaine, puis au hasard.
-- • Les deux identités sont révélées 15 minutes avant l'oral, qui ne peut pas commencer avant.
-- • Sans créneau qui lui convienne, l'étudiant garde la demande « dès que possible ».
-- • Fonctionnalité « creneaux » : coupée dans le Bocal, on revient aux seules demandes « dès que possible ».
-- À lancer dans Supabase › SQL Editor, après 0048. Sans danger si relancé.
-- =====================================================================

insert into public.features (key, position) values ('creneaux', 7) on conflict (key) do nothing;

create table if not exists public.corr_slots (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists corr_slots_time on public.corr_slots (starts_at, ends_at);
create index if not exists corr_slots_user on public.corr_slots (user_id, starts_at);
alter table public.corr_slots enable row level security;
drop policy if exists admin_all on public.corr_slots;
create policy admin_all on public.corr_slots for all using (public.is_admin()) with check (public.is_admin());

alter table public.corr_sessions add column if not exists anon boolean not null default false;      -- réservée sur un créneau, à l'aveugle
alter table public.corr_sessions add column if not exists prev_corrector uuid references public.profiles(id) on delete set null;
alter table public.corr_sessions add column if not exists booked_mailed_to uuid;
create index if not exists corr_sessions_slot on public.corr_sessions (slot_at) where status in ('booked', 'live');

-- ---------------------------------------------------------------------
-- l'anonymat jusqu'à 15 minutes avant l'oral
-- ---------------------------------------------------------------------
create or replace function public.corr_hidden(s public.corr_sessions)
returns boolean language sql stable as $$
  select s.anon and s.status in ('requested', 'booked') and s.slot_at is not null and now() < s.slot_at - interval '15 minutes';
$$;
create or replace function public.corr_masked(s public.corr_sessions)
returns jsonb language sql stable as $$
  select jsonb_build_object('pseudo', null, 'name', null, 'hidden', true, 'reveal_at', s.slot_at - interval '15 minutes');
$$;

-- libre à cet instant : pas d'autre correction (comme correcteur ou corrigé) qui chevauche la demi-heure
create or replace function public.corr_busy(p_user uuid, p_at timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.corr_sessions s
                  where (s.corrector = p_user or s.student = p_user) and s.status in ('booked', 'live')
                    and s.slot_at is not null and s.slot_at > p_at - interval '30 minutes' and s.slot_at < p_at + interval '30 minutes');
$$;

-- ---------------------------------------------------------------------
-- mon planning : mes disponibilités et mes corrections prévues
-- ---------------------------------------------------------------------
create or replace function public.corr_planning(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  return jsonb_build_object(
    'on', public.feature_enabled('creneaux'), 'now', now(),
    'slots', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'start', starts_at, 'end', ends_at) order by starts_at)
                         from public.corr_slots where user_id = v_uid and ends_at > p_from and starts_at < p_to), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'start', s.slot_at, 'status', s.status,
                  'role', case when s.corrector = v_uid then 'corrector' else 'student' end,
                  'item', it.title, 'item_id', it.id, 'hidden', public.corr_hidden(s),
                  'other', case when public.corr_hidden(s) then null
                                else (select pseudo from public.profiles where id = case when s.corrector = v_uid then s.student else s.corrector end) end)
                  order by s.slot_at)
                from public.corr_sessions s join public.ue_items it on it.id = s.item_id
               where (s.corrector = v_uid or s.student = v_uid) and s.status in ('booked', 'live')
                 and s.slot_at is not null and s.slot_at >= p_from - interval '30 minutes' and s.slot_at < p_to), '[]'::jsonb),
    'hours', (select coalesce(round(sum(extract(epoch from (ends_at - greatest(starts_at, now()))) / 3600)::numeric, 1), 0)
                from public.corr_slots where user_id = v_uid and ends_at > now()));
end $$;

-- poser, déplacer ou étirer une disponibilité (fusionnée avec celles qu'elle touche)
create or replace function public.corr_slot_save(p_id uuid, p_start timestamptz, p_end timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_s timestamptz := p_start; v_e timestamptz := p_end; v_id uuid;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.feature_enabled('creneaux') then raise exception 'Les créneaux de correction sont en pause'; end if;
  if p_end <= p_start or extract(epoch from p_end - p_start)::int % 1800 <> 0
     or extract(epoch from p_start)::bigint % 1800 <> 0 then raise exception 'Un créneau se pose par demi-heures'; end if;
  if p_end - p_start > interval '12 hours' then raise exception 'Un créneau dure 12 h au plus'; end if;
  if p_end <= now() then raise exception 'Ce créneau est déjà passé'; end if;
  if p_start > now() + interval '15 days' then raise exception 'Les créneaux se posent sur les 15 prochains jours'; end if;
  if p_id is not null then
    delete from public.corr_slots where id = p_id and user_id = v_uid;
    if not found then raise exception 'Créneau introuvable'; end if;
  end if;
  select least(v_s, min(starts_at)), greatest(v_e, max(ends_at)) into v_s, v_e
    from public.corr_slots where user_id = v_uid and starts_at <= p_end and ends_at >= p_start;
  v_s := coalesce(v_s, p_start); v_e := coalesce(v_e, p_end);
  delete from public.corr_slots where user_id = v_uid and starts_at <= v_e and ends_at >= v_s;
  insert into public.corr_slots (user_id, starts_at, ends_at) values (v_uid, v_s, v_e) returning id into v_id;
  return v_id;
end $$;

create or replace function public.corr_slot_delete(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.corr_slots where id = p_id and user_id = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- les correcteurs possibles pour un étudiant, un projet, une demi-heure — du meilleur au moins bon
-- ---------------------------------------------------------------------
create or replace function public.corr_candidates(p_item uuid, p_student uuid, p_at timestamptz, p_except uuid default null)
returns table (user_id uuid) language sql stable security definer set search_path = public as $$
  with c as (
    select distinct sl.user_id from public.corr_slots sl
     where sl.starts_at <= p_at and sl.ends_at >= p_at + interval '30 minutes'
       and sl.user_id <> p_student and sl.user_id is distinct from p_except)
  select c.user_id from c join public.profiles pr on pr.id = c.user_id
   where public.corr_eligible(c.user_id, p_item)
     and not public.corr_busy(c.user_id, p_at)
     and not exists (select 1 from public.corr_sessions o where o.student = p_student and o.item_id = p_item
                      and o.corrector = c.user_id and o.status in ('done', 'booked', 'live'))
   order by pr.is_admin,                                                     -- le Bocal en dernier recours
            (select count(distinct a.room_id) from public.party_answers a join public.party_answers b on b.room_id = a.room_id
              where a.user_id = c.user_id and b.user_id = p_student)
          + 3 * (select count(*) from public.corr_sessions x where x.status = 'done'
                  and ((x.corrector = c.user_id and x.student = p_student) or (x.corrector = p_student and x.student = c.user_id))),   -- les moins proches
            (select count(*) from public.corr_sessions y where y.corrector = c.user_id and y.status in ('booked', 'live', 'done')
              and coalesce(y.slot_at, y.accepted_at) > now() - interval '7 days'),                                                  -- les moins chargés
            random();
$$;

-- les demi-heures où au moins un correcteur est libre (sans dire qui)
create or replace function public.corr_open_times(p_item uuid, p_from timestamptz default null, p_to timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_from timestamptz; v_to timestamptz;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.feature_enabled('creneaux') then return '[]'::jsonb; end if;
  v_from := greatest(coalesce(p_from, now()), now() + interval '1 hour');
  v_from := to_timestamp(ceil(extract(epoch from v_from) / 1800) * 1800);
  v_to := least(coalesce(p_to, now() + interval '15 days'), now() + interval '15 days');
  return coalesce((select jsonb_agg(t order by t) from (
    select distinct g.t from generate_series(v_from, v_to - interval '30 minutes', interval '30 minutes') g(t)
     where exists (select 1 from public.corr_slots sl where sl.starts_at <= g.t and sl.ends_at >= g.t + interval '30 minutes' and sl.user_id <> v_uid)
       and not public.corr_busy(v_uid, g.t)
       and exists (select 1 from public.corr_candidates(p_item, v_uid, g.t))) x), '[]'::jsonb);
end $$;

-- réserver un créneau : un correcteur est attribué, anonyme jusqu'à 15 minutes avant
create or replace function public.corr_book(p_item uuid, p_at timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_m jsonb; v_cor uuid; v_id uuid;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.feature_enabled('creneaux') then raise exception 'Les créneaux de correction sont en pause'; end if;
  perform 1 from public.profiles where id = v_uid for update;
  v_m := public.corr_mine(p_item);
  if not (v_m ->> 'can_request')::boolean then raise exception '%', v_m ->> 'reason'; end if;
  if extract(epoch from p_at)::bigint % 1800 <> 0 or p_at < now() + interval '1 hour' then raise exception 'Choisis un créneau à au moins une heure d''ici'; end if;
  if public.corr_busy(v_uid, p_at) then raise exception 'Tu as déjà une correction à ce moment-là'; end if;
  perform pg_advisory_xact_lock(hashtext('corr_book:' || p_at::text));
  select user_id into v_cor from public.corr_candidates(p_item, v_uid, p_at) limit 1;
  if v_cor is null then raise exception 'Ce créneau vient d''être pris : choisis-en un autre'; end if;
  update public.profiles set corr_points = corr_points - 1 where id = v_uid;
  insert into public.corr_sessions (item_id, student, slot_at, status, corrector, accepted_at, anon)
  values (p_item, v_uid, p_at, 'booked', v_cor, now(), true) returning id into v_id;
  return v_id;
end $$;

drop function if exists public.corr_cancel(uuid);
-- annuler : le corrigé récupère son point ; un correcteur qui se retire est remplacé si quelqu'un est libre
create or replace function public.corr_cancel(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_new uuid;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found then raise exception 'Correction introuvable'; end if;
  if s.student = v_uid and s.status in ('requested', 'booked') then
    update public.corr_sessions set status = 'cancelled' where id = p_id;
    update public.profiles set corr_points = corr_points + 1 where id = v_uid;   -- point rendu
    return jsonb_build_object('done', 'cancelled');
  elsif s.corrector = v_uid and s.status = 'booked' then
    if s.anon and s.slot_at > now() + interval '20 minutes' then
      select user_id into v_new from public.corr_candidates(s.item_id, s.student, s.slot_at, v_uid) limit 1;
    end if;
    if v_new is not null then
      update public.corr_sessions set corrector = v_new, prev_corrector = v_uid, accepted_at = now() where id = p_id;
      return jsonb_build_object('done', 'reassigned');
    end if;
    update public.corr_sessions set status = 'requested', corrector = null, accepted_at = null, anon = false where id = p_id;   -- retourne dans la file
    return jsonb_build_object('done', 'queued');
  elsif s.status = 'live' and v_uid in (s.student, s.corrector) and s.started_at < now() - interval '2 hours' then
    update public.corr_sessions set status = 'cancelled' where id = p_id;
    update public.profiles set corr_points = corr_points + 1 where id = s.student;
    return jsonb_build_object('done', 'cancelled');
  else
    raise exception 'Cette correction ne peut plus être annulée';
  end if;
end $$;


-- ---------------------------------------------------------------------
-- les fonctions existantes, avec l'anonymat et la fonctionnalité « creneaux »
-- ---------------------------------------------------------------------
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
    'student', case when public.corr_hidden(s) and v_role <> 'student' then public.corr_masked(s)
                    else (select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id)) from public.profiles p where p.id = s.student) end,
    'corrector', case when public.corr_hidden(s) and v_role <> 'corrector' then public.corr_masked(s)
                      else (select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id), 'bocal', p.is_admin) from public.profiles p where p.id = s.corrector) end,
    'anon', s.anon, 'reveal_at', case when s.slot_at is not null then s.slot_at - interval '15 minutes' end,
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

create or replace function public.corr_start(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_grid jsonb;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found or s.corrector is distinct from v_uid then raise exception 'Réservé au correcteur'; end if;
  if s.status = 'live' then return; end if;
  if s.status <> 'booked' then raise exception 'Cette correction n''est pas réservée'; end if;
  if s.slot_at is not null and now() < s.slot_at - interval '15 minutes' then
    raise exception 'La correction peut commencer à partir de %', to_char((s.slot_at - interval '15 minutes') at time zone 'Europe/Paris', 'DD/MM à HH24"h"MI');
  end if;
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

create or replace function public.corr_queue()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  return jsonb_build_object(
    'points', (select coalesce(corr_points, 0) from public.profiles where id = v_uid),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'status', s.status, 'slot_at', s.slot_at,
        'item', it.title, 'item_id', it.id,
        'student', case when public.corr_hidden(s) then public.corr_masked(s)
                        else (select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id)) from public.profiles p where p.id = s.student) end,
        'anon', s.anon, 'reveal_at', case when s.slot_at is not null then s.slot_at - interval '15 minutes' end,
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

create or replace function public.corr_mine(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_today date := public.today_paris();
  v_gold boolean; v_grid int; v_counted int; v_pts int; v_open boolean; v_unrev boolean; v_last date; v_reason text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  v_gold := public.proj_peer_ready(v_uid, p_item);
  select count(*) into v_grid from public.corr_grids where item_id = p_item and active;
  v_counted := public.corr_count(v_uid, p_item);
  select coalesce(corr_points, 0) into v_pts from public.profiles where id = v_uid;
  v_open := exists (select 1 from public.corr_sessions where student = v_uid and item_id = p_item and status in ('requested', 'booked', 'live'));
  v_unrev := exists (select 1 from public.corr_sessions where student = v_uid and item_id = p_item and status = 'done' and not reviewed);
  select max((finished_at at time zone 'Europe/Paris')::date) into v_last from public.corr_sessions
   where student = v_uid and item_id = p_item and status = 'done';
  v_reason := case
    when not v_gold then case when exists (select 1 from public.cours_playable(p_item)) then 'Bats d''abord le boss du projet' else 'Vois d''abord tout l''entraînement au moins une fois' end
    when v_grid < 3 then 'La grille de notions de ce projet n''est pas encore prête'
    when v_counted >= 3 then 'Tes 3 corrections sont validées'
    when v_unrev then 'Évalue d''abord ton dernier correcteur'
    when v_open then 'Une correction est déjà en cours'
    when v_last is not null and v_last >= v_today then 'Prochaine correction possible demain : laisse au moins une journée entre deux'
    when v_pts < 1 then 'Il te faut 1 point de correction : corrige un camarade pour en gagner'
  end;
  return jsonb_build_object(
    'eligible', v_gold, 'grid', v_grid, 'counted', v_counted, 'points', v_pts,
    'can_request', v_reason is null, 'reason', v_reason, 'creneaux', public.feature_enabled('creneaux'),
    'sessions', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'status', s.status, 'slot_at', s.slot_at, 'created_at', s.created_at, 'finished_at', s.finished_at,
        'passed', s.passed, 'reviewed', s.reviewed, 'comment', case when s.status = 'done' then s.comment end,
        'corrector', case when public.corr_hidden(s) then public.corr_masked(s) else (select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id), 'bocal', p.is_admin) from public.profiles p where p.id = s.corrector) end, 'anon', s.anon,
        'tally', case when s.status = 'done' then (select jsonb_build_object(
            'g', count(*) filter (where v ->> 'm' = 'g'), 'a', count(*) filter (where v ->> 'm' = 'a'), 'r', count(*) filter (where v ->> 'm' = 'r'))
            from jsonb_each(s.marks) e(k, v)) end,
        'n', coalesce(jsonb_array_length(s.grid), 0)) order by s.created_at)
      from public.corr_sessions s where s.student = v_uid and s.item_id = p_item and s.status <> 'cancelled'), '[]'::jsonb));
end $$;

create or replace function public.corr_home()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); q jsonb;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  q := public.corr_queue();
  return q || jsonb_build_object(
    'creneaux', public.feature_enabled('creneaux'),
    'avail_hours', (select coalesce(round(sum(extract(epoch from (sl.ends_at - greatest(sl.starts_at, now()))) / 3600)::numeric, 1), 0)
                      from public.corr_slots sl where sl.user_id = v_uid and sl.ends_at > now()),
    -- mes propres corrections en cours, et celles où je dois évaluer mon correcteur
    'asked', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'status', s.status, 'slot_at', s.slot_at, 'passed', s.passed,
        'item', it.title, 'item_id', it.id,
        'corrector', case when public.corr_hidden(s) then public.corr_masked(s) else (select jsonb_build_object('pseudo', p.pseudo, 'bocal', p.is_admin) from public.profiles p where p.id = s.corrector) end)
        order by case s.status when 'live' then 0 when 'done' then 1 when 'booked' then 2 else 3 end, s.created_at)
      from public.corr_sessions s join public.ue_items it on it.id = s.item_id
     where s.student = v_uid and (s.status in ('requested', 'booked', 'live') or (s.status = 'done' and not s.reviewed))), '[]'::jsonb),
    -- projets où je peux demander une correction et ne l'ai pas encore fait
    'ready', coalesce((select jsonb_agg(jsonb_build_object('item', it.title, 'item_id', it.id, 'counted', public.corr_count(v_uid, it.id)) order by it.title)
      from public.project_enrollments e join public.ue_items it on it.id = e.item_id
     where e.user_id = v_uid and public.cours_visible(it.id)
       and public.corr_count(v_uid, it.id) < 3
       and not exists (select 1 from public.corr_sessions s where s.student = v_uid and s.item_id = it.id
                        and (s.status in ('requested', 'booked', 'live') or (s.status = 'done' and not s.reviewed)))
       and exists (select 1 from public.corr_grids g where g.item_id = it.id and g.active)
       and public.proj_peer_ready(v_uid, it.id)), '[]'::jsonb));
end $$;

create or replace function public.corr_mail(p_id uuid, p_event text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_to uuid; v_from uuid;
begin
  if v_uid is null then return null; end if;
  select * into s from public.corr_sessions where id = p_id for update;
  if not found then return null; end if;
  -- un mail par événement ; « booked » repart si la correction a changé de correcteur
  if p_event = any(s.mailed) and not (p_event = 'booked' and s.corrector is distinct from s.booked_mailed_to) then return null; end if;
  if p_event = 'accepted' and s.corrector = v_uid and s.status in ('booked', 'live') then v_to := s.student; v_from := s.corrector;
  elsif p_event = 'finished' and s.corrector = v_uid and s.status = 'done' then v_to := s.student; v_from := s.corrector;
  elsif p_event = 'reviewed' and s.student = v_uid and s.reviewed then v_to := s.corrector; v_from := s.student;
  elsif p_event = 'booked' and v_uid in (s.student, s.prev_corrector) and s.status = 'booked' and s.anon then v_to := s.corrector; v_from := null;
  else return null; end if;
  update public.corr_sessions set mailed = array_append(array_remove(mailed, p_event), p_event),
         booked_mailed_to = case when p_event = 'booked' then s.corrector else booked_mailed_to end where id = p_id;
  return jsonb_build_object('event', p_event, 'id', s.id, 'slot_at', s.slot_at, 'passed', s.passed,
    'to', (select email from auth.users where id = v_to), 'to_name', public.party_name(v_to),
    'from_pseudo', case when v_from is not null then (select pseudo from public.profiles where id = v_from) end,
    'item', (select title from public.ue_items where id = s.item_id), 'item_id', s.item_id);
end $$;

revoke all on function public.corr_hidden(public.corr_sessions), public.corr_masked(public.corr_sessions), public.corr_busy(uuid, timestamptz),
  public.corr_candidates(uuid, uuid, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.corr_planning(timestamptz, timestamptz), public.corr_slot_save(uuid, timestamptz, timestamptz), public.corr_slot_delete(uuid),
  public.corr_open_times(uuid, timestamptz, timestamptz), public.corr_book(uuid, timestamptz), public.corr_cancel(uuid),
  public.corr_state(uuid), public.corr_start(uuid), public.corr_queue(), public.corr_mine(uuid), public.corr_home(), public.corr_mail(uuid, text) from public, anon;
grant execute on function public.corr_planning(timestamptz, timestamptz), public.corr_slot_save(uuid, timestamptz, timestamptz), public.corr_slot_delete(uuid),
  public.corr_open_times(uuid, timestamptz, timestamptz), public.corr_book(uuid, timestamptz), public.corr_cancel(uuid),
  public.corr_state(uuid), public.corr_start(uuid), public.corr_queue(), public.corr_mine(uuid), public.corr_home(), public.corr_mail(uuid, text) to authenticated;
