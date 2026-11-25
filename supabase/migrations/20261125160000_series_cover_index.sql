-- Series-scoped cover art needs its own uniqueness guard.
--
-- `covers` carried only a unique index on (issue_id, url). A series-scoped
-- cover has issue_id NULL, and NULLs are distinct in a btree index, so loading
-- series covers twice would silently insert every row again. The series_facets
-- view already prefers a series-scoped cover over deriving one from the first
-- cached issue, which is what makes cover art appear for a series whose issues
-- have not been fetched -- so this load path matters and has to be idempotent.
create unique index if not exists covers_series_url_key
  on public.covers (series_id, url);
