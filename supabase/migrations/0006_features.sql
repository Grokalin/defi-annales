-- =====================================================================
-- Fonctionnalités de l'intra activables par le bocal
-- À lancer une fois dans Supabase › SQL Editor (après 0005). Sans danger si relancé.
-- =====================================================================
create table if not exists public.features (
  key        text primary key,
  enabled    boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

insert into public.features (key) values
  ('agenda'), ('evaluations'), ('logtime'), ('projets'), ('defi'), ('expertises')
on conflict (key) do nothing;

alter table public.features enable row level security;
drop policy if exists read_features on public.features;
create policy read_features on public.features for select to authenticated using (true);
-- Pas de modification directe : seulement via bocal_set_feature (réservée au bocal)

-- À utiliser dans toute fonction d'une fonctionnalité : elle s'arrête net si le bocal l'a coupée
create or replace function public.feature_enabled(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from public.features where key = p_key), true)
$$;

create or replace function public.bocal_set_feature(p_key text, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé au bocal'; end if;
  update public.features set enabled = p_enabled, updated_at = now(), updated_by = auth.uid() where key = p_key;
  if not found then raise exception 'Fonctionnalité inconnue : %', p_key; end if;
end $$;

revoke execute on function public.bocal_set_feature(text, boolean) from public, anon;
grant execute on function public.bocal_set_feature(text, boolean) to authenticated;
grant execute on function public.feature_enabled(text) to authenticated;

-- Le tirage automatique du défi du jour respecte l'interrupteur « Défi du jour »
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'defi-du-jour') then
      perform cron.unschedule('defi-du-jour');
    end if;
    perform cron.schedule(
      'defi-du-jour',
      '5 22 * * *',
      $job$ select public.generate_daily_challenge(((now() at time zone 'Europe/Paris') + interval '1 hour')::date)
            where public.feature_enabled('defi') $job$
    );
  end if;
end $$;
