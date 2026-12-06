-- =====================================================================
-- 0054 · Plus d'annulation une fois les identités révélées
-- • À partir de 15 minutes avant l'oral, ni le corrigé ni le correcteur ne peut annuler.
-- • 30 minutes après l'heure, si l'oral n'a pas commencé, chacun peut constater l'absence de l'autre :
--   correcteur absent → la correction est annulée et le corrigé récupère son point ;
--   corrigé absent → la correction est annulée et il perd son point.
-- À lancer dans Supabase › SQL Editor, après 0053. Sans danger si relancé.
-- =====================================================================

create or replace function public.corr_cancel(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_new uuid;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found then raise exception 'Correction introuvable'; end if;
  -- une fois les identités révélées (15 minutes avant), plus personne n'annule ;
  -- 30 minutes après l'heure, si l'oral n'a pas commencé, on constate l'absence
  if s.status = 'booked' and s.anon and s.slot_at is not null and now() >= s.slot_at - interval '15 minutes' then
    if now() <= s.slot_at + interval '30 minutes' then
      raise exception 'Les identités sont révélées : la correction ne peut plus être annulée';
    end if;
    if v_uid = s.student then        -- le correcteur n'est pas venu : point rendu
      update public.corr_sessions set status = 'cancelled' where id = p_id;
      update public.profiles set corr_points = corr_points + 1 where id = v_uid;
      return jsonb_build_object('done', 'absent_corrector', 'refunded', true);
    elsif v_uid = s.corrector then   -- l'étudiant n'est pas venu : il perd son point
      update public.corr_sessions set status = 'cancelled' where id = p_id;
      return jsonb_build_object('done', 'absent_student', 'refunded', false);
    end if;
    raise exception 'Cette correction ne te concerne pas';
  end if;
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

revoke all on function public.corr_cancel(uuid) from public, anon;
grant execute on function public.corr_cancel(uuid) to authenticated;
