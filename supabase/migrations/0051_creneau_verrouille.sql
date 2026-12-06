-- =====================================================================
-- 0051 · Une correction réservée verrouille le créneau du correcteur
-- • On ne découpe plus les disponibilités : la demi-heure réservée reste dans le créneau, affichée hachurée,
--   et le créneau ne peut plus être modifié de façon à la perdre (ni supprimé, ni déplacé, ni raccourci dessus).
-- • Le corrigé qui annule une correction réservée perd son point, et le correcteur ne gagne rien.
--   Le point est rendu seulement si personne n'était encore engagé (file « dès que possible »)
--   ou si le correcteur n'est pas venu (30 minutes après l'heure, oral pas commencé).
-- • Les demi-heures retirées par 0050 sont rendues aux plannings.
-- • La carte « Corrections » de l'accueil devient une fonctionnalité à part, active.
-- À lancer dans Supabase › SQL Editor, après 0050. Sans danger si relancé.
-- =====================================================================

-- la carte « Corrections » de l'accueil a sa propre fonctionnalité (l'ancienne carte « Évaluations » était une maquette)
insert into public.features (key, enabled, position) values ('corrections', true, 1) on conflict (key) do update set enabled = true;

-- rendre ce que 0050 avait découpé
do $$
declare s record; u uuid;
begin
  for s in select * from public.corr_sessions where carved <> '{}' loop
    if s.slot_at > now() then
      foreach u in array s.carved loop perform public.corr_slot_add(u, s.slot_at, s.slot_at + interval '30 minutes'); end loop;
    end if;
    update public.corr_sessions set carved = '{}' where id = s.id;
  end loop;
end $$;

-- refuse un planning qui laisserait une correction réservée sans créneau
create or replace function public.corr_slots_guard(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_at timestamptz;
begin
  select s.slot_at into v_at from public.corr_sessions s
   where s.corrector = p_user and s.anon and s.status = 'booked' and s.slot_at > now()
     and not exists (select 1 from public.corr_slots sl where sl.user_id = p_user
                      and sl.starts_at <= s.slot_at and sl.ends_at >= s.slot_at + interval '30 minutes')
   order by s.slot_at limit 1;
  if v_at is not null then
    raise exception 'Une correction est réservée le % : ce moment reste bloqué tant que l''étudiant ne l''annule pas',
      to_char(v_at at time zone 'Europe/Paris', 'DD/MM à HH24"h"MI');
  end if;
end $$;

create or replace function public.corr_slot_delete(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.corr_slots where id = p_id and user_id = auth.uid();
  perform public.corr_slots_guard(auth.uid());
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
  perform public.corr_slots_guard(v_uid);
  return v_id;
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

create or replace function public.corr_cancel(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_new uuid;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found then raise exception 'Correction introuvable'; end if;
  if s.student = v_uid and s.status in ('requested', 'booked') then
    update public.corr_sessions set status = 'cancelled' where id = p_id;
    -- le point est rendu si personne n'était engagé (file d'attente) ou si le correcteur n'est pas venu ;
    -- annuler une correction réservée fait perdre le point, et le correcteur ne gagne rien
    if s.status = 'requested' or (s.slot_at is not null and now() > s.slot_at + interval '30 minutes') then
      update public.profiles set corr_points = corr_points + 1 where id = v_uid;
      return jsonb_build_object('done', 'cancelled', 'refunded', true);
    end if;
    return jsonb_build_object('done', 'cancelled', 'refunded', false);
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
    return jsonb_build_object('done', 'cancelled', 'refunded', true);
  else
    raise exception 'Cette correction ne peut plus être annulée';
  end if;
end $$;

revoke all on function public.corr_slots_guard(uuid) from public, anon, authenticated;
revoke all on function public.corr_slot_save(uuid, timestamptz, timestamptz), public.corr_slot_delete(uuid), public.corr_book(uuid, timestamptz), public.corr_cancel(uuid) from public, anon;
grant execute on function public.corr_slot_save(uuid, timestamptz, timestamptz), public.corr_slot_delete(uuid), public.corr_book(uuid, timestamptz), public.corr_cancel(uuid) to authenticated;
