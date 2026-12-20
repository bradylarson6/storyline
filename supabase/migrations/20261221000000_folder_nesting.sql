-- Storyline: folders nest, and things can be filed into them after the fact.
--
--   Folder -> Folder -> Playlist -> Journey -> Issues
--
-- The shape was already there: `folders.parent_id` self-references with
-- `on delete cascade`, `playlists.folder_id` references a folder with
-- `on delete set null`, and `folder_journeys` pins a journey straight into a
-- folder. What was missing is the filing: nothing in the app could move a
-- playlist into a folder after it was made, or re-parent a folder, so the
-- only reachable structure was whatever you happened to create in place.
--
-- This is additive. No table, column, constraint or policy changes. It adds
-- three functions and nothing else.
--
-- Why functions rather than plain updates from the client:
--
--   * Re-parenting needs a cycle guard. `folders_check (id <> parent_id)`
--     stops a folder being its own parent and nothing stops it being its own
--     grandparent. "Star Wars" dropped inside "Star Wars / Darth Vader" would
--     cut the whole branch off the root, where no query would ever reach it
--     again -- RLS would still say the rows are yours, and the Library would
--     simply never show them.
--   * `playlists.folder_id` has a foreign key to `folders` but no ownership
--     check, so RLS alone would let a playlist be filed into a folder id
--     belonging to someone else. Invisible to both people, and wrong.
--
-- Both are SECURITY INVOKER: RLS still decides what the caller may touch, and
-- these add the checks RLS cannot express.

-- ---------------------------------------------------------------------------
-- Move a folder under another folder, or to the top level (p_new_parent_id
-- null). Lands last among its new siblings.
-- ---------------------------------------------------------------------------
create or replace function public.move_folder(
  p_folder_id uuid, p_new_parent_id uuid default null
) returns void
language plpgsql
security invoker
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not exists (
    select 1 from public.folders f
     where f.id = p_folder_id and f.user_id = v_uid
  ) then
    raise exception 'you can only move a folder you own';
  end if;

  if p_new_parent_id is not null then
    if p_new_parent_id = p_folder_id then
      raise exception 'a folder cannot be moved inside itself';
    end if;
    if not exists (
      select 1 from public.folders f
       where f.id = p_new_parent_id and f.user_id = v_uid
    ) then
      raise exception 'you can only move a folder into a folder you own';
    end if;
    -- The destination must not be somewhere below the folder being moved.
    if exists (
      with recursive below as (
        select f.id
          from public.folders f
         where f.parent_id = p_folder_id and f.user_id = v_uid
        union all
        select f.id
          from public.folders f
          join below b on f.parent_id = b.id
         where f.user_id = v_uid
      )
      select 1 from below where below.id = p_new_parent_id
    ) then
      raise exception 'a folder cannot be moved inside one of its own folders';
    end if;
  end if;

  update public.folders
     set parent_id = p_new_parent_id,
         "position" = coalesce((
           select max(s."position")
             from public.folders s
            where s.user_id = v_uid
              and s.parent_id is not distinct from p_new_parent_id
              and s.id <> p_folder_id
         ), 0) + 1
   where id = p_folder_id and user_id = v_uid;
end $$;

-- ---------------------------------------------------------------------------
-- File a playlist into a folder, or back to the top level (p_folder_id null).
-- ---------------------------------------------------------------------------
create or replace function public.move_playlist_to_folder(
  p_playlist_id uuid, p_folder_id uuid default null
) returns void
language plpgsql
security invoker
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not exists (
    select 1 from public.playlists p
     where p.id = p_playlist_id and p.user_id = v_uid
  ) then
    raise exception 'you can only move a playlist you own';
  end if;

  if p_folder_id is not null and not exists (
    select 1 from public.folders f
     where f.id = p_folder_id and f.user_id = v_uid
  ) then
    raise exception 'you can only move a playlist into a folder you own';
  end if;

  update public.playlists
     set folder_id = p_folder_id,
         "position" = coalesce((
           select max(s."position")
             from public.playlists s
            where s.user_id = v_uid
              and s.folder_id is not distinct from p_folder_id
              and s.id <> p_playlist_id
         ), 0) + 1,
         updated_at = now()
   where id = p_playlist_id and user_id = v_uid;
end $$;

-- ---------------------------------------------------------------------------
-- What is inside each of the caller's folders, in one round trip.
--
-- `direct_*` is what a folder shows when you open it. `total_*` counts the
-- whole branch below it, so a top-level "Star Wars" still reads as full when
-- everything in it actually lives one or two folders down.
--
-- Deliberately not a count of issues: a folder can hold ongoing series, and
-- an ongoing series is caught up, never completed. Counting playlists and
-- journeys says something true; counting issues under them would not.
-- ---------------------------------------------------------------------------
create or replace function public.folder_counts()
returns table (
  folder_id uuid,
  direct_folders integer,
  direct_playlists integer,
  direct_journeys integer,
  total_playlists integer,
  total_journeys integer
)
language sql
stable
security invoker
set search_path to ''
as $$
  with recursive mine as (
    select f.id, f.parent_id
      from public.folders f
     where f.user_id = auth.uid()
  ),
  -- Every (ancestor, descendant) pair, including each folder with itself, so
  -- a folder's totals are a sum over its own branch.
  branch as (
    select m.id as root, m.id as node from mine m
    union all
    select b.root, c.id
      from branch b
      join mine c on c.parent_id = b.node
  ),
  own as (
    select m.id,
           (select count(*) from mine c where c.parent_id = m.id) as direct_folders,
           (select count(*) from public.playlists p
             where p.folder_id = m.id and p.user_id = auth.uid()
               and p.archived = false) as direct_playlists,
           (select count(*) from public.folder_journeys fj
             where fj.folder_id = m.id) as direct_journeys
      from mine m
  )
  select b.root,
         o.direct_folders::integer,
         o.direct_playlists::integer,
         o.direct_journeys::integer,
         sum(n.direct_playlists)::integer,
         sum(n.direct_journeys)::integer
    from branch b
    join own o on o.id = b.root
    join own n on n.id = b.node
   group by b.root, o.direct_folders, o.direct_playlists, o.direct_journeys;
$$;

grant execute on function public.move_folder(uuid, uuid) to authenticated;
grant execute on function public.move_playlist_to_folder(uuid, uuid) to authenticated;
grant execute on function public.folder_counts() to authenticated;
