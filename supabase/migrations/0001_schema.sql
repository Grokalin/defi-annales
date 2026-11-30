-- =====================================================================
-- Défi Annales · structure de la base (Supabase / PostgreSQL)
-- À coller dans Supabase › SQL Editor, puis « Run ».
-- =====================================================================

create extension if not exists citext;
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Réglages
-- ---------------------------------------------------------------------
create table public.app_settings (
  key   text primary key,
  value text not null
);
insert into public.app_settings (key, value) values
  ('email_domain',      'etu.u-paris.fr'),  -- seules ces adresses peuvent s'inscrire
  ('challenge_size',    '20'),
  ('challenge_annales', '12'),              -- le reste = questions d'entraînement
  ('challenge_close',   '20:00'),           -- heure de clôture du défi (heure de Paris)
  ('challenge_ue',      'UE1'),
  ('no_repeat_days',    '14'),              -- une question ne revient pas avant N jours
  ('reports_to_flag',   '3');               -- signalements avant retrait automatique

-- Adresses autorisées en plus du domaine étudiant (ton adresse perso d'admin, par ex.)
create table public.allowed_emails (
  email citext primary key
);

create or replace function public.setting(p_key text)
returns text language sql stable security definer set search_path = public as $$
  select value from public.app_settings where key = p_key
$$;

create or replace function public.today_paris()
returns date language sql stable as $$
  select (now() at time zone 'Europe/Paris')::date
$$;

-- ---------------------------------------------------------------------
-- Profils
-- ---------------------------------------------------------------------
create table public.profiles (
  id                  uuid primary key references auth.users(id) on delete cascade,
  pseudo              citext not null unique check (pseudo ~ '^[A-Za-z0-9_]{3,20}$'),
  is_admin            boolean not null default false,
  show_in_leaderboard boolean not null default true,
  current_streak      int not null default 0,
  best_streak         int not null default 0,
  last_active_day     date,
  created_at          timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false)
$$;

-- À l'inscription : contrôle du mail étudiant et création du profil avec le pseudo
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_domain text := lower(split_part(new.email, '@', 2));
  v_pseudo text := coalesce(new.raw_user_meta_data ->> 'pseudo', '');
begin
  if v_domain <> lower(public.setting('email_domain'))
     and not exists (select 1 from public.allowed_emails where email = new.email) then
    raise exception 'Inscription réservée aux adresses @%', public.setting('email_domain');
  end if;
  if v_pseudo !~ '^[A-Za-z0-9_]{3,20}$' then
    raise exception 'Pseudo invalide : 3 à 20 caractères, lettres, chiffres ou _';
  end if;
  insert into public.profiles (id, pseudo) values (new.id, v_pseudo);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.pseudo_available(p_pseudo text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_pseudo ~ '^[A-Za-z0-9_]{3,20}$'
     and not exists (select 1 from public.profiles where pseudo = p_pseudo::citext)
$$;

-- Un étudiant ne peut changer que son pseudo et sa présence au classement
create or replace function public.update_my_profile(p_pseudo text, p_show boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  update public.profiles
     set pseudo = coalesce(p_pseudo::citext, pseudo),
         show_in_leaderboard = coalesce(p_show, show_in_leaderboard)
   where id = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- Cours et questions
-- ---------------------------------------------------------------------
create table public.courses (
  id   text primary key,              -- ex. 'endocrinologie'
  name text not null,                 -- ex. 'Endocrinologie'
  ue   text not null default 'UE1',
  sort int  not null default 0
);

create table public.questions (
  id            uuid primary key default gen_random_uuid(),
  ue            text not null default 'UE1',
  course_id     text references public.courses(id),
  kind          text not null check (kind in ('annale', 'entrainement')),
  format        text not null default 'qcm' check (format in ('qcm', 'qroc')),
  status        text not null default 'brouillon'
                check (status in ('brouillon', 'validee', 'signalee', 'archivee')),
  theme         text,                 -- étiquette affichée (ex. « Digestif »)
  stem          text not null,        -- énoncé (HTML simple autorisé : <b>, <i>)
  options       jsonb not null default '[]',   -- [{"letter":"a","text":"..."}, ...]
  correct       text[] not null default '{}',  -- ex. {a,e}
  answer_text   text,                 -- réponse rédigée (QROC) ou réponse affichée
  trap          text,                 -- « piège à éviter »
  source        text,                 -- ex. « Annale UE1 Systèmes · Q4 »
  exam_session  text,                 -- ex. « 2022-23 »
  review_note   text,                 -- note interne (ex. correction incertaine)
  external_ref  text unique,          -- identifiant d'origine (Anki) pour réimporter sans doublon
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index on public.questions (status, kind, format, course_id);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger questions_touch before update on public.questions
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- Défi du jour
-- ---------------------------------------------------------------------
create table public.daily_challenges (
  day        date primary key,
  ue         text not null,
  closes_at  timestamptz not null,
  created_at timestamptz not null default now()
);

create table public.challenge_questions (
  day         date not null references public.daily_challenges(day) on delete cascade,
  position    int  not null,
  question_id uuid not null references public.questions(id),
  primary key (day, position),
  unique (day, question_id)
);

-- Tire le défi d'un jour : annales + entraînement, répartis entre les cours,
-- sans reprendre une question des N derniers jours (règle assouplie si le stock manque)
create or replace function public.generate_daily_challenge(p_day date)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_size     int  := public.setting('challenge_size')::int;
  v_annales  int  := public.setting('challenge_annales')::int;
  v_ue       text := public.setting('challenge_ue');
  v_norepeat int  := public.setting('no_repeat_days')::int;
  v_picked   uuid[] := '{}';
  v_more     uuid[];
  v_pass     int;
begin
  if exists (select 1 from public.daily_challenges where day = p_day) then return; end if;

  for v_pass in 1..2 loop  -- passe 2 : sans la règle de non-répétition
    -- annales
    select v_picked || coalesce(array_agg(id), '{}') into v_picked from (
      select id from (
        select q.id, row_number() over (partition by q.course_id order by random()) rn
        from public.questions q
        where q.ue = v_ue and q.kind = 'annale' and q.status = 'validee' and q.format = 'qcm'
          and q.id <> all (v_picked)
          and (v_pass = 2 or q.id not in (
                select question_id from public.challenge_questions
                where day >= p_day - v_norepeat and day < p_day))
      ) t order by rn, random()
      limit greatest(v_annales - coalesce(array_length(v_picked, 1), 0), 0)
    ) s;
    exit when coalesce(array_length(v_picked, 1), 0) >= v_annales;
  end loop;

  for v_pass in 1..2 loop
    -- entraînement
    select coalesce(array_agg(id), '{}') into v_more from (
      select id from (
        select q.id, row_number() over (partition by q.course_id order by random()) rn
        from public.questions q
        where q.ue = v_ue and q.kind = 'entrainement' and q.status = 'validee' and q.format = 'qcm'
          and q.id <> all (v_picked)
          and (v_pass = 2 or q.id not in (
                select question_id from public.challenge_questions
                where day >= p_day - v_norepeat and day < p_day))
      ) t order by rn, random()
      limit greatest(v_size - coalesce(array_length(v_picked, 1), 0), 0)
    ) s;
    v_picked := v_picked || v_more;
    exit when coalesce(array_length(v_picked, 1), 0) >= v_size;
  end loop;

  -- pas assez d'entraînement validé : on complète avec des annales
  if coalesce(array_length(v_picked, 1), 0) < v_size then
    select coalesce(array_agg(id), '{}') into v_more from (
      select q.id from public.questions q
      where q.ue = v_ue and q.status = 'validee' and q.format = 'qcm' and q.id <> all (v_picked)
      order by random()
      limit v_size - coalesce(array_length(v_picked, 1), 0)
    ) s;
    v_picked := v_picked || v_more;
  end if;

  if coalesce(array_length(v_picked, 1), 0) = 0 then
    raise exception 'Aucune question validée pour %', v_ue;
  end if;

  insert into public.daily_challenges (day, ue, closes_at)
  values (p_day, v_ue,
          (p_day + public.setting('challenge_close')::time) at time zone 'Europe/Paris');

  insert into public.challenge_questions (day, position, question_id)
  select p_day, row_number() over (order by random()), x
  from unnest(v_picked) as x;
end $$;

-- ---------------------------------------------------------------------
-- Réponses, scores, séries
-- ---------------------------------------------------------------------
create table public.answers (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  mode        text not null check (mode in ('defi', 'libre')),
  day         date not null,
  selected    text[] not null default '{}',
  errors      int,
  points      int not null default 0,
  created_at  timestamptz not null default now()
);
create unique index answers_defi_once on public.answers (user_id, question_id, day) where mode = 'defi';
create index on public.answers (user_id, question_id, created_at desc);

create table public.daily_scores (
  day        date not null,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  points     int not null default 0,
  answered   int not null default 0,
  perfect    int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (day, user_id)
);
create index on public.daily_scores (day, points desc);

-- Version publique d'une question : sans les bonnes réponses ni la correction
create or replace function public.public_question(q public.questions)
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'id', q.id, 'kind', q.kind, 'format', q.format, 'theme', q.theme,
    'stem', q.stem, 'options', q.options, 'source', q.source, 'course_id', q.course_id,
    'multiple', true)
$$;

-- Correction d'une question (renvoyée seulement après une réponse)
create or replace function public.correction_of(q public.questions)
returns jsonb language sql immutable as $$
  select jsonb_build_object('correct', q.correct, 'answer_text', q.answer_text,
                            'trap', q.trap, 'source', q.source)
$$;

-- Le défi du jour pour l'étudiant connecté (tiré à la volée s'il n'existe pas encore)
create or replace function public.get_today_challenge()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_day date := public.today_paris();
  v_res jsonb;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  perform public.generate_daily_challenge(v_day);
  select jsonb_build_object(
    'day', d.day,
    'closes_at', d.closes_at,
    'closed', now() >= d.closes_at,
    'questions', coalesce(jsonb_agg(
        public.public_question(q)
        || jsonb_build_object('position', cq.position)
        || case when a.id is null then '{}'::jsonb
                else jsonb_build_object('answer', jsonb_build_object(
                       'selected', a.selected, 'errors', a.errors, 'points', a.points),
                       'correction', public.correction_of(q)) end
        order by cq.position), '[]'::jsonb))
  into v_res
  from public.daily_challenges d
  join public.challenge_questions cq on cq.day = d.day
  join public.questions q on q.id = cq.question_id
  left join public.answers a on a.user_id = auth.uid() and a.question_id = q.id
                             and a.day = d.day and a.mode = 'defi'
  where d.day = v_day
  group by d.day, d.closes_at;
  return v_res;
end $$;

-- Enregistre une réponse, calcule la correction et les points côté serveur
create or replace function public.submit_answer(p_question uuid, p_selected text[], p_mode text default 'defi')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid    uuid := auth.uid();
  v_day    date := public.today_paris();
  q        public.questions;
  v_errors int;
  v_points int := 0;
  v_close  timestamptz;
  v_last   date;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if p_mode not in ('defi', 'libre') then raise exception 'Mode inconnu'; end if;

  select * into q from public.questions where id = p_question;
  if not found or (q.status in ('brouillon', 'archivee') and not public.is_admin()) then
    raise exception 'Question indisponible';
  end if;

  p_selected := coalesce(array(select distinct lower(x) from unnest(p_selected) x order by 1), '{}');

  if q.format = 'qcm' then
    select count(*) into v_errors
    from jsonb_array_elements(q.options) o
    where ((o ->> 'letter') = any (p_selected)) <> ((o ->> 'letter') = any (q.correct));
  end if;

  if p_mode = 'defi' then
    select closes_at into v_close from public.daily_challenges d
    join public.challenge_questions cq on cq.day = d.day
    where d.day = v_day and cq.question_id = p_question;
    if v_close is null then raise exception 'Cette question ne fait pas partie du défi du jour'; end if;
    if now() >= v_close then raise exception 'Le défi du jour est clôturé'; end if;
    if q.format = 'qcm' then
      v_points := case v_errors when 0 then 20 when 1 then 10 else 0 end;
    end if;
  end if;

  begin
    insert into public.answers (user_id, question_id, mode, day, selected, errors, points)
    values (v_uid, p_question, p_mode, v_day, p_selected, v_errors, v_points);
  exception when unique_violation then
    raise exception 'Tu as déjà répondu à cette question du défi';
  end;

  if p_mode = 'defi' then
    insert into public.daily_scores (day, user_id, points, answered, perfect, updated_at)
    values (v_day, v_uid, v_points, 1, (v_errors = 0)::int, now())
    on conflict (day, user_id) do update
      set points = daily_scores.points + excluded.points,
          answered = daily_scores.answered + 1,
          perfect = daily_scores.perfect + excluded.perfect,
          updated_at = now();

    -- série : un jour compte dès qu'une question du défi est faite
    select last_active_day into v_last from public.profiles where id = v_uid;
    if v_last is distinct from v_day then
      update public.profiles
         set current_streak = case when v_last = v_day - 1 then current_streak + 1 else 1 end,
             best_streak = greatest(best_streak,
                             case when v_last = v_day - 1 then current_streak + 1 else 1 end),
             last_active_day = v_day
       where id = v_uid;
    end if;
  end if;

  return jsonb_build_object('errors', v_errors, 'points', v_points) || public.correction_of(q);
end $$;

-- Classement du jour (seulement les étudiants qui acceptent d'y figurer)
create or replace function public.get_leaderboard(p_day date default null, p_limit int default 100)
returns table (rank bigint, pseudo text, points int, answered int, perfect int, is_me boolean)
language sql stable security definer set search_path = public as $$
  select rank() over (order by s.points desc, s.perfect desc, s.updated_at asc),
         p.pseudo::text, s.points, s.answered, s.perfect, s.user_id = auth.uid()
  from public.daily_scores s
  join public.profiles p on p.id = s.user_id
  where s.day = coalesce(p_day, public.today_paris())
    and (p.show_in_leaderboard or s.user_id = auth.uid())
  order by 1
  limit p_limit
$$;

-- Mode libre : questions d'un cours, d'abord jamais vues, puis ratées, puis le reste
create or replace function public.get_course_questions(p_course text, p_limit int default 20)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(public.public_question(t.qrow) order by t.prio, t.rnd), '[]'::jsonb)
  from (
    select q as qrow, random() as rnd,
      case when la.question_id is null then 0 when la.errors > 0 then 1 else 2 end as prio
    from public.questions q
    left join lateral (
      select a.question_id, a.errors from public.answers a
      where a.user_id = auth.uid() and a.question_id = q.id
      order by a.created_at desc limit 1) la on true
    where q.course_id = p_course and q.status = 'validee'
    order by prio, rnd
    limit p_limit
  ) t
$$;

-- Maîtrise par cours pour l'étudiant connecté (part des questions dont la dernière réponse est juste)
create or replace function public.get_course_progress()
returns table (course_id text, name text, total bigint, mastered bigint)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, count(q.id),
         count(q.id) filter (where (
           select a.errors from public.answers a
           where a.user_id = auth.uid() and a.question_id = q.id
           order by a.created_at desc limit 1) = 0)
  from public.courses c
  join public.questions q on q.course_id = c.id and q.status = 'validee'
  group by c.id, c.name, c.sort
  order by c.sort, c.name
$$;

-- ---------------------------------------------------------------------
-- Signalements
-- ---------------------------------------------------------------------
create table public.reports (
  id          bigint generated always as identity primary key,
  question_id uuid not null references public.questions(id) on delete cascade,
  user_id     uuid references public.profiles(id) on delete set null,
  message     text not null check (length(message) between 3 and 1000),
  status      text not null default 'ouvert' check (status in ('ouvert', 'corrige', 'rejete')),
  admin_note  text,
  created_at  timestamptz not null default now(),
  handled_at  timestamptz
);
create unique index reports_once on public.reports (question_id, user_id) where status = 'ouvert';

-- Au-delà de N signalements ouverts, la question sort des futurs défis
create or replace function public.flag_reported_question()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.reports
      where question_id = new.question_id and status = 'ouvert')
     >= public.setting('reports_to_flag')::int then
    update public.questions set status = 'signalee'
    where id = new.question_id and status = 'validee';
  end if;
  return new;
end $$;
create trigger reports_flag after insert on public.reports
  for each row execute function public.flag_reported_question();

create or replace function public.report_question(p_question uuid, p_message text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  insert into public.reports (question_id, user_id, message)
  values (p_question, auth.uid(), p_message)
  on conflict do nothing;
end $$;

-- ---------------------------------------------------------------------
-- Sécurité (RLS) : tout passe par les fonctions ci-dessus,
-- l'accès direct aux tables est limité au strict nécessaire
-- ---------------------------------------------------------------------
alter table public.app_settings        enable row level security;
alter table public.allowed_emails      enable row level security;
alter table public.profiles            enable row level security;
alter table public.courses             enable row level security;
alter table public.questions           enable row level security;
alter table public.daily_challenges    enable row level security;
alter table public.challenge_questions enable row level security;
alter table public.answers             enable row level security;
alter table public.daily_scores        enable row level security;
alter table public.reports             enable row level security;

create policy admin_all on public.app_settings        for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.allowed_emails      for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.questions           for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.daily_challenges    for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.challenge_questions for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.reports             for all using (public.is_admin()) with check (public.is_admin());
create policy admin_all on public.courses             for all using (public.is_admin()) with check (public.is_admin());

create policy read_courses on public.courses for select to authenticated using (true);
create policy own_profile  on public.profiles for select to authenticated using (id = auth.uid() or public.is_admin());
create policy own_answers  on public.answers  for select to authenticated using (user_id = auth.uid());
create policy own_reports  on public.reports  for select to authenticated using (user_id = auth.uid());
-- lisible par tous les connectés : sert au classement en temps réel (aucune donnée personnelle)
create policy read_scores  on public.daily_scores for select to authenticated using (true);

-- Classement en temps réel : diffuser les changements de scores
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.daily_scores;
  end if;
end $$;

-- Les fonctions sont appelables par les étudiants connectés uniquement
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.get_today_challenge(), public.submit_answer(uuid, text[], text),
  public.get_leaderboard(date, int), public.get_course_questions(text, int),
  public.get_course_progress(), public.report_question(uuid, text),
  public.update_my_profile(text, boolean), public.is_admin(), public.today_paris()
  to authenticated;
grant execute on function public.pseudo_available(text), public.is_admin() to anon, authenticated;
