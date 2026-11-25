-- Storyline: full-text + trigram search across the catalog.
--
-- Requirements this satisfies:
--   * typo tolerance            -> pg_trgm similarity on a normalised name column
--   * partial titles            -> websearch_to_tsquery with prefix fallback + trgm
--   * character aliases         -> aliases folded into the character tsvector
--   * issue numbers ("New Avengers 31") -> series name + issue number in the
--     issue search document, so the whole phrase matches one row
--
-- Everything here is a deterministic SQL index + query. No external calls.

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- A stable, immutable text normaliser we can index on.
create or replace function public.norm_text(t text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(t, '')))
$$;

------------------------------------------------------------------- series ----
alter table public.series
  add column if not exists search_doc tsvector,
  add column if not exists search_name text;

create or replace function public.series_search_refresh()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  pub text;
  uni text;
  creators text;
  chars text;
begin
  select p.name into pub from public.publishers p where p.id = new.publisher_id;
  select u.name into uni from public.universes u where u.id = new.universe_id;
  select string_agg(c.name, ' ') into creators
    from public.series_credits sc join public.creators c on c.id = sc.creator_id
    where sc.series_id = new.id;
  select string_agg(ch.name, ' ') into chars
    from public.series_characters scc join public.characters ch on ch.id = scc.character_id
    where scc.series_id = new.id;

  new.search_name :=
    public.norm_text(new.name) || ' ' ||
    public.norm_text(coalesce(new.volume_year::text, '')) || ' ' ||
    public.norm_text(coalesce(new.volume_label, ''));

  new.search_doc :=
    setweight(to_tsvector('simple', public.norm_text(new.name)), 'A') ||
    setweight(to_tsvector('simple', public.norm_text(coalesce(new.volume_year::text, ''))), 'B') ||
    setweight(to_tsvector('simple', public.norm_text(coalesce(chars, ''))), 'B') ||
    setweight(to_tsvector('simple', public.norm_text(coalesce(creators, ''))), 'C') ||
    setweight(to_tsvector('simple', public.norm_text(coalesce(pub, '') || ' ' || coalesce(uni, ''))), 'D') ||
    setweight(to_tsvector('english', coalesce(new.description, '')), 'D');
  return new;
end
$$;

drop trigger if exists trg_series_search on public.series;
create trigger trg_series_search
  before insert or update of name, volume_year, volume_label, description,
                             publisher_id, universe_id
  on public.series for each row execute function public.series_search_refresh();

create index if not exists series_search_doc_idx on public.series using gin (search_doc);
create index if not exists series_search_name_trgm on public.series using gin (search_name extensions.gin_trgm_ops);

------------------------------------------------------------------- issues ----
-- The issue search document includes the PARENT SERIES NAME so that a query
-- like "new avengers 31" matches the single correct issue row.
alter table public.issues
  add column if not exists search_doc tsvector,
  add column if not exists search_name text;

create or replace function public.issue_search_refresh()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  sname text;
  syear text;
begin
  select s.name, coalesce(s.volume_year::text, '')
    into sname, syear
    from public.series s where s.id = new.series_id;

  new.search_name := public.norm_text(coalesce(sname, '') || ' ' || new.number
                     || ' ' || coalesce(new.title, ''));

  new.search_doc :=
    setweight(to_tsvector('simple', public.norm_text(coalesce(sname, ''))), 'A') ||
    setweight(to_tsvector('simple', public.norm_text(new.number)), 'A') ||
    setweight(to_tsvector('simple', public.norm_text('#' || new.number)), 'A') ||
    setweight(to_tsvector('simple', public.norm_text(coalesce(new.title, ''))), 'B') ||
    setweight(to_tsvector('simple', public.norm_text(syear)), 'C') ||
    setweight(to_tsvector('english', coalesce(new.description, '')), 'D');
  return new;
end
$$;

drop trigger if exists trg_issue_search on public.issues;
create trigger trg_issue_search
  before insert or update of number, title, description, series_id
  on public.issues for each row execute function public.issue_search_refresh();

create index if not exists issues_search_doc_idx on public.issues using gin (search_doc);
create index if not exists issues_search_name_trgm on public.issues using gin (search_name extensions.gin_trgm_ops);

-- Renaming a series must refresh its issues' documents.
create or replace function public.series_rename_cascade()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.name is distinct from old.name or new.volume_year is distinct from old.volume_year then
    update public.issues set number = number where series_id = new.id;
  end if;
  return null;
end
$$;

drop trigger if exists trg_series_rename_cascade on public.series;
create trigger trg_series_rename_cascade
  after update of name, volume_year on public.series
  for each row execute function public.series_rename_cascade();

-------------------------------------------------------------------- books ----
alter table public.books
  add column if not exists search_doc tsvector,
  add column if not exists search_name text;

create or replace function public.book_search_refresh()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare authors text;
begin
  select string_agg(c.name, ' ') into authors
    from public.book_credits bc join public.creators c on c.id = bc.creator_id
    where bc.book_id = new.id;

  new.search_name := public.norm_text(new.title || ' ' || coalesce(new.subtitle, ''));
  new.search_doc :=
    setweight(to_tsvector('simple', public.norm_text(new.title)), 'A') ||
    setweight(to_tsvector('simple', public.norm_text(coalesce(new.subtitle, ''))), 'B') ||
    setweight(to_tsvector('simple', public.norm_text(coalesce(authors, ''))), 'B') ||
    setweight(to_tsvector('english', coalesce(new.description, '')), 'D');
  return new;
end
$$;

drop trigger if exists trg_book_search on public.books;
create trigger trg_book_search
  before insert or update of title, subtitle, description
  on public.books for each row execute function public.book_search_refresh();

create index if not exists books_search_doc_idx on public.books using gin (search_doc);
create index if not exists books_search_name_trgm on public.books using gin (search_name extensions.gin_trgm_ops);

--------------------------------------------------------------- characters ----
-- Aliases are folded in, so "Anakin Skywalker" finds Darth Vader.
alter table public.characters
  add column if not exists search_doc tsvector,
  add column if not exists search_name text;

create or replace function public.character_search_refresh()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare al text;
begin
  select string_agg(a.alias, ' ') into al
    from public.character_aliases a where a.character_id = new.id;

  new.search_name := public.norm_text(new.name || ' ' || coalesce(al, ''));
  new.search_doc :=
    setweight(to_tsvector('simple', public.norm_text(new.name)), 'A') ||
    setweight(to_tsvector('simple', public.norm_text(coalesce(al, ''))), 'A') ||
    setweight(to_tsvector('english', coalesce(new.intro, '')), 'D');
  return new;
end
$$;

drop trigger if exists trg_character_search on public.characters;
create trigger trg_character_search
  before insert or update of name, intro
  on public.characters for each row execute function public.character_search_refresh();

-- Alias changes must refresh the parent character's document.
create or replace function public.character_alias_cascade()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.characters set name = name
   where id = coalesce(new.character_id, old.character_id);
  return null;
end
$$;

drop trigger if exists trg_character_alias_cascade on public.character_aliases;
create trigger trg_character_alias_cascade
  after insert or delete or update on public.character_aliases
  for each row execute function public.character_alias_cascade();

create index if not exists characters_search_doc_idx on public.characters using gin (search_doc);
create index if not exists characters_search_name_trgm on public.characters using gin (search_name extensions.gin_trgm_ops);

------------------------------------------------------------------ creators ----
alter table public.creators
  add column if not exists search_name text;

create or replace function public.creator_search_refresh()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.search_name := public.norm_text(new.name || ' ' || coalesce(new.sort_name, ''));
  return new;
end
$$;

drop trigger if exists trg_creator_search on public.creators;
create trigger trg_creator_search
  before insert or update of name, sort_name
  on public.creators for each row execute function public.creator_search_refresh();

create index if not exists creators_search_name_trgm on public.creators using gin (search_name extensions.gin_trgm_ops);

---------------------------------------------------------------- story arcs ----
alter table public.story_arcs
  add column if not exists search_name text;

create or replace function public.story_arc_search_refresh()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.search_name := public.norm_text(new.name);
  return new;
end
$$;

drop trigger if exists trg_story_arc_search on public.story_arcs;
create trigger trg_story_arc_search
  before insert or update of name on public.story_arcs
  for each row execute function public.story_arc_search_refresh();

create index if not exists story_arcs_search_name_trgm on public.story_arcs using gin (search_name extensions.gin_trgm_ops);

------------------------------------------------------------------ journeys ----
alter table public.journeys
  add column if not exists search_name text;

create or replace function public.journey_search_refresh()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.search_name := public.norm_text(new.title || ' ' || coalesce(new.description, ''));
  return new;
end
$$;

drop trigger if exists trg_journey_search on public.journeys;
create trigger trg_journey_search
  before insert or update of title, description on public.journeys
  for each row execute function public.journey_search_refresh();

create index if not exists journeys_search_name_trgm on public.journeys using gin (search_name extensions.gin_trgm_ops);

----------------------------------------------------------------- playlists ----
-- Playlists are per-user and RLS-protected; the index is still worth having.
alter table public.playlists
  add column if not exists search_name text;

create or replace function public.playlist_search_refresh()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.search_name := public.norm_text(new.name || ' ' || coalesce(new.description, ''));
  return new;
end
$$;

drop trigger if exists trg_playlist_search on public.playlists;
create trigger trg_playlist_search
  before insert or update of name, description on public.playlists
  for each row execute function public.playlist_search_refresh();

create index if not exists playlists_search_name_trgm on public.playlists using gin (search_name extensions.gin_trgm_ops);

-- Backfill everything that already exists.
update public.series set name = name;
update public.issues set number = number;
update public.books set title = title;
update public.characters set name = name;
update public.creators set name = name;
update public.story_arcs set name = name;
update public.journeys set title = title;
update public.playlists set name = name;

-------------------------------------------------------------------------------
-- search_catalog: one grouped, ranked result set across the whole catalog.
--
-- Three matching strategies are unioned and ranked together:
--   1. tsquery (websearch) for word matches
--   2. prefix tsquery for partial titles the user is still typing
--   3. trigram similarity for typos
-- SECURITY INVOKER so playlist rows stay subject to RLS (own playlists only).
-------------------------------------------------------------------------------
create or replace function public.search_catalog(q text, limit_n int default 40)
returns table (
  kind text, id uuid, slug text, title text, subtitle text, rank real
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  nq       text := public.norm_text(q);
  ts       tsquery;
  ts_pre   tsquery;
  thresh   real := 0.18;
begin
  if nq is null or btrim(nq) = '' then return; end if;

  begin
    ts := websearch_to_tsquery('simple', nq);
  exception when others then
    ts := null;
  end;
  begin
    ts_pre := to_tsquery('simple',
      array_to_string(
        array(select w || ':*' from unnest(regexp_split_to_array(btrim(nq), '\s+')) w where w <> ''),
        ' & '));
  exception when others then
    ts_pre := null;
  end;

  return query
  with hits as (
    select 'series'::text as kind, s.id, s.slug,
           s.name || case when s.volume_year is not null
                          then ' (' || s.volume_year || ')' else '' end as title,
           coalesce(p.name, '') as subtitle,
           greatest(
             coalesce(ts_rank(s.search_doc, ts), 0) * 4.0,
             coalesce(ts_rank(s.search_doc, ts_pre), 0) * 3.0,
             extensions.similarity(s.search_name, nq) * 2.2
           )::real as rank
      from public.series s
      left join public.publishers p on p.id = s.publisher_id
     where (ts is not null and s.search_doc @@ ts)
        or (ts_pre is not null and s.search_doc @@ ts_pre)
        or extensions.similarity(s.search_name, nq) > thresh

    union all
    select 'issue', i.id, null,
           s.name || ' #' || i.number as title,
           coalesce(i.title, '') as subtitle,
           greatest(
             coalesce(ts_rank(i.search_doc, ts), 0) * 4.0,
             coalesce(ts_rank(i.search_doc, ts_pre), 0) * 3.0,
             extensions.similarity(i.search_name, nq) * 2.0
           )::real
      from public.issues i
      join public.series s on s.id = i.series_id
     where (ts is not null and i.search_doc @@ ts)
        or (ts_pre is not null and i.search_doc @@ ts_pre)
        or extensions.similarity(i.search_name, nq) > thresh

    union all
    select 'book', b.id, b.slug, b.title, coalesce(b.subtitle, ''),
           greatest(
             coalesce(ts_rank(b.search_doc, ts), 0) * 4.0,
             coalesce(ts_rank(b.search_doc, ts_pre), 0) * 3.0,
             extensions.similarity(b.search_name, nq) * 2.2
           )::real
      from public.books b
     where (ts is not null and b.search_doc @@ ts)
        or (ts_pre is not null and b.search_doc @@ ts_pre)
        or extensions.similarity(b.search_name, nq) > thresh

    union all
    select 'character', c.id, c.slug, c.name,
           coalesce((select string_agg(a.alias, ', ')
                       from public.character_aliases a
                      where a.character_id = c.id), ''),
           greatest(
             coalesce(ts_rank(c.search_doc, ts), 0) * 4.2,
             coalesce(ts_rank(c.search_doc, ts_pre), 0) * 3.2,
             extensions.similarity(c.search_name, nq) * 2.4
           )::real
      from public.characters c
     where (ts is not null and c.search_doc @@ ts)
        or (ts_pre is not null and c.search_doc @@ ts_pre)
        or extensions.similarity(c.search_name, nq) > thresh

    union all
    select 'creator', cr.id, cr.slug, cr.name, '',
           (extensions.similarity(cr.search_name, nq) * 2.6)::real
      from public.creators cr
     where extensions.similarity(cr.search_name, nq) > thresh
        or cr.search_name like '%' || nq || '%'

    union all
    select 'story_arc', sa.id, sa.slug, sa.name,
           coalesce((select s2.name from public.series s2 where s2.id = sa.series_id), ''),
           (extensions.similarity(sa.search_name, nq) * 2.3)::real
      from public.story_arcs sa
     where extensions.similarity(sa.search_name, nq) > thresh
        or sa.search_name like '%' || nq || '%'

    union all
    select 'playlist', pl.id, null, pl.name, coalesce(pl.description, ''),
           (extensions.similarity(pl.search_name, nq) * 2.5)::real
      from public.playlists pl
     where not pl.archived
       and (extensions.similarity(pl.search_name, nq) > thresh
            or pl.search_name like '%' || nq || '%')
  )
  select h.kind, h.id, h.slug, h.title, h.subtitle, h.rank
    from hits h
   where h.rank > 0
   order by h.rank desc, h.title asc
   limit greatest(1, least(coalesce(limit_n, 40), 200));
end
$$;

revoke all on function public.search_catalog(text, int) from public;
grant execute on function public.search_catalog(text, int) to anon, authenticated;

comment on function public.search_catalog(text, int) is
  'Grouped catalog search: full-text + prefix + trigram typo tolerance. '
  'Deterministic SQL only. SECURITY INVOKER so playlists stay RLS-scoped.';
