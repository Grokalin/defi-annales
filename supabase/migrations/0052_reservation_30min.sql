-- =====================================================================
-- 0052 · Réserver au moins 30 minutes à l'avance ; la grille s'ouvre à l'heure pile
-- • Un créneau se réserve au plus tard 30 minutes avant (les identités sont révélées 15 minutes avant).
-- • La correction (la grille de notions) ne peut être lancée qu'à l'heure prévue, pas avant.
-- • À la réservation, un mail part au correcteur et un autre au corrigé.
-- À lancer dans Supabase › SQL Editor, après 0051. Sans danger si relancé.
-- =====================================================================

create or replace function public.corr_open_times(p_item uuid, p_from timestamptz default null, p_to timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_from timestamptz; v_to timestamptz;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.feature_enabled('creneaux') then return '[]'::jsonb; end if;
  v_from := greatest(coalesce(p_from, now()), now() + interval '30 minutes');
  v_from := to_timestamp(ceil(extract(epoch from v_from) / 900) * 900);
  v_to := least(coalesce(p_to, now() + interval '15 days'), now() + interval '15 days');
  return coalesce((select jsonb_agg(t order by t) from (
    select distinct g.t from generate_series(v_from, v_to - interval '30 minutes', interval '15 minutes') g(t)
     where exists (select 1 from public.corr_slots sl where sl.starts_at <= g.t and sl.ends_at >= g.t + interval '30 minutes' and sl.user_id <> v_uid)
       and not public.corr_busy(v_uid, g.t)
       and exists (select 1 from public.corr_candidates(p_item, v_uid, g.t))) x), '[]'::jsonb);
end $$;

create or replace function public.corr_book(p_item uuid, p_at timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_m jsonb; v_cor uuid; v_id uuid;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.feature_enabled('creneaux') then raise exception 'Les créneaux de correction sont en pause'; end if;
  perform 1 from public.profiles where id = v_uid for update;
  v_m := public.corr_mine(p_item);
  if not (v_m ->> 'can_request')::boolean then raise exception '%', v_m ->> 'reason'; end if;
  if extract(epoch from p_at)::bigint % 900 <> 0 or p_at < now() + interval '30 minutes' then raise exception 'Choisis un créneau à au moins 30 minutes d''ici'; end if;
  if public.corr_busy(v_uid, p_at) then raise exception 'Tu as déjà une correction à ce moment-là'; end if;
  perform pg_advisory_xact_lock(hashtext('corr_book:' || p_at::text));
  select user_id into v_cor from public.corr_candidates(p_item, v_uid, p_at) limit 1;
  if v_cor is null then raise exception 'Ce créneau vient d''être pris : choisis-en un autre'; end if;
  update public.profiles set corr_points = corr_points - 1 where id = v_uid;
  insert into public.corr_sessions (item_id, student, slot_at, status, corrector, accepted_at, anon)
  values (p_item, v_uid, p_at, 'booked', v_cor, now(), true) returning id into v_id;
  return v_id;
end $$;

create or replace function public.corr_start(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_grid jsonb;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found or s.corrector is distinct from v_uid then raise exception 'Réservé au correcteur'; end if;
  if s.status = 'live' then return; end if;
  if s.status <> 'booked' then raise exception 'Cette correction n''est pas réservée'; end if;
  -- les identités sont révélées 15 minutes avant ; la grille ne s'ouvre qu'à l'heure de la correction
  if s.slot_at is not null and now() < s.slot_at then
    raise exception 'La correction commence à %', to_char(s.slot_at at time zone 'Europe/Paris', 'HH24"h"MI');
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
  elsif p_event = 'booked_student' and s.student = v_uid and s.status = 'booked' and s.anon then v_to := s.student; v_from := null;
  else return null; end if;
  update public.corr_sessions set mailed = array_append(array_remove(mailed, p_event), p_event),
         booked_mailed_to = case when p_event = 'booked' then s.corrector else booked_mailed_to end where id = p_id;
  return jsonb_build_object('event', p_event, 'id', s.id, 'slot_at', s.slot_at, 'passed', s.passed,
    'to', (select email from auth.users where id = v_to), 'to_name', public.party_name(v_to),
    'from_pseudo', case when v_from is not null then (select pseudo from public.profiles where id = v_from) end,
    'item', (select title from public.ue_items where id = s.item_id), 'item_id', s.item_id);
end $$;

revoke all on function public.corr_open_times(uuid, timestamptz, timestamptz), public.corr_book(uuid, timestamptz), public.corr_start(uuid), public.corr_mail(uuid, text) from public, anon;
grant execute on function public.corr_open_times(uuid, timestamptz, timestamptz), public.corr_book(uuid, timestamptz), public.corr_start(uuid), public.corr_mail(uuid, text) to authenticated;
