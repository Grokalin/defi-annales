-- =====================================================================
-- Projets : chaque astre du holy graph est un projet auquel on s'inscrit (comme à 42).
-- Monde ouvert : aucun prérequis, aucune limite. Il faut être inscrit pour jouer.
-- L'astre s'allume dès l'inscription (Lueur), puis Éclat et Nova avec la maîtrise.
-- À lancer une fois dans Supabase › SQL Editor (après 0013). Sans danger si relancé.
-- =====================================================================

create table if not exists public.project_enrollments (
  user_id     uuid not null references public.profiles(id) on delete cascade,
  item_id     uuid not null references public.ue_items(id) on delete cascade,
  enrolled_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
create index if not exists project_enrollments_item on public.project_enrollments (item_id);
alter table public.project_enrollments enable row level security;
-- lecture et écriture uniquement à travers les fonctions ci-dessous

-- ceux qui ont déjà joué sont inscrits d'office
insert into public.project_enrollments (user_id, item_id, enrolled_at)
select user_id, item_id, min(started_at) from public.cours_sessions group by user_id, item_id
on conflict do nothing;

create or replace function public.project_enroll(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_new int;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Projet indisponible'; end if;
  insert into public.project_enrollments (user_id, item_id) values (v_uid, p_item) on conflict do nothing;
  get diagnostics v_new = row_count;
  if v_new > 0 then
    -- fil d'activité : « s'inscrit à Neurologie »
    perform public.push_activity(v_uid, 'projet', 0, (select left(title, 60) from public.ue_items where id = p_item));
  end if;
  return jsonb_build_object('enrolled', true, 'count', (select count(*) from public.project_enrollments where item_id = p_item));
end $$;

-- Quitter un projet : il sort de la liste, la progression est gardée pour plus tard
create or replace function public.project_leave(p_item uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.project_enrollments where user_id = auth.uid() and item_id = p_item
$$;

-- Nombre d'inscrits par projet (fiches du holy graph)
create or replace function public.project_counts()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(item_id::text, n), '{}'::jsonb)
  from (select item_id, count(*) n from public.project_enrollments group by item_id) t
$$;

-- Mes projets en cours, les plus urgents d'abord (carte de l'accueil)
create or replace function public.my_projects()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v jsonb;
begin
  if v_uid is null then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(p order by (p ->> 'due')::int desc, p ->> 'last_at' desc nulls last, p ->> 'enrolled_at' desc), '[]'::jsonb) into v
  from (
    select jsonb_build_object(
      'id', i.id, 'title', i.title, 'color', sb.color, 'ue_code', u.code, 'enrolled_at', e.enrolled_at,
      'mastery', public.cours_mastery(v_uid, i.id),
      'due', (select count(*) from public.cours_playable(i.id) q join public.cours_cards c on c.question_id = q.id and c.user_id = v_uid
              where c.seen > 0 and c.due <= public.today_paris()),
      'last_at', (select max(last_at) from public.cours_sessions s where s.user_id = v_uid and s.item_id = i.id)) p
    from public.project_enrollments e
    join public.ue_items i on i.id = e.item_id
    join public.ue_subjects sb on sb.id = i.subject_id
    join public.ues u on u.id = i.ue_id
    where e.user_id = v_uid and public.cours_visible(i.id)
  ) t;
  return v;
end $$;

-- L'inscription allume l'astre ; il faut être inscrit pour jouer ; la page sait si tu es inscrit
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
    when coalesce(v_seen, 0) = 0 then case when exists (select 1 from public.project_enrollments e where e.user_id = p_user and e.item_id = p_item) then 'app' else 'none' end
    when v_pct >= s.master and v_ann_seen >= v_ann_total then 'gold'
    when v_pct >= s.bright then 'bri'
    else 'app' end;
  return jsonb_build_object('pct', v_pct, 'state', v_state, 'seen', v_seen, 'last_at', v_last,
    'pale', v_last is not null and v_last < now() - make_interval(days => s.fade_days),
    'bright', s.bright, 'master', s.master);
end $$;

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
    'ranking', public.cours_ranking(p_item, 'semaine'),
    'enrolled', exists (select 1 from public.project_enrollments where user_id = v_uid and item_id = p_item),
    'enrolled_count', (select count(*) from public.project_enrollments where item_id = p_item))
  into v;
  return v;
end $$;

-- les astres allumés par une simple inscription apparaissent aussi dans le holy graph
create or replace function public.my_items_progress()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb := '{}'::jsonb; r record;
begin
  if auth.uid() is null then return v; end if;
  for r in select item_id from public.cours_cards where user_id = auth.uid() and item_id is not null
           union select item_id from public.project_enrollments where user_id = auth.uid() loop
    v := v || jsonb_build_object(r.item_id::text, public.cours_mastery(auth.uid(), r.item_id));
  end loop;
  return v;
end $$;

revoke execute on function public.cours_mastery(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.project_enroll(uuid), public.project_leave(uuid), public.project_counts(), public.my_projects() from public, anon;
grant execute on function public.project_enroll(uuid), public.project_leave(uuid), public.project_counts(), public.my_projects() to authenticated;
