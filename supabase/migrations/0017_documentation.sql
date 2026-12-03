-- =====================================================================
-- Documentation d'un projet rangée par type : cours magistral (PDF), ronéo, vidéo, article, audio
-- (par exemple un podcast NotebookLM pour une première approche du sujet).
-- À lancer une fois dans Supabase › SQL Editor (après 0016). Sans danger si relancé.
-- =====================================================================

alter table public.ue_resources add column if not exists category text;
update public.ue_resources set category = case kind when 'pdf' then 'cm' when 'video' then 'video' else 'article' end where category is null;
alter table public.ue_resources alter column category set default 'cm';
alter table public.ue_resources alter column category set not null;

alter table public.ue_resources drop constraint if exists ue_resources_kind_check;
alter table public.ue_resources add constraint ue_resources_kind_check check (kind in ('pdf', 'video', 'link', 'audio', 'file'));
alter table public.ue_resources drop constraint if exists ue_resources_category_check;
alter table public.ue_resources add constraint ue_resources_category_check check (category in ('cm', 'roneo', 'video', 'article', 'audio', 'autre'));

-- la page du projet connaît le type de chaque document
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
