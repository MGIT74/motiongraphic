-- =====================================================================
-- 0017 — Galerie : texte du prompt (affiché dans la fenêtre de la vidéo).
-- Idempotente. Rempli par l'auteur à la soumission (optionnel) ou par un admin.
-- =====================================================================

alter table public.showcase_items
  add column if not exists prompt_text text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'showcase_items_prompt_text_len'
      and conrelid = 'public.showcase_items'::regclass
  ) then
    alter table public.showcase_items
      add constraint showcase_items_prompt_text_len
      check (prompt_text is null or char_length(prompt_text) <= 8000);
  end if;
end $$;
