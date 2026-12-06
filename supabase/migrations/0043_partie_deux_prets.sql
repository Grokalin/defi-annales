-- =====================================================================
-- 0043 · Une partie ne se lance qu'avec au moins 2 joueurs prêts dans le salon
-- À lancer une fois dans Supabase › SQL Editor (après 0042). Sans danger si relancé.
-- =====================================================================

create or replace function public.party_start(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.party_rooms := public.party_room_of(p_room); v_ids uuid[]; m record; v_msg text; v_k text[]; k text;
begin
  if r.host <> auth.uid() then raise exception 'Réservé au meneur'; end if;
  if r.phase <> 'lobby' then raise exception 'La partie a déjà commencé'; end if;
  -- une partie se joue à plusieurs : au moins 2 joueurs prêts (le meneur compte)
  if (select count(*) from public.party_members where room_id = p_room and ready) < 2 then
    raise exception 'Il faut au moins 2 joueurs prêts pour lancer la partie';
  end if;
  v_k := public.party_kinds_of(r.mode, r.kinds);
  -- le meneur doit avoir ouvert l'étape de chaque type choisi
  foreach k in array v_k loop
    v_msg := public.proj_lock_msg(auth.uid(), r.item_id, case when k in ('fc', 'io') then 'apprendre' when k = 'qcm' then 'entrainer' else 'annales' end);
    if v_msg is not null then raise exception '% (décoche ce type de questions)', v_msg; end if;
  end loop;
  -- d'abord ce que le groupe a le moins vu, tous types mélangés
  select array_agg(id) into v_ids from (
    select x.id from (
      select n.id, (select count(*) from public.fc_reviews c join public.party_members pm on pm.user_id = c.user_id and pm.room_id = p_room
                     where c.note_id = n.id and c.seen > 0) seen
        from public.fc_notes n
       where 'fc' = any(v_k) and n.item_id = r.item_id and n.status = 'validee'
      union all
      select mk.id, (select count(*) from public.io_cards c join public.party_members pm on pm.user_id = c.user_id and pm.room_id = p_room
                     where c.mask_id = mk.id and c.seen > 0) seen
        from public.io_images im join public.io_masks mk on mk.image_id = im.id
       where 'io' = any(v_k) and im.item_id = r.item_id and im.status = 'validee'
      union all
      select q.id, (select count(*) from public.cours_cards c join public.party_members pm on pm.user_id = c.user_id and pm.room_id = p_room
                     where c.question_id = q.id and c.seen > 0) seen
        from public.cours_playable(r.item_id) q
       where (q.kind = 'entrainement' and 'qcm' = any(v_k)) or (q.kind = 'annale' and 'annale' = any(v_k))) x
     order by x.seen, random()
     limit r.qcount) t;
  if coalesce(cardinality(v_ids), 0) = 0 then raise exception 'Rien de ce type en ligne dans ce projet pour l''instant'; end if;
  update public.party_rooms set questions = v_ids, phase = 'question', idx = 0, pending = null, phase_at = null where id = p_room;
  update public.party_members set ready = false where room_id = p_room;
  for m in select user_id from public.party_members where room_id = p_room loop
    perform public.party_session_for(p_room, m.user_id);
  end loop;
  perform public.party_bump(p_room);
end $$;

revoke all on function public.party_start(uuid) from public, anon;
grant execute on function public.party_start(uuid) to authenticated;
