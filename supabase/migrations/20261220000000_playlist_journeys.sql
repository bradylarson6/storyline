-- Storyline: a playlist holds ordered journeys, and a journey holds issues.
--
--   Playlist -> Journeys -> Issues
--
-- This is additive. Nothing here drops, renames or rewrites an existing
-- object, and no existing row changes meaning:
--
--   * `playlist_entries` still holds a playlist's own direct issues, and
--     `playlist_resolved` still answers with them. A playlist can hold direct
--     entries, journeys, or both.
--   * `folder_journeys` (folder -> journey) is untouched and still works.
--   * `reading_progress` is still the single source of truth. A playlist
--     references journeys and a journey references issues; neither copies
--     anything, so completing an issue anywhere is completing it everywhere,
--     and a journey can sit in several playlists at once without a second
--     progress row existing anywhere.
--
-- Why a join table and not a `playlist_id` column on `journeys`: a column
-- would make membership exclusive, and the requirement is the opposite -- one
-- journey, several playlists, one reading position.

-- ---------------------------------------------------------------------------
-- Membership
-- ---------------------------------------------------------------------------
create table if not exists public.playlist_journeys (
  playlist_id uuid not null references public.playlists(id) on delete cascade,
  journey_id uuid not null references public.journeys(id) on delete cascade,
  -- Display/reading order of journeys within this playlist. Numeric, like
  -- playlists.position and playlist_entries.position, so a drag can land
  -- between two neighbours without renumbering the rest.
  "position" numeric not null default 0,
  added_at timestamp with time zone not null default now(),
  primary key (playlist_id, journey_id)
);

create index if not exists playlist_journeys_playlist_idx
  on public.playlist_journeys using btree (playlist_id, "position");
create index if not exists playlist_journeys_journey_idx
  on public.playlist_journeys using btree (journey_id);

alter table public.playlist_journeys enable row level security;

-- Readable when the playlist is mine and the journey is one I may read
-- (curated, or my own) -- the same shape as folder_journeys.
create policy playlist_journeys_select on public.playlist_journeys
  for select to authenticated using (
    exists (select 1 from public.playlists p
             where p.id = playlist_id and p.user_id = (select auth.uid()))
    and exists (select 1 from public.journeys j where j.id = journey_id)
  );

create policy playlist_journeys_insert on public.playlist_journeys
  for insert to authenticated with check (
    exists (select 1 from public.playlists p
             where p.id = playlist_id and p.user_id = (select auth.uid()))
    and exists (select 1 from public.journeys j where j.id = journey_id)
  );

create policy playlist_journeys_update on public.playlist_journeys
  for update to authenticated using (
    exists (select 1 from public.playlists p
             where p.id = playlist_id and p.user_id = (select auth.uid()))
  ) with check (
    exists (select 1 from public.playlists p
             where p.id = playlist_id and p.user_id = (select auth.uid()))
  );

create policy playlist_journeys_delete on public.playlist_journeys
  for delete to authenticated using (
    exists (select 1 from public.playlists p
             where p.id = playlist_id and p.user_id = (select auth.uid()))
  );

-- Supabase's default privileges grant ALL on connector-made tables to all
-- three roles; a migration file grants only what it says, so say it. RLS is
-- the boundary (AGENTS.md invariant 7) and anon matches no policy above.
grant all on public.playlist_journeys to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- A slug unique among the caller's journeys AND the curated ones.
--
-- Slug uniqueness in the database is per-user and, separately, among curated
-- journeys -- but a journey is looked up by slug alone, so two readable rows
-- sharing one would make that lookup ambiguous. Importing a playlist mints
-- several journeys in one statement, so this has to be callable repeatedly
-- inside a single transaction and see its own earlier inserts; it does,
-- because it reads the table rather than a snapshot taken up front.
-- ---------------------------------------------------------------------------
create or replace function public.next_journey_slug(p_base text)
returns text
language plpgsql
security invoker
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_base text;
  v_slug text;
  v_n integer := 1;
begin
  v_base := btrim(regexp_replace(lower(coalesce(p_base, '')), '[^a-z0-9]+', '-', 'g'), '-');
  if v_base = '' then v_base := 'journey'; end if;
  v_base := left(v_base, 100);
  v_slug := v_base;
  while exists (
    select 1 from public.journeys j
     where j.slug = v_slug and (j.user_id is null or j.user_id = v_uid)
  ) loop
    v_n := v_n + 1;
    v_slug := v_base || '-' || v_n;
  end loop;
  return v_slug;
end $$;

-- ---------------------------------------------------------------------------
-- Put an existing journey in a playlist, at the end.
--
-- This is a MOVE in the user's sense and a reference in the database's: the
-- journey, its versions, its entries and every reading position stay exactly
-- where they are. Nothing is copied, so nothing can drift out of sync, and
-- adding the same journey to a second playlist costs one row.
--
-- Idempotent: adding a journey that is already here returns its current
-- position rather than failing or moving it.
-- ---------------------------------------------------------------------------
create or replace function public.attach_journey_to_playlist(
  p_playlist_id uuid, p_journey_id uuid
) returns numeric
language plpgsql
security invoker
set search_path to ''
as $$
declare
  v_pos numeric;
begin
  select pj."position" into v_pos
    from public.playlist_journeys pj
   where pj.playlist_id = p_playlist_id and pj.journey_id = p_journey_id;
  if found then
    return v_pos;
  end if;

  select coalesce(max(pj."position"), 0) + 1 into v_pos
    from public.playlist_journeys pj
   where pj.playlist_id = p_playlist_id;

  insert into public.playlist_journeys (playlist_id, journey_id, "position")
  values (p_playlist_id, p_journey_id, v_pos)
  on conflict (playlist_id, journey_id) do nothing;

  update public.playlists set updated_at = now() where id = p_playlist_id;
  return v_pos;
end $$;

-- ---------------------------------------------------------------------------
-- Rewrite the order of a playlist's journeys.
--
-- Must list every journey in the playlist, for the same reason
-- reorder_journey_entries does: a partial list is a half-written order, and a
-- reading order is the whole point. Positions are rewritten 1..n so the result
-- is contiguous whatever the drag did.
-- ---------------------------------------------------------------------------
create or replace function public.reorder_playlist_journeys(
  p_playlist_id uuid, p_journey_ids uuid[]
) returns integer
language plpgsql
security invoker
set search_path to ''
as $$
declare
  total integer;
  n integer;
begin
  select count(*) into total
    from public.playlist_journeys pj where pj.playlist_id = p_playlist_id;

  if total <> coalesce(array_length(p_journey_ids, 1), 0) then
    raise exception 'reorder must list every journey: % given, % in this playlist',
      coalesce(array_length(p_journey_ids, 1), 0), total;
  end if;

  update public.playlist_journeys pj
     set "position" = pos.idx
    from (select id, ordinality::numeric as idx
            from unnest(p_journey_ids) with ordinality as t(id, ordinality)) pos
   where pj.playlist_id = p_playlist_id
     and pj.journey_id = pos.id;

  get diagnostics n = row_count;
  if n <> total then
    raise exception 'reorder did not cover every journey in this playlist';
  end if;

  update public.playlists set updated_at = now() where id = p_playlist_id;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Per-journey progress inside a playlist.
--
-- Counted against the version the READER is on -- their pinned
-- `user_journeys.version_id` if they have one, otherwise the current version --
-- so a journey that has moved on does not silently restate someone's progress
-- against a sequence they are not reading (AGENTS.md invariant 3).
--
-- `trackable` counts DISTINCT issues and books, not entries: a journey that
-- lists the same issue twice has read it once. `entry_count` is every entry,
-- including series-level ones the catalog has no issues for yet, which is what
-- the UI shows as "N entries".
--
-- SECURITY INVOKER: reading_progress is owner-only under RLS, so this sees the
-- caller's rows and nobody else's.
-- ---------------------------------------------------------------------------
create or replace function public.playlist_journey_progress(p_playlist_id uuid)
returns table (
  journey_id uuid, slug text, title text, description text, cover_url text,
  "position" numeric, version_id uuid, version integer,
  entry_count integer, trackable integer, done integer, is_mine boolean
)
language sql
stable
security invoker
set search_path to ''
as $$
  with member as (
    select j.id, j.slug, j.title, j.description, pj."position",
           (j.user_id is not null and j.user_id = auth.uid()) as is_mine
      from public.playlist_journeys pj
      join public.journeys j on j.id = pj.journey_id
     where pj.playlist_id = p_playlist_id
  ),
  ver as (
    select m.id as journey_id,
           coalesce(uj.version_id, cur.id) as version_id,
           coalesce(pinned.version, cur.version) as version
      from member m
      left join public.user_journeys uj
        on uj.journey_id = m.id and uj.user_id = auth.uid()
      left join public.journey_versions pinned on pinned.id = uj.version_id
      left join public.journey_versions cur
        on cur.journey_id = m.id and cur.is_current
  ),
  unit as (
    select v.journey_id, e.id as entry_id, e.issue_id, e.book_id
      from ver v
      join public.journey_entries e on e.version_id = v.version_id
  ),
  tally as (
    select u.journey_id,
           count(*)::integer as entry_count,
           count(distinct coalesce(u.issue_id, u.book_id))::integer as trackable,
           count(distinct coalesce(u.issue_id, u.book_id))
             filter (where rp.status = 'completed')::integer as done
      from unit u
      left join public.reading_progress rp
        on rp.user_id = auth.uid()
       and rp.status = 'completed'
       and (rp.issue_id = u.issue_id or rp.book_id = u.book_id)
     group by u.journey_id
  )
  select m.id, m.slug, m.title, m.description,
         d.cover_url,
         m."position", v.version_id, v.version,
         coalesce(t.entry_count, 0), coalesce(t.trackable, 0), coalesce(t.done, 0),
         m.is_mine
    from member m
    left join ver v on v.journey_id = m.id
    left join tally t on t.journey_id = m.id
    left join public.journey_display d on d.id = m.id
   order by m."position", m.title;
$$;

-- ---------------------------------------------------------------------------
-- Aggregate progress for a whole playlist: its own direct entries plus every
-- issue and book reachable through the journeys it holds.
--
-- DISTINCT across the lot, so two journeys that share an issue -- or a journey
-- that repeats one the playlist also lists directly -- count it once. Summing
-- per-journey figures would overstate a crossover.
-- ---------------------------------------------------------------------------
create or replace function public.playlist_progress(p_playlist_id uuid)
returns table (trackable integer, done integer, journey_count integer, direct_count integer)
language sql
stable
security invoker
set search_path to ''
as $$
  with direct as (
    select r.r_issue_id as issue_id, r.r_book_id as book_id
      from public.playlist_resolved(p_playlist_id) r
  ),
  ver as (
    select coalesce(uj.version_id, cur.id) as version_id
      from public.playlist_journeys pj
      left join public.user_journeys uj
        on uj.journey_id = pj.journey_id and uj.user_id = auth.uid()
      left join public.journey_versions cur
        on cur.journey_id = pj.journey_id and cur.is_current
     where pj.playlist_id = p_playlist_id
  ),
  from_journeys as (
    select e.issue_id, e.book_id
      from ver v join public.journey_entries e on e.version_id = v.version_id
  ),
  unit as (
    select distinct issue_id, book_id from (
      select issue_id, book_id from direct
      union all
      select issue_id, book_id from from_journeys
    ) both_sides
     where issue_id is not null or book_id is not null
  )
  select
    (select count(*)::integer from unit),
    (select count(*)::integer from unit u
      where exists (select 1 from public.reading_progress rp
                     where rp.user_id = auth.uid() and rp.status = 'completed'
                       and (rp.issue_id = u.issue_id or rp.book_id = u.book_id))),
    (select count(*)::integer from public.playlist_journeys pj
      where pj.playlist_id = p_playlist_id),
    (select count(*)::integer from direct);
$$;

-- ---------------------------------------------------------------------------
-- Import a whole playlist of named journeys in one statement.
--
-- One function call is one transaction, which is the point: a 200-issue paste
-- across nine journeys either lands completely or leaves nothing behind. Doing
-- it as a dozen round trips from the browser can strand a half-built playlist
-- if the network drops between them.
--
-- p_journeys is a JSON array, in reading order:
--   [{ "title": "Kraven's Last Hunt",
--      "description": null,
--      "entries": [ { "kind": "issue",  "issue_id": "..." },
--                   { "kind": "series", "series_id": "...", "note": "..." } ] }]
--
-- Entry shape is the same one add_journey_entries takes, and the same check
-- constraint (`journey_entry_target`) applies: exactly one target id per entry.
-- Nothing is invented here -- the caller resolved every id against the catalog
-- first and the user confirmed it.
-- ---------------------------------------------------------------------------
create or replace function public.create_playlist_with_journeys(
  p_name text,
  p_journeys jsonb,
  p_description text default null,
  p_folder_id uuid default null
) returns table (playlist_id uuid, journey_id uuid, journey_slug text,
                 journey_title text, entries integer)
language plpgsql
security invoker
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_playlist_id uuid;
  v_journey record;
  v_new_journey uuid;
  v_version uuid;
  v_slug text;
  v_title text;
  v_count integer;
  v_pos numeric := 0;
begin
  if v_uid is null then
    raise exception 'must be signed in to import a playlist';
  end if;
  if p_journeys is null or jsonb_typeof(p_journeys) <> 'array' then
    raise exception 'p_journeys must be a JSON array';
  end if;
  if jsonb_array_length(p_journeys) = 0 then
    raise exception 'a playlist import needs at least one journey';
  end if;

  insert into public.playlists (user_id, name, kind, folder_id, description)
  values (v_uid, coalesce(nullif(btrim(p_name), ''), 'Imported playlist'),
          'manual', p_folder_id, nullif(btrim(coalesce(p_description, '')), ''))
  returning id into v_playlist_id;

  for v_journey in
    select t.value, t.ordinality
      from jsonb_array_elements(p_journeys) with ordinality as t(value, ordinality)
  loop
    v_title := coalesce(nullif(btrim(v_journey.value->>'title'), ''),
                        'Journey ' || v_journey.ordinality);
    v_slug := public.next_journey_slug(v_title);

    insert into public.journeys (user_id, slug, title, description)
    values (v_uid, v_slug, v_title,
            nullif(btrim(coalesce(v_journey.value->>'description', '')), ''))
    returning id into v_new_journey;

    insert into public.journey_versions (journey_id, version, is_current, changelog)
    values (v_new_journey, 1, true, 'Imported as part of a playlist.')
    returning id into v_version;

    v_count := 0;
    if jsonb_typeof(v_journey.value->'entries') = 'array' then
      if exists (
        select 1 from jsonb_array_elements(v_journey.value->'entries') as it
         where num_nonnulls(
                 nullif(it.value->>'series_id', ''), nullif(it.value->>'issue_id', ''),
                 nullif(it.value->>'story_arc_id', ''), nullif(it.value->>'book_id', ''),
                 nullif(it.value->>'edition_id', '')) <> 1
      ) then
        raise exception 'each entry needs exactly one target id (journey "%")', v_title;
      end if;

      insert into public.journey_entries
        (version_id, seq, level, optional, kind,
         series_id, issue_id, story_arc_id, book_id, edition_id, note)
      select v_version,
             t.ordinality::integer,
             coalesce(nullif(t.value->>'level', '')::public.journey_level, 'essential'),
             coalesce((t.value->>'optional')::boolean, false),
             (t.value->>'kind')::public.entry_kind,
             nullif(t.value->>'series_id', '')::uuid,
             nullif(t.value->>'issue_id', '')::uuid,
             nullif(t.value->>'story_arc_id', '')::uuid,
             nullif(t.value->>'book_id', '')::uuid,
             nullif(t.value->>'edition_id', '')::uuid,
             nullif(t.value->>'note', '')
        from jsonb_array_elements(v_journey.value->'entries')
               with ordinality as t(value, ordinality);
      get diagnostics v_count = row_count;
    end if;

    v_pos := v_pos + 1;
    insert into public.playlist_journeys (playlist_id, journey_id, "position")
    values (v_playlist_id, v_new_journey, v_pos);

    playlist_id := v_playlist_id;
    journey_id := v_new_journey;
    journey_slug := v_slug;
    journey_title := v_title;
    entries := v_count;
    return next;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Split one journey into several smaller named ones.
--
-- A 300-issue "everything Spider-Man" order is not a reading order, it is a
-- list; splitting it into named runs is what makes it usable. The split is a
-- MOVE of entries into new journeys the caller owns, not a copy, unless
-- p_keep_source is true.
--
-- Reading progress is untouched by construction: it is keyed on (user, issue),
-- and this function only ever moves rows that REFERENCE issues. An issue read
-- in the old journey is read in the new one before the page has finished
-- reloading.
--
-- p_parts, in order:
--   [{ "title": "Kraven's Last Hunt", "entry_ids": ["...", "..."] }]
--
-- Every entry id must belong to the source journey's current version, and no
-- id may appear twice: a split that silently dropped or duplicated an entry
-- would corrupt the sequence it is meant to clarify. Entries not named in any
-- part stay in the source, whose seq is compacted back to 1..n.
-- ---------------------------------------------------------------------------
create or replace function public.split_journey(
  p_journey_id uuid,
  p_parts jsonb,
  p_playlist_id uuid default null,
  p_keep_source boolean default false
) returns table (journey_id uuid, journey_slug text, journey_title text, entries integer)
language plpgsql
security invoker
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_src_version uuid;
  v_part record;
  v_ids uuid[];
  v_new_journey uuid;
  v_version uuid;
  v_slug text;
  v_title text;
  v_count integer;
  v_moved uuid[] := '{}';
  v_pos numeric;
begin
  if v_uid is null then
    raise exception 'must be signed in to split a journey';
  end if;
  if p_parts is null or jsonb_typeof(p_parts) <> 'array'
     or jsonb_array_length(p_parts) = 0 then
    raise exception 'p_parts must be a non-empty JSON array';
  end if;

  if not exists (select 1 from public.journeys j
                  where j.id = p_journey_id and j.user_id = v_uid) then
    raise exception 'you can only split a journey you own -- copy it first';
  end if;

  select v.id into v_src_version
    from public.journey_versions v
   where v.journey_id = p_journey_id and v.is_current;
  if v_src_version is null then
    raise exception 'this journey has no current version to split';
  end if;

  -- Validate the whole plan before writing any of it.
  for v_part in
    select t.value, t.ordinality
      from jsonb_array_elements(p_parts) with ordinality as t(value, ordinality)
  loop
    select coalesce(array_agg(x::uuid), '{}')
      into v_ids
      from jsonb_array_elements_text(coalesce(v_part.value->'entry_ids', '[]'::jsonb)) as x;

    if coalesce(array_length(v_ids, 1), 0) = 0 then
      raise exception 'part % names no entries', v_part.ordinality;
    end if;
    if (select count(*) from (select distinct unnest(v_ids)) d) <> array_length(v_ids, 1) then
      raise exception 'part % lists the same entry twice', v_part.ordinality;
    end if;
    if exists (select 1 from unnest(v_ids) as id
                where id = any(v_moved)) then
      raise exception 'an entry cannot go into two parts at once';
    end if;
    if (select count(*) from public.journey_entries e
         where e.version_id = v_src_version and e.id = any(v_ids))
       <> array_length(v_ids, 1) then
      raise exception 'part % names an entry that is not in this journey''s current version',
        v_part.ordinality;
    end if;
    v_moved := v_moved || v_ids;
  end loop;

  -- Write.
  for v_part in
    select t.value, t.ordinality
      from jsonb_array_elements(p_parts) with ordinality as t(value, ordinality)
  loop
    select coalesce(array_agg(x::uuid), '{}')
      into v_ids
      from jsonb_array_elements_text(coalesce(v_part.value->'entry_ids', '[]'::jsonb)) as x;

    v_title := coalesce(nullif(btrim(v_part.value->>'title'), ''),
                        'Part ' || v_part.ordinality);
    v_slug := public.next_journey_slug(v_title);

    insert into public.journeys
      (user_id, slug, title, description, universe_id, continuity_id)
    select v_uid, v_slug, v_title,
           nullif(btrim(coalesce(v_part.value->>'description', '')), ''),
           j.universe_id, j.continuity_id
      from public.journeys j where j.id = p_journey_id
    returning id into v_new_journey;

    insert into public.journey_versions (journey_id, version, is_current, changelog)
    select v_new_journey, 1, true, 'Split out of ' || j.title || '.'
      from public.journeys j where j.id = p_journey_id
    returning id into v_version;

    -- Source order decides the new order. The part lists WHICH entries, not
    -- what order to read them in -- that is already settled, and re-deciding it
    -- from the order a checkbox list happened to be built in would be wrong.
    insert into public.journey_entries
      (version_id, seq, level, optional, kind,
       series_id, issue_id, story_arc_id, book_id, edition_id, note)
    select v_version,
           row_number() over (order by e.seq)::integer,
           e.level, e.optional, e.kind,
           e.series_id, e.issue_id, e.story_arc_id, e.book_id, e.edition_id, e.note
      from public.journey_entries e
     where e.version_id = v_src_version and e.id = any(v_ids);
    get diagnostics v_count = row_count;

    if p_playlist_id is not null then
      v_pos := public.attach_journey_to_playlist(p_playlist_id, v_new_journey);
    end if;

    journey_id := v_new_journey;
    journey_slug := v_slug;
    journey_title := v_title;
    entries := v_count;
    return next;
  end loop;

  if not p_keep_source then
    -- remove_journey_entries does exactly this -- delete, then compact seq back
    -- to 1..n via a negative parking pass, because (version_id, seq) is unique
    -- and a half-renumbered reading order is a corrupted one.
    perform public.remove_journey_entries(v_src_version, v_moved);
  end if;
end $$;

grant execute on function public.next_journey_slug(text) to authenticated;
grant execute on function public.attach_journey_to_playlist(uuid, uuid) to authenticated;
grant execute on function public.reorder_playlist_journeys(uuid, uuid[]) to authenticated;
grant execute on function public.playlist_journey_progress(uuid) to authenticated;
grant execute on function public.playlist_progress(uuid) to authenticated;
grant execute on function public.create_playlist_with_journeys(text, jsonb, text, uuid) to authenticated;
grant execute on function public.split_journey(uuid, jsonb, uuid, boolean) to authenticated;
