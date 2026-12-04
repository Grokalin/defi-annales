-- =====================================================================
-- 0026 · Holy graph unique : l'univers du cursus.
-- Chaque UE appartient à un semestre (S1 à S12) ; chaque semestre est un anneau.
-- On commence au premier semestre qui a du contenu. Pour franchir un anneau :
-- valider tous les projets du semestre puis vaincre son boss, ou tenter le défi direct
-- (plus exigeant, un essai par jour) — pratique pour qui arrive en cours de cursus.
-- Le semestre suivant reste dans la brume jusque-là : ses projets sont verrouillés.
-- Les « phares » sont des projets que le bocal rend visibles à travers la brume.
-- À lancer une fois dans Supabase › SQL Editor (après 0025). Sans danger si relancé.
-- =====================================================================

-- ---------- semestre des UE, phares ----------
alter table public.ues add column if not exists semester smallint not null default 5;
alter table public.ues drop constraint if exists ues_semester_check;
alter table public.ues add constraint ues_semester_check check (semester between 1 and 12);
alter table public.ue_items add column if not exists beacon boolean not null default false;

-- la copie publiée emporte les phares
create or replace function public.ue_build_snapshot(p_ue uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'layout', (select coalesce(u.layout, '{}'::jsonb) from public.ues u where u.id = p_ue),
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'color', s.color) order by s.position)
                          from public.ue_subjects s where s.ue_id = p_ue), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                          'id', i.id, 'subject_id', i.subject_id, 'type', i.type, 'title', i.title, 'star_name', nullif(btrim(i.star_name), ''),
                          'beacon', i.beacon,
                          'teacher', i.teacher, 'description', i.description, 'parent_id', i.parent_id, 'course_id', i.course_id,
                          'resources', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'title', r.title, 'url', r.url, 'storage_path', r.storage_path) order by r.position)
                                                 from public.ue_resources r where r.item_id = i.id), '[]'::jsonb))
                        order by i.position)
                       from public.ue_items i where i.ue_id = p_ue and i.visible), '[]'::jsonb))
$$;
revoke execute on function public.ue_build_snapshot(uuid) from public, anon, authenticated;

-- les holy graphs publiés donnent aussi leur semestre (lu en direct : pas besoin de republier pour le changer)
create or replace function public.published_ues()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'title', title, 'subtitle', subtitle, 'semester', semester, 'snapshot', snapshot)
                            order by semester, position, code), '[]'::jsonb)
  from public.ues where status = 'published' and auth.uid() is not null
$$;

-- ---------- réglages des boss de semestre (bocal) ----------
create table if not exists public.sem_settings (
  semester   smallint primary key check (semester between 1 and 12),
  boss_name  text check (boss_name is null or char_length(boss_name) <= 60),
  questions  int not null default 20 check (questions between 5 and 60),
  pass_pct   int not null default 70 check (pass_pct between 40 and 100),
  direct_pct int not null default 80 check (direct_pct between 40 and 100),
  xp         int not null default 300 check (xp between 0 and 5000),
  updated_at timestamptz not null default now()
);
insert into public.sem_settings (semester) select g from generate_series(1, 12) g on conflict do nothing;

-- ---------- anneaux franchis et combats ----------
create table if not exists public.sem_clears (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  semester   smallint not null check (semester between 1 and 12),
  via        text not null check (via in ('boss', 'direct', 'auto')),
  score      int,
  created_at timestamptz not null default now(),
  primary key (user_id, semester)
);
create index if not exists sem_clears_recent on public.sem_clears (created_at desc);

create table if not exists public.sem_boss_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  semester   smallint not null,
  direct     boolean not null default false,
  questions  uuid[] not null,
  done       uuid[] not null default '{}',
  answered   int not null default 0,
  correct    int not null default 0,
  partial    int not null default 0,
  finished   boolean not null default false,
  won        boolean,
  score      int,
  started_at timestamptz not null default now(),
  last_at    timestamptz not null default now()
);
create index if not exists sem_boss_user on public.sem_boss_sessions (user_id, semester, started_at desc);

alter table public.sem_settings      enable row level security;
alter table public.sem_clears        enable row level security;
alter table public.sem_boss_sessions enable row level security;
drop policy if exists admin_all on public.sem_settings;
create policy admin_all on public.sem_settings for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists read_all on public.sem_settings;
create policy read_all on public.sem_settings for select to authenticated using (true);
-- anneaux et combats : uniquement à travers les fonctions ci-dessous

-- =====================================================================
-- Fonctions internes
-- =====================================================================

-- les projets publiés d'un semestre
create or replace function public.sem_items(p_sem int)
returns setof uuid language sql stable security definer set search_path = public as $$
  select (i ->> 'id')::uuid
    from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and u.semester = p_sem
$$;

-- les semestres qui ont du contenu publié
create or replace function public.sem_content()
returns setof int language sql stable security definer set search_path = public as $$
  select distinct u.semester::int from public.ues u
   where u.status = 'published' and jsonb_array_length(coalesce(u.snapshot -> 'items', '[]'::jsonb)) > 0
   order by 1
$$;

create or replace function public.sem_of_item(p_item uuid)
returns int language sql stable security definer set search_path = public as $$
  select u.semester::int from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and i ->> 'id' = p_item::text limit 1
$$;

-- nombre de QCM jouables du semestre : le boss puise dedans
create or replace function public.sem_playable_count(p_sem int)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.sem_items(p_sem) it, lateral public.cours_playable(it) q
$$;

-- le boss est prêt quand le semestre compte au moins 5 QCM
create or replace function public.sem_ready(p_sem int)
returns boolean language sql stable security definer set search_path = public as $$
  select public.sem_playable_count(p_sem) >= 5
$$;

-- tous les projets du semestre en Nova
create or replace function public.sem_all_gold(p_user uuid, p_sem int)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select it from public.sem_items(p_sem) it loop
    n := n + 1;
    if coalesce(public.cours_mastery(p_user, r.it) ->> 'state', 'none') <> 'gold' then return false; end if;
  end loop;
  return n > 0;
end $$;

-- l'anneau où se trouve l'étudiant : le premier semestre à contenu qu'il n'a pas franchi (13 = tout traversé)
-- un semestre sans boss prêt se franchit dès que tous ses projets sont en Nova
create or replace function public.sem_front(p_user uuid)
returns int language plpgsql stable security definer set search_path = public as $$
declare k int;
begin
  for k in select * from public.sem_content() loop
    if exists (select 1 from public.sem_clears where user_id = p_user and semester = k) then continue; end if;
    if not public.sem_ready(k) and public.sem_all_gold(p_user, k) then continue; end if;
    return k;
  end loop;
  return 13;
end $$;

-- ---------- verrous : la brume, puis les suites ----------
-- ancien verrou (« fait suite à »), inchangé
create or replace function public.cours_lock_parent(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_parent uuid; v_title text;
begin
  if p_user is null then return null; end if;
  select (i ->> 'parent_id')::uuid into v_parent
    from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and i ->> 'id' = p_item::text and nullif(i ->> 'parent_id', '') is not null
     and exists (select 1 from jsonb_array_elements(u.snapshot -> 'items') pi where pi ->> 'id' = i ->> 'parent_id')
   limit 1;
  if v_parent is null then return null; end if;
  if public.cours_mastery(p_user, v_parent) ->> 'state' = 'gold' then return null; end if;
  select title into v_title from public.ue_items where id = v_parent;
  return jsonb_build_object('parent_id', v_parent, 'parent_title', v_title);
end $$;

create or replace function public.cours_lock_raw(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_sem int; v_front int;
begin
  if p_user is null then return null; end if;
  v_sem := public.sem_of_item(p_item);
  if v_sem is not null then
    v_front := public.sem_front(p_user);
    if v_sem > v_front then
      return jsonb_build_object('fog', true, 'semester', v_sem, 'front', v_front);
    end if;
  end if;
  return public.cours_lock_parent(p_user, p_item);
end $$;

create or replace function public.cours_lock_msg(p_lock jsonb)
returns text language sql immutable as $$
  select case when coalesce((p_lock ->> 'fog')::boolean, false)
              then format('Projet dans la brume : franchis d''abord l''anneau du S%s', p_lock ->> 'front')
              else format('Projet verrouillé : valide d''abord « %s »', coalesce(p_lock ->> 'parent_title', 'le projet précédent')) end
$$;

create or replace function public.my_locked_items()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_front int; v jsonb;
begin
  if v_uid is null then return '[]'::jsonb; end if;
  v_front := public.sem_front(v_uid);
  select coalesce(jsonb_agg(i ->> 'id'), '[]'::jsonb) into v
    from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published'
     and (u.semester > v_front
          or (nullif(i ->> 'parent_id', '') is not null and public.cours_lock_parent(v_uid, (i ->> 'id')::uuid) is not null));
  return v;
end $$;

-- les portes des projets : même message pour les suites et la brume
create or replace function public.cours_start(p_item uuid, p_mode text, p_annale uuid default null, p_theme text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item);
begin
  if v_lock is not null then raise exception '%', public.cours_lock_msg(v_lock); end if;
  return public.cours_start_unlocked(p_item, p_mode, p_annale, p_theme);
end $$;

create or replace function public.project_enroll(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item);
begin
  if v_lock is not null then raise exception '%', public.cours_lock_msg(v_lock); end if;
  return public.project_enroll_unlocked(p_item);
end $$;

create or replace function public.io_start(p_item uuid, p_mode text default 'jour')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_lock jsonb := public.cours_lock(auth.uid(), p_item);
begin
  if v_lock is not null then raise exception '%', public.cours_lock_msg(v_lock); end if;
  return public.io_start_unlocked(p_item, p_mode);
end $$;

create or replace function public.io_answer(p_mask uuid, p_ok boolean, p_partiel boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_item uuid; v_lock jsonb;
begin
  select i.item_id into v_item from public.io_masks m join public.io_images i on i.id = m.image_id where m.id = p_mask;
  v_lock := public.cours_lock(auth.uid(), v_item);
  if v_lock is not null then raise exception '%', public.cours_lock_msg(v_lock); end if;
  return public.io_answer_unlocked(p_mask, p_ok, p_partiel);
end $$;

-- =====================================================================
-- L'univers d'un étudiant (holy graph unique)
-- =====================================================================
create or replace function public.my_universe()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  k int;
  v_front int;
  v_wait int := 0;
begin
  if v_uid is null then return null; end if;
  -- un semestre sans boss prêt, entièrement en Nova, se franchit tout seul : on l'inscrit
  for k in select * from public.sem_content() loop
    exit when k > 12;
    if exists (select 1 from public.sem_clears where user_id = v_uid and semester = k) then continue; end if;
    if not public.sem_ready(k) and public.sem_all_gold(v_uid, k) then
      insert into public.sem_clears (user_id, semester, via) values (v_uid, k, 'auto') on conflict do nothing;
      continue;
    end if;
    exit;
  end loop;
  v_front := public.sem_front(v_uid);
  if v_front <= 12 then
    select greatest(0, extract(epoch from (max(started_at) + interval '20 hours' - now()))::int) into v_wait
      from public.sem_boss_sessions where user_id = v_uid and semester = v_front and direct;
  end if;

  return jsonb_build_object(
    'front', v_front,
    'me', (select pseudo::text from public.profiles where id = v_uid),
    'clears', coalesce((select jsonb_agg(jsonb_build_object('semester', semester, 'via', via, 'at', created_at) order by semester)
                        from public.sem_clears where user_id = v_uid), '[]'::jsonb),
    'settings', coalesce((select jsonb_agg(jsonb_build_object('semester', semester, 'name', boss_name, 'questions', questions,
                                                              'pass', pass_pct, 'direct', direct_pct, 'xp', xp) order by semester)
                          from public.sem_settings), '[]'::jsonb),
    -- ce que la longue-vue montre de chaque semestre à contenu
    'sems', coalesce((select jsonb_agg(jsonb_build_object('semester', c.k, 'items', st.items, 'questions', st.qs, 'xp', st.xp + coalesce(ss.xp, 0)) order by c.k)
                      from public.sem_content() c(k)
                      left join public.sem_settings ss on ss.semester = c.k
                      cross join lateral (
                        select count(*)::int items, coalesce(sum(n.a + n.e), 0)::int qs,
                               coalesce(sum(n.a * cs.xp_annale + n.e * cs.xp_qcm), 0)::int xp
                          from public.sem_items(c.k) it
                          cross join lateral (select count(*) filter (where q.kind = 'annale') a, count(*) filter (where q.kind <> 'annale') e
                                                from public.cours_playable(it) q) n
                          cross join lateral public.cours_settings_of(it) cs) st), '[]'::jsonb),
    'boss', case when v_front <= 12 then jsonb_build_object(
              'semester', v_front, 'ready', public.sem_ready(v_front), 'questions', public.sem_playable_count(v_front),
              'gold', public.sem_all_gold(v_uid, v_front), 'direct_wait', coalesce(v_wait, 0),
              'last', (select jsonb_build_object('score', score, 'won', won, 'direct', direct, 'at', last_at)
                         from public.sem_boss_sessions where user_id = v_uid and semester = v_front and finished
                        order by last_at desc limit 1)) end,
    -- les autres étudiants : où ils en sont (ceux qui acceptent d'apparaître au classement)
    'peers', coalesce((
      with fronts as (
        select p.pseudo::text pseudo,
               coalesce((select min(c.k) from public.sem_content() c(k)
                          where not exists (select 1 from public.sem_clears sc where sc.user_id = p.id and sc.semester = c.k)), 13) f
          from public.profiles p
         where p.id <> v_uid and p.show_in_leaderboard and exists (select 1 from public.sem_clears sc where sc.user_id = p.id))
      select jsonb_agg(jsonb_build_object('pseudo', pseudo, 'semester', f) order by f desc, pseudo)
        from (select * from fronts where f > v_front order by f desc, random() limit 48) t), '[]'::jsonb),
    'counts', coalesce((
      with fronts as (
        select coalesce((select min(c.k) from public.sem_content() c(k)
                          where not exists (select 1 from public.sem_clears sc where sc.user_id = p.id and sc.semester = c.k)), 13) f
          from public.profiles p where not p.is_admin)
      select jsonb_object_agg(f::text, n) from (select f, count(*)::int n from fronts group by f) t), '{}'::jsonb),
    -- les boss vaincus ces trois derniers jours (étoiles filantes)
    'recent', coalesce((select jsonb_agg(jsonb_build_object('pseudo', p.pseudo::text, 'semester', sc.semester, 'at', sc.created_at) order by sc.created_at desc)
                          from (select * from public.sem_clears where user_id <> v_uid and via in ('boss', 'direct')
                                  and created_at > now() - interval '3 days' order by created_at desc limit 5) sc
                          join public.profiles p on p.id = sc.user_id and p.show_in_leaderboard), '[]'::jsonb));
end $$;

-- =====================================================================
-- Le boss du semestre : un combat de QCM pris dans tous les projets du semestre
-- =====================================================================
create or replace function public.sem_boss_start(p_sem int, p_direct boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  s public.sem_settings;
  v_gold boolean;
  v_ids uuid[];
  v_sid uuid;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if p_sem <> public.sem_front(v_uid) then raise exception 'Ce boss ne garde pas ton anneau'; end if;
  if not public.sem_ready(p_sem) then raise exception 'Le boss de ce semestre se prépare : il lui faut encore des QCM'; end if;
  select * into s from public.sem_settings where semester = p_sem;
  v_gold := public.sem_all_gold(v_uid, p_sem);
  if v_gold then p_direct := false; end if;
  if not p_direct and not v_gold then raise exception 'Valide d''abord tous les projets du semestre, ou tente le défi direct'; end if;
  if p_direct and exists (select 1 from public.sem_boss_sessions where user_id = v_uid and semester = p_sem and direct
                                                                     and started_at > now() - interval '20 hours') then
    raise exception 'Défi direct : un essai par jour. Reviens demain';
  end if;
  -- un combat laissé en plan est perdu
  update public.sem_boss_sessions set finished = true, won = false,
         score = round(100.0 * (correct + 0.5 * partial) / greatest(cardinality(questions), 1))
   where user_id = v_uid and not finished;

  -- un peu de chaque projet, puis au hasard
  select array_agg(id) into v_ids from (
    select id from (
      select q.id, row_number() over (partition by q.item_id order by random()) rn
        from public.sem_items(p_sem) it cross join lateral public.cours_playable(it) q) t
    order by rn, random() limit s.questions) t2;

  insert into public.sem_boss_sessions (user_id, semester, direct, questions)
  values (v_uid, p_sem, p_direct, v_ids) returning id into v_sid;

  return jsonb_build_object('session', v_sid, 'semester', p_sem, 'direct', p_direct,
    'name', coalesce(s.boss_name, 'Gardien du S' || p_sem),
    'pass', case when p_direct then s.direct_pct else s.pass_pct end, 'xp', s.xp,
    'questions', (select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'stem', q.stem, 'options', q.options, 'single', q.single,
                    'project', it.title, 'color', sb.color) order by array_position(v_ids, q.id))
                    from public.questions q join public.ue_items it on it.id = q.item_id join public.ue_subjects sb on sb.id = it.subject_id
                   where q.id = any (v_ids)));
end $$;

create or replace function public.sem_boss_answer(p_session uuid, p_question uuid, p_selected text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  ss public.sem_boss_sessions;
  q public.questions;
  v_errors int;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into ss from public.sem_boss_sessions where id = p_session and user_id = v_uid for update;
  if not found then raise exception 'Combat introuvable'; end if;
  if ss.finished then raise exception 'Combat terminé'; end if;
  if not (p_question = any (ss.questions)) then raise exception 'Question hors combat'; end if;
  if p_question = any (ss.done) then raise exception 'Déjà répondu'; end if;
  select * into q from public.questions where id = p_question;
  p_selected := coalesce(array(select distinct lower(x) from unnest(p_selected) x order by 1), '{}');
  select count(*) into v_errors from jsonb_array_elements(q.options) o
   where ((o ->> 'letter') = any (p_selected)) <> ((o ->> 'letter') = any (q.correct));
  update public.sem_boss_sessions
     set done = done || p_question, answered = answered + 1, correct = correct + (v_errors = 0)::int,
         partial = partial + (v_errors = 1)::int, last_at = now()
   where id = p_session returning * into ss;
  return jsonb_build_object('errors', v_errors, 'correct', q.correct, 'correction', q.correction, 'trap', q.trap,
    'hits', ss.correct + 0.5 * ss.partial, 'answered', ss.answered, 'total', cardinality(ss.questions));
end $$;

create or replace function public.sem_boss_finish(p_session uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  ss public.sem_boss_sessions;
  s public.sem_settings;
  v_score int; v_pass int; v_won boolean; v_xp int := 0; v_new boolean := false;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into ss from public.sem_boss_sessions where id = p_session and user_id = v_uid for update;
  if not found then raise exception 'Combat introuvable'; end if;
  select * into s from public.sem_settings where semester = ss.semester;
  v_pass := case when ss.direct then s.direct_pct else s.pass_pct end;
  if ss.finished then
    return jsonb_build_object('won', ss.won, 'score', ss.score, 'pass', v_pass, 'xp', 0, 'semester', ss.semester, 'front', public.sem_front(v_uid));
  end if;
  v_score := round(100.0 * (ss.correct + 0.5 * ss.partial) / greatest(cardinality(ss.questions), 1));
  v_won := v_score >= v_pass;
  update public.sem_boss_sessions set finished = true, won = v_won, score = v_score, last_at = now() where id = p_session;
  if v_won then
    insert into public.sem_clears (user_id, semester, via, score) values (v_uid, ss.semester, case when ss.direct then 'direct' else 'boss' end, v_score)
    on conflict do nothing;
    v_new := found;
    if v_new and s.xp > 0 then
      v_xp := s.xp;
      insert into public.xp_events (user_id, session_id, kind, xp) values (v_uid, p_session, 'boss', v_xp);
      update public.profiles set xp = xp + v_xp where id = v_uid;
    end if;
    if v_new then perform public.push_activity(v_uid, 'boss_sem', ss.semester, null); end if;
  end if;
  return jsonb_build_object('won', v_won, 'score', v_score, 'pass', v_pass, 'xp', v_xp, 'semester', ss.semester,
    'hits', ss.correct + 0.5 * ss.partial, 'total', cardinality(ss.questions), 'front', public.sem_front(v_uid));
end $$;

-- ---------- droits ----------
revoke execute on function public.sem_items(int), public.sem_content(), public.sem_of_item(uuid), public.sem_playable_count(int),
  public.sem_ready(int), public.sem_all_gold(uuid, int), public.sem_front(uuid), public.cours_lock_parent(uuid, uuid),
  public.cours_lock_raw(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.my_universe(), public.sem_boss_start(int, boolean), public.sem_boss_answer(uuid, uuid, text[]),
  public.sem_boss_finish(uuid), public.my_locked_items() from public, anon;
grant execute on function public.my_universe(), public.sem_boss_start(int, boolean), public.sem_boss_answer(uuid, uuid, text[]),
  public.sem_boss_finish(uuid), public.my_locked_items(), public.published_ues() to authenticated;
grant execute on function public.cours_start(uuid, text, uuid, text), public.project_enroll(uuid),
  public.io_start(uuid, text), public.io_answer(uuid, boolean, boolean) to authenticated;
