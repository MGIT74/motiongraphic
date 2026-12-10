-- =====================================================================
-- 0020 — Demandes d'accès à la bêta (entreprises SaaS, sur invitation).
-- Le formulaire de motiongraphic.si écrit via l'API du Studio (service_role) ;
-- l'admin invite ou refuse depuis /admin/beta (invitation = système 0009).
-- Aucune politique RLS : table lisible et modifiable par le serveur uniquement.
-- Idempotente. À appliquer par le propriétaire (éditeur SQL de Supabase).
-- =====================================================================

create table if not exists public.beta_requests (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  email          text not null check (char_length(email) between 3 and 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  name           text check (name is null or char_length(name) <= 80),
  company        text not null check (char_length(company) between 1 and 120),
  website        text check (website is null or (website ~ '^https?://' and char_length(website) <= 300)),
  role           text check (role is null or char_length(role) <= 80),
  team_size      text check (team_size is null or team_size in ('1', '2-10', '11-50', '51-200', '200+')),
  use_case       text check (use_case is null or char_length(use_case) <= 2000),
  source         text check (source is null or char_length(source) <= 80),
  status         text not null default 'pending' check (status in ('pending', 'invited', 'declined')),
  invited_at     timestamptz,
  decided_by     uuid references auth.users (id) on delete set null,
  admin_note     text check (admin_note is null or char_length(admin_note) <= 1000),
  submitter_hash text
);

-- Une demande par email (une nouvelle demande met à jour la précédente).
create unique index if not exists beta_requests_email_unique on public.beta_requests (lower(email));
create index if not exists beta_requests_status_idx on public.beta_requests (status, created_at desc);

alter table public.beta_requests enable row level security;
