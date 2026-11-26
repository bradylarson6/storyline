-- Make marking an issue read actually work.
--
-- reading_progress enforced one row per (user, issue) with a PARTIAL unique
-- index, `where issue_id is not null`. Postgres can only infer a partial index
-- for ON CONFLICT when the statement repeats the index predicate, and
-- PostgREST does not emit one -- so every write through
-- `.upsert(row, { onConflict: 'user_id,issue_id' })` failed with
--
--   42P10: there is no unique or exclusion constraint matching the
--          ON CONFLICT specification
--
-- That is the single toggle, "complete all" and "mark all through X": the
-- whole of reading progress, which is the product. AGENTS.md calls the
-- round-trip -- mark an issue read, see it everywhere -- the acceptance test,
-- and it could not pass.
--
-- Dropping the predicate loses nothing. `progress_target` already guarantees
-- exactly one of (issue_id, book_id) is set, and NULLs are distinct in a btree
-- index, so a non-partial unique index on (user_id, issue_id) still permits
-- any number of book rows per user while enforcing one row per user+issue.
-- Identical semantics, and ON CONFLICT can infer it.
--
-- The same trap was already hit and fixed on `covers` earlier; this is the
-- other place it was hiding.
drop index if exists public.reading_progress_issue_key;
drop index if exists public.reading_progress_book_key;

create unique index if not exists reading_progress_issue_key
  on public.reading_progress (user_id, issue_id);
create unique index if not exists reading_progress_book_key
  on public.reading_progress (user_id, book_id);
