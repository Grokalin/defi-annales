-- 0036 · Stockage des fichiers sur Cloudflare R2
-- Un fichier déplacé sur R2 garde son chemin, préfixé par « r2: » (ex. « r2:ue/…/cours.pdf »).
-- Ces fonctions servent à l'outil « Stockage » du bocal : inventaire, transfert, ménage de l'ancien stockage.

-- Inventaire de tous les fichiers référencés par l'intra
create or replace function public.files_inventory()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('path', f.path, 'size', f.size, 'title', f.title, 'src', f.src) order by f.src, f.path)
    from (
      select r.storage_path as path, max(r.size_bytes) as size, max(r.title) as title, 'ressource' as src
        from public.ue_resources r where r.storage_path is not null group by r.storage_path
      union all
      select i.storage_path, null::bigint, max(i.title), 'image'
        from public.io_images i where i.storage_path is not null group by i.storage_path
    ) f
  ), '[]'::jsonb);
end $$;

-- Après copie d'un fichier sur R2 : remplace l'ancien chemin partout (ressources, images, UE publiées)
create or replace function public.files_moved(p_old text, p_new text)
returns integer language plpgsql security definer set search_path = public as $$
declare n int := 0; m int;
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  if p_old is null or p_new is null or p_old like 'r2:%' or p_new not like 'r2:%' then raise exception 'Chemins invalides'; end if;
  update public.ue_resources set storage_path = p_new where storage_path = p_old; get diagnostics m = row_count; n := n + m;
  update public.io_images    set storage_path = p_new where storage_path = p_old; get diagnostics m = row_count; n := n + m;
  update public.ues set snapshot = replace(snapshot::text, to_jsonb(p_old)::text, to_jsonb(p_new)::text)::jsonb
   where snapshot is not null and strpos(snapshot::text, to_jsonb(p_old)::text) > 0;
  return n;
end $$;

-- Fichiers de l'ancien stockage Supabase que plus rien n'utilise (à supprimer après le transfert)
create or replace function public.files_orphans()
returns jsonb language plpgsql stable security definer set search_path = public, storage as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('path', o.name, 'size', coalesce((o.metadata->>'size')::bigint, 0)))
    from storage.objects o
    where o.bucket_id = 'ressources'
      and not exists (select 1 from public.ue_resources r where r.storage_path = o.name)
      and not exists (select 1 from public.io_images i where i.storage_path = o.name)
      and not exists (select 1 from public.ues u where u.snapshot is not null and strpos(u.snapshot::text, to_jsonb(o.name)::text) > 0)
  ), '[]'::jsonb);
end $$;

revoke all on function public.files_inventory()        from public, anon;
revoke all on function public.files_moved(text, text)   from public, anon;
revoke all on function public.files_orphans()          from public, anon;
grant execute on function public.files_inventory()      to authenticated;
grant execute on function public.files_moved(text, text) to authenticated;
grant execute on function public.files_orphans()        to authenticated;
