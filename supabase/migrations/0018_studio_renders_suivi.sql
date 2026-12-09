-- 0018 — Suivi des exports MP4 (file d'attente, temps-machine AWS, coûts) + 4K.
-- Ré-exécutable. À appliquer par le propriétaire (éditeur SQL de Supabase).
-- Sans cette migration, le Studio fonctionne : il enregistre seulement l'essentiel.

alter table public.studio_renders add column if not exists started_at      timestamptz;
alter table public.studio_renders add column if not exists finished_at     timestamptz;
alter table public.studio_renders add column if not exists video_seconds   numeric;
alter table public.studio_renders add column if not exists machine_seconds numeric;
alter table public.studio_renders add column if not exists chunks          integer;

-- 4K (applications PC / Mac à venir) en plus du 720p / 1080p.
alter table public.studio_renders drop constraint if exists studio_renders_resolution_check;
alter table public.studio_renders
  add constraint studio_renders_resolution_check check (resolution in ('720p', '1080p', '4k'));

-- Limite d'exports par heure et tableau de suivi de l'admin.
create index if not exists studio_renders_user_created_idx on public.studio_renders (user_id, created_at desc);
create index if not exists studio_renders_created_idx on public.studio_renders (created_at desc);
