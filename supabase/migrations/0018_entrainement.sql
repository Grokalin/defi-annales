-- =====================================================================
-- Entraînement : styles des QCM, brouillons de deck (import Anki relu avant publication),
-- modes de révision (révision du jour, nouveaux, ratés, veille de partiel) et prévision des révisions.
-- À lancer une fois dans Supabase › SQL Editor (après 0017). Sans danger si relancé.
-- =====================================================================

-- ---------- style des QCM d'un projet, choisi dans le bocal ----------
alter table public.cours_settings add column if not exists card_style text not null default 'suture';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cours_settings_card_style_check') then
    alter table public.cours_settings add constraint cours_settings_card_style_check check (card_style in ('suture', 'nephron', 'papier', 'neon'));
  end if;
end $$;

-- ---------- brouillons de deck : les QCM importés restent invisibles jusqu'à la publication ----------
create table if not exists public.cours_drafts (
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references public.ue_items(id) on delete cascade,
  title      text not null,
  file_name  text,
  style      text not null default 'suture' check (style in ('suture', 'nephron', 'papier', 'neon')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cours_drafts_item on public.cours_drafts (item_id, created_at desc);
alter table public.cours_drafts enable row level security;
drop policy if exists admin_all on public.cours_drafts;
create policy admin_all on public.cours_drafts for all using (public.is_admin()) with check (public.is_admin());

alter table public.questions add column if not exists draft_id uuid references public.cours_drafts(id) on delete cascade;
create index if not exists questions_draft on public.questions (draft_id) where draft_id is not null;

-- ---------- nouveaux modes de session ----------
alter table public.cours_sessions drop constraint if exists cours_sessions_mode_check;
alter table public.cours_sessions add constraint cours_sessions_mode_check
  check (mode in ('express', 'annale', 'erreurs', 'revoir', 'qcm', 'jour', 'nouveaux', 'rates', 'partiel'));

create or replace function public.cours_playable(p_item uuid)
returns setof public.questions language sql stable security definer set search_path = public as $$
  select q.* from public.questions q
  left join public.cours_annales a on a.id = q.annale_id
  where q.item_id = p_item and q.status = 'validee' and q.format = 'qcm' and q.draft_id is null
    and jsonb_array_length(q.options) >= 2 and cardinality(q.correct) >= 1
    and (q.kind = 'entrainement' or (q.kind = 'annale' and a.published))
$$;

create or replace function public.cours_start(p_item uuid, p_mode text, p_annale uuid default null, p_theme text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  s public.cours_settings;
  v_today date := public.today_paris();
  v_ids uuid[];
  v_sid uuid;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Cours indisponible'; end if;
  if not exists (select 1 from public.project_enrollments where user_id = v_uid and item_id = p_item) then
    raise exception 'Inscris-toi au projet pour jouer';
  end if;
  s := public.cours_settings_of(p_item);

  if p_mode = 'annale' then
    select array_agg(q.id order by q.position, q.created_at) into v_ids from public.cours_playable(p_item) q where q.annale_id = p_annale;
  elsif p_mode = 'erreurs' then
    select array_agg(id) into v_ids from (
      select q.id from public.cours_playable(p_item) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
      where q.kind = 'annale' and c.seen > 0 and c.box = 0 order by random() limit 30) t;
  elsif p_mode = 'revoir' then
    select array_agg(id) into v_ids from (
      select q.id from public.cours_playable(p_item) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
      where c.seen > 0 and c.due <= v_today order by c.due, random() limit s.session_size * 2) t;
  elsif p_mode = 'jour' then
    -- révision du jour : les QCM à revoir, puis jusqu'à 10 nouveaux
    select array_agg(id) into v_ids from (
      (select q.id, 0 g, c.due::text k from public.cours_playable(p_item) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
        where q.kind = 'entrainement' and c.seen > 0 and c.due <= v_today order by c.due, random() limit s.session_size * 2)
      union all
      (select q.id, 1 g, lpad(q.position::text, 6, '0') k from public.cours_playable(p_item) q left join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
        where q.kind = 'entrainement' and coalesce(c.seen, 0) = 0 order by q.position, q.created_at limit 10)
      order by g, k) t;
  elsif p_mode = 'nouveaux' then
    select array_agg(id) into v_ids from (
      select q.id from public.cours_playable(p_item) q left join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
      where q.kind = 'entrainement' and coalesce(c.seen, 0) = 0 order by q.position, q.created_at limit s.session_size) t;
  elsif p_mode = 'rates' then
    select array_agg(id) into v_ids from (
      select q.id from public.cours_playable(p_item) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
      where q.kind = 'entrainement' and c.seen > 0 and c.last_errors > 0 order by c.last_at desc limit 30) t;
  elsif p_mode = 'partiel' then
    -- veille de partiel : tout l'entraînement, au hasard, sans toucher au planning de révision
    select array_agg(id) into v_ids from (
      select q.id from public.cours_playable(p_item) q where q.kind = 'entrainement' order by random() limit s.session_size * 3) t;
  elsif p_mode in ('express', 'qcm') then
    -- d'abord jamais vues, puis ratées, puis à revoir, puis le reste
    select array_agg(id) into v_ids from (
      select q.id from public.cours_playable(p_item) q left join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
      where q.kind = case when p_mode = 'qcm' then 'entrainement' else 'annale' end
        and (p_theme is null or coalesce(nullif(q.theme, ''), 'Général') = p_theme)
      order by case when c.question_id is null then 0 when c.box = 0 then 1 when c.due <= v_today then 2 else 3 end, random()
      limit s.session_size) t;
  else
    raise exception 'Mode inconnu';
  end if;

  if coalesce(array_length(v_ids, 1), 0) = 0 then raise exception 'Aucune question disponible pour ce mode'; end if;

  insert into public.cours_sessions (user_id, item_id, mode, annale_id, theme, questions, mastery_before, rank_before)
  values (v_uid, p_item, p_mode, p_annale, p_theme, v_ids,
          (public.cours_mastery(v_uid, p_item) ->> 'pct')::int, public.cours_rank_of(v_uid, p_item, 'semaine'))
  returning id into v_sid;

  return jsonb_build_object('session', v_sid, 'mode', p_mode,
    'pdf', (select storage_path from public.ue_resources where item_id = p_item and kind = 'pdf' and storage_path is not null
            order by (category = 'cm') desc, position limit 1),
    'pdf_title', (select title from public.ue_resources where item_id = p_item and kind = 'pdf' and storage_path is not null
            order by (category = 'cm') desc, position limit 1),
    'style', s.card_style,
    'item', (select jsonb_build_object('id', i.id, 'title', i.title, 'color', sb.color) from public.ue_items i join public.ue_subjects sb on sb.id = i.subject_id where i.id = p_item),
    'mastery', public.cours_mastery(v_uid, p_item),
    'label', case p_mode when 'annale' then (select 'Annale ' || a.year || ' · ' || a.label from public.cours_annales a where a.id = p_annale)
                         when 'erreurs' then 'Mes erreurs' when 'revoir' then 'À revoir aujourd''hui'
                         when 'qcm' then coalesce(p_theme, 'QCM d''entraînement') when 'jour' then 'Révision du jour'
                         when 'nouveaux' then 'Nouveaux QCM' when 'rates' then 'Mes QCM ratés' when 'partiel' then 'Veille de partiel'
                         else 'Session express' end,
    'questions', (select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'theme', q.theme, 'stem', q.stem, 'options', q.options,
                    'single', q.single, 'source', case when q.kind = 'annale' then (select 'ANNALE ' || a.year || ' · ' || upper(a.label) from public.cours_annales a where a.id = q.annale_id) else 'QCM D''ENTRAÎNEMENT' end)
                    order by array_position(v_ids, q.id))
                  from public.questions q where q.id = any (v_ids)));
end $$;

create or replace function public.cours_answer(p_session uuid, p_question uuid, p_selected text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_today date := public.today_paris();
  ss public.cours_sessions;
  q public.questions;
  st public.cours_settings;
  v_errors int; v_xp int := 0; v_bonus int := 0; v_box int; v_due date; v_keep boolean := false; v_got int; v_missed numeric; v_total int;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into ss from public.cours_sessions where id = p_session and user_id = v_uid for update;
  if not found then raise exception 'Session introuvable'; end if;
  if ss.finished then raise exception 'Session terminée'; end if;
  if not (p_question = any (ss.questions)) then raise exception 'Question hors session'; end if;
  if p_question = any (ss.done) then raise exception 'Déjà répondu'; end if;
  select * into q from public.questions where id = p_question;
  st := public.cours_settings_of(ss.item_id);

  p_selected := coalesce(array(select distinct lower(x) from unnest(p_selected) x order by 1), '{}');
  select count(*) into v_errors from jsonb_array_elements(q.options) o
   where ((o ->> 'letter') = any (p_selected)) <> ((o ->> 'letter') = any (q.correct));

  -- XP : une seule fois par question et par jour
  v_xp := case when v_errors = 0 then case when q.kind = 'annale' then st.xp_annale else st.xp_qcm end
               when v_errors = 1 then case when q.kind = 'annale' then 2 else 1 end else 0 end;
  if v_xp > 0 then
    insert into public.xp_events (user_id, item_id, question_id, session_id, kind, xp)
    values (v_uid, ss.item_id, p_question, p_session, 'answer', v_xp) on conflict do nothing;
    get diagnostics v_got = row_count;
    if v_got = 0 then v_xp := 0; end if;
  end if;

  -- série : 15 XP toutes les 5 bonnes réponses d'affilée
  ss.streak := case when v_errors = 0 then ss.streak + 1 else 0 end;
  if ss.streak > 0 and ss.streak % 5 = 0 then
    v_bonus := 15;
    insert into public.xp_events (user_id, item_id, session_id, kind, xp) values (v_uid, ss.item_id, p_session, 'serie', v_bonus);
  end if;

  -- révision espacée (boîtes de Leitner) : une bonne réponse ne fait monter la boîte que si la question était à revoir
  select box, due into v_box, v_due from public.cours_cards where user_id = v_uid and question_id = p_question;
  if ss.mode = 'partiel' then
    null;                                             -- veille de partiel : le planning ne bouge pas
  elsif v_errors = 0 and v_due is not null and v_due > v_today then
    v_keep := true;                                   -- réussie avant l'heure : on garde boîte et échéance
  else
    v_box := case when v_errors = 0 then least(coalesce(v_box, 0) + 1, 5)
                  when v_errors = 1 then greatest(coalesce(v_box, 0) - 1, 0) else 0 end;
    v_due := v_today + (array[1, 1, 3, 7, 14, 30])[v_box + 1];
  end if;
  if ss.mode <> 'partiel' then
    insert into public.cours_cards (user_id, question_id, item_id, box, due, seen, last_errors, last_at)
    values (v_uid, p_question, ss.item_id, coalesce(v_box, 0), v_due, 1, v_errors, now())
    on conflict (user_id, question_id) do update
      set box = excluded.box, due = excluded.due, seen = cours_cards.seen + 1, last_errors = excluded.last_errors,
          last_at = now(), item_id = excluded.item_id;
  end if;

  insert into public.answers (user_id, question_id, mode, day, selected, errors, points)
  values (v_uid, p_question, 'libre', v_today, p_selected, v_errors, v_xp);

  update public.cours_sessions
     set done = done || p_question, answered = answered + 1, correct = correct + (v_errors = 0)::int,
         partial = partial + (v_errors = 1)::int, streak = ss.streak, best_streak = greatest(best_streak, ss.streak),
         xp = xp + v_xp + v_bonus, last_at = now()
   where id = p_session;
  update public.profiles set xp = xp + v_xp + v_bonus where id = v_uid;
  -- fil d'activité : « révise Neurologie » (une fois par jour et par cours)
  perform public.push_activity(v_uid, 'revise', 0, (select left(title, 60) from public.ue_items where id = ss.item_id));

  -- part de la promo qui s'est trompée (à partir de 5 réponses)
  select count(*), avg((errors > 0)::int) into v_total, v_missed from public.answers where question_id = p_question and user_id <> v_uid;

  return jsonb_build_object('errors', v_errors, 'correct', q.correct, 'correction', q.correction, 'trap', q.trap, 'slide', q.slide,
    'xp', v_xp, 'bonus', v_bonus, 'streak', ss.streak, 'already', v_xp = 0 and v_errors <= 1,
    'promo_missed', case when v_total >= 5 then round(100 * v_missed)::int end,
    'interval', case when ss.mode <> 'partiel' and v_due is not null then v_due - v_today end,
    'mastery', (public.cours_mastery(v_uid, ss.item_id) ->> 'pct')::int,
    'total_xp', (select xp from public.profiles where id = v_uid));
end $$;

create or replace function public.cours_page(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  s public.cours_settings;
  v_today date := public.today_paris();
  v jsonb;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Cours indisponible'; end if;
  s := public.cours_settings_of(p_item);
  select jsonb_build_object(
    'item', (select jsonb_build_object('id', i.id, 'title', i.title, 'type', i.type, 'teacher', i.teacher, 'description', i.description,
                     'subject', sb.name, 'color', sb.color, 'ue_id', u.id, 'ue_code', u.code, 'ue_title', u.title)
             from public.ue_items i join public.ue_subjects sb on sb.id = i.subject_id join public.ues u on u.id = i.ue_id where i.id = p_item),
    'settings', jsonb_build_object('blocks', s.blocks, 'session_size', s.session_size, 'xp_annale', s.xp_annale, 'xp_qcm', s.xp_qcm,
                                   'bright', s.bright, 'master', s.master, 'fade_days', s.fade_days, 'welcome', s.welcome, 'style', s.card_style),
    'train', (select jsonb_build_object(
                'due', count(*) filter (where c.seen > 0 and c.due <= v_today),
                'unseen', count(*) filter (where coalesce(c.seen, 0) = 0),
                'learning', count(*) filter (where c.seen > 0 and c.box < 3),
                'acquired', count(*) filter (where c.seen > 0 and c.box >= 3),
                'missed', count(*) filter (where c.seen > 0 and c.last_errors > 0),
                'next_due', min(c.due) filter (where c.seen > 0 and c.due > v_today))
              from public.cours_playable(p_item) q left join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
              where q.kind = 'entrainement'),
    'cm', (select jsonb_build_object('id', r.id, 'title', r.title, 'storage_path', r.storage_path) from public.ue_resources r
           where r.item_id = p_item and r.kind = 'pdf' and r.storage_path is not null order by (r.category = 'cm') desc, r.position limit 1),
    'resources', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'title', r.title, 'url', r.url,
                                  'storage_path', r.storage_path, 'size', r.size_bytes, 'category', r.category) order by r.position)
                           from public.ue_resources r where r.item_id = p_item), '[]'::jsonb),
    'annales', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'year', a.year, 'label', a.label,
                                  'total', (select count(*) from public.cours_playable(p_item) q where q.annale_id = a.id),
                                  'seen', (select count(*) from public.cours_playable(p_item) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid where q.annale_id = a.id and c.seen > 0),
                                  'best', (select max(round(100.0 * cs.correct / nullif(cs.answered, 0)))::int from public.cours_sessions cs
                                           where cs.user_id = v_uid and cs.mode = 'annale' and cs.annale_id = a.id and cs.answered >= 3))
                                  order by a.position, a.year desc)
                         from public.cours_annales a where a.item_id = p_item and a.published), '[]'::jsonb),
    'errors', (select count(*) from public.cours_playable(p_item) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
               where q.kind = 'annale' and c.seen > 0 and c.box = 0),
    'due', (select count(*) from public.cours_playable(p_item) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
            where c.seen > 0 and c.due <= v_today),
    'counts', jsonb_build_object(
       'annale', (select count(*) from public.cours_playable(p_item) q where q.kind = 'annale'),
       'qcm', (select count(*) from public.cours_playable(p_item) q where q.kind = 'entrainement')),
    'themes', coalesce((select jsonb_agg(jsonb_build_object('theme', t.theme, 'total', t.total, 'mastered', t.mastered,
                                  'acquired', t.acquired, 'learning', t.learning, 'slide_min', t.smin, 'slide_max', t.smax) order by t.total desc)
                        from (select coalesce(nullif(q.theme, ''), 'Général') theme, count(*) total,
                                     count(c.question_id) filter (where c.box >= 2) mastered,
                                     count(c.question_id) filter (where c.seen > 0 and c.box >= 3) acquired,
                                     count(c.question_id) filter (where c.seen > 0 and c.box < 3) learning,
                                     min(q.slide) smin, max(q.slide) smax
                              from public.cours_playable(p_item) q left join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
                              where q.kind = 'entrainement' group by 1) t), '[]'::jsonb),
    'tombe', coalesce((select jsonb_agg(jsonb_build_object('theme', t.theme, 'n', t.n) order by t.n desc)
                       from (select q.theme, count(*) n from public.cours_playable(p_item) q
                             where q.kind = 'annale' and coalesce(q.theme, '') <> '' group by 1 order by 2 desc limit 6) t), '[]'::jsonb),
    'mastery', public.cours_mastery(v_uid, p_item),
    'xp_here', (select coalesce(sum(xp), 0) from public.xp_events where user_id = v_uid and item_id = p_item),
    'seconds_here', (select coalesce(sum(least(extract(epoch from (last_at - started_at)), 3600)), 0)::int from public.cours_sessions where user_id = v_uid and item_id = p_item),
    'live', (select count(distinct user_id) from public.cours_sessions where item_id = p_item and last_at > now() - interval '10 minutes'),
    'opened', (select count(distinct user_id) from public.cours_sessions where item_id = p_item),
    'ranking', public.cours_ranking(p_item, 'semaine'),
    'enrolled', exists (select 1 from public.project_enrollments where user_id = v_uid and item_id = p_item),
    'enrolled_count', (select count(*) from public.project_enrollments where item_id = p_item))
  into v;
  return v;
end $$;

-- Révisions prévues les 7 prochains jours (pour le bilan de séance)
create or replace function public.cours_forecast(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_today date := public.today_paris();
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  return (select jsonb_agg(jsonb_build_object('day', d::date, 'n',
            (select count(*) from public.cours_playable(p_item) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
              where c.seen > 0 and c.due = d::date)) order by d)
          from generate_series(v_today + 1, v_today + 7, interval '1 day') d);
end $$;

-- Publie un brouillon : ses QCM deviennent jouables, ses années d'annale passent en ligne, son style devient celui du projet
create or replace function public.bocal_publish_draft(p_draft uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.cours_drafts; v_bad int; v_n int;
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  select * into d from public.cours_drafts where id = p_draft for update;
  if not found then raise exception 'Brouillon introuvable'; end if;
  select count(*) into v_bad from public.questions q
   where q.draft_id = p_draft and (btrim(q.stem) = '' or jsonb_array_length(q.options) < 2 or cardinality(q.correct) = 0
     or exists (select 1 from jsonb_array_elements(q.options) o where btrim(coalesce(o ->> 'text', '')) = ''));
  if v_bad > 0 then raise exception '% QCM à corriger avant publication', v_bad; end if;
  update public.cours_annales set published = true
   where id in (select distinct annale_id from public.questions where draft_id = p_draft and annale_id is not null);
  update public.questions set draft_id = null, status = 'validee' where draft_id = p_draft;
  get diagnostics v_n = row_count;
  perform public.cours_settings_of(d.item_id);
  update public.cours_settings set card_style = d.style, updated_at = now() where item_id = d.item_id;
  delete from public.cours_drafts where id = p_draft;
  return jsonb_build_object('published', v_n, 'style', d.style);
end $$;

revoke execute on function public.cours_forecast(uuid), public.bocal_publish_draft(uuid) from public, anon;
grant execute on function public.cours_forecast(uuid), public.bocal_publish_draft(uuid) to authenticated;
