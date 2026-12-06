-- =====================================================================
-- 0053 · Une heure de délai avant une correction réservée
-- • On ne propose ni n'accepte de créneau qui commence dans moins d'une heure.
-- À lancer dans Supabase › SQL Editor, après 0052. Sans danger si relancé.
-- =====================================================================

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
  insert into public.corr_sessions (item_id, student, slot_at, status, corrector, accepted_at, anon)
  values (p_item, v_uid, p_at, 'booked', v_cor, now(), true) returning id into v_id;
  return v_id;
end $$;

revoke all on function public.corr_open_times(uuid, timestamptz, timestamptz), public.corr_book(uuid, timestamptz) from public, anon;
grant execute on function public.corr_open_times(uuid, timestamptz, timestamptz), public.corr_book(uuid, timestamptz) to authenticated;
