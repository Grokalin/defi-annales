-- =====================================================================
-- 0046 · Le boss du projet
-- • Entraînement toujours ouvert : Découvrir, Apprendre, S'entraîner, Annales, dans l'ordre qu'on veut.
--   Chaque section est « faite » quand tout y a été vu au moins une fois (une annale complète pour les annales).
-- • Le boss (épreuve machine) s'ouvre quand tout a été vu : 20 questions au hasard (QCM + annales),
--   1 min 30 par question, sans retour en arrière, sans correction ni note. Vaincu à 80 %.
--   Une tentative par 24 h ; les questions ratées partent dans la révision du jour, mélangées aux autres.
-- • Les corrections par les pairs s'ouvrent quand le boss est vaincu.
-- • Nova = projet validé : l'astre ne passe en Nova (état « gold ») qu'après 3 corrections réussies.
--   C'est aussi ce qui débloque les projets suivants et compte pour franchir un anneau.
-- À lancer une fois dans Supabase › SQL Editor (après 0045). Sans danger si relancé.
-- =====================================================================

create table if not exists public.proj_boss_sessions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  item_id     uuid not null references public.ue_items(id) on delete cascade,
  questions   uuid[] not null,
  answers     jsonb not null default '[]'::jsonb,       -- une liste de lettres par question ([] = sans réponse)
  cur         int not null default 0,
  q_at        timestamptz not null default now(),       -- quand la question en cours a été montrée
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  pct         int,                                      -- jamais montré à l'étudiant
  passed      boolean,
  weak        text[]
);
create index if not exists proj_boss_user on public.proj_boss_sessions (user_id, item_id, started_at desc);
alter table public.proj_boss_sessions enable row level security;
drop policy if exists admin_all on public.proj_boss_sessions;
create policy admin_all on public.proj_boss_sessions for all using (public.is_admin()) with check (public.is_admin());

create or replace function public.proj_boss_conf()
returns jsonb language sql immutable as $$ select '{"n": 20, "per_q": 90, "grace": 4, "pass": 80, "wait_h": 24}'::jsonb $$;

-- fin d'une tentative : score caché, thèmes faibles, questions ratées dans la révision du jour
create or replace function public.proj_boss_close(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s public.proj_boss_sessions; v_ok int := 0; v_n int; k int; v_sel text[]; v_bad uuid[] := '{}'; v_pct int;
begin
  select * into s from public.proj_boss_sessions where id = p_id for update;
  if not found or s.finished_at is not null then return; end if;
  v_n := cardinality(s.questions);
  for k in 1 .. v_n loop
    v_sel := case when jsonb_array_length(s.answers) >= k
                  then array(select jsonb_array_elements_text(s.answers -> (k - 1))) else '{}'::text[] end;
    if cardinality(v_sel) > 0 and public.party_errors(s.questions[k], v_sel) = 0 then v_ok := v_ok + 1;
    else v_bad := v_bad || s.questions[k]; end if;
  end loop;
  v_pct := case when v_n = 0 then 0 else round(100.0 * v_ok / v_n) end;
  update public.proj_boss_sessions set finished_at = now(), pct = v_pct,
         passed = v_pct >= (public.proj_boss_conf() ->> 'pass')::int,
         weak = (select array_agg(t order by t) from (select distinct nullif(btrim(q.theme), '') t from public.questions q where q.id = any(v_bad)) x where t is not null)
   where id = p_id;
  -- ce qui a été raté revient aujourd'hui dans la révision, sans dire que ça vient du boss
  update public.cours_cards set due = least(due, public.today_paris()) where user_id = s.user_id and question_id = any(v_bad);
end $$;

-- le temps court même page fermée : on avance les questions dont le temps est écoulé
create or replace function public.proj_boss_tick(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s public.proj_boss_sessions; c jsonb := public.proj_boss_conf(); v_lim interval;
begin
  v_lim := make_interval(secs => (c ->> 'per_q')::int + (c ->> 'grace')::int);
  select * into s from public.proj_boss_sessions where id = p_id for update;
  if not found or s.finished_at is not null then return; end if;
  while s.cur < cardinality(s.questions) and now() > s.q_at + v_lim loop
    s.answers := s.answers || jsonb_build_array('[]'::jsonb);
    s.cur := s.cur + 1; s.q_at := s.q_at + v_lim;
  end loop;
  update public.proj_boss_sessions set answers = s.answers, cur = s.cur, q_at = s.q_at where id = p_id;
  if s.cur >= cardinality(s.questions) then perform public.proj_boss_close(p_id); end if;
end $$;

-- où j'en suis face au boss (sans rien dévoiler du score)
create or replace function public.proj_boss_info(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c jsonb := public.proj_boss_conf(); v_win timestamptz; l public.proj_boss_sessions; v_live uuid; v_next timestamptz; v_tries int;
begin
  select min(finished_at) into v_win from public.proj_boss_sessions where user_id = p_user and item_id = p_item and passed;
  select * into l from public.proj_boss_sessions where user_id = p_user and item_id = p_item and finished_at is not null
   order by finished_at desc limit 1;
  select id into v_live from public.proj_boss_sessions where user_id = p_user and item_id = p_item and finished_at is null
   order by started_at desc limit 1;
  select count(*) into v_tries from public.proj_boss_sessions where user_id = p_user and item_id = p_item;
  if v_win is null and l.finished_at is not null and l.finished_at > now() - make_interval(hours => (c ->> 'wait_h')::int) then
    v_next := l.finished_at + make_interval(hours => (c ->> 'wait_h')::int);
  end if;
  return jsonb_build_object('passed', v_win is not null, 'passed_at', v_win, 'tries', v_tries, 'live', v_live, 'next_at', v_next,
    'last', case when l.id is not null then jsonb_build_object('at', l.finished_at, 'passed', l.passed, 'weak', coalesce(to_jsonb(l.weak), '[]'::jsonb)) end,
    'n', least((c ->> 'n')::int, (select count(*) from public.cours_playable(p_item))::int),
    'per_q', (c ->> 'per_q')::int, 'pass', (c ->> 'pass')::int, 'wait_h', (c ->> 'wait_h')::int);
end $$;

-- l'état d'une tentative : la question en cours seulement, jamais la réponse
create or replace function public.proj_boss_state(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.proj_boss_sessions; c jsonb := public.proj_boss_conf(); q public.questions;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  perform public.proj_boss_tick(p_id);
  select * into s from public.proj_boss_sessions where id = p_id and user_id = v_uid;
  if not found then raise exception 'Tentative introuvable'; end if;
  if s.finished_at is null then select * into q from public.questions where id = s.questions[s.cur + 1]; end if;
  return jsonb_build_object('id', s.id, 'item', jsonb_build_object('id', s.item_id, 'title', (select title from public.ue_items where id = s.item_id)),
    'n', cardinality(s.questions), 'cur', s.cur, 'per_q', (c ->> 'per_q')::int, 'pass', (c ->> 'pass')::int,
    'left', case when s.finished_at is null then greatest(0, (c ->> 'per_q')::int - extract(epoch from now() - s.q_at)::int) end,
    'finished', s.finished_at is not null, 'passed', s.passed, 'weak', coalesce(to_jsonb(s.weak), '[]'::jsonb),
    'next_at', case when s.finished_at is not null and not coalesce(s.passed, false) then s.finished_at + make_interval(hours => (c ->> 'wait_h')::int) end,
    'question', case when q.id is not null then jsonb_build_object('stem', q.stem, 'theme', q.theme,
                  'options', (select jsonb_agg(jsonb_build_object('letter', o ->> 'letter', 'text', o ->> 'text') order by o ->> 'letter')
                                from jsonb_array_elements(q.options) o where coalesce(o ->> 'text', '') <> '')) end);
end $$;

-- lancer (ou reprendre) le combat
create or replace function public.proj_boss_start(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); c jsonb := public.proj_boss_conf(); v_core jsonb; s jsonb; b jsonb; v_id uuid; v_qs uuid[];
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not exists (select 1 from public.project_enrollments where user_id = v_uid and item_id = p_item) then raise exception 'Inscris-toi d''abord au projet'; end if;
  select id into v_id from public.proj_boss_sessions where user_id = v_uid and item_id = p_item and finished_at is null order by started_at desc limit 1;
  if v_id is not null then
    perform public.proj_boss_tick(v_id);
    if exists (select 1 from public.proj_boss_sessions where id = v_id and finished_at is null) then return public.proj_boss_state(v_id); end if;
  end if;
  v_core := public.proj_core(v_uid, p_item);
  select x into s from jsonb_array_elements(v_core -> 'steps') x where x ->> 'key' = 'finale';
  b := v_core -> 'boss';
  if (b ->> 'passed')::boolean then raise exception 'Boss déjà vaincu : passe aux corrections par les pairs'; end if;
  if s is null or s ->> 'state' = 'skip' then raise exception 'Ce projet n''a pas encore de QCM : pas de boss'; end if;
  if not (s ->> 'open')::boolean then raise exception 'Vois d''abord tout l''entraînement au moins une fois'; end if;
  if b ->> 'next_at' is not null then
    raise exception 'Prochaine tentative possible %', to_char((b ->> 'next_at')::timestamptz at time zone 'Europe/Paris', 'DD/MM à HH24"h"MI');
  end if;
  select array_agg(id) into v_qs from (select id from public.cours_playable(p_item) order by random() limit (c ->> 'n')::int) t;
  insert into public.proj_boss_sessions (user_id, item_id, questions) values (v_uid, p_item, v_qs) returning id into v_id;
  return public.proj_boss_state(v_id);
end $$;

-- répondre à la question en cours (sans retour en arrière)
create or replace function public.proj_boss_answer(p_id uuid, p_idx int, p_selected text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); s public.proj_boss_sessions;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  perform public.proj_boss_tick(p_id);
  select * into s from public.proj_boss_sessions where id = p_id and user_id = v_uid for update;
  if not found then raise exception 'Tentative introuvable'; end if;
  if s.finished_at is null and s.cur = p_idx then
    update public.proj_boss_sessions
       set answers = answers || jsonb_build_array(to_jsonb(coalesce(p_selected, '{}'::text[]))), cur = cur + 1, q_at = now()
     where id = p_id;
    if p_idx + 1 >= cardinality(s.questions) then perform public.proj_boss_close(p_id); end if;
  end if;
  return public.proj_boss_state(p_id);
end $$;

-- ---------------------------------------------------------------------
-- Nova = projet validé par les pairs
-- ---------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'cours_mastery_base') then
    alter function public.cours_mastery(uuid, uuid) rename to cours_mastery_base;
  end if;
end $$;
create or replace function public.cours_mastery(p_user uuid, p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m jsonb := public.cours_mastery_base(p_user, p_item); v_val boolean := public.corr_count(p_user, p_item) >= 3;
begin
  -- la maîtrise seule allume l'astre (éclat) ; la Nova vient avec la validation par 3 pairs
  if m ->> 'state' = 'gold' and not v_val then m := m || jsonb_build_object('state', 'bri', 'ready', true); end if;
  return m || jsonb_build_object('validated', v_val);
end $$;

-- corriger : il faut avoir vaincu le boss du projet (ou être au Bocal)
create or replace function public.corr_eligible(p_user uuid, p_item uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = p_user), false)
      or exists (select 1 from public.proj_boss_sessions where user_id = p_user and item_id = p_item and passed);
$$;

create or replace function public.proj_step_title(p_key text)
returns text language sql immutable as $$
  select case p_key when 'decouvrir' then 'Découvrir' when 'apprendre' then 'Apprendre les notions'
                    when 'entrainer' then 'S''entraîner' when 'annales' then 'Annales' when 'finale' then 'Le boss'
                    else 'Corrections par les pairs' end;
$$;


-- la page projet : entraînement ouvert, boss, corrections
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
                     else (q ->> 'total')::int + (a ->> 'total')::int = 0 end;
    v_done := case k when 'decouvrir' then (d ->> 'cm_seen')::boolean
                     when 'apprendre' then c_seen >= c_total
                     when 'entrainer' then (q ->> 'seen')::int >= (q ->> 'total')::int
                     when 'annales'   then v_ann_done >= 1
                     when 'finale'    then v_boss
                     else public.corr_count(p_user, p_item) >= 3 end;
    v_open := case k when 'finale' then v_key when 'corrections' then v_boss else true end;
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

-- côté corrigé : il faut avoir vaincu le boss pour demander
create or replace function public.corr_mine(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_today date := public.today_paris();
  v_gold boolean; v_grid int; v_counted int; v_pts int; v_open boolean; v_unrev boolean; v_last date; v_reason text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  v_gold := exists (select 1 from public.proj_boss_sessions where user_id = v_uid and item_id = p_item and passed);
  select count(*) into v_grid from public.corr_grids where item_id = p_item and active;
  v_counted := public.corr_count(v_uid, p_item);
  select coalesce(corr_points, 0) into v_pts from public.profiles where id = v_uid;
  v_open := exists (select 1 from public.corr_sessions where student = v_uid and item_id = p_item and status in ('requested', 'booked', 'live'));
  v_unrev := exists (select 1 from public.corr_sessions where student = v_uid and item_id = p_item and status = 'done' and not reviewed);
  select max((finished_at at time zone 'Europe/Paris')::date) into v_last from public.corr_sessions
   where student = v_uid and item_id = p_item and status = 'done';
  v_reason := case
    when not v_gold then 'Bats d''abord le boss du projet'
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

revoke all on function public.proj_boss_conf(), public.proj_boss_close(uuid), public.proj_boss_tick(uuid), public.proj_boss_info(uuid, uuid),
  public.cours_mastery(uuid, uuid), public.cours_mastery_base(uuid, uuid), public.corr_eligible(uuid, uuid), public.proj_core(uuid, uuid) from public, anon, authenticated;
revoke all on function public.proj_boss_state(uuid), public.proj_boss_start(uuid), public.proj_boss_answer(uuid, int, text[]), public.corr_mine(uuid) from public, anon;
grant execute on function public.proj_boss_state(uuid), public.proj_boss_start(uuid), public.proj_boss_answer(uuid, int, text[]), public.corr_mine(uuid) to authenticated;
