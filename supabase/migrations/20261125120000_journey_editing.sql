-- Storyline: hand-editing a journey's reading order.
--
-- Why these are RPCs and not plain PostgREST writes:
--
--   journey_entries has a UNIQUE (version_id, seq). Inserting in the middle of
--   a sequence, or deleting from it, means renumbering other rows -- and a
--   straight `update ... set seq = seq + 1` collides with the index row by row.
--   Every function here parks the affected rows at negative seq first, then
--   rewrites, all inside one statement-level transaction. A reading order must
--   never be left half-renumbered: that is a corrupted sequence, and the
--   sequence is the entire point of a journey.
--
--   All four are SECURITY INVOKER, so RLS decides who may edit what. A
--   non-owner's call touches zero rows or raises on the insert check.
--
-- reorder_journey_entries already existed in the live database but had never
-- been exported to a migration file. It is reproduced here verbatim so the
-- database can be rebuilt from the repo (ROADMAP known issue #2).

-- ---------------------------------------------------------------------------
-- Rewrite a version's whole sequence.
-- ---------------------------------------------------------------------------
create or replace function public.reorder_journey_entries(
  p_version_id uuid, p_entry_ids uuid[]
) returns integer
language plpgsql
security invoker
set search_path to ''
as $$
declare
  n integer;
  total integer;
begin
  select count(*) into total from public.journey_entries e where e.version_id = p_version_id;
  if total <> array_length(p_entry_ids, 1) then
    raise exception 'reorder must list every entry: % given, % in this version',
      array_length(p_entry_ids, 1), total;
  end if;

  -- phase 1: park out of the way of the unique index
  update public.journey_entries e
     set seq = -e.seq
   where e.version_id = p_version_id;

  -- phase 2: write the requested order
  update public.journey_entries e
     set seq = pos.idx
    from (select id, ordinality::integer as idx
            from unnest(p_entry_ids) with ordinality as t(id, ordinality)) pos
   where e.id = pos.id
     and e.version_id = p_version_id;

  get diagnostics n = row_count;

  if exists (select 1 from public.journey_entries e
              where e.version_id = p_version_id and e.seq < 0) then
    raise exception 'reorder did not cover every entry in this version';
  end if;

  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Insert entries after a given position.
--
-- p_after_seq 0 puts them at the top; null appends. p_items is a JSON array of
-- {kind, issue_id|series_id|book_id|edition_id|story_arc_id, level, optional,
-- note}. Exactly one target id per item, which the table's own
-- journey_entry_target check also enforces -- the guard here is only so the
-- error names the problem.
-- ---------------------------------------------------------------------------
create or replace function public.add_journey_entries(
  p_version_id uuid, p_after_seq integer, p_items jsonb
) returns integer
language plpgsql
security invoker
set search_path to ''
as $$
declare
  v_at integer;
  n integer;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'p_items must be a JSON array';
  end if;
  if jsonb_array_length(p_items) = 0 then
    return 0;
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_items) as it
     where num_nonnulls(
             nullif(it.value->>'series_id', ''), nullif(it.value->>'issue_id', ''),
             nullif(it.value->>'story_arc_id', ''), nullif(it.value->>'book_id', ''),
             nullif(it.value->>'edition_id', '')) <> 1
  ) then
    raise exception 'each item needs exactly one target id';
  end if;

  -- null means append; otherwise clamp into range so a stale position from the
  -- client cannot drop entries into a gap.
  select coalesce(p_after_seq, coalesce(max(e.seq), 0)) into v_at
    from public.journey_entries e where e.version_id = p_version_id;
  if v_at < 0 then v_at := 0; end if;

  -- park everything that has to move down
  update public.journey_entries e
     set seq = -e.seq
   where e.version_id = p_version_id and e.seq > v_at;

  insert into public.journey_entries
    (version_id, seq, level, optional, kind,
     series_id, issue_id, story_arc_id, book_id, edition_id, note)
  select p_version_id,
         v_at + t.ordinality::integer,
         coalesce(nullif(t.value->>'level', '')::public.journey_level, 'essential'),
         coalesce((t.value->>'optional')::boolean, false),
         (t.value->>'kind')::public.entry_kind,
         nullif(t.value->>'series_id', '')::uuid,
         nullif(t.value->>'issue_id', '')::uuid,
         nullif(t.value->>'story_arc_id', '')::uuid,
         nullif(t.value->>'book_id', '')::uuid,
         nullif(t.value->>'edition_id', '')::uuid,
         nullif(t.value->>'note', '')
    from jsonb_array_elements(p_items) with ordinality as t(value, ordinality);

  get diagnostics n = row_count;

  -- unpark, shifted down by however many went in
  update public.journey_entries e
     set seq = (-e.seq) + n
   where e.version_id = p_version_id and e.seq < 0;

  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Remove entries and close the gaps, so seq stays 1..n contiguous.
-- ---------------------------------------------------------------------------
create or replace function public.remove_journey_entries(
  p_version_id uuid, p_entry_ids uuid[]
) returns integer
language plpgsql
security invoker
set search_path to ''
as $$
declare
  n integer;
begin
  delete from public.journey_entries e
   where e.version_id = p_version_id and e.id = any(p_entry_ids);
  get diagnostics n = row_count;
  if n = 0 then
    return 0;
  end if;

  -- compact: park at negative row numbers in the surviving order, then flip
  update public.journey_entries e
     set seq = -o.idx
    from (select id, row_number() over (order by seq)::integer as idx
            from public.journey_entries where version_id = p_version_id) o
   where e.id = o.id;

  update public.journey_entries e
     set seq = -e.seq
   where e.version_id = p_version_id and e.seq < 0;

  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Copy a journey -- curated or someone's own -- into one the caller owns.
--
-- This is what makes a curated reading order usable as a starting point: RLS
-- rightly forbids editing the curated rows, so adapting one means owning a
-- copy. The copy starts at version 1: it is a new journey, not a new version
-- of an editorial one.
-- ---------------------------------------------------------------------------
create or replace function public.duplicate_journey(
  p_journey_id uuid, p_title text default null
) returns table (journey_id uuid, journey_slug text)
language plpgsql
security invoker
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_title text;
  v_base text;
  v_slug text;
  v_n integer := 1;
  v_new_id uuid;
  v_src_version uuid;
  v_new_version uuid;
  v_src_title text;
begin
  if v_uid is null then
    raise exception 'must be signed in to copy a journey';
  end if;

  select j.title into v_src_title from public.journeys j where j.id = p_journey_id;
  if v_src_title is null then
    raise exception 'journey not found, or not readable';
  end if;

  v_title := coalesce(nullif(btrim(p_title), ''), v_src_title);

  -- The slug must be unique among the caller's own journeys AND the curated
  -- ones, because a journey is looked up by slug alone: two readable rows
  -- sharing a slug would make that lookup ambiguous.
  v_base := btrim(regexp_replace(lower(v_title), '[^a-z0-9]+', '-', 'g'), '-');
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

  insert into public.journeys
    (user_id, slug, title, description, audience, objective,
     speculative_note, cover_url, universe_id, continuity_id)
  select v_uid, v_slug, v_title, j.description, j.audience, j.objective,
         j.speculative_note, j.cover_url, j.universe_id, j.continuity_id
    from public.journeys j where j.id = p_journey_id
  returning id into v_new_id;

  select v.id into v_src_version
    from public.journey_versions v
   where v.journey_id = p_journey_id and v.is_current;

  insert into public.journey_versions (journey_id, version, is_current, changelog)
  values (v_new_id, 1, true, 'Copied from ' || v_src_title || '.')
  returning id into v_new_version;

  if v_src_version is not null then
    insert into public.journey_entries
      (version_id, seq, level, optional, kind,
       series_id, issue_id, story_arc_id, book_id, edition_id, note)
    select v_new_version,
           row_number() over (order by e.seq)::integer,
           e.level, e.optional, e.kind,
           e.series_id, e.issue_id, e.story_arc_id, e.book_id, e.edition_id, e.note
      from public.journey_entries e
     where e.version_id = v_src_version;

    insert into public.journey_prerequisites (journey_id, kind, label, series_id)
    select v_new_id, p.kind, p.label, p.series_id
      from public.journey_prerequisites p
     where p.journey_id = p_journey_id;
  end if;

  return query select v_new_id, v_slug;
end $$;

grant execute on function public.reorder_journey_entries(uuid, uuid[]) to authenticated;
grant execute on function public.add_journey_entries(uuid, integer, jsonb) to authenticated;
grant execute on function public.remove_journey_entries(uuid, uuid[]) to authenticated;
grant execute on function public.duplicate_journey(uuid, text) to authenticated;
