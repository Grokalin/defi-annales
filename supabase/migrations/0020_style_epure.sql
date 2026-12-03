-- =====================================================================
-- Nouveau style de QCM « Épuré » (repris du deck Anki « Intra · QCM entraînement »).
-- À lancer une fois dans Supabase › SQL Editor (après 0019). Sans danger si relancé.
-- =====================================================================
alter table public.cours_settings drop constraint if exists cours_settings_card_style_check;
alter table public.cours_settings add constraint cours_settings_card_style_check
  check (card_style in ('suture', 'nephron', 'papier', 'neon', 'epure'));
alter table public.cours_drafts drop constraint if exists cours_drafts_style_check;
alter table public.cours_drafts add constraint cours_drafts_style_check
  check (style in ('suture', 'nephron', 'papier', 'neon', 'epure'));
