-- Books carry their own media kind.
--
-- `media_kind` already distinguishes comic / graphic_novel / book / audiobook,
-- but only `series` had the column, so every book was reported as 'book' by
-- `readable_units` -- the view hardcoded the value. A graphic novel is a
-- book-shaped product with a different reading experience, and AGENTS.md names
-- graphic novels as a first-class media type the model covers from day one.
-- Media type is a filter and never a tab, so it has to be a column.
--
-- Audiobooks are deliberately NOT a book-level kind: the same work can be read
-- or listened to, so audio lives on `editions.format`, and one reading
-- position still covers the work whichever edition you pick.

begin;

alter table public.books
  add column if not exists media public.media_kind not null default 'book'::public.media_kind;

comment on column public.books.media is
  'comic | graphic_novel | book | audiobook. Audiobook is normally an edition '
  'format rather than a book kind -- see editions.format.';

create index if not exists books_media_idx on public.books (media);

-- Covers for books resolve through editions, and both lookups are by book.
create index if not exists editions_book_idx on public.editions (book_id) where book_id is not null;
create index if not exists editions_series_idx on public.editions (series_id) where series_id is not null;

-- Home's shelf orders by this, as does "newest first" anywhere books appear.
create index if not exists books_first_published_idx
  on public.books (first_published desc nulls last);

-- Rewrite the one expression in readable_units, in place.
--
-- The view is 130 lines and three other features read from it, so this edits
-- the live definition rather than restating it: anything another migration has
-- since added to the view is preserved, and there is no chance of a
-- transcription error reverting someone else's work. It is idempotent, and it
-- fails loudly rather than silently doing nothing if the expression it expects
-- is not there.
do $$
declare
  d text := pg_get_viewdef('public.readable_units'::regclass, true);
begin
  if position('''book''::media_kind AS media' in d) > 0 then
    execute 'create or replace view public.readable_units '
         || 'with (security_invoker = true) as '
         || replace(d, '''book''::media_kind AS media', 'b.media');
  elsif position('b.media' in d) > 0 then
    raise notice 'readable_units already reads books.media; nothing to do';
  else
    raise exception
      'readable_units does not contain the expected media expression -- '
      'it has been changed and this migration needs updating by hand';
  end if;
end $$;

commit;
