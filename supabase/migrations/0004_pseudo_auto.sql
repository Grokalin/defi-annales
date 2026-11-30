-- =====================================================================
-- Pseudo automatique façon 42 : 1re lettre du prénom + 5 premières lettres du nom
-- prenom.nom@etu.u-paris.fr -> pnom ; doublon -> pnom2, pnom3…
-- =====================================================================
create or replace function public.make_pseudo(p_email text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_local text := lower(split_part(p_email, '@', 1));
  v_first text;
  v_last  text;
  v_base  text;
  v_try   text;
  v_n     int := 1;
begin
  -- retire les accents et tout ce qui n'est pas une lettre, un chiffre ou un point
  v_local := translate(v_local,
    'àâäáãåçéèêëíìîïñóòôöõúùûüýÿæœ',
    'aaaaaaceeeeiiiinooooouuuuyyao');
  v_local := regexp_replace(v_local, '[^a-z0-9.]', '', 'g');
  v_local := regexp_replace(v_local, '[0-9]+$', '');   -- prenom.nom2 -> prenom.nom

  if position('.' in v_local) > 0 then
    v_first := split_part(v_local, '.', 1);
    v_last  := regexp_replace(substr(v_local, length(v_first) + 2), '[^a-z]', '', 'g');
    v_base  := left(v_first, 1) || left(v_last, 5);
  else
    v_base  := left(regexp_replace(v_local, '[^a-z]', '', 'g'), 6);
  end if;
  if length(v_base) < 3 then v_base := rpad(v_base, 3, 'x'); end if;

  v_try := v_base;
  while exists (select 1 from public.profiles where pseudo = v_try::citext) loop
    v_n := v_n + 1;
    v_try := v_base || v_n;
  end loop;
  return v_try;
end $$;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_domain text := lower(split_part(new.email, '@', 2));
begin
  if v_domain <> lower(public.setting('email_domain'))
     and not exists (select 1 from public.allowed_emails where email = new.email) then
    raise exception 'Inscription réservée aux adresses @%', public.setting('email_domain');
  end if;
  insert into public.profiles (id, pseudo) values (new.id, public.make_pseudo(new.email));
  return new;
end $$;

revoke execute on function public.make_pseudo(text) from public, anon, authenticated;

-- L'étudiant ne choisit plus son pseudo : il peut seulement apparaître ou non au classement
create or replace function public.set_show_in_leaderboard(p_show boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  update public.profiles set show_in_leaderboard = p_show where id = auth.uid();
end $$;
revoke execute on function public.set_show_in_leaderboard(boolean) from public, anon;
grant execute on function public.set_show_in_leaderboard(boolean) to authenticated;
revoke execute on function public.update_my_profile(text, boolean) from authenticated;
