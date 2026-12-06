-- =====================================================================
-- 0048 · Ce qui manquait avant la bêta
-- • Les cartes comptent dans la maîtrise : flashcards et images à légender pèsent comme un QCM, les annales double.
-- • Un projet sans QCM (cartes seules) a son chemin vers la Nova : pas de boss, les corrections par les pairs
--   s'ouvrent quand tout l'entraînement a été vu ; ceux qui en sont là peuvent aussi corriger ce projet.
-- • corr_home : la carte Corrections de l'accueil (à corriger, à évaluer, mes demandes, projets prêts).
-- • corr_mail : l'adresse du destinataire d'un mail de correction, une seule fois par événement, au seul acteur.
-- À lancer dans Supabase › SQL Editor, après 0047. Sans danger si relancé.
-- =====================================================================

-- ---------------------------------------------------------------------
-- la maîtrise : QCM, annales (×2) et cartes, chacun selon sa boîte de révision espacée
-- ---------------------------------------------------------------------
create or replace function public.cours_mastery_base(p_user uuid, p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.cours_settings := public.cours_settings_of(p_item);
  v_pct int; v_seen int; v_last timestamptz; v_ann_total int; v_ann_seen int; v_state text;
begin
  with x as (
    select case when q.kind = 'annale' then 2 else 1 end w, c.box, c.seen, c.last_at, q.kind = 'annale' ann
      from public.cours_playable(p_item) q left join public.cours_cards c on c.question_id = q.id and c.user_id = p_user
    union all
    select 1, c.box, c.seen, c.last_at, false
      from public.fc_notes n left join public.fc_reviews c on c.note_id = n.id and c.user_id = p_user
     where n.item_id = p_item and n.status = 'validee'
    union all
    select 1, c.box, c.seen, c.last_at, false
      from public.io_images im join public.io_masks mk on mk.image_id = im.id
      left join public.io_cards c on c.mask_id = mk.id and c.user_id = p_user
     where im.item_id = p_item and im.status = 'validee')
  select coalesce(round(sum(w * (array[0, 40, 60, 80, 90, 100])[least(coalesce(box, 0), 5) + 1]) / nullif(sum(w), 0)), 0)::int,
         count(*) filter (where seen > 0), max(last_at),
         count(*) filter (where ann), count(*) filter (where ann and seen > 0)
    into v_pct, v_seen, v_last, v_ann_total, v_ann_seen
    from x;
  v_state := case
    when coalesce(v_seen, 0) = 0 then case when exists (select 1 from public.project_enrollments e where e.user_id = p_user and e.item_id = p_item) then 'app' else 'none' end
    when v_pct >= s.master and v_ann_seen >= v_ann_total then 'gold'
    when v_pct >= s.bright then 'bri'
    else 'app' end;
  return jsonb_build_object('pct', v_pct, 'state', v_state, 'seen', v_seen, 'last_at', v_last,
    'pale', v_last is not null and v_last < now() - make_interval(days => s.fade_days),
    'bright', s.bright, 'master', s.master);
end $$;

-- ---------------------------------------------------------------------
-- prêt pour les corrections : boss vaincu, ou (projet sans QCM) tout l'entraînement vu
-- ---------------------------------------------------------------------
create or replace function public.proj_peer_ready(p_user uuid, p_item uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from public.proj_boss_sessions where user_id = p_user and item_id = p_item and passed) then return true; end if;
  if exists (select 1 from public.cours_playable(p_item)) then return false; end if;
  return not exists (select 1 from jsonb_array_elements(public.proj_core(p_user, p_item) -> 'steps') x
                      where x ->> 'key' in ('decouvrir', 'apprendre', 'entrainer', 'annales') and x ->> 'state' not in ('done', 'skip'))
     and exists (select 1 from public.fc_notes where item_id = p_item and status = 'validee'
                 union all select 1 from public.io_images where item_id = p_item and status = 'validee');
end $$;

create or replace function public.corr_eligible(p_user uuid, p_item uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = p_user), false) or public.proj_peer_ready(p_user, p_item);
$$;

-- la page projet : un projet sans QCM passe directement des clés aux corrections
create or replace function public.proj_core(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := public.today_paris();
  d jsonb; f jsonb; i jsonb; q jsonb; a jsonb; m jsonb;
  v_cm uuid;
  v_steps jsonb := '[]'::jsonb; v_open boolean := true; v_n int := 0;
  k text; v_skip boolean; v_done boolean;
  c_total int; c_seen int; c_ok int; v_ann_done int; v_key boolean := true; v_boss boolean;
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

  -- une annale complète = toutes ses questions vues au moins une fois
  select count(*) into v_ann_done from (
    select x.annale_id from public.cours_playable(p_item) x left join public.cours_cards c on c.question_id = x.id and c.user_id = p_user
     where x.kind = 'annale' and x.annale_id is not null group by x.annale_id having count(*) = count(*) filter (where c.seen > 0)) t;
  v_boss := exists (select 1 from public.proj_boss_sessions where user_id = p_user and item_id = p_item and passed);

  -- les étapes : l'entraînement (découvrir, apprendre, s'entraîner, annales) est toujours ouvert ;
  -- le boss s'ouvre quand tout a été vu au moins une fois ; les corrections, quand le boss est vaincu
  foreach k in array array['decouvrir', 'apprendre', 'entrainer', 'annales', 'finale', 'corrections'] loop
    v_skip := case k when 'decouvrir' then (d ->> 'total')::int = 0
                     when 'apprendre' then c_total = 0
                     when 'entrainer' then (q ->> 'total')::int = 0
                     when 'annales'   then (a ->> 'total')::int = 0
                     when 'finale'    then (q ->> 'total')::int + (a ->> 'total')::int = 0
                     else (q ->> 'total')::int + (a ->> 'total')::int + c_total = 0 end;   -- corrections : il faut des QCM, des annales ou des cartes
    v_done := case k when 'decouvrir' then (d ->> 'cm_seen')::boolean
                     when 'apprendre' then c_seen >= c_total
                     when 'entrainer' then (q ->> 'seen')::int >= (q ->> 'total')::int
                     when 'annales'   then v_ann_done >= 1
                     when 'finale'    then v_boss
                     else public.corr_count(p_user, p_item) >= 3 end;
    v_open := case k when 'finale' then v_key
                     when 'corrections' then v_boss or ((q ->> 'total')::int + (a ->> 'total')::int = 0 and v_key)   -- sans QCM, pas de boss : les clés suffisent
                     else true end;
    if not v_skip then v_n := v_n + 1; end if;
    v_steps := v_steps || jsonb_build_object('key', k, 'n', case when v_skip then null else v_n end,
      'state', case when v_skip then 'skip' when not v_open then 'locked' when v_done then 'done' else 'cur' end,
      'done', v_done and not v_skip, 'open', v_open or v_skip);
    if k in ('decouvrir', 'apprendre', 'entrainer', 'annales') and not v_skip and not v_done then v_key := false; end if;
  end loop;

  return jsonb_build_object('docs', d, 'fc', f, 'io', i, 'qcm', q, 'ann', a, 'mastery', m, 'steps', v_steps,
    'cards', jsonb_build_object('total', c_total, 'seen', c_seen, 'ok', c_ok, 'need', c_total),
    'need_qcm', ceil((q ->> 'total')::int * 0.7)::int,
    'corr', public.corr_count(p_user, p_item),
    'ann_done', v_ann_done,
    'boss', public.proj_boss_info(p_user, p_item),
    'party_fc', exists (select 1 from public.xp_events where user_id = p_user and item_id = p_item and kind = 'party_fc'));
end $$;

-- côté corrigé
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

-- côté correcteur
create or replace function public.corr_accept(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions;
begin
  select * into s from public.corr_sessions where id = p_id for update;
  if not found or s.status <> 'requested' then raise exception 'Quelqu''un a déjà pris cette correction'; end if;
  if s.student = v_uid then raise exception 'Tu ne peux pas te corriger toi-même'; end if;
  if not public.corr_eligible(v_uid, s.item_id) then raise exception 'Pour corriger ce projet, bats d''abord son boss (ou vois tout son entraînement s''il n''a pas de boss)'; end if;
  if exists (select 1 from public.corr_sessions o where o.student = s.student and o.item_id = s.item_id and o.corrector = v_uid and o.status = 'done') then
    raise exception 'Tu as déjà corrigé cet étudiant sur ce projet : il lui faut trois correcteurs différents';
  end if;
  update public.corr_sessions set status = 'booked', corrector = v_uid, accepted_at = now() where id = p_id;
end $$;

-- ---------------------------------------------------------------------
-- la carte Corrections de l'accueil
-- ---------------------------------------------------------------------
create or replace function public.corr_home()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); q jsonb;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  q := public.corr_queue();
  return q || jsonb_build_object(
    -- mes propres corrections en cours, et celles où je dois évaluer mon correcteur
    'asked', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'status', s.status, 'slot_at', s.slot_at, 'passed', s.passed,
        'item', it.title, 'item_id', it.id,
        'corrector', (select jsonb_build_object('pseudo', p.pseudo, 'bocal', p.is_admin) from public.profiles p where p.id = s.corrector))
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

-- ---------------------------------------------------------------------
-- mails de correction : l'acteur demande l'adresse du destinataire, une fois par événement
--   accepted : le correcteur a accepté → mail à l'étudiant
--   finished : le correcteur a validé la correction → mail à l'étudiant (évaluer son correcteur)
--   reviewed : l'étudiant a évalué → mail au correcteur
-- ---------------------------------------------------------------------
alter table public.corr_sessions add column if not exists mailed text[] not null default '{}';

create or replace function public.corr_mail(p_id uuid, p_event text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.corr_sessions; v_to uuid; v_from uuid;
begin
  if v_uid is null then return null; end if;
  select * into s from public.corr_sessions where id = p_id for update;
  if not found or p_event = any(s.mailed) then return null; end if;
  if p_event = 'accepted' and s.corrector = v_uid and s.status in ('booked', 'live') then v_to := s.student; v_from := s.corrector;
  elsif p_event = 'finished' and s.corrector = v_uid and s.status = 'done' then v_to := s.student; v_from := s.corrector;
  elsif p_event = 'reviewed' and s.student = v_uid and s.reviewed then v_to := s.corrector; v_from := s.student;
  else return null; end if;
  update public.corr_sessions set mailed = mailed || p_event where id = p_id;
  return jsonb_build_object('event', p_event, 'id', s.id, 'slot_at', s.slot_at, 'passed', s.passed,
    'to', (select email from auth.users where id = v_to), 'to_name', public.party_name(v_to),
    'from_pseudo', (select pseudo from public.profiles where id = v_from),
    'item', (select title from public.ue_items where id = s.item_id), 'item_id', s.item_id);
end $$;

revoke all on function public.cours_mastery_base(uuid, uuid), public.proj_peer_ready(uuid, uuid), public.corr_eligible(uuid, uuid), public.proj_core(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.corr_home(), public.corr_mail(uuid, text), public.corr_mine(uuid), public.corr_accept(uuid) from public, anon;
grant execute on function public.corr_home(), public.corr_mail(uuid, text), public.corr_mine(uuid), public.corr_accept(uuid) to authenticated;
