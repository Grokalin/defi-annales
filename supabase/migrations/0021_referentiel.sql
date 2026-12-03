-- 0021 · Holodex : nouveau type de document « Référentiel ».
alter table public.ue_resources drop constraint if exists ue_resources_category_check;
alter table public.ue_resources add constraint ue_resources_category_check
  check (category in ('cm', 'referentiel', 'roneo', 'video', 'article', 'audio', 'autre'));
