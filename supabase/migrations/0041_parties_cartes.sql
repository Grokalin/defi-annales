-- =====================================================================
-- 0041 · Parties de cartes : flashcards seules, images à légender seules, ou les deux mélangées
-- Mêmes étapes qu'une partie de flashcards : chacun a sa réponse en tête → la carte (ou le masque)
-- se retourne → chacun dit Bon / Encore, qui compte dans sa révision espacée.
-- À lancer une fois dans Supabase › SQL Editor (après 0040). Sans danger si relancé.
-- =====================================================================

alter table public.party_rooms drop constraint if exists party_rooms_mode_check;
alter table public.party_rooms add constraint party_rooms_mode_check check (mode in ('annale', 'entrainement', 'fc', 'io', 'cartes'));

create or replace function public.party_session_for(p_room uuid, p_user uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.party_rooms; v_sid uuid;
begin
  select * into r from public.party_rooms where id = p_room;
  insert into public.project_enrollments (user_id, item_id) values (p_user, r.item_id) on conflict do nothing;
  if r.mode in ('fc', 'io', 'cartes') then return null; end if;   -- les cartes vont directement dans la révision de chacun (party_grade)
  select session_id into v_sid from public.party_members where room_id = p_room and user_id = p_user;
  if v_sid is not null and exists (select 1 from public.cours_sessions where id = v_sid and questions = r.questions) then return v_sid; end if;
  if coalesce(cardinality(r.questions), 0) = 0 then return null; end if;
  insert into public.cours_sessions (user_id, item_id, mode, questions, mastery_before, rank_before)
  values (p_user, r.item_id, case when r.mode = 'annale' then 'express' else 'qcm' end, r.questions,
          (public.cours_mastery(p_user, r.item_id) ->> 'pct')::int, public.cours_rank_of(p_user, r.item_id, 'semaine'))
  returning id into v_sid;
  update public.party_members set session_id = v_sid where room_id = p_room and user_id = p_user;
  return v_sid;
end $$;

create or replace function public.party_award(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms; u uuid; v_got int;
begin
  select * into r from public.party_rooms where id = p_room;
  if r.mode not in ('fc', 'io', 'cartes') then return; end if;
  for u in select distinct user_id from public.party_answers where room_id = p_room and selected && '{ok,ko}' loop
    insert into public.xp_events (user_id, item_id, kind, xp) values (u, r.item_id, 'party_fc', 20) on conflict do nothing;
    get diagnostics v_got = row_count;
    if v_got > 0 then update public.profiles set xp = xp + 20 where id = u; end if;
  end loop;
end $$;

create or replace function public.party_go(p_room uuid, p_to text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms;
begin
  select * into r from public.party_rooms where id = p_room for update;
  if p_to = 'repart' and r.mode in ('fc', 'io', 'cartes') then p_to := 'correct'; end if;
  if p_to = 'repart' then
    update public.party_rooms set phase = 'repart',
           pending = case when r.reveal = 'auto' then 'correct' end,
           phase_at = case when r.reveal = 'auto' then now() + interval '3 seconds' end where id = p_room;
  elsif p_to = 'correct' then
    update public.party_rooms set phase = 'correct', pending = null, phase_at = null where id = p_room;
    update public.party_members set ready = false where room_id = p_room;
  elsif p_to = 'next' then
    if r.idx + 1 >= coalesce(cardinality(r.questions), 0) then
      update public.party_rooms set phase = 'end', pending = null, phase_at = null where id = p_room;
      perform public.party_award(p_room);
    else
      update public.party_rooms set phase = 'question', idx = r.idx + 1, pending = null, phase_at = null where id = p_room;
      update public.party_members set ready = false where room_id = p_room;
    end if;
  elsif p_to = 'end' then
    update public.party_rooms set phase = 'end', pending = null, phase_at = null where id = p_room;
    perform public.party_award(p_room);
  end if;
  perform public.party_bump(p_room);
end $$;

create or replace function public.party_create(p_item uuid, p_mode text default null, p_invite text[] default null)
returns text language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_code text; v_id uuid; v_mode text := p_mode; v_core jsonb; v_cur text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Cours indisponible'; end if;
  if v_mode is null then
    -- par défaut : ce que demande l'étape en cours du meneur
    v_core := public.proj_core(v_uid, p_item);
    select x ->> 'key' into v_cur from jsonb_array_elements(v_core -> 'steps') x where x ->> 'state' = 'cur' limit 1;
    v_mode := case
      when v_cur in ('decouvrir', 'apprendre') and (v_core -> 'fc' ->> 'total')::int > 0 and (v_core -> 'io' ->> 'total')::int > 0 then 'cartes'
      when v_cur in ('decouvrir', 'apprendre') and (v_core -> 'fc' ->> 'total')::int > 0 then 'fc'
      when v_cur in ('decouvrir', 'apprendre') and (v_core -> 'io' ->> 'total')::int > 0 then 'io'
      when v_cur = 'entrainer' then 'entrainement'
      when (v_core -> 'ann' ->> 'total')::int > 0 then 'annale'
      when (v_core -> 'qcm' ->> 'total')::int > 0 then 'entrainement'
      when (v_core -> 'fc' ->> 'total')::int > 0 then 'fc'
      else 'io' end;
  end if;
  if v_mode not in ('annale', 'entrainement', 'fc', 'io', 'cartes') then raise exception 'Mode inconnu'; end if;
  delete from public.party_members where user_id = v_uid;   -- une seule partie à la fois
  loop
    v_code := (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '') from generate_series(1, 4));
    exit when not exists (select 1 from public.party_rooms where code = v_code and phase <> 'end');
  end loop;
  insert into public.party_rooms (code, item_id, host, mode) values (v_code, p_item, v_uid, v_mode) returning id into v_id;
  insert into public.party_members (room_id, user_id, ready) values (v_id, v_uid, true);
  if p_invite is not null then
    insert into public.party_invites (room_id, user_id, invited_by)
    select v_id, p.id, v_uid from public.profiles p
     where lower(p.pseudo) in (select lower(btrim(x)) from unnest(p_invite) x) and p.id <> v_uid and not p.dnd
    on conflict do nothing;
  end if;
  return v_code;
end $$;

create or replace function public.party_start(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room); v_ids uuid[]; m record; v_msg text;
begin
  if r.host <> auth.uid() then raise exception 'Réservé au meneur'; end if;
  if r.phase <> 'lobby' then raise exception 'La partie a déjà commencé'; end if;
  v_msg := public.proj_lock_msg(auth.uid(), r.item_id, case when r.mode in ('fc', 'io', 'cartes') then 'apprendre' when r.mode = 'entrainement' then 'entrainer' else 'annales' end);
  if v_msg is not null then raise exception '% (choisis d''autres questions)', v_msg; end if;
  if r.mode in ('fc', 'io', 'cartes') then
    -- flashcards et/ou légendes d'images : d'abord celles que le groupe a le moins vues
    select array_agg(id) into v_ids from (
      select x.id from (
        select n.id, (select count(*) from public.fc_reviews c join public.party_members pm on pm.user_id = c.user_id and pm.room_id = p_room
                       where c.note_id = n.id and c.seen > 0) seen
          from public.fc_notes n
         where r.mode in ('fc', 'cartes') and n.item_id = r.item_id and n.status = 'validee'
        union all
        select mk.id, (select count(*) from public.io_cards c join public.party_members pm on pm.user_id = c.user_id and pm.room_id = p_room
                       where c.mask_id = mk.id and c.seen > 0) seen
          from public.io_images im join public.io_masks mk on mk.image_id = im.id
         where r.mode in ('io', 'cartes') and im.item_id = r.item_id and im.status = 'validee') x
       order by x.seen, random()
       limit r.qcount) t;
  else
    select array_agg(id) into v_ids from (
      select q.id from public.cours_playable(r.item_id) q
       where q.kind = r.mode
       order by (select count(*) from public.cours_cards c join public.party_members pm on pm.user_id = c.user_id and pm.room_id = p_room
                  where c.question_id = q.id and c.seen > 0), random()
       limit r.qcount) t;
  end if;
  if coalesce(cardinality(v_ids), 0) = 0 then
    raise exception '%', case r.mode when 'annale' then 'Pas encore d''annales en ligne dans ce projet'
                                     when 'fc' then 'Pas encore de flashcards en ligne dans ce projet'
                                     when 'io' then 'Pas encore d''images à légender en ligne dans ce projet'
                                     when 'cartes' then 'Pas encore de cartes en ligne dans ce projet'
                                     else 'Pas encore de QCM d''entraînement en ligne dans ce projet' end;
  end if;
  update public.party_rooms set questions = v_ids, phase = 'question', idx = 0, pending = null, phase_at = null where id = p_room;
  update public.party_members set ready = false where room_id = p_room;
  for m in select user_id from public.party_members where room_id = p_room loop
    perform public.party_session_for(p_room, m.user_id);
  end loop;
  perform public.party_bump(p_room);
end $$;

create or replace function public.party_grade(p_room uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room); v_prev text[]; v_note uuid;
begin
  if r.mode not in ('fc', 'io', 'cartes') or r.phase <> 'correct' then raise exception 'Pas maintenant'; end if;
  v_note := r.questions[r.idx + 1];
  select selected into v_prev from public.party_answers where room_id = p_room and idx = r.idx and user_id = auth.uid();
  insert into public.party_answers (room_id, idx, user_id, selected) values (p_room, r.idx, auth.uid(), case when p_ok then '{ok}'::text[] else '{ko}'::text[] end)
  on conflict (room_id, idx, user_id) do update set selected = excluded.selected, at = now();
  if v_prev is null or not (v_prev && '{ok,ko}') then
    -- une seule fois par carte : flashcard ou légende d'image
    if exists (select 1 from public.fc_notes where id = v_note) then perform public.fc_answer_unlocked(v_note, p_ok, false);
    else perform public.io_answer_unlocked(v_note, p_ok, false); end if;
  end if;
  update public.party_members set ready = true, last_seen = now() where room_id = p_room and user_id = auth.uid();
  perform public.party_bump(p_room);
  perform public.party_check(p_room);
end $$;

create or replace function public.party_state(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); r public.party_rooms; v_q uuid; v_mine text[]; v_fc boolean;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  select * into r from public.party_rooms where code = upper(btrim(p_code)) order by (phase <> 'end') desc, created_at desc limit 1;
  if not found then raise exception 'Aucune partie avec ce code'; end if;
  update public.party_members set last_seen = now() where room_id = r.id and user_id = v_uid;
  perform public.party_tick(r.id);
  select * into r from public.party_rooms where id = r.id;
  if not exists (select 1 from public.party_members where room_id = r.id and user_id = v_uid) then
    return jsonb_build_object('gone', true, 'phase', r.phase, 'code', r.code,
      'item', (select jsonb_build_object('id', it.id, 'title', it.title) from public.ue_items it where it.id = r.item_id));
  end if;
  v_fc := r.mode in ('fc', 'io', 'cartes');
  v_q := case when r.phase in ('question', 'repart', 'correct') then r.questions[r.idx + 1] end;
  select selected into v_mine from public.party_answers where room_id = r.id and idx = r.idx and user_id = v_uid;

  return jsonb_build_object(
    'room', jsonb_build_object('id', r.id, 'code', r.code, 'phase', r.phase, 'idx', r.idx, 'mode', r.mode, 'qcount', r.qcount,
      'reveal', r.reveal, 'pending', r.pending, 'rev', r.rev,
      'total', case when r.phase = 'lobby' then r.qcount else cardinality(r.questions) end,
      'in_ms', case when r.phase_at is not null then greatest(0, (extract(epoch from (r.phase_at - now())) * 1000)::int) end,
      'available', case when r.mode in ('fc', 'io', 'cartes') then
                          (case when r.mode <> 'io' then (select count(*) from public.fc_notes n where n.item_id = r.item_id and n.status = 'validee') else 0 end)
                        + (case when r.mode <> 'fc' then (select count(*) from public.io_images im join public.io_masks m on m.image_id = im.id where im.item_id = r.item_id and im.status = 'validee') else 0 end)
                        else (select count(*) from public.cours_playable(r.item_id) q where q.kind = r.mode) end,
      'counts', jsonb_build_object(
        'fc', (select count(*) from public.fc_notes n where n.item_id = r.item_id and n.status = 'validee'),
        'io', (select count(*) from public.io_images im join public.io_masks m on m.image_id = im.id where im.item_id = r.item_id and im.status = 'validee'),
        'entrainement', (select count(*) from public.cours_playable(r.item_id) q where q.kind = 'entrainement'),
        'annale', (select count(*) from public.cours_playable(r.item_id) q where q.kind = 'annale')),
      'item', (select jsonb_build_object('id', it.id, 'title', it.title) from public.ue_items it where it.id = r.item_id)),
    'me', jsonb_build_object('id', v_uid, 'host', r.host = v_uid,
      'session', (select session_id from public.party_members where room_id = r.id and user_id = v_uid)),
    'members', (select jsonb_agg(jsonb_build_object('id', m.user_id, 'pseudo', p.pseudo, 'xp', coalesce(p.xp, 0),
                   'name', public.party_name(p.id),
                   'host', m.user_id = r.host, 'ready', m.ready,
                   'answered', exists (select 1 from public.party_answers a where a.room_id = r.id and a.idx = r.idx and a.user_id = m.user_id))
                   order by m.joined_at)
                from public.party_members m join public.profiles p on p.id = m.user_id where m.room_id = r.id),
    'invited', coalesce((select jsonb_agg(p.pseudo order by i.created_at) from public.party_invites i join public.profiles p on p.id = i.user_id
                          where i.room_id = r.id and i.created_at > now() - interval '15 minutes'), '[]'::jsonb),
    'question', case when v_fc then coalesce(
                   (select jsonb_build_object('id', n.id, 'stem', n.front, 'front_imgs', to_jsonb(n.front_imgs), 'single', false, 'theme', n.theme,
                      'kind', 'fc', 'options', '[]'::jsonb, 'source', 'FLASHCARD')
                      from public.fc_notes n where n.id = v_q),
                   -- légende d'image : l'image et ses masques, sans les légendes (elles arrivent à la correction)
                   (select jsonb_build_object('id', m.id, 'stem', im.title, 'single', false, 'theme', im.theme, 'kind', 'io', 'options', '[]'::jsonb,
                      'source', 'IMAGE OCCLUSION',
                      'image', jsonb_build_object('id', im.id, 'title', im.title, 'path', im.storage_path, 'width', im.width, 'height', im.height, 'mode', im.mode,
                        'masks', (select jsonb_agg(jsonb_build_object('id', x.id, 'ord', x.ord, 'shapes', x.shapes) order by x.ord) from public.io_masks x where x.image_id = im.id)))
                      from public.io_masks m join public.io_images im on im.id = m.image_id where m.id = v_q))
                 else
                   (select jsonb_build_object('id', q.id, 'stem', q.stem, 'single', q.single, 'theme', q.theme, 'kind', q.kind,
                      'options', (select coalesce(jsonb_agg(o order by o ->> 'letter'), '[]'::jsonb) from jsonb_array_elements(q.options) o where coalesce(o ->> 'text', '') <> ''),
                      'source', case when q.kind = 'annale' then (select 'ANNALE ' || a.year || ' · ' || upper(a.label) from public.cours_annales a where a.id = q.annale_id) else 'QCM D''ENTRAÎNEMENT' end)
                    from public.questions q where q.id = v_q) end,
    'mine', coalesce(to_jsonb(v_mine), '[]'::jsonb),
    'answers', case when r.phase in ('repart', 'correct') then
                 (select coalesce(jsonb_agg(jsonb_build_object('id', a.user_id, 'pseudo', p.pseudo, 'selected', to_jsonb(a.selected),
                          'errors', case when r.phase <> 'correct' then null
                                         when v_fc then case when a.selected = '{ok}' then 0 when a.selected = '{ko}' then 1 end
                                         else public.party_errors(v_q, a.selected) end) order by p.pseudo), '[]'::jsonb)
                    from public.party_answers a join public.profiles p on p.id = a.user_id where a.room_id = r.id and a.idx = r.idx) end,
    'correction', case when r.phase <> 'correct' then null
                   when v_fc then coalesce(
                     (select jsonb_build_object('correct', '[]'::jsonb, 'back', n.back, 'back_imgs', to_jsonb(n.back_imgs), 'extra', n.extra,
                        'correction', null, 'trap', n.trap, 'source', n.source, 'slide', n.slide)
                        from public.fc_notes n where n.id = v_q),
                     (select jsonb_build_object('correct', '[]'::jsonb, 'label', m.label, 'extra', im.note, 'correction', null, 'trap', null,
                        'source', null, 'slide', im.slide)
                        from public.io_masks m join public.io_images im on im.id = m.image_id where m.id = v_q))
                   else
                     (select jsonb_build_object('correct', to_jsonb(q.correct), 'correction', q.correction, 'trap', q.trap, 'slide', q.slide)
                        from public.questions q where q.id = v_q) end,
    'pdf', (select storage_path from public.ue_resources where item_id = r.item_id and kind = 'pdf' and storage_path is not null
             order by (category = 'cm') desc, position limit 1),
    'summary', case when r.phase <> 'end' then null
                 when v_fc then
                   (select coalesce(jsonb_agg(jsonb_build_object('idx', t.i - 1, 'answered', t.n, 'ok', t.ok,
                            'stem', coalesce(n.front, im.title || coalesce(' · ' || mk.label, ''))) order by t.i), '[]'::jsonb)
                      from (select g.i, g.qid,
                                   (select count(*) from public.party_answers a where a.room_id = r.id and a.idx = g.i - 1 and a.selected && '{ok,ko}') n,
                                   (select count(*) from public.party_answers a where a.room_id = r.id and a.idx = g.i - 1 and a.selected = '{ok}') ok
                              from unnest(r.questions) with ordinality g(qid, i)) t
                      left join public.fc_notes n on n.id = t.qid
                      left join public.io_masks mk on mk.id = t.qid
                      left join public.io_images im on im.id = mk.image_id
                     where t.n > 0)
                 else
                   (select coalesce(jsonb_agg(jsonb_build_object('idx', t.i - 1, 'stem', q.stem, 'answered', t.n, 'ok', t.ok) order by t.i), '[]'::jsonb)
                      from (select g.i, g.qid,
                                   (select count(*) from public.party_answers a where a.room_id = r.id and a.idx = g.i - 1) n,
                                   (select count(*) from public.party_answers a where a.room_id = r.id and a.idx = g.i - 1 and public.party_errors(g.qid, a.selected) = 0) ok
                              from unnest(r.questions) with ordinality g(qid, i)) t
                      join public.questions q on q.id = t.qid
                     where t.n > 0) end);
end $$;

create or replace function public.proj_campaign(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_today date := public.today_paris();
  v_core jsonb; s jsonb; v_new jsonb := '[]'::jsonb; v_xp int; v_got int;
  v_enrolled timestamptz; v_last public.party_rooms; v_lp jsonb; v_state text;
begin
  if v_uid is null then raise exception 'Connexion requise'; end if;
  if not public.cours_visible(p_item) then raise exception 'Projet indisponible'; end if;
  select enrolled_at into v_enrolled from public.project_enrollments where user_id = v_uid and item_id = p_item;
  v_core := public.proj_core(v_uid, p_item);

  -- une étape terminée rapporte son XP une seule fois
  if v_enrolled is not null then
    for s in select x from jsonb_array_elements(v_core -> 'steps') x where x ->> 'state' = 'done' loop
      v_xp := case s ->> 'key' when 'decouvrir' then 20 when 'apprendre' then 40 when 'entrainer' then 40 when 'annales' then 60 else 0 end;
      continue when v_xp = 0;
      insert into public.xp_events (user_id, item_id, kind, xp) values (v_uid, p_item, 'etape:' || (s ->> 'key'), v_xp) on conflict do nothing;
      get diagnostics v_got = row_count;
      if v_got > 0 then
        update public.profiles set xp = xp + v_xp where id = v_uid;
        v_new := v_new || jsonb_build_object('key', s ->> 'key', 'title', public.proj_step_title(s ->> 'key'), 'xp', v_xp);
      end if;
    end loop;
  end if;

  -- ma dernière partie sur ce projet
  select r.* into v_last from public.party_rooms r
   where r.item_id = p_item and exists (select 1 from public.party_answers pa where pa.room_id = r.id and pa.user_id = v_uid)
   order by r.created_at desc limit 1;
  if found then
    v_lp := jsonb_build_object('at', v_last.created_at, 'mode', v_last.mode, 'live', v_last.phase <> 'end',
      'played', (select count(distinct idx) from public.party_answers where room_id = v_last.id),
      'players', (select coalesce(jsonb_agg(distinct p.pseudo), '[]'::jsonb) from public.party_answers pa join public.profiles p on p.id = pa.user_id
                   where pa.room_id = v_last.id and pa.user_id <> v_uid and p.pseudo is not null),
      'divided', (select count(*) from (
                    select t.idx from (
                      select pa.idx, case when v_last.mode in ('fc', 'io', 'cartes') then pa.selected = '{ok}' else public.party_errors(v_last.questions[pa.idx + 1], pa.selected) = 0 end ok
                        from public.party_answers pa where pa.room_id = v_last.id and (v_last.mode not in ('fc', 'io', 'cartes') or pa.selected && '{ok,ko}')) t
                    group by t.idx having bool_or(t.ok) and bool_or(not t.ok)) g),
      'due', case when v_last.mode in ('fc', 'io', 'cartes')
               then (select count(*) from public.fc_reviews c where c.user_id = v_uid and c.note_id = any(v_last.questions) and c.seen > 0 and c.due <= v_today)
                  + (select count(*) from public.io_cards c where c.user_id = v_uid and c.mask_id = any(v_last.questions) and c.seen > 0 and c.due <= v_today)
               else (select count(*) from public.cours_cards c where c.user_id = v_uid and c.question_id = any(v_last.questions) and c.seen > 0 and c.due <= v_today) end);
  end if;

  v_state := v_core -> 'mastery' ->> 'state';
  return v_core || jsonb_build_object(
    'enrolled_at', v_enrolled,
    'new_xp', v_new,
    'streak', public.proj_streak(v_uid),
    'me', (select jsonb_build_object('dnd', p.dnd, 'pseudo', p.pseudo) from public.profiles p where p.id = v_uid),
    -- qui travaille ce projet en ce moment
    'live', coalesce((select jsonb_agg(t.j) from (
              select jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id), 'what', pr.what, 'dnd', p.dnd, 'xp', coalesce(p.xp, 0)) j
                from public.presence pr join public.profiles p on p.id = pr.user_id
               where pr.item_id = p_item and pr.at > now() - interval '3 minutes' and pr.user_id <> v_uid
                 and p.pseudo is not null and p.show_in_leaderboard
               order by p.dnd, pr.at desc limit 8) t), '[]'::jsonb),
    'live_count', (select count(*) from public.presence pr where pr.item_id = p_item and pr.at > now() - interval '3 minutes' and pr.user_id <> v_uid),
    -- ma partie en cours (pour y retourner)
    'hosting', (select jsonb_build_object('code', r.code, 'item', it.title, 'here', r.item_id = p_item)
                  from public.party_members pm join public.party_rooms r on r.id = pm.room_id and r.phase <> 'end'
                  join public.ue_items it on it.id = r.item_id
                 where pm.user_id = v_uid and pm.last_seen > now() - interval '25 seconds' order by pm.joined_at desc limit 1),
    'last_party', v_lp,
    -- ceux avec qui j'ai révisé ce projet
    'team', coalesce((select jsonb_agg(t.j order by t.n desc, t.pseudo) from (
              select p.pseudo, o.n, jsonb_build_object('pseudo', p.pseudo, 'name', public.party_name(p.id), 'n', o.n,
                       'mastery', public.cours_mastery(p.id, p_item)) j
                from (select pa.user_id, count(distinct pa.room_id) n from public.party_answers pa
                       where pa.room_id in (select pa2.room_id from public.party_answers pa2 join public.party_rooms r on r.id = pa2.room_id
                                             where pa2.user_id = v_uid and r.item_id = p_item)
                         and pa.user_id <> v_uid group by pa.user_id) o
                join public.profiles p on p.id = o.user_id where p.pseudo is not null
               order by o.n desc limit 6) t), '[]'::jsonb),
    'trophies', jsonb_build_object(
      'lueur', v_enrolled is not null,
      'eclat', v_state in ('bri', 'gold'),
      'nova', v_state = 'gold',
      'equipe', exists (select 1 from public.party_answers pa join public.party_rooms r on r.id = pa.room_id
                         where pa.user_id = v_uid and r.item_id = p_item and r.phase = 'end'),
      'meneur', (select count(*) from public.party_rooms r where r.item_id = p_item and r.host = v_uid and r.phase = 'end'
                   and exists (select 1 from public.party_answers pa where pa.room_id = r.id))));
end $$;

revoke execute on function public.party_award(uuid), public.party_session_for(uuid, uuid), public.party_go(uuid, text) from public, anon, authenticated;
revoke all on function public.proj_campaign(uuid), public.party_create(uuid, text, text[]), public.party_grade(uuid, boolean),
  public.party_start(uuid), public.party_state(text) from public, anon;
grant execute on function public.proj_campaign(uuid), public.party_create(uuid, text, text[]), public.party_grade(uuid, boolean),
  public.party_start(uuid), public.party_state(text) to authenticated;
