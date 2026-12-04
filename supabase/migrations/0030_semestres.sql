-- =====================================================================
-- 0030 · Semestres du cursus d'odontologie : S1 = premier semestre de DFGSO2
-- (S1-S2 DFGSO2, S3-S4 DFGSO3, S5-S6 DFASO1, S7-S8 DFASO2, S9-S10 6e année).
-- Les UE déjà étiquetées avec l'ancienne numérotation (S5 = DFGSO3) sont décalées une seule fois.
-- À lancer une fois dans Supabase › SQL Editor (après 0029). Sans danger si relancé.
-- =====================================================================

create table if not exists public.hg_meta (key text primary key, done_at timestamptz not null default now());
alter table public.hg_meta enable row level security;

do $$
begin
  insert into public.hg_meta (key) values ('semestres_dfgso2');
  -- première fois seulement : on décale de deux semestres
  update public.ues set semester = greatest(1, semester - 2);
exception when unique_violation then
  null;   -- déjà fait
end $$;

alter table public.ues alter column semester set default 3;
alter table public.ues drop constraint if exists ues_semester_check;
alter table public.ues add constraint ues_semester_check check (semester between 1 and 10);
