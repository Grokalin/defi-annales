-- =====================================================================
-- 0035 · Comptes à rebours : les échéances (partiels…) que le bocal programme,
-- affichées dans le bandeau du profil de chaque étudiant.
-- À lancer une fois dans Supabase › SQL Editor (après 0034). Sans danger si relancé.
-- =====================================================================

create table if not exists public.countdowns (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  at timestamptz not null,
  show_days int not null default 30 check (show_days between 1 and 365),
  created_at timestamptz not null default now()
);
alter table public.countdowns enable row level security;

-- tout étudiant connecté les lit ; seul le bocal les crée, les modifie ou les retire
drop policy if exists countdowns_read on public.countdowns;
create policy countdowns_read on public.countdowns for select to authenticated using (true);
drop policy if exists countdowns_bocal on public.countdowns;
create policy countdowns_bocal on public.countdowns for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.countdowns to authenticated;
