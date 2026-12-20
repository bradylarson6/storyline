-- Storyline: make the security boundary consistent and stop it costing a
-- function call per row.
--
-- Three things, none of which change who can read or write anything:
--
--   1. `series_facets` was the one view still running as its owner rather
--      than as the caller. `journey_display` and `readable_units` already
--      carry security_invoker=true; this brings the third into line.
--   2. Five trigger functions were reachable as REST endpoints by anonymous
--      callers. They are trigger functions and cannot do anything useful when
--      called directly, but they should not be on the API surface at all.
--   3. 27 policies called auth.uid() once per row. Wrapping the call in a
--      scalar subquery makes Postgres evaluate it once per statement instead.
--
-- Access is deliberately IDENTICAL before and after. Every predicate below is
-- the predicate that was already there, with `auth.uid()` rewritten as
-- `(select auth.uid())` -- a stable function in a subquery, which the planner
-- hoists into an InitPlan. Nothing is widened, and nothing is narrowed.

-- ---------------------------------------------------------------------------
-- 1. The last SECURITY DEFINER view.
--
-- `series_facets` reads series, issues, covers, editions, publishers,
-- universes, continuities, genres, themes, characters, creators and the two
-- rollups. Every one of those carries a `using (true)` SELECT policy with
-- SELECT granted to anon, so running the view as the caller returns exactly
-- the same rows it returned as its owner -- checked against live before this
-- was written. The point is that it stops being an exception: the day this
-- view joins anything user-owned, it will respect that table's RLS instead of
-- quietly bypassing it.
-- ---------------------------------------------------------------------------
alter view public.series_facets set (security_invoker = on);

-- ---------------------------------------------------------------------------
-- 2. Trigger functions are not API.
--
-- All five return `trigger` and are attached to triggers on issue_characters,
-- issue_credits and issues. PostgreSQL does not check EXECUTE when firing a
-- trigger, so revoking it changes nothing about how the rollups are
-- maintained -- it only takes five SECURITY DEFINER entry points off
-- /rest/v1/rpc/.
-- ---------------------------------------------------------------------------
revoke execute on function public.issue_character_rollup_add() from anon, authenticated, public;
revoke execute on function public.issue_character_rollup_prune() from anon, authenticated, public;
revoke execute on function public.issue_credit_rollup_add() from anon, authenticated, public;
revoke execute on function public.issue_credit_rollup_prune() from anon, authenticated, public;
revoke execute on function public.issues_rollup_prune() from anon, authenticated, public;

-- ---------------------------------------------------------------------------
-- 3. One auth.uid() per statement, not per row.
--
-- The owner-only tables. Same predicate, hoisted call.
-- ---------------------------------------------------------------------------
drop policy if exists profiles_own on public.profiles;
create policy profiles_own on public.profiles as permissive for all to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists user_preferences_own on public.user_preferences;
create policy user_preferences_own on public.user_preferences as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists folders_own on public.folders;
create policy folders_own on public.folders as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists playlists_own on public.playlists;
create policy playlists_own on public.playlists as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists saved_filters_own on public.saved_filters;
create policy saved_filters_own on public.saved_filters as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists followed_series_own on public.followed_series;
create policy followed_series_own on public.followed_series as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists user_journeys_own on public.user_journeys;
create policy user_journeys_own on public.user_journeys as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists user_journey_skips_own on public.user_journey_skips;
create policy user_journey_skips_own on public.user_journey_skips as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- The hot one: every issue list in the app joins this table.
drop policy if exists reading_progress_own on public.reading_progress;
create policy reading_progress_own on public.reading_progress as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists reading_history_own on public.reading_history;
create policy reading_history_own on public.reading_history as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists ratings_own on public.ratings;
create policy ratings_own on public.ratings as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists notes_own on public.notes;
create policy notes_own on public.notes as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists favorites_own on public.favorites;
create policy favorites_own on public.favorites as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists owned_items_own on public.owned_items;
create policy owned_items_own on public.owned_items as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists reading_goals_own on public.reading_goals;
create policy reading_goals_own on public.reading_goals as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists recent_searches_own on public.recent_searches;
create policy recent_searches_own on public.recent_searches as permissive for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Owned through the parent playlist.
drop policy if exists playlist_entries_own on public.playlist_entries;
create policy playlist_entries_own on public.playlist_entries as permissive for all to authenticated
  using (exists (select 1 from public.playlists p
                  where p.id = playlist_entries.playlist_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.playlists p
                  where p.id = playlist_entries.playlist_id and p.user_id = (select auth.uid())));

drop policy if exists smart_rules_own on public.smart_playlist_rules;
create policy smart_rules_own on public.smart_playlist_rules as permissive for all to authenticated
  using (exists (select 1 from public.playlists p
                  where p.id = smart_playlist_rules.playlist_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.playlists p
                  where p.id = smart_playlist_rules.playlist_id and p.user_id = (select auth.uid())));

drop policy if exists smart_overrides_own on public.smart_playlist_overrides;
create policy smart_overrides_own on public.smart_playlist_overrides as permissive for all to authenticated
  using (exists (select 1 from public.playlists p
                  where p.id = smart_playlist_overrides.playlist_id and p.user_id = (select auth.uid())))
  with check (exists (select 1 from public.playlists p
                  where p.id = smart_playlist_overrides.playlist_id and p.user_id = (select auth.uid())));

-- ---------------------------------------------------------------------------
-- The journey tables: curated rows are public, your own rows are yours.
--
-- These also carried two permissive policies for a signed-in SELECT -- the
-- read policy and the FOR ALL write policy -- so every read evaluated both.
-- The write policy is narrowed to the write commands. Read access is
-- unchanged: the read policy already permits `user_id is null or user_id =
-- uid`, which is strictly broader than the `user_id = uid` it is losing, so
-- no signed-in user loses sight of a single row.
-- ---------------------------------------------------------------------------
drop policy if exists journeys_read on public.journeys;
create policy journeys_read on public.journeys as permissive for select to anon, authenticated
  using (user_id is null or user_id = (select auth.uid()));

drop policy if exists journeys_write_own on public.journeys;
create policy journeys_insert_own on public.journeys as permissive for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy journeys_update_own on public.journeys as permissive for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy journeys_delete_own on public.journeys as permissive for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists journey_versions_read on public.journey_versions;
create policy journey_versions_read on public.journey_versions as permissive for select to anon, authenticated
  using (exists (select 1 from public.journeys j
                  where j.id = journey_versions.journey_id
                    and (j.user_id is null or j.user_id = (select auth.uid()))));

drop policy if exists journey_versions_write_own on public.journey_versions;
create policy journey_versions_insert_own on public.journey_versions as permissive for insert to authenticated
  with check (exists (select 1 from public.journeys j
                  where j.id = journey_versions.journey_id and j.user_id = (select auth.uid())));
create policy journey_versions_update_own on public.journey_versions as permissive for update to authenticated
  using (exists (select 1 from public.journeys j
                  where j.id = journey_versions.journey_id and j.user_id = (select auth.uid())))
  with check (exists (select 1 from public.journeys j
                  where j.id = journey_versions.journey_id and j.user_id = (select auth.uid())));
create policy journey_versions_delete_own on public.journey_versions as permissive for delete to authenticated
  using (exists (select 1 from public.journeys j
                  where j.id = journey_versions.journey_id and j.user_id = (select auth.uid())));

drop policy if exists journey_entries_read on public.journey_entries;
create policy journey_entries_read on public.journey_entries as permissive for select to anon, authenticated
  using (exists (select 1 from public.journey_versions v
                   join public.journeys j on j.id = v.journey_id
                  where v.id = journey_entries.version_id
                    and (j.user_id is null or j.user_id = (select auth.uid()))));

drop policy if exists journey_entries_write_own on public.journey_entries;
create policy journey_entries_insert_own on public.journey_entries as permissive for insert to authenticated
  with check (exists (select 1 from public.journey_versions v
                   join public.journeys j on j.id = v.journey_id
                  where v.id = journey_entries.version_id and j.user_id = (select auth.uid())));
create policy journey_entries_update_own on public.journey_entries as permissive for update to authenticated
  using (exists (select 1 from public.journey_versions v
                   join public.journeys j on j.id = v.journey_id
                  where v.id = journey_entries.version_id and j.user_id = (select auth.uid())))
  with check (exists (select 1 from public.journey_versions v
                   join public.journeys j on j.id = v.journey_id
                  where v.id = journey_entries.version_id and j.user_id = (select auth.uid())));
create policy journey_entries_delete_own on public.journey_entries as permissive for delete to authenticated
  using (exists (select 1 from public.journey_versions v
                   join public.journeys j on j.id = v.journey_id
                  where v.id = journey_entries.version_id and j.user_id = (select auth.uid())));

drop policy if exists journey_prereqs_read on public.journey_prerequisites;
create policy journey_prereqs_read on public.journey_prerequisites as permissive for select to anon, authenticated
  using (exists (select 1 from public.journeys j
                  where j.id = journey_prerequisites.journey_id
                    and (j.user_id is null or j.user_id = (select auth.uid()))));

drop policy if exists journey_prereqs_write_own on public.journey_prerequisites;
create policy journey_prereqs_insert_own on public.journey_prerequisites as permissive for insert to authenticated
  with check (exists (select 1 from public.journeys j
                  where j.id = journey_prerequisites.journey_id and j.user_id = (select auth.uid())));
create policy journey_prereqs_update_own on public.journey_prerequisites as permissive for update to authenticated
  using (exists (select 1 from public.journeys j
                  where j.id = journey_prerequisites.journey_id and j.user_id = (select auth.uid())))
  with check (exists (select 1 from public.journeys j
                  where j.id = journey_prerequisites.journey_id and j.user_id = (select auth.uid())));
create policy journey_prereqs_delete_own on public.journey_prerequisites as permissive for delete to authenticated
  using (exists (select 1 from public.journeys j
                  where j.id = journey_prerequisites.journey_id and j.user_id = (select auth.uid())));

-- ---------------------------------------------------------------------------
-- Two indexes that duplicate their own primary key, byte for byte.
--
--   series_characters_pair_key   = series_characters_pkey   (series_id, character_id)
--   series_credits_triple_key    = series_credits_pkey      (series_id, creator_id, role)
--
-- Neither backs a constraint, so dropping them removes no guarantee: the
-- primary key enforces exactly the same uniqueness. They cost a second write
-- on every catalog insert and a second structure to keep in cache.
-- ---------------------------------------------------------------------------
drop index if exists public.series_characters_pair_key;
drop index if exists public.series_credits_triple_key;
