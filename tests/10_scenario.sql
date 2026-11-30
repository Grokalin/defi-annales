-- Scénario de bout en bout : inscriptions, défi du jour, réponses, classement, signalements
\set ON_ERROR_STOP on
grant select on all tables in schema public to authenticated;
-- pour tester à toute heure
update public.app_settings set value = '23:59:59' where key = 'challenge_close';

-- validation en masse des QCM d'entraînement (ce que fera le backoffice)
update public.questions set status = 'validee' where kind = 'entrainement';

-- inscriptions
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-000000000001', 'mathieu.leroy@etu.u-paris.fr', '{"pseudo":"mathieu_l"}'),
 ('00000000-0000-0000-0000-000000000002', 'ines.b@etu.u-paris.fr', '{"pseudo":"molaire_rapide"}');

-- refusées : mauvais domaine, puis pseudo déjà pris
do $$ begin
  insert into auth.users (email, raw_user_meta_data) values ('x@gmail.com', '{"pseudo":"intrus"}');
  raise exception 'ÉCHEC : domaine non contrôlé';
exception when others then
  if sqlerrm like 'ÉCHEC%' then raise; end if; raise notice 'OK refus domaine : %', sqlerrm;
end $$;
do $$ begin
  insert into auth.users (email, raw_user_meta_data) values ('y@etu.u-paris.fr', '{"pseudo":"MATHIEU_L"}');
  raise exception 'ÉCHEC : pseudo en double accepté';
exception when others then
  if sqlerrm like 'ÉCHEC%' then raise; end if; raise notice 'OK refus pseudo pris';
end $$;

-- étudiant 1
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);

-- aucun accès direct aux bonnes réponses
do $$ begin
  perform correct from public.questions limit 1;
  if found then raise exception 'ÉCHEC : questions lisibles directement'; end if;
  raise notice 'OK questions masquées (0 ligne)';
end $$;

-- le défi : 20 questions, 12 annales + 8 entraînement, sans bonnes réponses
select jsonb_array_length(c -> 'questions') as nb_questions,
       (select count(*) from jsonb_array_elements(c -> 'questions') x where x ->> 'kind' = 'annale') as annales,
       (select count(*) from jsonb_array_elements(c -> 'questions') x where x ? 'correct') as fuites
from public.get_today_challenge() c;

-- répondre juste à la 1re question, faux à la 2e
create temp table t as
select x from jsonb_array_elements((public.get_today_challenge()) -> 'questions') x;

do $$
declare r jsonb; qid uuid; good text[];
begin
  select (x ->> 'id')::uuid into qid from t order by (x ->> 'position')::int limit 1;
  reset role; select correct into good from public.questions where id = qid; set role authenticated;
  r := public.submit_answer(qid, good, 'defi');
  raise notice 'Réponse juste : % pts, % erreur(s)', r ->> 'points', r ->> 'errors';
  begin
    perform public.submit_answer(qid, good, 'defi');
    raise exception 'ÉCHEC : double réponse acceptée';
  exception when others then
    if sqlerrm like 'ÉCHEC%' then raise; end if; raise notice 'OK double réponse refusée : %', sqlerrm;
  end;
  select (x ->> 'id')::uuid into qid from t order by (x ->> 'position')::int offset 1 limit 1;
  r := public.submit_answer(qid, array['a','b','c','d','e'], 'defi');
  raise notice 'Réponse « tout coché » : % pts, % erreur(s)', r ->> 'points', r ->> 'errors';
end $$;

-- étudiant 2 répond juste à 3 questions
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
do $$
declare qid uuid; good text[];
begin
  for qid in select (x ->> 'id')::uuid from t order by (x ->> 'position')::int limit 3 loop
    reset role; select correct into good from public.questions where id = qid; set role authenticated;
    perform public.submit_answer(qid, good, 'defi');
  end loop;
end $$;

-- classement du jour vu par l'étudiant 1
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select * from public.get_leaderboard();

-- progression et mode libre
select * from public.get_course_progress();
select jsonb_array_length(public.get_course_questions('digestif', 5)) as libre_digestif;

-- signalements : 3 signalements retirent la question des défis
reset role;
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-000000000003', 'c@etu.u-paris.fr', '{"pseudo":"la_digue"}');
set role authenticated;
do $$
declare qid uuid; u text;
begin
  select (x ->> 'id')::uuid into qid from t order by (x ->> 'position')::int limit 1;
  foreach u in array array['00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003'] loop
    perform set_config('request.jwt.claim.sub', u, false);
    perform public.report_question(qid, 'La correction me semble fausse');
  end loop;
end $$;
reset role;
select status, count(*) from public.questions group by status order by 1;

-- le tirage d'un autre jour évite les questions déjà sorties
select public.generate_daily_challenge(public.today_paris() + 1);
select count(*) as reprises_le_lendemain
from public.challenge_questions a join public.challenge_questions b using (question_id)
where a.day = public.today_paris() and b.day = public.today_paris() + 1;
select closes_at at time zone 'Europe/Paris' as cloture_paris from public.daily_challenges order by day;
