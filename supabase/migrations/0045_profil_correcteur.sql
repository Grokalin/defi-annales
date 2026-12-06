-- =====================================================================
-- 0045 · Profil correcteur
-- • Niveau de correcteur : monte avec le nombre de corrections données ET la moyenne des avis reçus.
-- • Profil public : moyennes par critère, tags les plus cités, avis (sans réponse possible),
--   écart avec les autres correcteurs du même étudiant (trop sévère ? trop indulgent ?).
-- • Tout étudiant peut signaler un avis ; le Bocal le masque ou le garde. Un avis masqué disparaît
--   du profil et des moyennes, mais la correction reste valable pour le corrigé.
-- À lancer une fois dans Supabase › SQL Editor (après 0044). Sans danger si relancé.
-- =====================================================================

alter table public.corr_reviews add column if not exists kept boolean not null default false;   -- le Bocal a décidé de le garder
alter table public.corr_reviews add column if not exists hidden_at timestamptz;
alter table public.corr_reviews add column if not exists hidden_by uuid references public.profiles(id) on delete set null;

create table if not exists public.corr_review_reports (
  session_id uuid not null references public.corr_reviews(session_id) on delete cascade,
  reporter   uuid not null references public.profiles(id) on delete cascade,
  reason     text,
  created_at timestamptz not null default now(),
  primary key (session_id, reporter)
);
alter table public.corr_review_reports enable row level security;
drop policy if exists admin_all on public.corr_review_reports;
create policy admin_all on public.corr_review_reports for all using (public.is_admin()) with check (public.is_admin());

-- part des notions validées d'une correction (expliquée = 1, approximative = ½), en %
create or replace function public.corr_score(p_marks jsonb, p_grid jsonb)
returns numeric language sql immutable as $$
  select case when coalesce(jsonb_array_length(p_grid), 0) = 0 then null
    else (select (count(*) filter (where v ->> 'm' = 'g') + 0.5 * count(*) filter (where v ->> 'm' = 'a')) * 100.0
                 / jsonb_array_length(p_grid) from jsonb_each(coalesce(p_marks, '{}'::jsonb)) e(k, v)) end;
$$;

-- le niveau de correcteur
create or replace function public.corr_level(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_n int; v_avg numeric; v_lvl int := 0; v_next jsonb; i int;
  -- seuils : [corrections, moyenne minimale]
  t_n int[] := array[1, 5, 12, 25, 50];
  t_a numeric[] := array[0, 2.5, 3.0, 3.3, 3.5];
  t_title text[] := array['Correcteur débutant', 'Correcteur', 'Correcteur confirmé', 'Correcteur expert', 'Correcteur référent'];
begin
  select count(*) into v_n from public.corr_sessions where corrector = p_user and status = 'done';
  select round(avg((r.rigor + r.clarity + r.respect + r.punctuality) / 4.0), 2) into v_avg
    from public.corr_reviews r join public.corr_sessions s on s.id = r.session_id
   where s.corrector = p_user and not r.hidden;
  for i in 1 .. 5 loop
    if v_n >= t_n[i] and (i = 1 or coalesce(v_avg, 0) >= t_a[i]) then v_lvl := i; end if;
  end loop;
  if v_lvl < 5 then
    v_next := jsonb_build_object('level', v_lvl + 1, 'title', t_title[v_lvl + 1], 'n', t_n[v_lvl + 1], 'avg', t_a[v_lvl + 1],
      'avg_ok', v_lvl + 1 = 1 or coalesce(v_avg, 0) >= t_a[v_lvl + 1]);
  end if;
  return jsonb_build_object('level', v_lvl, 'title', case when v_lvl = 0 then 'Pas encore correcteur' else t_title[v_lvl] end,
    'n', v_n, 'avg', v_avg, 'next', v_next,
    'pct', case when v_lvl = 5 then 100 else least(100, round(100.0 * v_n / t_n[v_lvl + 1]))::int end);
end $$;

-- le profil de correcteur, public
create or replace function public.corr_profile(p_pseudo text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); p record; v_admin boolean := public.is_admin(); v_dev numeric; v_m int;
begin
  if v_uid is null then return null; end if;
  select pr.id, pr.pseudo::text pseudo, pr.is_admin, pr.show_in_leaderboard into p
    from public.profiles pr where lower(pr.pseudo::text) = lower(btrim(p_pseudo)) limit 1;
  if not found then return null; end if;
  if not p.show_in_leaderboard and p.id <> v_uid and not v_admin then return jsonb_build_object('private', true); end if;

  -- écart : sa note de chaque correction moins la moyenne des autres correcteurs du même étudiant sur le même projet
  select round(avg(d), 0), count(*) into v_dev, v_m from (
    select public.corr_score(s.marks, s.grid) - avg(public.corr_score(o.marks, o.grid)) d
      from public.corr_sessions s
      join public.corr_sessions o on o.student = s.student and o.item_id = s.item_id and o.status = 'done'
                                 and o.corrector is distinct from s.corrector and o.id <> s.id
     where s.corrector = p.id and s.status = 'done'
     group by s.id, s.marks, s.grid) t;

  return jsonb_build_object(
    'pseudo', p.pseudo, 'me', p.id = v_uid, 'staff', p.is_admin, 'admin', v_admin,
    'level', public.corr_level(p.id),
    'students', (select count(distinct student) from public.corr_sessions where corrector = p.id and status = 'done'),
    'projects', (select count(distinct item_id) from public.corr_sessions where corrector = p.id and status = 'done'),
    'received', (select count(*) from public.corr_sessions where student = p.id and status = 'done' and passed and reviewed),
    'points', case when p.id = v_uid then (select coalesce(corr_points, 0) from public.profiles where id = p.id) end,
    'dev', case when v_m > 0 then jsonb_build_object('value', v_dev, 'm', v_m) end,
    'crit', (select jsonb_build_object('rigor', round(avg(r.rigor), 1), 'clarity', round(avg(r.clarity), 1),
                     'respect', round(avg(r.respect), 1), 'punctuality', round(avg(r.punctuality), 1), 'n', count(*))
               from public.corr_reviews r join public.corr_sessions s on s.id = r.session_id
              where s.corrector = p.id and not r.hidden),
    'tags', coalesce((select jsonb_agg(jsonb_build_object('tag', t.tag, 'n', t.n) order by t.n desc, t.tag)
               from (select tg tag, count(*) n from public.corr_reviews r join public.corr_sessions s on s.id = r.session_id,
                            unnest(r.tags) tg where s.corrector = p.id and not r.hidden group by tg order by count(*) desc, tg limit 5) t), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(x order by x ->> 'at' desc) from (
        select jsonb_build_object('id', r.session_id, 'at', r.created_at, 'item', it.title,
                 'author', jsonb_build_object('pseudo', a.pseudo, 'name', public.party_name(a.id)),
                 'avg', round((r.rigor + r.clarity + r.respect + r.punctuality) / 4.0, 2),
                 'tags', to_jsonb(r.tags), 'comment', r.comment, 'hidden', r.hidden,
                 'reported', exists (select 1 from public.corr_review_reports rr where rr.session_id = r.session_id and rr.reporter = v_uid),
                 'reports', case when v_admin then (select count(*) from public.corr_review_reports rr where rr.session_id = r.session_id) end,
                 'mine', s.student = v_uid) x
          from public.corr_reviews r
          join public.corr_sessions s on s.id = r.session_id
          join public.ue_items it on it.id = s.item_id
          join public.profiles a on a.id = s.student
         where s.corrector = p.id and (not r.hidden or v_admin)
         order by r.created_at desc limit 40) t), '[]'::jsonb));
end $$;

-- signaler un avis (insultant, hors sujet, mensonger…)
create or replace function public.corr_report(p_session uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_student uuid;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select s.student into v_student from public.corr_reviews r join public.corr_sessions s on s.id = r.session_id
   where r.session_id = p_session and not r.hidden;
  if not found then raise exception 'Avis introuvable'; end if;
  if v_student = v_uid then raise exception 'C''est ton propre avis'; end if;
  insert into public.corr_review_reports (session_id, reporter, reason)
  values (p_session, v_uid, nullif(left(btrim(coalesce(p_reason, '')), 300), ''))
  on conflict (session_id, reporter) do update set reason = excluded.reason, created_at = now();
  -- un nouveau signalement remet l'avis dans la file du Bocal
  update public.corr_reviews set kept = false where session_id = p_session;
end $$;

-- le Bocal : les avis signalés (todo) ou masqués (hidden)
create or replace function public.corr_mod_list(p_filter text default 'todo')
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au Bocal'; end if;
  return coalesce((select jsonb_agg(x order by x ->> 'last' desc) from (
    select jsonb_build_object('id', r.session_id, 'at', r.created_at, 'item', it.title, 'comment', r.comment, 'tags', to_jsonb(r.tags),
             'scores', jsonb_build_object('rigor', r.rigor, 'clarity', r.clarity, 'respect', r.respect, 'punctuality', r.punctuality),
             'hidden', r.hidden, 'hidden_at', r.hidden_at,
             'author', (select pseudo from public.profiles where id = s.student),
             'corrector', (select pseudo from public.profiles where id = s.corrector),
             'last', (select max(created_at) from public.corr_review_reports rr where rr.session_id = r.session_id),
             'reports', coalesce((select jsonb_agg(jsonb_build_object('by', pr.pseudo, 'reason', rr.reason, 'at', rr.created_at) order by rr.created_at desc)
                         from public.corr_review_reports rr join public.profiles pr on pr.id = rr.reporter where rr.session_id = r.session_id), '[]'::jsonb)) x
      from public.corr_reviews r
      join public.corr_sessions s on s.id = r.session_id
      join public.ue_items it on it.id = s.item_id
     where case when p_filter = 'hidden' then r.hidden
                else not r.hidden and not r.kept and exists (select 1 from public.corr_review_reports rr where rr.session_id = r.session_id) end
     limit 100) t), '[]'::jsonb);
end $$;

create or replace function public.corr_mod_set(p_session uuid, p_action text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au Bocal'; end if;
  if p_action = 'hide' then
    update public.corr_reviews set hidden = true, hidden_at = now(), hidden_by = auth.uid() where session_id = p_session;
  elsif p_action = 'keep' then
    update public.corr_reviews set kept = true where session_id = p_session;
  elsif p_action = 'restore' then
    update public.corr_reviews set hidden = false, hidden_at = null, hidden_by = null, kept = true where session_id = p_session;
  else raise exception 'Action inconnue'; end if;
end $$;

-- le nombre d'avis à traiter, pour la vue d'ensemble du Bocal
create or replace function public.corr_mod_count()
returns int language sql stable security definer set search_path = public as $$
  select case when public.is_admin() then (select count(*)::int from public.corr_reviews r
    where not r.hidden and not r.kept and exists (select 1 from public.corr_review_reports rr where rr.session_id = r.session_id)) end;
$$;

revoke all on function public.corr_score(jsonb, jsonb), public.corr_level(uuid), public.corr_profile(text), public.corr_report(uuid, text),
  public.corr_mod_list(text), public.corr_mod_set(uuid, text), public.corr_mod_count() from public, anon;
grant execute on function public.corr_profile(text), public.corr_report(uuid, text),
  public.corr_mod_list(text), public.corr_mod_set(uuid, text), public.corr_mod_count() to authenticated;
