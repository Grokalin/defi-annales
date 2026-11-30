-- =====================================================================
-- Backoffice : fonctions réservées aux administrateurs
-- =====================================================================
create or replace function public.admin_generate_challenge(p_day date)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé aux administrateurs'; end if;
  perform public.generate_daily_challenge(p_day);
end $$;

create or replace function public.admin_stats()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé aux administrateurs'; end if;
  return jsonb_build_object(
    'inscrits', (select count(*) from public.profiles),
    'joueurs_du_jour', (select count(*) from public.daily_scores where day = public.today_paris()),
    'reponses_du_jour', (select count(*) from public.answers where day = public.today_paris()),
    'signalements_ouverts', (select count(*) from public.reports where status = 'ouvert'));
end $$;

revoke execute on function public.admin_generate_challenge(date), public.admin_stats() from public, anon;
grant execute on function public.admin_generate_challenge(date), public.admin_stats() to authenticated;
