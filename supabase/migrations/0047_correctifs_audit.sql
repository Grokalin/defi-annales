-- =====================================================================
-- 0047 · Correctifs trouvés pendant l'audit du parcours
-- • Nova : un projet validé par 3 pairs passe en Nova même si la maîtrise espacée est encore sous le seuil
--   (le boss à 80 % et les 3 oraux valent mieux qu'une moyenne de boîtes). Avant : trophée Nova mais astre en Éclat,
--   et le projet suivant restait verrouillé.
-- • Correction bloquée en plein oral : passé 2 h, l'étudiant ou le correcteur peut l'annuler (le point est rendu),
--   sinon l'étudiant ne pouvait plus jamais redemander de correction sur ce projet.
-- À lancer dans Supabase › SQL Editor, après 0046. Sans danger si relancé.
-- =====================================================================

create or replace function public.cours_mastery(p_user uuid, p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m jsonb := public.cours_mastery_base(p_user, p_item); v_val boolean := public.corr_count(p_user, p_item) >= 3;
begin
  if v_val then return m || jsonb_build_object('state', 'gold', 'validated', true); end if;
  -- la maîtrise seule allume l'astre (éclat) ; la Nova vient avec la validation par 3 pairs
  if m ->> 'state' = 'gold' then m := m || jsonb_build_object('state', 'bri', 'ready', true); end if;
  return m || jsonb_build_object('validated', false);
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
  elsif s.status = 'live' and v_uid in (s.student, s.corrector) and s.started_at < now() - interval '2 hours' then
    update public.corr_sessions set status = 'cancelled' where id = p_id;       -- oral abandonné : on libère tout le monde
    update public.profiles set corr_points = corr_points + 1 where id = s.student;
  else
    raise exception 'Cette correction ne peut plus être annulée';
  end if;
end $$;

revoke all on function public.cours_mastery(uuid, uuid) from public, anon, authenticated;
