-- =====================================================================
-- Bocal (administration de l'intra) : indicateurs, liste des étudiants, rôles
-- À lancer une fois dans Supabase › SQL Editor. Sans danger si relancé.
-- =====================================================================

-- Indicateurs du tableau de bord
create or replace function public.bocal_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  return jsonb_build_object(
    'inscrits',             (select count(*) from public.profiles),
    'actifs_24h',           (select count(*) from auth.users where last_sign_in_at > now() - interval '24 hours'),
    'actifs_7j',            (select count(*) from auth.users where last_sign_in_at > now() - interval '7 days'),
    'nouveaux_7j',          (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'bocal',                (select count(*) from public.profiles where is_admin),
    'cours',                (select count(*) from public.courses),
    'signalements_ouverts', (select count(*) from public.reports where status = 'ouvert'),
    'questions',            coalesce((select jsonb_object_agg(status, n)
                                      from (select status, count(*) as n from public.questions group by status) s), '{}'::jsonb)
  );
end $$;

-- Étudiants avec leur adresse et leur dernière connexion (vide pour qui n'est pas du bocal)
create or replace function public.bocal_students()
returns table (id uuid, pseudo text, email text, created_at timestamptz, last_sign_in_at timestamptz, is_admin boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.pseudo::text, u.email::text, u.created_at, u.last_sign_in_at, p.is_admin
  from public.profiles p
  join auth.users u on u.id = p.id
  where public.is_admin()
  order by u.last_sign_in_at desc nulls last
$$;

-- Ajouter ou retirer quelqu'un du bocal
create or replace function public.bocal_set_admin(p_user uuid, p_admin boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  if p_user = auth.uid() and not p_admin then raise exception 'Tu ne peux pas te retirer toi-même du bocal'; end if;
  update public.profiles set is_admin = p_admin where id = p_user;
end $$;

revoke execute on function public.bocal_overview(), public.bocal_students(), public.bocal_set_admin(uuid, boolean) from public, anon;
grant execute on function public.bocal_overview(), public.bocal_students(), public.bocal_set_admin(uuid, boolean) to authenticated;
