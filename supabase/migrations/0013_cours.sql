-- =====================================================================
-- Page du cours : annales et QCM d'entraînement gérés par le bocal,
-- sessions de jeu, révision espacée, XP, maîtrise de l'astre et classement par cours.
-- Toute la logique de jeu (correction, XP, maîtrise) est calculée par la base, jamais par le navigateur.
-- À lancer une fois dans Supabase › SQL Editor (après 0012). Sans danger si relancé.
-- =====================================================================

-- ---------- questions rattachées à un cours du holy graph ----------
alter table public.questions add column if not exists item_id    uuid references public.ue_items(id) on delete set null;
alter table public.questions add column if not exists annale_id  uuid;
alter table public.questions add column if not exists position   int not null default 0;
alter table public.questions add column if not exists single     boolean not null default false;  -- une seule bonne réponse
alter table public.questions add column if not exists correction text;                              -- correction rédigée
alter table public.questions add column if not exists slide      int;                               -- diapo de référence

create table if not exists public.cours_annales (
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references public.ue_items(id) on delete cascade,
  year       text not null,                       -- ex. 2023-2024
  label      text not null default 'Session 1',   -- ex. Session 1 + rattrapage
  published  boolean not null default false,
  position   int not null default 0,
  created_at timestamptz not null default now()
);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'questions_annale_fk') then
    alter table public.questions add constraint questions_annale_fk foreign key (annale_id) references public.cours_annales(id) on delete set null;
  end if;
end $$;
create index if not exists questions_item on public.questions (item_id, kind, annale_id, position);

-- ---------- réglages de la page d'un cours ----------
create table if not exists public.cours_settings (
  item_id      uuid primary key references public.ue_items(id) on delete cascade,
  blocks       jsonb not null default '[{"key":"annales","on":true},{"key":"qcm","on":true},{"key":"ressources","on":true},{"key":"revoir","on":true},{"key":"tombe","on":true},{"key":"classement","on":true}]',
  themes       text[] not null default '{}',
  session_size int not null default 10 check (session_size between 3 and 50),
  xp_annale    int not null default 20 check (xp_annale between 0 and 200),
  xp_qcm       int not null default 5  check (xp_qcm between 0 and 200),
  bright       int not null default 60 check (bright between 1 and 100),
  master       int not null default 85 check (master between 1 and 100),
  fade_days    int not null default 10 check (fade_days between 1 and 365),
  welcome      text,
  updated_at   timestamptz not null default now()
);

-- ---------- progression des étudiants ----------
alter table public.profiles add column if not exists xp int not null default 0;

create table if not exists public.cours_cards (           -- révision espacée : une boîte par question
  user_id     uuid not null references public.profiles(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  item_id     uuid,
  box         int  not null default 0,
  due         date not null,
  seen        int  not null default 0,
  last_errors int,
  last_at     timestamptz not null default now(),
  primary key (user_id, question_id)
);
create index if not exists cours_cards_item on public.cours_cards (user_id, item_id, due);

create table if not exists public.cours_sessions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles(id) on delete cascade,
  item_id        uuid not null references public.ue_items(id) on delete cascade,
  mode           text not null check (mode in ('express', 'annale', 'erreurs', 'revoir', 'qcm')),
  annale_id      uuid,
  theme          text,
  questions      uuid[] not null,
  done           uuid[] not null default '{}',
  answered       int not null default 0,
  correct        int not null default 0,
  partial        int not null default 0,
  streak         int not null default 0,
  best_streak    int not null default 0,
  xp             int not null default 0,
  mastery_before int,
  rank_before    int,
  finished       boolean not null default false,
  started_at     timestamptz not null default now(),
  last_at        timestamptz not null default now()
);
create index if not exists cours_sessions_item on public.cours_sessions (item_id, last_at desc);
create index if not exists cours_sessions_user on public.cours_sessions (user_id, item_id);

create table if not exists public.xp_events (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  item_id     uuid,
  question_id uuid,
  session_id  uuid,
  kind        text not null,     -- answer, serie, session, parfait
  xp          int  not null,
  day         date not null default public.today_paris(),
  created_at  timestamptz not null default now()
);
-- une question ne rapporte qu'une fois par jour : rejouer en boucle ne fait pas grimper le classement
create unique index if not exists xp_once on public.xp_events (user_id, question_id, day) where kind = 'answer';
create index if not exists xp_item on public.xp_events (item_id, day);

alter table public.cours_annales  enable row level security;
alter table public.cours_settings enable row level security;
alter table public.cours_cards    enable row level security;
alter table public.cours_sessions enable row level security;
alter table public.xp_events      enable row level security;
drop policy if exists admin_all on public.cours_annales;
drop policy if exists admin_all on public.cours_settings;
create policy admin_all on public.cours_annales  for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.cours_settings for all using (public.is_admin()) with check (public.is_admin());
-- cartes, sessions et XP : uniquement à travers les fonctions ci-dessous

-- =====================================================================
-- Fonctions internes
-- =====================================================================

-- Un cours est accessible s'il figure dans une UE publiée (ou pour le bocal)
create or replace function public.cours_visible(p_item uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
    where u.status = 'published' and i ->> 'id' = p_item::text)
$$;

create or replace function public.cours_settings_of(p_item uuid)
returns public.cours_settings language plpgsql security definer set search_path = public as $$
declare v public.cours_settings;
begin
  insert into public.cours_settings (item_id) values (p_item) on conflict do nothing;
  select * into v from public.cours_settings where item_id = p_item;
  return v;
end $$;

-- Questions jouables d'un cours : validées, et pour les annales, d'une année en ligne
create or replace function public.cours_playable(p_item uuid)
returns setof public.questions language sql stable security definer set search_path = public as $$
  select q.* from public.questions q
  left join public.cours_annales a on a.id = q.annale_id
  where q.item_id = p_item and q.status = 'validee' and q.format = 'qcm'
    and jsonb_array_length(q.options) >= 2 and cardinality(q.correct) >= 1
    and (q.kind = 'entrainement' or (q.kind = 'annale' and a.published))
$$;

-- Maîtrise d'un cours pour un étudiant : chaque question vaut 0, 40, 60, 80, 90 ou 100 % selon sa boîte
-- (une bonne réponse la fait monter, mais seulement quand elle est à revoir : on ne gonfle pas sa maîtrise en rejouant le même jour).
-- Les annales comptent double.
create or replace function public.cours_mastery(p_user uuid, p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s public.cours_settings := public.cours_settings_of(p_item);
  v_pct int; v_seen int; v_last timestamptz; v_ann_total int; v_ann_seen int; v_state text;
begin
  select coalesce(round(sum(case when q.kind = 'annale' then 2 else 1 end * (array[0, 40, 60, 80, 90, 100])[least(coalesce(c.box, 0), 5) + 1])
                        / nullif(sum(case when q.kind = 'annale' then 2 else 1 end), 0)), 0)::int,
         count(c.question_id) filter (where c.seen > 0),
         max(c.last_at),
         count(*) filter (where q.kind = 'annale'),
         count(c.question_id) filter (where q.kind = 'annale' and c.seen > 0)
    into v_pct, v_seen, v_last, v_ann_total, v_ann_seen
  from public.cours_playable(p_item) q
  left join public.cours_cards c on c.question_id = q.id and c.user_id = p_user;
  v_state := case
    when coalesce(v_seen, 0) = 0 then 'none'
    when v_pct >= s.master and v_ann_seen >= v_ann_total then 'gold'
    when v_pct >= s.bright then 'bri'
    else 'app' end;
  return jsonb_build_object('pct', v_pct, 'state', v_state, 'seen', v_seen, 'last_at', v_last,
    'pale', v_last is not null and v_last < now() - make_interval(days => s.fade_days),
    'bright', s.bright, 'master', s.master);
end $$;

-- Rang d'un étudiant dans le classement d'un cours (semaine ou depuis le début)
create or replace function public.cours_rank_of(p_user uuid, p_item uuid, p_scope text)
returns int language sql stable security definer set search_path = public as $$
  with s as (
    select user_id, sum(xp) pts from public.xp_events
    where item_id = p_item and (p_scope = 'tout' or day >= date_trunc('week', public.today_paris())::date)
    group by user_id)
  select (select count(*) + 1 from s s2 where s2.pts > s.pts)::int from s where s.user_id = p_user
$$;

revoke execute on function public.cours_settings_of(uuid), public.cours_playable(uuid), public.cours_mastery(uuid, uuid), public.cours_rank_of(uuid, uuid, text) from public, anon, authenticated;

-- =====================================================================
-- Côté étudiant
-- =====================================================================

-- Classement d'un cours : le top 5 et ta place
create or replace function public.cours_ranking(p_item uuid, p_scope text default 'semaine')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  with s as (
    select e.user_id, sum(e.xp)::int pts from public.xp_events e
    where e.item_id = p_item and (p_scope = 'tout' or e.day >= date_trunc('week', public.today_paris())::date)
    group by e.user_id),
  r as (
    select rank() over (order by s.pts desc)::int rk, s.user_id, p.pseudo::text pseudo, s.pts
    from s join public.profiles p on p.id = s.user_id
    where p.show_in_leaderboard or s.user_id = auth.uid())
  select jsonb_build_object(
    'top', coalesce((select jsonb_agg(jsonb_build_object('rank', rk, 'pseudo', pseudo, 'points', pts, 'me', user_id = auth.uid(),
                       'pct', (public.cours_mastery(user_id, p_item) ->> 'pct')::int) order by rk, pseudo)
                     from (select * from r order by rk, pseudo limit 5) t), '[]'::jsonb),
    'me', (select jsonb_build_object('rank', rk, 'pseudo', pseudo, 'points', pts, 'pct', (public.cours_mastery(user_id, p_item) ->> 'pct')::int,
                     'gap', (select min(r2.pts) - r.pts + 1 from r r2 where r2.rk < r.rk))
           from r where user_id = auth.uid()),
    'count', (select count(*) from r))
  into v;
  return v;
end $$;

-- Tout ce qu'affiche la page d'un cours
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
                                   'bright', s.bright, 'master', s.master, 'fade_days', s.fade_days, 'welcome', s.welcome),
    'resources', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'title', r.title, 'url', r.url,
                                  'storage_path', r.storage_path, 'size', r.size_bytes) order by r.position)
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
    'themes', coalesce((select jsonb_agg(jsonb_build_object('theme', t.theme, 'total', t.total, 'mastered', t.mastered) order by t.total desc)
                        from (select coalesce(nullif(q.theme, ''), 'Général') theme, count(*) total,
                                     count(c.question_id) filter (where c.box >= 2) mastered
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
    'ranking', public.cours_ranking(p_item, 'semaine'))
  into v;
  return v;
end $$;

-- Démarre une session et renvoie ses questions (sans les réponses)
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
    'pdf', (select storage_path from public.ue_resources where item_id = p_item and kind = 'pdf' order by position limit 1),
    'item', (select jsonb_build_object('id', i.id, 'title', i.title, 'color', sb.color) from public.ue_items i join public.ue_subjects sb on sb.id = i.subject_id where i.id = p_item),
    'mastery', public.cours_mastery(v_uid, p_item),
    'label', case p_mode when 'annale' then (select 'Annale ' || a.year || ' · ' || a.label from public.cours_annales a where a.id = p_annale)
                         when 'erreurs' then 'Mes erreurs' when 'revoir' then 'À revoir aujourd''hui'
                         when 'qcm' then 'QCM d''entraînement' || coalesce(' · ' || p_theme, '') else 'Session express' end,
    'questions', (select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'theme', q.theme, 'stem', q.stem, 'options', q.options,
                    'single', q.single, 'source', case when q.kind = 'annale' then (select 'ANNALE ' || a.year || ' · ' || upper(a.label) from public.cours_annales a where a.id = q.annale_id) else 'QCM D''ENTRAÎNEMENT' end)
                    order by array_position(v_ids, q.id))
                  from public.questions q where q.id = any (v_ids)));
end $$;

-- Corrige une réponse, met à jour la révision espacée, l'XP et la série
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
  if v_errors = 0 and v_due is not null and v_due > v_today then
    v_keep := true;                                   -- réussie avant l'heure : on garde boîte et échéance
  else
    v_box := case when v_errors = 0 then least(coalesce(v_box, 0) + 1, 5)
                  when v_errors = 1 then greatest(coalesce(v_box, 0) - 1, 0) else 0 end;
    v_due := v_today + (array[1, 1, 3, 7, 14, 30])[v_box + 1];
  end if;
  insert into public.cours_cards (user_id, question_id, item_id, box, due, seen, last_errors, last_at)
  values (v_uid, p_question, ss.item_id, coalesce(v_box, 0), v_due, 1, v_errors, now())
  on conflict (user_id, question_id) do update
    set box = excluded.box, due = excluded.due, seen = cours_cards.seen + 1, last_errors = excluded.last_errors,
        last_at = now(), item_id = excluded.item_id;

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
    'mastery', (public.cours_mastery(v_uid, ss.item_id) ->> 'pct')::int,
    'total_xp', (select xp from public.profiles where id = v_uid));
end $$;

-- Termine une session : bonus et bilan
create or replace function public.cours_finish(p_session uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  ss public.cours_sessions;
  v_lines jsonb := '[]'::jsonb;
  v_add int := 0;
  v_today_bonus int;
  v_m jsonb;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into ss from public.cours_sessions where id = p_session and user_id = v_uid for update;
  if not found then raise exception 'Session introuvable'; end if;

  if not ss.finished then
    if ss.answered >= least(5, coalesce(array_length(ss.questions, 1), 0)) then
      select count(*) into v_today_bonus from public.xp_events
       where user_id = v_uid and item_id = ss.item_id and kind = 'session' and day = public.today_paris();
      if v_today_bonus < 3 then   -- au plus 3 bonus de fin de session par cours et par jour
        insert into public.xp_events (user_id, item_id, session_id, kind, xp) values (v_uid, ss.item_id, p_session, 'session', 20);
        v_add := v_add + 20;
        if ss.correct = ss.answered and ss.answered >= 5 then
          insert into public.xp_events (user_id, item_id, session_id, kind, xp) values (v_uid, ss.item_id, p_session, 'parfait', 30);
          v_add := v_add + 30;
        end if;
      end if;
    end if;
    update public.cours_sessions set finished = true, xp = xp + v_add, last_at = now() where id = p_session;
    update public.profiles set xp = xp + v_add where id = v_uid;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'xp', xp, 'n', n) order by min_id), '[]'::jsonb) into v_lines
  from (select kind, sum(xp)::int xp, count(*) n, min(id) min_id from public.xp_events where session_id = p_session group by kind) t;
  v_m := public.cours_mastery(v_uid, ss.item_id);

  return jsonb_build_object(
    'answered', ss.answered, 'correct', ss.correct, 'partial', ss.partial, 'best_streak', ss.best_streak,
    'lines', v_lines, 'xp', (select coalesce(sum(xp), 0) from public.xp_events where session_id = p_session),
    'mastery_before', ss.mastery_before, 'mastery', v_m,
    'rank_before', ss.rank_before, 'rank', public.cours_rank_of(v_uid, ss.item_id, 'semaine'),
    'total_xp', (select xp from public.profiles where id = v_uid),
    'missed', coalesce((select jsonb_agg(jsonb_build_object('stem', left(regexp_replace(q.stem, '<[^>]*>', '', 'g'), 120), 'theme', q.theme))
                        from public.questions q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
                        where q.id = any (ss.done) and c.last_errors > 0 and c.last_at >= ss.started_at), '[]'::jsonb),
    'item', (select jsonb_build_object('id', i.id, 'title', i.title) from public.ue_items i where i.id = ss.item_id));
end $$;

-- État des astres de l'étudiant (couleur dans le holy graph)
create or replace function public.my_items_progress()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb := '{}'::jsonb; r record;
begin
  if auth.uid() is null then return v; end if;
  for r in select distinct item_id from public.cours_cards where user_id = auth.uid() and item_id is not null loop
    v := v || jsonb_build_object(r.item_id::text, public.cours_mastery(auth.uid(), r.item_id));
  end loop;
  return v;
end $$;

-- =====================================================================
-- Côté bocal
-- =====================================================================

-- Rattache les questions déjà présentes dans la banque (même cours) : annales par année, QCM d'entraînement
create or replace function public.bocal_cours_import_bank(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_course text; r record; v_ann uuid; v_n int := 0; v_m int := 0;
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  select course_id into v_course from public.ue_items where id = p_item;
  if v_course is null then raise exception 'Relie d''abord ce cours à une banque de questions dans le constructeur'; end if;
  for r in select distinct coalesce(nullif(exam_session, ''), 'Sans année') raw,
                  -- 2023-24 → 2023-2024, comme les années créées à la main
                  case when exam_session ~ '^\d{4}-\d{2}$' then left(exam_session, 4) || '-' || left(exam_session, 2) || right(exam_session, 2)
                       else coalesce(nullif(exam_session, ''), 'Sans année') end y
           from public.questions
           where course_id = v_course and kind = 'annale' and item_id is null loop
    select id into v_ann from public.cours_annales where item_id = p_item and year = r.y;
    if v_ann is null then
      insert into public.cours_annales (item_id, year, published) values (p_item, r.y, false) returning id into v_ann;
    end if;
    update public.questions set item_id = p_item, annale_id = v_ann
     where course_id = v_course and kind = 'annale' and item_id is null and coalesce(nullif(exam_session, ''), 'Sans année') = r.raw;
    get diagnostics v_m = row_count; v_n := v_n + v_m;
  end loop;
  update public.questions set item_id = p_item where course_id = v_course and kind = 'entrainement' and item_id is null;
  get diagnostics v_m = row_count;
  return jsonb_build_object('annales', v_n, 'qcm', v_m);
end $$;

-- Statistiques d'un cours pour le bocal
create or replace function public.bocal_cours_stats(p_item uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then jsonb_build_object(
    'opened', (select count(distinct user_id) from public.cours_sessions where item_id = p_item),
    'sessions', (select count(*) from public.cours_sessions where item_id = p_item)) end
$$;

revoke execute on function public.cours_ranking(uuid, text), public.cours_page(uuid), public.cours_start(uuid, text, uuid, text),
  public.cours_answer(uuid, uuid, text[]), public.cours_finish(uuid), public.my_items_progress(),
  public.bocal_cours_import_bank(uuid), public.bocal_cours_stats(uuid), public.cours_visible(uuid) from public, anon;
grant execute on function public.cours_ranking(uuid, text), public.cours_page(uuid), public.cours_start(uuid, text, uuid, text),
  public.cours_answer(uuid, uuid, text[]), public.cours_finish(uuid), public.my_items_progress(),
  public.bocal_cours_import_bank(uuid), public.bocal_cours_stats(uuid), public.cours_visible(uuid) to authenticated;
