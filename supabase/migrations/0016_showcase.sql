-- =====================================================================
-- 0016 — Galerie publique de motiongraphic.si : vidéos MotionGraphic et
-- vidéos de la communauté (soumises avec leur post X, validées à la main).
-- Idempotente. Aucun accès anon/authenticated : tout passe par les API du
-- Studio (clé service_role côté serveur), qui ne renvoient au public que les
-- vidéos publiées. Les fichiers vidéo vivent sur Cloudflare R2.
-- =====================================================================

create table if not exists public.showcase_items (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  source           text not null default 'community' check (source in ('community', 'motiongraphic')),
  status           text not null default 'uploading' check (status in ('uploading', 'pending', 'published', 'rejected')),
  post_url         text check (post_url is null or post_url ~ '^https://(x|twitter)\.com/[A-Za-z0-9_]{1,15}/status/[0-9]{5,25}$'),
  author_handle    text check (author_handle is null or author_handle ~ '^[A-Za-z0-9_]{1,15}$'),
  prompt_location  text check (prompt_location is null or prompt_location in ('main', 'comments', 'separate')),
  title            text check (title is null or char_length(title) <= 80),
  video_key        text not null check (video_key ~ '^showcase/(pending/)?[0-9a-f-]{36}\.(mp4|webm)$'),
  video_bytes      integer check (video_bytes is null or video_bytes between 1 and 26214400),
  rights_confirmed boolean not null default false,
  submitter_hash   text check (submitter_hash is null or char_length(submitter_hash) <= 64),
  reviewed_at      timestamptz,
  reviewed_by      uuid references auth.users (id) on delete set null,
  published_at     timestamptz,
  sort_order       integer not null default 0
);

create index if not exists showcase_items_published_idx
  on public.showcase_items (sort_order desc, published_at desc) where status = 'published';
create index if not exists showcase_items_status_idx on public.showcase_items (status, created_at desc);
create index if not exists showcase_items_submitter_idx on public.showcase_items (submitter_hash, created_at desc);
-- Un même post X n'est soumis qu'une fois (hors refus).
create unique index if not exists showcase_items_post_unique
  on public.showcase_items (post_url) where post_url is not null and status <> 'rejected';

alter table public.showcase_items enable row level security;
revoke all on public.showcase_items from anon;
revoke all on public.showcase_items from authenticated;
grant select, insert, update, delete on public.showcase_items to service_role;
