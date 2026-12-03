-- =====================================================================
-- Base de QCM d'un projet : une seule base, des statuts (à relire, en ligne, masqué)
-- et le suivi de la promo (thèmes, QCM suspects, signalements).
-- À lancer une fois dans Supabase › SQL Editor (après 0018). Sans danger si relancé.
-- =====================================================================

-- Les brouillons de deck disparaissent : leurs QCM restent « à relire » dans la base du projet
update public.questions set draft_id = null where draft_id is not null;
delete from public.cours_drafts;

create index if not exists answers_question on public.answers (question_id, created_at desc);

-- Statistiques de chaque QCM d'un projet : réponses, réussite, part de la promo qui coche chaque proposition
create or replace function public.bocal_qcm_stats(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  with ans as (
    select a.question_id, a.selected, a.errors from public.answers a
    join public.questions q on q.id = a.question_id where q.item_id = p_item),
  base as (
    select question_id, count(*)::int n, round(100.0 * avg((errors = 0)::int))::int rate from ans group by 1),
  picks as (
    select a.question_id, o ->> 'letter' l, round(100.0 * avg(((o ->> 'letter') = any (a.selected))::int))::int pct
    from ans a join public.questions q on q.id = a.question_id cross join jsonb_array_elements(q.options) o group by 1, 2)
  select coalesce(jsonb_object_agg(b.question_id, jsonb_build_object('n', b.n, 'rate', b.rate,
           'picks', (select jsonb_object_agg(p.l, p.pct) from picks p where p.question_id = b.question_id))), '{}'::jsonb)
    into v from base b;
  return v;
end $$;

-- Tableau de suivi d'un projet
create or replace function public.bocal_project_stats(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  with qs as (select * from public.questions where item_id = p_item and draft_id is null),
  ans as (select a.*, q.theme, q.kind from public.answers a join qs q on q.id = a.question_id),
  per_q as (
    select q.id, q.stem, q.correct, q.kind, count(a.id)::int n, round(100.0 * avg((a.errors = 0)::int))::int rate
    from qs q join ans a on a.question_id = q.id where q.status = 'validee' group by q.id, q.stem, q.correct, q.kind having count(a.id) >= 10),
  wrong as (
    select distinct on (p.id) p.id, o ->> 'letter' l,
      round(100.0 * avg(((o ->> 'letter') = any (a.selected))::int))::int pct
    from per_q p join qs q on q.id = p.id cross join jsonb_array_elements(q.options) o join ans a on a.question_id = p.id
    where not ((o ->> 'letter') = any (p.correct))
    group by p.id, o ->> 'letter' order by p.id, 3 desc),
  tq as (
    select coalesce(nullif(theme, ''), 'Général') th, (count(*) filter (where status = 'validee'))::int qcm
    from qs where status <> 'archivee' group by 1),
  ta as (
    select coalesce(nullif(theme, ''), 'Général') th,
      (count(*) filter (where created_at > now() - interval '30 days'))::int n,
      (count(distinct user_id) filter (where created_at > now() - interval '30 days'))::int students,
      round(100.0 * avg((errors = 0)::int) filter (where created_at > now() - interval '30 days'))::int rate,
      round(100.0 * avg((errors = 0)::int) filter (where created_at > now() - interval '7 days'))::int rate7,
      round(100.0 * avg((errors = 0)::int) filter (where created_at <= now() - interval '7 days' and created_at > now() - interval '30 days'))::int rate_prev
    from ans group by 1)
  select jsonb_build_object(
    'enrolled', (select count(*) from public.project_enrollments where item_id = p_item),
    'active7', (select count(distinct user_id) from public.cours_sessions where item_id = p_item and last_at > now() - interval '7 days'),
    'answers7', (select count(*) from ans where created_at > now() - interval '7 days'),
    'answers_prev7', (select count(*) from ans where created_at <= now() - interval '7 days' and created_at > now() - interval '14 days'),
    'rate30', (select round(100.0 * avg((errors = 0)::int))::int from ans where created_at > now() - interval '30 days'),
    'counts', jsonb_build_object(
      'live', (select count(*) from qs where kind = 'entrainement' and status = 'validee'),
      'review', (select count(*) from qs where kind = 'entrainement' and status in ('brouillon', 'signalee')),
      'hidden', (select count(*) from qs where kind = 'entrainement' and status = 'archivee')),
    'themes', coalesce((select jsonb_agg(jsonb_build_object('theme', t.th, 'qcm', t.qcm, 'n', coalesce(a.n, 0), 'students', coalesce(a.students, 0),
          'rate', a.rate, 'rate7', a.rate7, 'rate_prev', a.rate_prev) order by a.rate nulls last, t.th)
        from tq t left join ta a on a.th = t.th), '[]'::jsonb),
    'suspects', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'stem', left(regexp_replace(p.stem, '<[^>]*>', '', 'g'), 140), 'kind', p.kind,
          'n', p.n, 'rate', p.rate, 'wrong', upper(w.l), 'wrong_pct', w.pct) order by p.rate)
        from per_q p left join wrong w on w.id = p.id
        where p.rate < 25 or p.rate >= 97 or w.pct >= 60), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'message', r.message, 'at', r.created_at, 'pseudo', pr.pseudo,
          'question_id', q.id, 'stem', left(regexp_replace(q.stem, '<[^>]*>', '', 'g'), 120), 'kind', q.kind) order by r.created_at desc)
        from public.reports r join qs q on q.id = r.question_id left join public.profiles pr on pr.id = r.user_id
        where r.status = 'ouvert'), '[]'::jsonb))
  into v;
  return v;
end $$;

revoke execute on function public.bocal_qcm_stats(uuid), public.bocal_project_stats(uuid) from public, anon;
grant execute on function public.bocal_qcm_stats(uuid), public.bocal_project_stats(uuid) to authenticated;
