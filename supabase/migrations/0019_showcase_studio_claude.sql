-- =====================================================================
-- 0019 — Galerie : « Fait avec le Studio + Claude » vs « Claude seul ».
-- - made_with : studio (publié depuis le Studio, vérifié) | claude (Claude seul)
-- - liens de posts de plusieurs réseaux (X, Instagram, LinkedIn, TikTok, YouTube,
--   Behance, Dribbble, Threads, Bluesky) + nom d'auteur affiché
-- - comparaisons « même prompt, deux résultats » (compare_with)
-- - traçabilité Studio (user_id, project_id, render_id) et accord « Utiliser ce modèle »
-- - vidéos exportées du Studio jusqu'à 100 Mo
-- Idempotente. À appliquer par le propriétaire (éditeur SQL de Supabase).
-- =====================================================================

alter table public.showcase_items add column if not exists made_with     text not null default 'claude';
alter table public.showcase_items add column if not exists post_platform text;
alter table public.showcase_items add column if not exists author_name   text;
alter table public.showcase_items add column if not exists user_id       uuid references auth.users (id) on delete set null;
alter table public.showcase_items add column if not exists project_id    uuid;
alter table public.showcase_items add column if not exists render_id     uuid;
alter table public.showcase_items add column if not exists compare_with  uuid references public.showcase_items (id) on delete set null;
alter table public.showcase_items add column if not exists remix_allowed boolean not null default false;

alter table public.showcase_items drop constraint if exists showcase_items_made_with_check;
alter table public.showcase_items add constraint showcase_items_made_with_check check (made_with in ('studio', 'claude'));

alter table public.showcase_items drop constraint if exists showcase_items_post_platform_check;
alter table public.showcase_items add constraint showcase_items_post_platform_check
  check (post_platform is null or post_platform in ('x', 'instagram', 'linkedin', 'tiktok', 'youtube', 'behance', 'dribbble', 'threads', 'bluesky'));

alter table public.showcase_items drop constraint if exists showcase_items_author_name_check;
alter table public.showcase_items add constraint showcase_items_author_name_check check (author_name is null or char_length(author_name) <= 60);

-- Liens : tout réseau pris en charge (validé côté serveur), plus seulement X.
alter table public.showcase_items drop constraint if exists showcase_items_post_url_check;
alter table public.showcase_items add constraint showcase_items_post_url_check
  check (post_url is null or (post_url ~ '^https://' and char_length(post_url) <= 500));

alter table public.showcase_items drop constraint if exists showcase_items_author_handle_check;
alter table public.showcase_items add constraint showcase_items_author_handle_check
  check (author_handle is null or author_handle ~ '^[A-Za-z0-9_.-]{1,60}$');

-- Exports du Studio (Full HD, jusqu'à 2 min) : 100 Mo maximum.
alter table public.showcase_items drop constraint if exists showcase_items_video_bytes_check;
alter table public.showcase_items add constraint showcase_items_video_bytes_check
  check (video_bytes is null or video_bytes between 1 and 104857600);

-- Une vidéo ne se compare pas à elle-même.
alter table public.showcase_items drop constraint if exists showcase_items_compare_self_check;
alter table public.showcase_items add constraint showcase_items_compare_self_check check (compare_with is null or compare_with <> id);

-- Données existantes : vidéos MotionGraphic = Studio ; anciens liens = X.
update public.showcase_items set made_with = 'studio' where source = 'motiongraphic' and made_with = 'claude';
update public.showcase_items set post_platform = 'x' where post_url is not null and post_platform is null;

-- Un même export du Studio n'est publié qu'une fois (hors refus) ; limite par utilisateur.
create unique index if not exists showcase_items_render_unique
  on public.showcase_items (render_id) where render_id is not null and status <> 'rejected';
create index if not exists showcase_items_user_idx on public.showcase_items (user_id, created_at desc);
