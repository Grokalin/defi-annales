-- =====================================================================
-- 0027 · L'univers par cycles (remplace les 12 anneaux de semestre de 0026).
-- Le noyau est le premier cycle (DFGSO2 + DFGSO3) : il reste toujours visible et brûle
-- tant que ses projets sont en Nova. Le premier anneau franchissable mène à l'externat,
-- le suivant à la 6e année. Le bocal place chaque projet dans l'univers (brouillon, puis publication).
-- Un projet peut être débloqué par des projets d'autres UE (ex. un cours de D1 par un cours de P2).
-- Au centre, le projet de départ : il ouvre les premiers projets de chaque branche (matière) du noyau.
-- À lancer une fois dans Supabase › SQL Editor (après 0026). Sans danger si relancé.
-- =====================================================================

-- ---------- les anneaux (cycles) ----------
create table if not exists public.hg_rings (
  ring       smallint primary key check (ring between 1 and 6),
  name       text not null check (char_length(name) <= 40),
  subtitle   text check (subtitle is null or char_length(subtitle) <= 60),
  radius     int  not null default 900 check (radius between 200 and 20000),   -- rayon extérieur dans l'univers
  boss_name  text check (boss_name is null or char_length(boss_name) <= 60),
  questions  int  not null default 20 check (questions between 5 and 60),
  pass_pct   int  not null default 70 check (pass_pct between 40 and 100),
  direct_pct int  not null default 80 check (direct_pct between 40 and 100),
  xp         int  not null default 500 check (xp between 0 and 5000),
  updated_at timestamptz not null default now()
);
insert into public.hg_rings (ring, name, subtitle, radius, boss_name) values
  (1, 'Premier cycle', 'DFGSO2 · DFGSO3', 1000, 'Passage en externat'),
  (2, 'Externat', 'DFASO1 · DFASO2', 1700, 'Passage en 6e année'),
  (3, '6e année', 'Troisième cycle court', 2300, null)
on conflict do nothing;
alter table public.hg_rings enable row level security;
drop policy if exists admin_all on public.hg_rings;
create policy admin_all on public.hg_rings for all using (public.is_admin()) with check (public.is_admin());
drop policy if exists read_all on public.hg_rings;
create policy read_all on public.hg_rings for select to authenticated using (true);

-- ---------- l'anneau de chaque UE ----------
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ues' and column_name = 'ring') then
    alter table public.ues add column ring smallint not null default 1;
    -- 0026 rangeait par semestre : S1 à S6 = premier cycle, S7 à S10 = externat, S11-S12 = 6e année
    if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ues' and column_name = 'semester') then
      execute 'update public.ues set ring = case when semester <= 6 then 1 when semester <= 10 then 2 else 3 end';
    end if;
  end if;
end $$;
alter table public.ues drop constraint if exists ues_ring_check;
alter table public.ues add constraint ues_ring_check check (ring between 1 and 6);
alter table public.ue_items add column if not exists beacon boolean not null default false;

-- ---------- prérequis venant d'autres UE (« débloqué par ») ----------
alter table public.ue_items add column if not exists requires uuid[] not null default '{}';

create or replace function public.ue_build_snapshot(p_ue uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'layout', (select coalesce(u.layout, '{}'::jsonb) from public.ues u where u.id = p_ue),
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'color', s.color) order by s.position)
                          from public.ue_subjects s where s.ue_id = p_ue), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                          'id', i.id, 'subject_id', i.subject_id, 'type', i.type, 'title', i.title, 'star_name', nullif(btrim(i.star_name), ''),
                          'beacon', i.beacon, 'requires', to_jsonb(i.requires),
                          'teacher', i.teacher, 'description', i.description, 'parent_id', i.parent_id, 'course_id', i.course_id,
                          'resources', coalesce((select jsonb_agg(jsonb_build_object('kind', r.kind, 'title', r.title, 'url', r.url, 'storage_path', r.storage_path) order by r.position)
                                                 from public.ue_resources r where r.item_id = i.id), '[]'::jsonb))
                        order by i.position)
                       from public.ue_items i where i.ue_id = p_ue and i.visible), '[]'::jsonb))
$$;
revoke execute on function public.ue_build_snapshot(uuid) from public, anon, authenticated;

create or replace function public.published_ues()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'title', title, 'subtitle', subtitle, 'ring', ring, 'snapshot', snapshot)
                            order by ring, position, code), '[]'::jsonb)
  from public.ues where status = 'published' and auth.uid() is not null
$$;
grant execute on function public.published_ues() to authenticated;

-- ---------- la disposition de l'univers : brouillon du bocal, copie publiée ----------
create table if not exists public.hg_universe (
  id           int primary key default 1 check (id = 1),
  draft        jsonb not null default '{}'::jsonb,     -- { center: item, gate: bool, pos: {item: {x,y}}, labels: {ue: {x,y}} }
  published    jsonb not null default '{}'::jsonb,
  pending      int not null default 0,
  published_at timestamptz,
  updated_at   timestamptz not null default now()
);
insert into public.hg_universe (id) values (1) on conflict do nothing;
alter table public.hg_universe enable row level security;
drop policy if exists admin_all on public.hg_universe;
create policy admin_all on public.hg_universe for all using (public.is_admin()) with check (public.is_admin());

create or replace function public.hg_universe_pending()
returns trigger language plpgsql as $$
begin
  if new.draft is distinct from old.draft then new.pending := old.pending + 1; new.updated_at := now(); end if;
  return new;
end $$;
drop trigger if exists hg_universe_pending on public.hg_universe;
create trigger hg_universe_pending before update on public.hg_universe for each row execute function public.hg_universe_pending();

create or replace function public.bocal_publish_universe()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  update public.hg_universe set published = draft, pending = 0, published_at = now() where id = 1;
end $$;
revoke execute on function public.bocal_publish_universe() from public, anon;
grant execute on function public.bocal_publish_universe() to authenticated;

-- ---------- anneaux franchis et combats ----------
create table if not exists public.ring_clears (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  ring       smallint not null check (ring between 1 and 6),
  via        text not null check (via in ('boss', 'direct', 'auto')),
  score      int,
  created_at timestamptz not null default now(),
  primary key (user_id, ring)
);
create index if not exists ring_clears_recent on public.ring_clears (created_at desc);
create table if not exists public.ring_boss_sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  ring       smallint not null,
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
create index if not exists ring_boss_user on public.ring_boss_sessions (user_id, ring, started_at desc);
alter table public.ring_clears        enable row level security;
alter table public.ring_boss_sessions enable row level security;

-- ---------- l'ancien univers par semestre (0026) n'est plus utilisé ----------
drop function if exists public.sem_boss_start(int, boolean);
drop function if exists public.sem_boss_answer(uuid, uuid, text[]);
drop function if exists public.sem_boss_finish(uuid);

-- =====================================================================
-- Fonctions internes
-- =====================================================================
create or replace function public.ring_items(p_ring int)
returns setof uuid language sql stable security definer set search_path = public as $$
  select (i ->> 'id')::uuid
    from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and u.ring = p_ring
$$;

create or replace function public.ring_content()
returns setof int language sql stable security definer set search_path = public as $$
  select distinct u.ring::int from public.ues u
   where u.status = 'published' and jsonb_array_length(coalesce(u.snapshot -> 'items', '[]'::jsonb)) > 0
   order by 1
$$;

create or replace function public.ring_of_item(p_item uuid)
returns int language sql stable security definer set search_path = public as $$
  select u.ring::int from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and i ->> 'id' = p_item::text limit 1
$$;

create or replace function public.ring_playable_count(p_ring int)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.ring_items(p_ring) it, lateral public.cours_playable(it) q
$$;

create or replace function public.ring_ready(p_ring int)
returns boolean language sql stable security definer set search_path = public as $$
  select public.ring_playable_count(p_ring) >= 5
$$;

create or replace function public.ring_all_gold(p_user uuid, p_ring int)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select it from public.ring_items(p_ring) it loop
    n := n + 1;
    if coalesce(public.cours_mastery(p_user, r.it) ->> 'state', 'none') <> 'gold' then return false; end if;
  end loop;
  return n > 0;
end $$;

-- l'anneau où se trouve l'étudiant : le premier anneau à contenu qu'il n'a pas franchi (7 = tout traversé)
create or replace function public.ring_front(p_user uuid)
returns int language plpgsql stable security definer set search_path = public as $$
declare k int;
begin
  for k in select * from public.ring_content() loop
    if exists (select 1 from public.ring_clears where user_id = p_user and ring = k) then continue; end if;
    if not public.ring_ready(k) and public.ring_all_gold(p_user, k) then continue; end if;
    return k;
  end loop;
  return 7;
end $$;

-- ---------- verrous : la brume, puis les prérequis (même UE ou autres UE) ----------
create or replace function public.cours_lock_parent(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_item jsonb; v_need uuid; v_title text; v_u jsonb; v_center uuid;
begin
  if p_user is null then return null; end if;
  select i into v_item from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published' and i ->> 'id' = p_item::text limit 1;
  if v_item is null then return null; end if;
  -- « fait suite à » puis « débloqué par » : chaque prérequis publié doit être en Nova
  for v_need in
    select x::uuid from (
      select nullif(v_item ->> 'parent_id', '') x
      union all
      select jsonb_array_elements_text(coalesce(v_item -> 'requires', '[]'::jsonb))) t
     where x is not null
  loop
    if not exists (select 1 from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) pi
                    where u.status = 'published' and pi ->> 'id' = v_need::text) then continue; end if;
    if public.cours_mastery(p_user, v_need) ->> 'state' = 'gold' then continue; end if;
    select title into v_title from public.ue_items where id = v_need;
    return jsonb_build_object('parent_id', v_need, 'parent_title', v_title);
  end loop;
  -- le projet de départ (au centre de l'univers) ouvre les premiers projets de chaque branche du noyau
  select published into v_u from public.hg_universe where id = 1;
  v_center := nullif(v_u ->> 'center', '')::uuid;
  if v_center is not null and coalesce((v_u ->> 'gate')::boolean, true) and v_center <> p_item
     and nullif(v_item ->> 'parent_id', '') is null and jsonb_array_length(coalesce(v_item -> 'requires', '[]'::jsonb)) = 0
     and public.ring_of_item(p_item) = 1 and public.ring_of_item(v_center) = 1
     and coalesce(public.cours_mastery(p_user, v_center) ->> 'state', 'none') <> 'gold' then
    select title into v_title from public.ue_items where id = v_center;
    return jsonb_build_object('parent_id', v_center, 'parent_title', v_title, 'center', true);
  end if;
  return null;
end $$;

create or replace function public.cours_lock_raw(p_user uuid, p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_ring int; v_front int;
begin
  if p_user is null then return null; end if;
  v_ring := public.ring_of_item(p_item);
  if v_ring is not null then
    v_front := public.ring_front(p_user);
    if v_ring > v_front then
      return jsonb_build_object('fog', true, 'ring', v_ring, 'front', v_front,
        'ring_name', (select name from public.hg_rings where ring = v_ring),
        'front_name', (select name from public.hg_rings where ring = v_front));
    end if;
  end if;
  return public.cours_lock_parent(p_user, p_item);
end $$;

create or replace function public.cours_lock_msg(p_lock jsonb)
returns text language sql immutable as $$
  select case when coalesce((p_lock ->> 'fog')::boolean, false)
              then format('Projet dans la brume : franchis d''abord l''anneau « %s »', coalesce(p_lock ->> 'front_name', 'précédent'))
              else format('Projet verrouillé : valide d''abord « %s »', coalesce(p_lock ->> 'parent_title', 'le projet précédent')) end
$$;

create or replace function public.my_locked_items()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_front int; v jsonb;
begin
  if v_uid is null then return '[]'::jsonb; end if;
  v_front := public.ring_front(v_uid);
  select coalesce(jsonb_agg(i ->> 'id'), '[]'::jsonb) into v
    from public.ues u, jsonb_array_elements(coalesce(u.snapshot -> 'items', '[]'::jsonb)) i
   where u.status = 'published'
     and (u.ring > v_front
          or ((u.ring = 1 or nullif(i ->> 'parent_id', '') is not null or jsonb_array_length(coalesce(i -> 'requires', '[]'::jsonb)) > 0)
              and public.cours_lock_parent(v_uid, (i ->> 'id')::uuid) is not null));
  return v;
end $$;
grant execute on function public.my_locked_items() to authenticated;

-- =====================================================================
-- L'univers d'un étudiant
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
  for k in select * from public.ring_content() loop
    if exists (select 1 from public.ring_clears where user_id = v_uid and ring = k) then continue; end if;
    if not public.ring_ready(k) and public.ring_all_gold(v_uid, k) then
      insert into public.ring_clears (user_id, ring, via) values (v_uid, k, 'auto') on conflict do nothing;
      continue;
    end if;
    exit;
  end loop;
  v_front := public.ring_front(v_uid);
  if v_front <= 6 then
    select greatest(0, extract(epoch from (max(started_at) + interval '20 hours' - now()))::int) into v_wait
      from public.ring_boss_sessions where user_id = v_uid and ring = v_front and direct;
  end if;

  return jsonb_build_object(
    'version', 2,
    'front', v_front,
    'me', (select pseudo::text from public.profiles where id = v_uid),
    'layout', (select published from public.hg_universe where id = 1),
    'rings', coalesce((select jsonb_agg(jsonb_build_object('ring', ring, 'name', name, 'subtitle', subtitle, 'radius', radius, 'boss', boss_name,
                                                           'questions', questions, 'pass', pass_pct, 'direct', direct_pct, 'xp', xp) order by ring)
                       from public.hg_rings), '[]'::jsonb),
    'clears', coalesce((select jsonb_agg(jsonb_build_object('ring', ring, 'via', via, 'at', created_at) order by ring)
                        from public.ring_clears where user_id = v_uid), '[]'::jsonb),
    'stats', coalesce((select jsonb_agg(jsonb_build_object('ring', c.k, 'items', st.items, 'questions', st.qs, 'xp', st.xp + coalesce(hr.xp, 0)) order by c.k)
                       from public.ring_content() c(k)
                       left join public.hg_rings hr on hr.ring = c.k
                       cross join lateral (
                         select count(*)::int items, coalesce(sum(n.a + n.e), 0)::int qs,
                                coalesce(sum(n.a * cs.xp_annale + n.e * cs.xp_qcm), 0)::int xp
                           from public.ring_items(c.k) it
                           cross join lateral (select count(*) filter (where q.kind = 'annale') a, count(*) filter (where q.kind <> 'annale') e
                                                 from public.cours_playable(it) q) n
                           cross join lateral public.cours_settings_of(it) cs) st), '[]'::jsonb),
    'boss', case when v_front <= 6 then jsonb_build_object(
              'ring', v_front, 'ready', public.ring_ready(v_front), 'questions', public.ring_playable_count(v_front),
              'gold', public.ring_all_gold(v_uid, v_front), 'direct_wait', coalesce(v_wait, 0),
              'last', (select jsonb_build_object('score', score, 'won', won, 'direct', direct, 'at', last_at)
                         from public.ring_boss_sessions where user_id = v_uid and ring = v_front and finished
                        order by last_at desc limit 1)) end,
    -- les autres étudiants qu'on peut voir : sur son anneau et ceux qu'on a déjà traversés (la brume cache les autres)
    'peers', coalesce((
      with fronts as (
        select p.pseudo::text pseudo,
               coalesce((select min(c.k) from public.ring_content() c(k)
                          where not exists (select 1 from public.ring_clears rc where rc.user_id = p.id and rc.ring = c.k)), 7) f
          from public.profiles p
         where p.id <> v_uid and p.show_in_leaderboard and not p.is_admin)
      select jsonb_agg(jsonb_build_object('pseudo', pseudo, 'ring', f) order by f, pseudo)
        from (select *, row_number() over (partition by f order by random()) rn from fronts where f <= v_front) t where rn <= 16), '[]'::jsonb),
    'counts', coalesce((
      with fronts as (
        select coalesce((select min(c.k) from public.ring_content() c(k)
                          where not exists (select 1 from public.ring_clears rc where rc.user_id = p.id and rc.ring = c.k)), 7) f
          from public.profiles p where not p.is_admin)
      select jsonb_object_agg(f::text, n) from (select f, count(*)::int n from fronts group by f) t), '{}'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('pseudo', p.pseudo::text, 'ring', rc.ring, 'at', rc.created_at) order by rc.created_at desc)
                          from (select * from public.ring_clears where user_id <> v_uid and via in ('boss', 'direct')
                                  and created_at > now() - interval '3 days' order by created_at desc limit 5) rc
                          join public.profiles p on p.id = rc.user_id and p.show_in_leaderboard), '[]'::jsonb));
end $$;

-- =====================================================================
-- Le boss d'un anneau
-- =====================================================================
create or replace function public.ring_boss_start(p_ring int, p_direct boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  s public.hg_rings;
  v_gold boolean;
  v_ids uuid[];
  v_sid uuid;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if p_ring <> public.ring_front(v_uid) then raise exception 'Ce boss ne garde pas ton anneau'; end if;
  if not public.ring_ready(p_ring) then raise exception 'Le boss de cet anneau se prépare : il lui faut encore des QCM'; end if;
  select * into s from public.hg_rings where ring = p_ring;
  if not found then raise exception 'Anneau inconnu'; end if;
  v_gold := public.ring_all_gold(v_uid, p_ring);
  if v_gold then p_direct := false; end if;
  if not p_direct and not v_gold then raise exception 'Valide d''abord tous les projets de l''anneau, ou tente le défi direct'; end if;
  if p_direct and exists (select 1 from public.ring_boss_sessions where user_id = v_uid and ring = p_ring and direct
                                                                      and started_at > now() - interval '20 hours') then
    raise exception 'Défi direct : un essai par jour. Reviens demain';
  end if;
  update public.ring_boss_sessions set finished = true, won = false,
         score = round(100.0 * (correct + 0.5 * partial) / greatest(cardinality(questions), 1))
   where user_id = v_uid and not finished;
  select array_agg(id) into v_ids from (
    select id from (
      select q.id, row_number() over (partition by q.item_id order by random()) rn
        from public.ring_items(p_ring) it cross join lateral public.cours_playable(it) q) t
    order by rn, random() limit s.questions) t2;
  insert into public.ring_boss_sessions (user_id, ring, direct, questions) values (v_uid, p_ring, p_direct, v_ids) returning id into v_sid;
  return jsonb_build_object('session', v_sid, 'ring', p_ring, 'direct', p_direct,
    'name', coalesce(s.boss_name, 'Gardien de l''anneau « ' || s.name || ' »'), 'ring_name', s.name,
    'pass', case when p_direct then s.direct_pct else s.pass_pct end, 'xp', s.xp,
    'questions', (select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'stem', q.stem, 'options', q.options, 'single', q.single,
                    'project', it.title, 'color', sb.color) order by array_position(v_ids, q.id))
                    from public.questions q join public.ue_items it on it.id = q.item_id join public.ue_subjects sb on sb.id = it.subject_id
                   where q.id = any (v_ids)));
end $$;

create or replace function public.ring_boss_answer(p_session uuid, p_question uuid, p_selected text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  ss public.ring_boss_sessions;
  q public.questions;
  v_errors int;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into ss from public.ring_boss_sessions where id = p_session and user_id = v_uid for update;
  if not found then raise exception 'Combat introuvable'; end if;
  if ss.finished then raise exception 'Combat terminé'; end if;
  if not (p_question = any (ss.questions)) then raise exception 'Question hors combat'; end if;
  if p_question = any (ss.done) then raise exception 'Déjà répondu'; end if;
  select * into q from public.questions where id = p_question;
  p_selected := coalesce(array(select distinct lower(x) from unnest(p_selected) x order by 1), '{}');
  select count(*) into v_errors from jsonb_array_elements(q.options) o
   where ((o ->> 'letter') = any (p_selected)) <> ((o ->> 'letter') = any (q.correct));
  update public.ring_boss_sessions
     set done = done || p_question, answered = answered + 1, correct = correct + (v_errors = 0)::int,
         partial = partial + (v_errors = 1)::int, last_at = now()
   where id = p_session returning * into ss;
  return jsonb_build_object('errors', v_errors, 'correct', q.correct, 'correction', q.correction, 'trap', q.trap,
    'hits', ss.correct + 0.5 * ss.partial, 'answered', ss.answered, 'total', cardinality(ss.questions));
end $$;

create or replace function public.ring_boss_finish(p_session uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  ss public.ring_boss_sessions;
  s public.hg_rings;
  v_score int; v_pass int; v_won boolean; v_xp int := 0; v_new boolean := false; v_front int;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into ss from public.ring_boss_sessions where id = p_session and user_id = v_uid for update;
  if not found then raise exception 'Combat introuvable'; end if;
  select * into s from public.hg_rings where ring = ss.ring;
  v_pass := case when ss.direct then s.direct_pct else s.pass_pct end;
  if ss.finished then
    v_front := public.ring_front(v_uid);
    return jsonb_build_object('won', ss.won, 'score', ss.score, 'pass', v_pass, 'xp', 0, 'ring', ss.ring, 'front', v_front,
      'front_name', (select name from public.hg_rings where ring = v_front));
  end if;
  v_score := round(100.0 * (ss.correct + 0.5 * ss.partial) / greatest(cardinality(ss.questions), 1));
  v_won := v_score >= v_pass;
  update public.ring_boss_sessions set finished = true, won = v_won, score = v_score, last_at = now() where id = p_session;
  if v_won then
    insert into public.ring_clears (user_id, ring, via, score) values (v_uid, ss.ring, case when ss.direct then 'direct' else 'boss' end, v_score)
    on conflict do nothing;
    v_new := found;
    if v_new and s.xp > 0 then
      v_xp := s.xp;
      insert into public.xp_events (user_id, session_id, kind, xp) values (v_uid, p_session, 'boss', v_xp);
      update public.profiles set xp = xp + v_xp where id = v_uid;
    end if;
    if v_new then perform public.push_activity(v_uid, 'boss_ring', ss.ring, s.name); end if;
  end if;
  v_front := public.ring_front(v_uid);
  return jsonb_build_object('won', v_won, 'score', v_score, 'pass', v_pass, 'xp', v_xp, 'ring', ss.ring,
    'hits', ss.correct + 0.5 * ss.partial, 'total', cardinality(ss.questions), 'front', v_front,
    'front_name', (select name from public.hg_rings where ring = v_front));
end $$;

-- ---------- droits ----------
revoke execute on function public.ring_items(int), public.ring_content(), public.ring_of_item(uuid), public.ring_playable_count(int),
  public.ring_ready(int), public.ring_all_gold(uuid, int), public.ring_front(uuid), public.cours_lock_parent(uuid, uuid),
  public.cours_lock_raw(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.my_universe(), public.ring_boss_start(int, boolean), public.ring_boss_answer(uuid, uuid, text[]),
  public.ring_boss_finish(uuid) from public, anon;
grant execute on function public.my_universe(), public.ring_boss_start(int, boolean), public.ring_boss_answer(uuid, uuid, text[]),
  public.ring_boss_finish(uuid) to authenticated;
