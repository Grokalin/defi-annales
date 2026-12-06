-- =====================================================================
-- 0055 · Mail de rappel au moment de la révélation (15 minutes avant l'oral)
-- • Un secret est généré ici, dans la base : il ne circule que entre Supabase et Vercel.
-- • corr_reveal_due(secret) rend les corrections qui commencent dans 15 minutes au plus,
--   avec les deux identités, et les marque pour ne jamais envoyer deux fois.
-- À lancer dans Supabase › SQL Editor, après 0054. Sans danger si relancé.
-- Ensuite : select secret from private.cron_secret;  → coller la valeur dans Vercel (CRON_SECRET).
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.cron_secret (
  id int primary key default 1 check (id = 1),
  secret text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
);
insert into private.cron_secret (id) values (1) on conflict do nothing;
revoke all on private.cron_secret from public, anon, authenticated;

create or replace function public.corr_reveal_due(p_secret text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if p_secret is null or p_secret is distinct from (select secret from private.cron_secret where id = 1) then
    raise exception 'Accès refusé';
  end if;
  with due as (
    update public.corr_sessions s set mailed = s.mailed || 'reveal'::text
    where s.status = 'booked' and s.slot_at is not null and s.corrector is not null
      and s.slot_at > now() and s.slot_at <= now() + interval '15 minutes'
      and not ('reveal' = any(s.mailed))
    returning s.id, s.slot_at, s.student, s.corrector, s.item_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id, 'slot_at', d.slot_at,
    'item', (select i.title from public.ue_items i where i.id = d.item_id),
    'student', jsonb_build_object('email', (select u.email from auth.users u where u.id = d.student),
      'name', public.party_name(d.student), 'pseudo', (select p.pseudo from public.profiles p where p.id = d.student)),
    'corrector', jsonb_build_object('email', (select u.email from auth.users u where u.id = d.corrector),
      'name', public.party_name(d.corrector), 'pseudo', (select p.pseudo from public.profiles p where p.id = d.corrector))
  )), '[]'::jsonb) into v from due d;
  return v;
end $$;

revoke all on function public.corr_reveal_due(text) from public;
grant execute on function public.corr_reveal_due(text) to anon, authenticated;
