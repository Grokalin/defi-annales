-- =====================================================================
-- 0050 · Créneaux au quart d'heure, et une correction réservée sort des disponibilités
-- • Disponibilités et réservations au quart d'heure près (une correction dure toujours 30 minutes).
-- • Réserver retire la demi-heure du planning du correcteur (et de celui de l'étudiant corrigé, qui n'est plus libre) ;
--   annuler la lui rend. Un correcteur qui se retire ne la récupère pas ; son remplaçant la perd à son tour.
-- À lancer dans Supabase › SQL Editor, après 0049. Sans danger si relancé.
-- =====================================================================

alter table public.corr_sessions add column if not exists carved uuid[] not null default '{}';   -- à qui on a pris la demi-heure

-- ajouter une disponibilité, fusionnée avec celles qu'elle touche
create or replace function public.corr_slot_add(p_user uuid, p_start timestamptz, p_end timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_s timestamptz; v_e timestamptz; v_id uuid;
begin
  if p_end <= p_start or p_end <= now() then return null; end if;
  select least(p_start, min(starts_at)), greatest(p_end, max(ends_at)) into v_s, v_e
    from public.corr_slots where user_id = p_user and starts_at <= p_end and ends_at >= p_start;
  v_s := coalesce(v_s, p_start); v_e := coalesce(v_e, p_end);
  delete from public.corr_slots where user_id = p_user and starts_at <= v_e and ends_at >= v_s;
  insert into public.corr_slots (user_id, starts_at, ends_at) values (p_user, v_s, v_e) returning id into v_id;
  return v_id;
end $$;

-- retirer un moment des disponibilités ; vrai si la personne était disponible à ce moment
create or replace function public.corr_carve(p_user uuid, p_start timestamptz, p_end timestamptz)
returns boolean language plpgsql security definer set search_path = public as $$
declare r record; v_hit boolean := false;
begin
  for r in select * from public.corr_slots where user_id = p_user and starts_at < p_end and ends_at > p_start for update loop
    v_hit := true;
    delete from public.corr_slots where id = r.id;
    if r.starts_at < p_start then insert into public.corr_slots (user_id, starts_at, ends_at) values (p_user, r.starts_at, p_start); end if;
    if r.ends_at > p_end then insert into public.corr_slots (user_id, starts_at, ends_at) values (p_user, p_end, r.ends_at); end if;
  end loop;
  return v_hit;
end $$;

-- rendre la demi-heure à ceux à qui on l'avait prise
create or replace function public.corr_uncarve(s public.corr_sessions)
returns void language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  if s.slot_at is null or s.slot_at <= now() then return; end if;
  foreach u in array coalesce(s.carved, '{}') loop
    perform public.corr_slot_add(u, s.slot_at, s.slot_at + interval '30 minutes');
  end loop;
  update public.corr_sessions set carved = '{}' where id = s.id;
end $$;

-- les corrections déjà réservées avant cette migration sortent aussi des disponibilités
do $$
declare s record; v_c boolean; v_s boolean;
begin
  for s in select * from public.corr_sessions where status = 'booked' and anon and slot_at > now() and carved = '{}' loop
    v_c := public.corr_carve(s.corrector, s.slot_at, s.slot_at + interval '30 minutes');
    v_s := public.corr_carve(s.student, s.slot_at, s.slot_at + interval '30 minutes');
    update public.corr_sessions set carved = array_remove(array[case when v_c then s.corrector end, case when v_s then s.student end], null) where id = s.id;
  end loop;
end $$;

create or replace function public.corr_slot_save(p_id uuid, p_start timestamptz, p_end timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.feature_enabled('creneaux') then raise exception 'Les créneaux de correction sont en pause'; end if;
  if p_end <= p_start or extract(epoch from p_end - p_start)::int % 900 <> 0
     or extract(epoch from p_start)::bigint % 900 <> 0 then raise exception 'Un créneau se pose au quart d''heure près'; end if;
  if p_end - p_start < interval '30 minutes' then raise exception 'Un créneau dure au moins 30 minutes, le temps d''une correction'; end if;
  if p_end - p_start > interval '12 hours' then raise exception 'Un créneau dure 12 h au plus'; end if;
  if p_end <= now() then raise exception 'Ce créneau est déjà passé'; end if;
  if p_start > now() + interval '15 days' then raise exception 'Les créneaux se posent sur les 15 prochains jours'; end if;
  if p_id is not null then
    delete from public.corr_slots where id = p_id and user_id = v_uid;
    if not found then raise exception 'Créneau introuvable'; end if;
  end if;
  v_id := public.corr_slot_add(v_uid, p_start, p_end);
  return v_id;
end $$;

create or replace function public.corr_open_times(p_item uuid, p_from timestamptz default null, p_to timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_from timestamptz; v_to timestamptz;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.feature_enabled('creneaux') then return '[]'::jsonb; end if;
  v_from := greatest(coalesce(p_from, now()), now() + interval '1 hour');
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
  if extract(epoch from p_at)::bigint % 900 <> 0 or p_at < now() + interval '1 hour' then raise exception 'Choisis un créneau à au moins une heure d''ici'; end if;
  if public.corr_busy(v_uid, p_at) then raise exception 'Tu as déjà une correction à ce moment-là'; end if;
  perform pg_advisory_xact_lock(hashtext('corr_book:' || p_at::text));
  select user_id into v_cor from public.corr_candidates(p_item, v_uid, p_at) limit 1;
  if v_cor is null then raise exception 'Ce créneau vient d''être pris : choisis-en un autre'; end if;
  update public.profiles set corr_points = corr_points - 1 where id = v_uid;
  insert into public.corr_sessions (item_id, student, slot_at, status, corrector, accepted_at, anon, carved)
  values (p_item, v_uid, p_at, 'booked', v_cor, now(), true,
          array_remove(array[case when public.corr_carve(v_cor, p_at, p_at + interval '30 minutes') then v_cor end,
                              case when public.corr_carve(v_uid, p_at, p_at + interval '30 minutes') then v_uid end], null))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.corr_cancel(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_new uuid;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found then raise exception 'Correction introuvable'; end if;
  if s.student = v_uid and s.status in ('requested', 'booked') then
    update public.corr_sessions set status = 'cancelled' where id = p_id;
    perform public.corr_uncarve(s);
    update public.profiles set corr_points = corr_points + 1 where id = v_uid;   -- point rendu
    return jsonb_build_object('done', 'cancelled');
  elsif s.corrector = v_uid and s.status = 'booked' then
    if s.anon and s.slot_at > now() + interval '20 minutes' then
      select user_id into v_new from public.corr_candidates(s.item_id, s.student, s.slot_at, v_uid) limit 1;
    end if;
    if v_new is not null then
      update public.corr_sessions set corrector = v_new, prev_corrector = v_uid, accepted_at = now(),
             carved = array_remove(array_remove(carved, v_uid), v_new)
                   || case when public.corr_carve(v_new, s.slot_at, s.slot_at + interval '30 minutes') then array[v_new] else '{}'::uuid[] end
       where id = p_id;
      return jsonb_build_object('done', 'reassigned');
    end if;
    update public.corr_sessions set status = 'requested', corrector = null, accepted_at = null, anon = false,
           carved = array_remove(carved, v_uid) where id = p_id;   -- retourne dans la file
    return jsonb_build_object('done', 'queued');
  elsif s.status = 'live' and v_uid in (s.student, s.corrector) and s.started_at < now() - interval '2 hours' then
    update public.corr_sessions set status = 'cancelled' where id = p_id;
    update public.profiles set corr_points = corr_points + 1 where id = s.student;
    return jsonb_build_object('done', 'cancelled');
  else
    raise exception 'Cette correction ne peut plus être annulée';
  end if;
end $$;

revoke all on function public.corr_slot_add(uuid, timestamptz, timestamptz), public.corr_carve(uuid, timestamptz, timestamptz),
  public.corr_uncarve(public.corr_sessions) from public, anon, authenticated;
revoke all on function public.corr_slot_save(uuid, timestamptz, timestamptz), public.corr_open_times(uuid, timestamptz, timestamptz),
  public.corr_book(uuid, timestamptz), public.corr_cancel(uuid) from public, anon;
grant execute on function public.corr_slot_save(uuid, timestamptz, timestamptz), public.corr_open_times(uuid, timestamptz, timestamptz),
  public.corr_book(uuid, timestamptz), public.corr_cancel(uuid) to authenticated;
