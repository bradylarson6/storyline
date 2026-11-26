-- Let a character be linked to the series they appear in, honestly.
--
-- Two things were missing.
--
-- 1. series_characters had no primary key and no unique constraint at all, so
--    nothing stopped the same (series, character) pair being written twice.
--    Any repeat of the on-demand link job would have duplicated every row.
--
-- 2. `role` is NOT NULL and defaults to 'starring'. Metron's
--    /series/?character_id= endpoint says only that the character appears in
--    the series -- it does not say in what capacity. Writing 'starring' would
--    state a fact no source supports, which is exactly what AGENTS.md forbids.
--    'unknown' gives the honest option the enum lacked.
--
-- Adding an enum value and using it must not happen in one transaction, so the
-- value is added here and first used by the Edge Function later.
alter type public.appearance_role add value if not exists 'unknown';

create unique index if not exists series_characters_pair_key
  on public.series_characters (series_id, character_id);

create unique index if not exists series_credits_triple_key
  on public.series_credits (series_id, creator_id, role);
