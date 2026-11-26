-- Storyline: baseline schema, exported from the live database.
--
-- Provenance. Until this file existed the repo held only two migrations --
-- search indexes and journey editing -- and not one `create table`. Every
-- table, enum, index, constraint, trigger, RLS policy and function lived only
-- in the live Supabase project, which meant the database could not be rebuilt
-- from the repo and nothing could be reviewed as a diff. AGENTS.md requires a
-- migration for every DB object "even when applied through a connector"; this
-- is that debt paid off in one go.
--
-- How it was produced: generated server-side from the system catalogs
-- (pg_get_functiondef, pg_get_viewdef, pg_get_triggerdef, pg_get_constraintdef,
-- pg_indexes, pg_policies) and streamed straight to disk. Function, view,
-- trigger, constraint and index text is therefore VERBATIM from Postgres, not
-- reconstructed by hand. Table DDL is assembled from pg_attribute, so column
-- order, types, nullability and defaults are exact; column COMMENTs and
-- non-default collations are not captured.
--
-- Caveats, stated rather than hidden:
--   * This reflects the database as it stands, not the sequence of changes that
--     built it. It is a baseline, so running it against the existing project
--     would conflict -- it is for rebuilding from empty.
--   * Ordering is by dependency class (types, tables, constraints, indexes,
--     functions, views, triggers, RLS, grants), not by a topological sort
--     within each class, which is why match_series_candidates had to be moved
--     below the views it reads -- see the note at that function.
--   * A from-scratch rebuild HAS now been rehearsed: all eleven migrations apply
--     to an empty Postgres 17 in one pass, each in its own transaction. What
--     it does not reproduce is listed under ROADMAP known issue 1.
--   * `auth.users` references assume Supabase's own auth schema already exists.

-- extensions
create extension if not exists pg_stat_statements with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pgcrypto with schema extensions;
-- supabase_vault is installed and managed by the Supabase platform itself, in
-- a schema the platform owns. Asserting it here was redundant on Supabase and
-- fatal anywhere else -- no other Postgres has the extension, so a rebuild
-- died on this line with: extension "supabase_vault" is not available.
-- Nothing in this schema or the app reads vault, so the line is simply gone.
create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- enum types
create type public.appearance_role as enum ('starring', 'supporting', 'cameo', 'mentioned');
create type public.commitment as enum ('short', 'medium', 'long');
create type public.confidence as enum ('verified', 'partial', 'unknown');
create type public.credit_role as enum ('writer', 'artist', 'penciller', 'inker', 'colorist', 'letterer', 'cover_artist', 'editor', 'author', 'narrator', 'translator');
create type public.date_precision as enum ('day', 'month', 'year', 'unknown');
create type public.edition_format as enum ('single_issue', 'tpb', 'hardcover', 'omnibus', 'epic_collection', 'digital_comic', 'paperback', 'ebook', 'audiobook');
create type public.entry_kind as enum ('series', 'issue', 'story_arc', 'book', 'edition');
create type public.goal_metric as enum ('issues', 'books', 'series', 'journeys', 'minutes_per_day', 'pages');
create type public.include_mode as enum ('whole_series', 'selected_issues', 'auto_future');
create type public.journey_level as enum ('essential', 'recommended', 'complete');
create type public.link_precision as enum ('exact', 'provider', 'search');
create type public.linked_entity as enum ('series', 'issue', 'book', 'edition', 'character', 'creator', 'story_arc');
create type public.media_kind as enum ('comic', 'graphic_novel', 'book', 'audiobook');
create type public.playlist_kind as enum ('manual', 'smart', 'hybrid');
create type public.reading_status as enum ('unread', 'want_to_read', 'reading', 'completed', 'on_hold', 'abandoned');
create type public.relation_kind as enum ('related', 'prerequisite', 'sequel', 'crossover', 'tie_in', 'reprint_of');
create type public.series_status as enum ('ongoing', 'completed', 'limited', 'cancelled', 'unknown');
create type public.sync_status as enum ('running', 'succeeded', 'failed', 'partial');

-- tables
create table public.book_characters (
  book_id uuid not null,
  character_id uuid not null,
  role public.appearance_role not null default 'starring'::public.appearance_role
);

create table public.book_credits (
  book_id uuid not null,
  creator_id uuid not null,
  role public.credit_role not null
);

create table public.book_genres (
  book_id uuid not null,
  genre_id uuid not null
);

create table public.book_themes (
  book_id uuid not null,
  theme_id uuid not null
);

create table public.books (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  title text not null,
  subtitle text,
  series_id uuid,
  series_position numeric,
  publisher_id uuid,
  universe_id uuid,
  continuity_id uuid,
  era_id uuid,
  first_published date,
  date_precision public.date_precision not null default 'unknown'::public.date_precision,
  description text,
  is_fiction boolean,
  language text default 'en'::text,
  beginner_friendly boolean,
  standalone boolean,
  confidence public.confidence not null default 'verified'::public.confidence,
  created_at timestamp with time zone not null default now(),
  search_doc tsvector,
  search_name text
);

create table public.character_aliases (
  character_id uuid not null,
  alias text not null
);

create table public.characters (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  universe_id uuid,
  intro text,
  first_appearance_note text,
  confidence public.confidence not null default 'verified'::public.confidence,
  search_doc tsvector,
  search_name text
);

create table public.citations (
  id uuid not null default gen_random_uuid(),
  entity_type public.linked_entity not null,
  entity_id uuid not null,
  source_name text not null,
  url text,
  retrieved_at date,
  note text
);

create table public.continuities (
  id uuid not null default gen_random_uuid(),
  universe_id uuid not null,
  slug text not null,
  name text not null,
  note text
);

create table public.covers (
  id uuid not null default gen_random_uuid(),
  issue_id uuid,
  series_id uuid,
  book_id uuid,
  edition_id uuid,
  url text not null,
  width integer,
  height integer,
  source_id uuid not null,
  attribution text,
  is_primary boolean not null default true,
  fetched_at timestamp with time zone not null default now()
);

create table public.creators (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  sort_name text,
  bio text,
  confidence public.confidence not null default 'verified'::public.confidence,
  search_name text
);

create table public.edition_issues (
  edition_id uuid not null,
  issue_id uuid not null,
  seq integer
);

create table public.editions (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  title text not null,
  format public.edition_format not null,
  book_id uuid,
  series_id uuid,
  publisher_id uuid,
  isbn13 text,
  isbn10 text,
  asin text,
  publication_date date,
  date_precision public.date_precision not null default 'unknown'::public.date_precision,
  page_count integer,
  audio_seconds integer,
  language text default 'en'::text,
  cover_url text,
  cover_source_id uuid,
  confidence public.confidence not null default 'verified'::public.confidence,
  created_at timestamp with time zone not null default now()
);

create table public.eras (
  id uuid not null default gen_random_uuid(),
  universe_id uuid not null,
  slug text not null,
  name text not null,
  sort_order smallint not null default 0,
  in_universe_start integer,
  in_universe_end integer,
  date_precision public.date_precision not null default 'unknown'::public.date_precision,
  disputed boolean not null default false,
  note text
);

create table public.events (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  universe_id uuid,
  year integer,
  blurb text
);

create table public.external_ids (
  id uuid not null default gen_random_uuid(),
  entity_type public.linked_entity not null,
  entity_id uuid not null,
  source_id uuid not null,
  external_id text not null,
  url text,
  last_synced_at timestamp with time zone
);

create table public.external_links (
  id uuid not null default gen_random_uuid(),
  entity_type public.linked_entity not null,
  entity_id uuid not null,
  platform text not null,
  url text not null,
  "precision" public.link_precision not null default 'search'::public.link_precision,
  verified_at timestamp with time zone,
  note text
);

create table public.favorites (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  series_id uuid,
  issue_id uuid,
  book_id uuid,
  character_id uuid,
  creator_id uuid,
  created_at timestamp with time zone not null default now()
);

create table public.folders (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  parent_id uuid,
  name text not null,
  "position" numeric not null default 0,
  created_at timestamp with time zone not null default now()
);

create table public.followed_series (
  user_id uuid not null,
  series_id uuid not null,
  target_playlist_id uuid,
  followed_at timestamp with time zone not null default now()
);

create table public.genres (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  parent_id uuid,
  is_fiction boolean
);

create table public.imprints (
  id uuid not null default gen_random_uuid(),
  publisher_id uuid not null,
  slug text not null,
  name text not null
);

create table public.issue_characters (
  issue_id uuid not null,
  character_id uuid not null,
  role public.appearance_role not null default 'supporting'::public.appearance_role
);

create table public.issue_credits (
  issue_id uuid not null,
  creator_id uuid not null,
  role public.credit_role not null
);

create table public.issues (
  id uuid not null default gen_random_uuid(),
  series_id uuid not null,
  number text not null,
  number_sort numeric,
  title text,
  cover_date date,
  release_date date,
  date_precision public.date_precision not null default 'unknown'::public.date_precision,
  page_count integer,
  est_reading_minutes integer,
  description text,
  confidence public.confidence not null default 'verified'::public.confidence,
  created_at timestamp with time zone not null default now(),
  search_doc tsvector,
  search_name text
);

create table public.journey_entries (
  id uuid not null default gen_random_uuid(),
  version_id uuid not null,
  seq integer not null,
  level public.journey_level not null default 'essential'::public.journey_level,
  optional boolean not null default false,
  kind public.entry_kind not null,
  series_id uuid,
  issue_id uuid,
  story_arc_id uuid,
  book_id uuid,
  edition_id uuid,
  note text
);

create table public.journey_prerequisites (
  id uuid not null default gen_random_uuid(),
  journey_id uuid not null,
  kind text not null,
  label text not null,
  series_id uuid
);

create table public.journey_versions (
  id uuid not null default gen_random_uuid(),
  journey_id uuid not null,
  version integer not null,
  changelog text,
  is_current boolean not null default false,
  published_at timestamp with time zone not null default now()
);

create table public.journeys (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  title text not null,
  universe_id uuid,
  continuity_id uuid,
  cover_url text,
  description text,
  audience text,
  objective text,
  speculative_note text,
  created_at timestamp with time zone not null default now(),
  search_name text,
  user_id uuid
);

create table public.locations (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  universe_id uuid
);

create table public.metadata_conflicts (
  id uuid not null default gen_random_uuid(),
  entity_type public.linked_entity not null,
  entity_id uuid,
  field text not null,
  current_value text,
  incoming_value text,
  incoming_source_id uuid,
  resolved_at timestamp with time zone,
  resolution text,
  created_at timestamp with time zone not null default now()
);

create table public.metadata_sources (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  base_url text,
  reliability smallint not null default 3,
  license_note text,
  created_at timestamp with time zone not null default now()
);

create table public.notes (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  series_id uuid,
  issue_id uuid,
  book_id uuid,
  body text not null,
  updated_at timestamp with time zone not null default now()
);

create table public.owned_items (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  edition_id uuid,
  issue_id uuid,
  acquired_at date
);

create table public.playlist_entries (
  id uuid not null default gen_random_uuid(),
  playlist_id uuid not null,
  "position" numeric not null,
  kind public.entry_kind not null,
  series_id uuid,
  issue_id uuid,
  story_arc_id uuid,
  book_id uuid,
  edition_id uuid,
  group_series_id uuid,
  include public.include_mode not null default 'selected_issues'::public.include_mode,
  auto_add_future boolean not null default false,
  essential boolean,
  note text,
  added_at timestamp with time zone not null default now()
);

create table public.playlists (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  folder_id uuid,
  kind public.playlist_kind not null default 'manual'::public.playlist_kind,
  name text not null,
  description text,
  cover_url text,
  cover_entry_id uuid,
  pinned boolean not null default false,
  archived boolean not null default false,
  sort_mode text not null default 'custom'::text,
  "position" numeric not null default 0,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  accessed_at timestamp with time zone not null default now(),
  search_name text
);

create table public.profiles (
  id uuid not null,
  display_name text,
  avatar_url text,
  created_at timestamp with time zone not null default now()
);

create table public.publishers (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  created_at timestamp with time zone not null default now()
);

create table public.ratings (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  series_id uuid,
  issue_id uuid,
  book_id uuid,
  score numeric(2,1) not null,
  rated_at timestamp with time zone not null default now()
);

create table public.reading_goals (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  name text,
  metric public.goal_metric not null,
  target integer not null,
  period_start date not null,
  period_end date not null,
  journey_id uuid,
  genre_id uuid,
  created_at timestamp with time zone not null default now()
);

create table public.reading_history (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  issue_id uuid,
  book_id uuid,
  from_status public.reading_status,
  to_status public.reading_status not null,
  occurred_at timestamp with time zone not null default now()
);

create table public.reading_progress (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  issue_id uuid,
  book_id uuid,
  edition_id uuid,
  status public.reading_status not null default 'unread'::public.reading_status,
  pages_read integer,
  percent numeric(5,2),
  listened_seconds integer,
  reread_count integer not null default 0,
  started_at timestamp with time zone,
  completed_at timestamp with time zone,
  updated_at timestamp with time zone not null default now()
);

create table public.realities (
  id uuid not null default gen_random_uuid(),
  universe_id uuid not null,
  designation text not null,
  name text
);

create table public.recent_searches (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  query text not null,
  searched_at timestamp with time zone not null default now()
);

create table public.saved_filters (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  name text not null,
  definition jsonb not null,
  created_at timestamp with time zone not null default now()
);

create table public.series (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  volume_year integer,
  volume_label text,
  media public.media_kind not null default 'comic'::public.media_kind,
  publisher_id uuid,
  imprint_id uuid,
  universe_id uuid,
  continuity_id uuid,
  era_id uuid,
  reality_id uuid,
  status public.series_status not null default 'unknown'::public.series_status,
  issue_count integer,
  start_date date,
  end_date date,
  date_precision public.date_precision not null default 'unknown'::public.date_precision,
  description text,
  language text default 'en'::text,
  beginner_friendly boolean,
  standalone boolean,
  requires_prior_reading text,
  is_essential boolean,
  commitment public.commitment,
  est_reading_minutes integer,
  confidence public.confidence not null default 'verified'::public.confidence,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  search_doc tsvector,
  search_name text
);

create table public.series_characters (
  series_id uuid not null,
  character_id uuid not null,
  role public.appearance_role not null default 'starring'::public.appearance_role
);

create table public.series_credits (
  series_id uuid not null,
  creator_id uuid not null,
  role public.credit_role not null
);

create table public.series_events (
  series_id uuid not null,
  event_id uuid not null
);

create table public.series_genres (
  series_id uuid not null,
  genre_id uuid not null
);

create table public.series_relations (
  from_series_id uuid not null,
  to_series_id uuid not null,
  kind public.relation_kind not null,
  note text
);

create table public.series_teams (
  series_id uuid not null,
  team_id uuid not null
);

create table public.series_themes (
  series_id uuid not null,
  theme_id uuid not null
);

create table public.smart_playlist_overrides (
  id uuid not null default gen_random_uuid(),
  playlist_id uuid not null,
  issue_id uuid,
  book_id uuid,
  mode text not null,
  "position" numeric
);

create table public.smart_playlist_rules (
  playlist_id uuid not null,
  definition jsonb not null default '{"match": "all", "rules": []}'::jsonb,
  sort_by text not null default 'publication_asc'::text,
  result_limit integer,
  updated_at timestamp with time zone not null default now()
);

create table public.story_arc_issues (
  story_arc_id uuid not null,
  issue_id uuid not null,
  seq integer not null
);

create table public.story_arcs (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  series_id uuid,
  universe_id uuid,
  event_id uuid,
  description text,
  confidence public.confidence not null default 'verified'::public.confidence,
  search_name text
);

create table public.sync_errors (
  id uuid not null default gen_random_uuid(),
  sync_run_id uuid not null,
  entity_type public.linked_entity,
  external_id text,
  message text not null,
  payload jsonb,
  created_at timestamp with time zone not null default now()
);

create table public.sync_runs (
  id uuid not null default gen_random_uuid(),
  source_id uuid not null,
  job text not null,
  status public.sync_status not null default 'running'::public.sync_status,
  started_at timestamp with time zone not null default now(),
  finished_at timestamp with time zone,
  records_seen integer not null default 0,
  records_written integer not null default 0,
  notes text
);

create table public.teams (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  universe_id uuid
);

create table public.themes (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null
);

create table public.universes (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  blurb text,
  has_in_universe_calendar boolean not null default false
);

create table public.user_journey_skips (
  user_id uuid not null,
  journey_id uuid not null,
  entry_id uuid not null
);

create table public.user_journeys (
  user_id uuid not null,
  journey_id uuid not null,
  version_id uuid not null,
  level public.journey_level not null default 'essential'::public.journey_level,
  follow_updates boolean not null default true,
  derived_playlist_id uuid,
  saved_at timestamp with time zone not null default now()
);

create table public.user_preferences (
  user_id uuid not null,
  home_sections jsonb not null default '{"order": [], "hidden": []}'::jsonb,
  allow_reread_recommendations boolean not null default false,
  spoiler_sensitivity text not null default 'high'::text,
  default_continuity_id uuid,
  favourite_universes uuid[] not null default '{}'::uuid[],
  favourite_characters uuid[] not null default '{}'::uuid[],
  favourite_creators uuid[] not null default '{}'::uuid[],
  interests text[] not null default '{}'::text[],
  default_view text not null default 'grid'::text,
  updated_at timestamp with time zone not null default now()
);

-- primary keys, unique and check constraints
alter table public.book_characters add constraint book_characters_pkey PRIMARY KEY (book_id, character_id);
alter table public.book_credits add constraint book_credits_pkey PRIMARY KEY (book_id, creator_id, role);
alter table public.book_genres add constraint book_genres_pkey PRIMARY KEY (book_id, genre_id);
alter table public.book_themes add constraint book_themes_pkey PRIMARY KEY (book_id, theme_id);
alter table public.books add constraint books_slug_key UNIQUE (slug);
alter table public.books add constraint books_pkey PRIMARY KEY (id);
alter table public.character_aliases add constraint character_aliases_pkey PRIMARY KEY (character_id, alias);
alter table public.characters add constraint characters_slug_key UNIQUE (slug);
alter table public.characters add constraint characters_pkey PRIMARY KEY (id);
alter table public.citations add constraint citations_pkey PRIMARY KEY (id);
alter table public.continuities add constraint continuities_slug_key UNIQUE (slug);
alter table public.continuities add constraint continuities_pkey PRIMARY KEY (id);
alter table public.covers add constraint covers_pkey PRIMARY KEY (id);
alter table public.covers add constraint cover_target CHECK ((num_nonnulls(issue_id, series_id, book_id, edition_id) = 1));
alter table public.creators add constraint creators_slug_key UNIQUE (slug);
alter table public.creators add constraint creators_pkey PRIMARY KEY (id);
alter table public.edition_issues add constraint edition_issues_pkey PRIMARY KEY (edition_id, issue_id);
alter table public.editions add constraint editions_slug_key UNIQUE (slug);
alter table public.editions add constraint editions_pkey PRIMARY KEY (id);
alter table public.editions add constraint edition_target CHECK ((num_nonnulls(book_id, series_id) >= 1));
alter table public.editions add constraint editions_audio_seconds_check CHECK ((audio_seconds > 0));
alter table public.editions add constraint editions_isbn10_check CHECK ((isbn10 ~ '^[0-9]{9}[0-9Xx]$'::text));
alter table public.editions add constraint editions_isbn13_check CHECK ((isbn13 ~ '^[0-9]{13}$'::text));
alter table public.editions add constraint editions_page_count_check CHECK ((page_count > 0));
alter table public.eras add constraint eras_slug_key UNIQUE (slug);
alter table public.eras add constraint eras_pkey PRIMARY KEY (id);
alter table public.events add constraint events_slug_key UNIQUE (slug);
alter table public.events add constraint events_pkey PRIMARY KEY (id);
alter table public.external_ids add constraint external_ids_source_id_entity_type_external_id_key UNIQUE (source_id, entity_type, external_id);
alter table public.external_ids add constraint external_ids_pkey PRIMARY KEY (id);
alter table public.external_links add constraint external_links_pkey PRIMARY KEY (id);
alter table public.favorites add constraint favorites_pkey PRIMARY KEY (id);
alter table public.favorites add constraint favorite_target CHECK ((num_nonnulls(series_id, issue_id, book_id, character_id, creator_id) = 1));
alter table public.folders add constraint folders_pkey PRIMARY KEY (id);
alter table public.folders add constraint folders_check CHECK ((id <> parent_id));
alter table public.followed_series add constraint followed_series_pkey PRIMARY KEY (user_id, series_id);
alter table public.genres add constraint genres_slug_key UNIQUE (slug);
alter table public.genres add constraint genres_pkey PRIMARY KEY (id);
alter table public.imprints add constraint imprints_slug_key UNIQUE (slug);
alter table public.imprints add constraint imprints_pkey PRIMARY KEY (id);
alter table public.issue_characters add constraint issue_characters_pkey PRIMARY KEY (issue_id, character_id);
alter table public.issue_credits add constraint issue_credits_pkey PRIMARY KEY (issue_id, creator_id, role);
alter table public.issues add constraint issues_series_id_number_key UNIQUE (series_id, number);
alter table public.issues add constraint issues_pkey PRIMARY KEY (id);
alter table public.issues add constraint issues_page_count_check CHECK ((page_count > 0));
alter table public.journey_entries add constraint journey_entries_version_id_seq_key UNIQUE (version_id, seq);
alter table public.journey_entries add constraint journey_entries_pkey PRIMARY KEY (id);
alter table public.journey_entries add constraint journey_entry_target CHECK ((num_nonnulls(series_id, issue_id, story_arc_id, book_id, edition_id) = 1));
alter table public.journey_prerequisites add constraint journey_prerequisites_pkey PRIMARY KEY (id);
alter table public.journey_versions add constraint journey_versions_journey_id_version_key UNIQUE (journey_id, version);
alter table public.journey_versions add constraint journey_versions_pkey PRIMARY KEY (id);
alter table public.journeys add constraint journeys_pkey PRIMARY KEY (id);
alter table public.locations add constraint locations_slug_key UNIQUE (slug);
alter table public.locations add constraint locations_pkey PRIMARY KEY (id);
alter table public.metadata_conflicts add constraint metadata_conflicts_pkey PRIMARY KEY (id);
alter table public.metadata_sources add constraint metadata_sources_slug_key UNIQUE (slug);
alter table public.metadata_sources add constraint metadata_sources_pkey PRIMARY KEY (id);
alter table public.metadata_sources add constraint metadata_sources_reliability_check CHECK (((reliability >= 1) AND (reliability <= 5)));
alter table public.notes add constraint notes_pkey PRIMARY KEY (id);
alter table public.notes add constraint note_target CHECK ((num_nonnulls(series_id, issue_id, book_id) = 1));
alter table public.owned_items add constraint owned_items_pkey PRIMARY KEY (id);
alter table public.owned_items add constraint owned_target CHECK ((num_nonnulls(edition_id, issue_id) = 1));
alter table public.playlist_entries add constraint playlist_entries_pkey PRIMARY KEY (id);
alter table public.playlist_entries add constraint entry_target CHECK ((num_nonnulls(series_id, issue_id, story_arc_id, book_id, edition_id) = 1));
alter table public.playlists add constraint playlists_pkey PRIMARY KEY (id);
alter table public.profiles add constraint profiles_pkey PRIMARY KEY (id);
alter table public.publishers add constraint publishers_slug_key UNIQUE (slug);
alter table public.publishers add constraint publishers_pkey PRIMARY KEY (id);
alter table public.ratings add constraint ratings_pkey PRIMARY KEY (id);
alter table public.ratings add constraint rating_target CHECK ((num_nonnulls(series_id, issue_id, book_id) = 1));
alter table public.ratings add constraint ratings_score_check CHECK (((score >= 0.5) AND (score <= 5.0)));
alter table public.reading_goals add constraint reading_goals_pkey PRIMARY KEY (id);
alter table public.reading_goals add constraint reading_goals_check CHECK ((period_end > period_start));
alter table public.reading_goals add constraint reading_goals_target_check CHECK ((target > 0));
alter table public.reading_history add constraint reading_history_pkey PRIMARY KEY (id);
alter table public.reading_history add constraint history_target CHECK ((num_nonnulls(issue_id, book_id) = 1));
alter table public.reading_progress add constraint reading_progress_pkey PRIMARY KEY (id);
alter table public.reading_progress add constraint progress_target CHECK ((num_nonnulls(issue_id, book_id) = 1));
alter table public.reading_progress add constraint reading_progress_listened_seconds_check CHECK ((listened_seconds >= 0));
alter table public.reading_progress add constraint reading_progress_pages_read_check CHECK ((pages_read >= 0));
alter table public.reading_progress add constraint reading_progress_percent_check CHECK (((percent >= (0)::numeric) AND (percent <= (100)::numeric)));
alter table public.reading_progress add constraint reading_progress_reread_count_check CHECK ((reread_count >= 0));
alter table public.realities add constraint realities_universe_id_designation_key UNIQUE (universe_id, designation);
alter table public.realities add constraint realities_pkey PRIMARY KEY (id);
alter table public.recent_searches add constraint recent_searches_pkey PRIMARY KEY (id);
alter table public.saved_filters add constraint saved_filters_pkey PRIMARY KEY (id);
alter table public.series add constraint series_slug_key UNIQUE (slug);
alter table public.series add constraint series_pkey PRIMARY KEY (id);
alter table public.series add constraint series_issue_count_check CHECK ((issue_count >= 0));
alter table public.series_characters add constraint series_characters_pkey PRIMARY KEY (series_id, character_id);
alter table public.series_credits add constraint series_credits_pkey PRIMARY KEY (series_id, creator_id, role);
alter table public.series_events add constraint series_events_pkey PRIMARY KEY (series_id, event_id);
alter table public.series_genres add constraint series_genres_pkey PRIMARY KEY (series_id, genre_id);
alter table public.series_relations add constraint series_relations_pkey PRIMARY KEY (from_series_id, to_series_id, kind);
alter table public.series_relations add constraint series_relations_check CHECK ((from_series_id <> to_series_id));
alter table public.series_teams add constraint series_teams_pkey PRIMARY KEY (series_id, team_id);
alter table public.series_themes add constraint series_themes_pkey PRIMARY KEY (series_id, theme_id);
alter table public.smart_playlist_overrides add constraint smart_playlist_overrides_pkey PRIMARY KEY (id);
alter table public.smart_playlist_overrides add constraint override_target CHECK ((num_nonnulls(issue_id, book_id) = 1));
alter table public.smart_playlist_overrides add constraint smart_playlist_overrides_mode_check CHECK ((mode = ANY (ARRAY['exclude'::text, 'pin'::text])));
alter table public.smart_playlist_rules add constraint smart_playlist_rules_pkey PRIMARY KEY (playlist_id);
alter table public.smart_playlist_rules add constraint smart_playlist_rules_result_limit_check CHECK ((result_limit > 0));
alter table public.story_arc_issues add constraint story_arc_issues_pkey PRIMARY KEY (story_arc_id, issue_id);
alter table public.story_arcs add constraint story_arcs_slug_key UNIQUE (slug);
alter table public.story_arcs add constraint story_arcs_pkey PRIMARY KEY (id);
alter table public.sync_errors add constraint sync_errors_pkey PRIMARY KEY (id);
alter table public.sync_runs add constraint sync_runs_pkey PRIMARY KEY (id);
alter table public.teams add constraint teams_slug_key UNIQUE (slug);
alter table public.teams add constraint teams_pkey PRIMARY KEY (id);
alter table public.themes add constraint themes_slug_key UNIQUE (slug);
alter table public.themes add constraint themes_pkey PRIMARY KEY (id);
alter table public.universes add constraint universes_slug_key UNIQUE (slug);
alter table public.universes add constraint universes_pkey PRIMARY KEY (id);
alter table public.user_journey_skips add constraint user_journey_skips_pkey PRIMARY KEY (user_id, journey_id, entry_id);
alter table public.user_journeys add constraint user_journeys_pkey PRIMARY KEY (user_id, journey_id);
alter table public.user_preferences add constraint user_preferences_pkey PRIMARY KEY (user_id);
alter table public.user_preferences add constraint user_preferences_default_view_check CHECK ((default_view = ANY (ARRAY['grid'::text, 'list'::text, 'cover'::text])));
alter table public.user_preferences add constraint user_preferences_spoiler_sensitivity_check CHECK ((spoiler_sensitivity = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text])));

-- foreign keys
alter table public.book_characters add constraint book_characters_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.book_characters add constraint book_characters_character_id_fkey FOREIGN KEY (character_id) REFERENCES public.characters(id) ON DELETE CASCADE;
alter table public.book_credits add constraint book_credits_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.book_credits add constraint book_credits_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.creators(id) ON DELETE CASCADE;
alter table public.book_genres add constraint book_genres_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.book_genres add constraint book_genres_genre_id_fkey FOREIGN KEY (genre_id) REFERENCES public.genres(id) ON DELETE CASCADE;
alter table public.book_themes add constraint book_themes_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.book_themes add constraint book_themes_theme_id_fkey FOREIGN KEY (theme_id) REFERENCES public.themes(id) ON DELETE CASCADE;
alter table public.books add constraint books_continuity_id_fkey FOREIGN KEY (continuity_id) REFERENCES public.continuities(id) ON DELETE SET NULL;
alter table public.books add constraint books_era_id_fkey FOREIGN KEY (era_id) REFERENCES public.eras(id) ON DELETE SET NULL;
alter table public.books add constraint books_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES public.publishers(id) ON DELETE SET NULL;
alter table public.books add constraint books_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE SET NULL;
alter table public.books add constraint books_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE SET NULL;
alter table public.character_aliases add constraint character_aliases_character_id_fkey FOREIGN KEY (character_id) REFERENCES public.characters(id) ON DELETE CASCADE;
alter table public.characters add constraint characters_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE SET NULL;
alter table public.continuities add constraint continuities_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE CASCADE;
alter table public.covers add constraint covers_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.covers add constraint covers_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES public.editions(id) ON DELETE CASCADE;
alter table public.covers add constraint covers_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.covers add constraint covers_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.covers add constraint covers_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.metadata_sources(id);
alter table public.edition_issues add constraint edition_issues_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES public.editions(id) ON DELETE CASCADE;
alter table public.edition_issues add constraint edition_issues_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.editions add constraint editions_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.editions add constraint editions_cover_source_id_fkey FOREIGN KEY (cover_source_id) REFERENCES public.metadata_sources(id) ON DELETE SET NULL;
alter table public.editions add constraint editions_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES public.publishers(id) ON DELETE SET NULL;
alter table public.editions add constraint editions_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.eras add constraint eras_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE CASCADE;
alter table public.events add constraint events_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE SET NULL;
alter table public.external_ids add constraint external_ids_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.metadata_sources(id) ON DELETE CASCADE;
alter table public.favorites add constraint favorites_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.favorites add constraint favorites_character_id_fkey FOREIGN KEY (character_id) REFERENCES public.characters(id) ON DELETE CASCADE;
alter table public.favorites add constraint favorites_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.creators(id) ON DELETE CASCADE;
alter table public.favorites add constraint favorites_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.favorites add constraint favorites_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.favorites add constraint favorites_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.folders add constraint folders_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.folders(id) ON DELETE CASCADE;
alter table public.folders add constraint folders_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.followed_series add constraint followed_series_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.followed_series add constraint followed_series_target_playlist_id_fkey FOREIGN KEY (target_playlist_id) REFERENCES public.playlists(id) ON DELETE SET NULL;
alter table public.followed_series add constraint followed_series_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.genres add constraint genres_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.genres(id) ON DELETE SET NULL;
alter table public.imprints add constraint imprints_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES public.publishers(id) ON DELETE CASCADE;
alter table public.issue_characters add constraint issue_characters_character_id_fkey FOREIGN KEY (character_id) REFERENCES public.characters(id) ON DELETE CASCADE;
alter table public.issue_characters add constraint issue_characters_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.issue_credits add constraint issue_credits_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.creators(id) ON DELETE CASCADE;
alter table public.issue_credits add constraint issue_credits_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.issues add constraint issues_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.journey_entries add constraint journey_entries_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.journey_entries add constraint journey_entries_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES public.editions(id) ON DELETE CASCADE;
alter table public.journey_entries add constraint journey_entries_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.journey_entries add constraint journey_entries_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.journey_entries add constraint journey_entries_story_arc_id_fkey FOREIGN KEY (story_arc_id) REFERENCES public.story_arcs(id) ON DELETE CASCADE;
alter table public.journey_entries add constraint journey_entries_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.journey_versions(id) ON DELETE CASCADE;
alter table public.journey_prerequisites add constraint journey_prerequisites_journey_id_fkey FOREIGN KEY (journey_id) REFERENCES public.journeys(id) ON DELETE CASCADE;
alter table public.journey_prerequisites add constraint journey_prerequisites_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE SET NULL;
alter table public.journey_versions add constraint journey_versions_journey_id_fkey FOREIGN KEY (journey_id) REFERENCES public.journeys(id) ON DELETE CASCADE;
alter table public.journeys add constraint journeys_continuity_id_fkey FOREIGN KEY (continuity_id) REFERENCES public.continuities(id) ON DELETE SET NULL;
alter table public.journeys add constraint journeys_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE SET NULL;
alter table public.journeys add constraint journeys_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.locations add constraint locations_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE SET NULL;
alter table public.metadata_conflicts add constraint metadata_conflicts_incoming_source_id_fkey FOREIGN KEY (incoming_source_id) REFERENCES public.metadata_sources(id) ON DELETE SET NULL;
alter table public.notes add constraint notes_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.notes add constraint notes_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.notes add constraint notes_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.notes add constraint notes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.owned_items add constraint owned_items_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES public.editions(id) ON DELETE CASCADE;
alter table public.owned_items add constraint owned_items_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.owned_items add constraint owned_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.playlist_entries add constraint playlist_entries_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.playlist_entries add constraint playlist_entries_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES public.editions(id) ON DELETE CASCADE;
alter table public.playlist_entries add constraint playlist_entries_group_series_id_fkey FOREIGN KEY (group_series_id) REFERENCES public.series(id) ON DELETE SET NULL;
alter table public.playlist_entries add constraint playlist_entries_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.playlist_entries add constraint playlist_entries_playlist_id_fkey FOREIGN KEY (playlist_id) REFERENCES public.playlists(id) ON DELETE CASCADE;
alter table public.playlist_entries add constraint playlist_entries_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.playlist_entries add constraint playlist_entries_story_arc_id_fkey FOREIGN KEY (story_arc_id) REFERENCES public.story_arcs(id) ON DELETE CASCADE;
alter table public.playlists add constraint playlists_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES public.folders(id) ON DELETE SET NULL;
alter table public.playlists add constraint playlists_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.profiles add constraint profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.ratings add constraint ratings_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.ratings add constraint ratings_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.ratings add constraint ratings_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.ratings add constraint ratings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.reading_goals add constraint reading_goals_genre_id_fkey FOREIGN KEY (genre_id) REFERENCES public.genres(id) ON DELETE SET NULL;
alter table public.reading_goals add constraint reading_goals_journey_id_fkey FOREIGN KEY (journey_id) REFERENCES public.journeys(id) ON DELETE CASCADE;
alter table public.reading_goals add constraint reading_goals_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.reading_history add constraint reading_history_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.reading_history add constraint reading_history_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.reading_history add constraint reading_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.reading_progress add constraint reading_progress_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.reading_progress add constraint reading_progress_edition_id_fkey FOREIGN KEY (edition_id) REFERENCES public.editions(id) ON DELETE SET NULL;
alter table public.reading_progress add constraint reading_progress_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.reading_progress add constraint reading_progress_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.realities add constraint realities_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE CASCADE;
alter table public.recent_searches add constraint recent_searches_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.saved_filters add constraint saved_filters_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.series add constraint series_continuity_id_fkey FOREIGN KEY (continuity_id) REFERENCES public.continuities(id) ON DELETE SET NULL;
alter table public.series add constraint series_era_id_fkey FOREIGN KEY (era_id) REFERENCES public.eras(id) ON DELETE SET NULL;
alter table public.series add constraint series_imprint_id_fkey FOREIGN KEY (imprint_id) REFERENCES public.imprints(id) ON DELETE SET NULL;
alter table public.series add constraint series_publisher_id_fkey FOREIGN KEY (publisher_id) REFERENCES public.publishers(id) ON DELETE SET NULL;
alter table public.series add constraint series_reality_id_fkey FOREIGN KEY (reality_id) REFERENCES public.realities(id) ON DELETE SET NULL;
alter table public.series add constraint series_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE SET NULL;
alter table public.series_characters add constraint series_characters_character_id_fkey FOREIGN KEY (character_id) REFERENCES public.characters(id) ON DELETE CASCADE;
alter table public.series_characters add constraint series_characters_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.series_credits add constraint series_credits_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.creators(id) ON DELETE CASCADE;
alter table public.series_credits add constraint series_credits_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.series_events add constraint series_events_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;
alter table public.series_events add constraint series_events_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.series_genres add constraint series_genres_genre_id_fkey FOREIGN KEY (genre_id) REFERENCES public.genres(id) ON DELETE CASCADE;
alter table public.series_genres add constraint series_genres_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.series_relations add constraint series_relations_from_series_id_fkey FOREIGN KEY (from_series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.series_relations add constraint series_relations_to_series_id_fkey FOREIGN KEY (to_series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.series_teams add constraint series_teams_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.series_teams add constraint series_teams_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.teams(id) ON DELETE CASCADE;
alter table public.series_themes add constraint series_themes_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE CASCADE;
alter table public.series_themes add constraint series_themes_theme_id_fkey FOREIGN KEY (theme_id) REFERENCES public.themes(id) ON DELETE CASCADE;
alter table public.smart_playlist_overrides add constraint smart_playlist_overrides_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.books(id) ON DELETE CASCADE;
alter table public.smart_playlist_overrides add constraint smart_playlist_overrides_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.smart_playlist_overrides add constraint smart_playlist_overrides_playlist_id_fkey FOREIGN KEY (playlist_id) REFERENCES public.playlists(id) ON DELETE CASCADE;
alter table public.smart_playlist_rules add constraint smart_playlist_rules_playlist_id_fkey FOREIGN KEY (playlist_id) REFERENCES public.playlists(id) ON DELETE CASCADE;
alter table public.story_arc_issues add constraint story_arc_issues_issue_id_fkey FOREIGN KEY (issue_id) REFERENCES public.issues(id) ON DELETE CASCADE;
alter table public.story_arc_issues add constraint story_arc_issues_story_arc_id_fkey FOREIGN KEY (story_arc_id) REFERENCES public.story_arcs(id) ON DELETE CASCADE;
alter table public.story_arcs add constraint story_arcs_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;
alter table public.story_arcs add constraint story_arcs_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.series(id) ON DELETE SET NULL;
alter table public.story_arcs add constraint story_arcs_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE SET NULL;
alter table public.sync_errors add constraint sync_errors_sync_run_id_fkey FOREIGN KEY (sync_run_id) REFERENCES public.sync_runs(id) ON DELETE CASCADE;
alter table public.sync_runs add constraint sync_runs_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.metadata_sources(id) ON DELETE CASCADE;
alter table public.teams add constraint teams_universe_id_fkey FOREIGN KEY (universe_id) REFERENCES public.universes(id) ON DELETE SET NULL;
alter table public.user_journey_skips add constraint user_journey_skips_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES public.journey_entries(id) ON DELETE CASCADE;
alter table public.user_journey_skips add constraint user_journey_skips_journey_id_fkey FOREIGN KEY (journey_id) REFERENCES public.journeys(id) ON DELETE CASCADE;
alter table public.user_journey_skips add constraint user_journey_skips_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.user_journeys add constraint user_journeys_derived_playlist_id_fkey FOREIGN KEY (derived_playlist_id) REFERENCES public.playlists(id) ON DELETE SET NULL;
alter table public.user_journeys add constraint user_journeys_journey_id_fkey FOREIGN KEY (journey_id) REFERENCES public.journeys(id) ON DELETE CASCADE;
alter table public.user_journeys add constraint user_journeys_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.user_journeys add constraint user_journeys_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.journey_versions(id) ON DELETE CASCADE;
alter table public.user_preferences add constraint user_preferences_default_continuity_id_fkey FOREIGN KEY (default_continuity_id) REFERENCES public.continuities(id) ON DELETE SET NULL;
alter table public.user_preferences add constraint user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- indexes
CREATE INDEX books_search_doc_idx ON public.books USING gin (search_doc);
CREATE INDEX books_search_name_trgm ON public.books USING gin (search_name extensions.gin_trgm_ops);
CREATE INDEX characters_search_doc_idx ON public.characters USING gin (search_doc);
CREATE INDEX characters_search_name_trgm ON public.characters USING gin (search_name extensions.gin_trgm_ops);
CREATE INDEX citations_entity_idx ON public.citations USING btree (entity_type, entity_id);
CREATE UNIQUE INDEX covers_issue_url_key ON public.covers USING btree (issue_id, url);
CREATE INDEX creators_search_name_trgm ON public.creators USING gin (search_name extensions.gin_trgm_ops);
CREATE UNIQUE INDEX editions_isbn13_key ON public.editions USING btree (isbn13) WHERE (isbn13 IS NOT NULL);
CREATE INDEX external_ids_entity_idx ON public.external_ids USING btree (entity_type, entity_id);
CREATE INDEX external_links_entity_idx ON public.external_links USING btree (entity_type, entity_id);
CREATE INDEX favorites_user_idx ON public.favorites USING btree (user_id, created_at DESC);
CREATE INDEX folders_user_idx ON public.folders USING btree (user_id, parent_id, "position");
CREATE INDEX issues_search_doc_idx ON public.issues USING gin (search_doc);
CREATE INDEX issues_search_name_trgm ON public.issues USING gin (search_name extensions.gin_trgm_ops);
CREATE INDEX journey_entries_version_idx ON public.journey_entries USING btree (version_id, seq);
CREATE UNIQUE INDEX journey_prereq_unique ON public.journey_prerequisites USING btree (journey_id, kind, label);
CREATE UNIQUE INDEX journey_versions_current ON public.journey_versions USING btree (journey_id) WHERE is_current;
CREATE INDEX journeys_search_name_trgm ON public.journeys USING gin (search_name extensions.gin_trgm_ops);
CREATE UNIQUE INDEX journeys_slug_curated_key ON public.journeys USING btree (slug) WHERE (user_id IS NULL);
CREATE UNIQUE INDEX journeys_slug_user_key ON public.journeys USING btree (user_id, slug) WHERE (user_id IS NOT NULL);
CREATE INDEX journeys_user_idx ON public.journeys USING btree (user_id);
CREATE INDEX playlist_entries_book_idx ON public.playlist_entries USING btree (book_id) WHERE (book_id IS NOT NULL);
CREATE INDEX playlist_entries_group_idx ON public.playlist_entries USING btree (playlist_id, group_series_id, "position");
CREATE INDEX playlist_entries_issue_idx ON public.playlist_entries USING btree (issue_id) WHERE (issue_id IS NOT NULL);
CREATE INDEX playlist_entries_pl_idx ON public.playlist_entries USING btree (playlist_id, "position");
CREATE UNIQUE INDEX playlist_entries_unique_book ON public.playlist_entries USING btree (playlist_id, book_id) WHERE (book_id IS NOT NULL);
CREATE UNIQUE INDEX playlist_entries_unique_issue ON public.playlist_entries USING btree (playlist_id, issue_id) WHERE (issue_id IS NOT NULL);
CREATE INDEX playlists_folder_idx ON public.playlists USING btree (folder_id, "position");
CREATE INDEX playlists_search_name_trgm ON public.playlists USING gin (search_name extensions.gin_trgm_ops);
CREATE INDEX playlists_user_idx ON public.playlists USING btree (user_id, archived, accessed_at DESC);
CREATE UNIQUE INDEX ratings_book_key ON public.ratings USING btree (user_id, book_id) WHERE (book_id IS NOT NULL);
CREATE UNIQUE INDEX ratings_issue_key ON public.ratings USING btree (user_id, issue_id) WHERE (issue_id IS NOT NULL);
CREATE UNIQUE INDEX ratings_series_key ON public.ratings USING btree (user_id, series_id) WHERE (series_id IS NOT NULL);
CREATE INDEX reading_history_user_idx ON public.reading_history USING btree (user_id, occurred_at DESC);
CREATE UNIQUE INDEX reading_progress_book_key ON public.reading_progress USING btree (user_id, book_id) WHERE (book_id IS NOT NULL);
CREATE UNIQUE INDEX reading_progress_issue_key ON public.reading_progress USING btree (user_id, issue_id) WHERE (issue_id IS NOT NULL);
CREATE INDEX reading_progress_user_status_idx ON public.reading_progress USING btree (user_id, status);
CREATE INDEX recent_searches_user_idx ON public.recent_searches USING btree (user_id, searched_at DESC);
CREATE INDEX series_search_doc_idx ON public.series USING gin (search_doc);
CREATE INDEX series_search_name_trgm ON public.series USING gin (search_name extensions.gin_trgm_ops);
CREATE INDEX story_arcs_search_name_trgm ON public.story_arcs USING gin (search_name extensions.gin_trgm_ops);

-- functions
CREATE OR REPLACE FUNCTION public.add_journey_entries(p_version_id uuid, p_after_seq integer, p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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

  select coalesce(p_after_seq, coalesce(max(e.seq), 0)) into v_at
    from public.journey_entries e where e.version_id = p_version_id;
  if v_at < 0 then v_at := 0; end if;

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

  update public.journey_entries e
     set seq = (-e.seq) + n
   where e.version_id = p_version_id and e.seq < 0;

  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.book_search_refresh()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.character_alias_cascade()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  update public.characters set name = name where id = coalesce(new.character_id, old.character_id);
  return null;
end $function$
;

CREATE OR REPLACE FUNCTION public.character_search_refresh()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare al text;
begin
  select string_agg(a.alias, ' ') into al from public.character_aliases a where a.character_id = new.id;
  new.search_name := public.norm_text(new.name || ' ' || coalesce(al, ''));
  new.search_doc :=
    setweight(to_tsvector('simple', public.norm_text(new.name)), 'A') ||
    setweight(to_tsvector('simple', public.norm_text(coalesce(al, ''))), 'A') ||
    setweight(to_tsvector('english', coalesce(new.intro, '')), 'D');
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.compile_rule_group(def jsonb, depth integer DEFAULT 0)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  joiner text;
  node jsonb;
  parts text[] := '{}';
  body text;
begin
  if def is null or jsonb_typeof(def) <> 'object' then return 'true'; end if;
  if depth > 8 then return 'true'; end if;   -- guards against pathological trees
  joiner := case when lower(coalesce(def->>'match','all')) = 'any' then ' or ' else ' and ' end;

  if jsonb_typeof(def->'rules') = 'array' then
    for node in select jsonb_array_elements(def->'rules') loop
      if node ? 'match' and jsonb_typeof(node->'rules') = 'array' then
        parts := parts || public.compile_rule_group(node, depth + 1);
      elsif node ? 'field' then
        parts := parts || public.compile_rule_leaf(node);
      end if;
    end loop;
  end if;

  if array_length(parts,1) is null then return 'true'; end if;
  body := '(' || array_to_string(parts, joiner) || ')';
  if coalesce((def->>'not')::boolean, false) then body := '(not ' || body || ')'; end if;
  return body;
end $function$
;

CREATE OR REPLACE FUNCTION public.compile_rule_leaf(leaf jsonb)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  f text := leaf->>'field';
  op text := lower(coalesce(leaf->>'op',''));
  col text;
  kind text;         -- scalar | array | bool | num | text | progress
  v text;
  vals text[];
  lo text; hi text;
begin
  case f
    when 'universe'          then col := 'r.universe_slug';    kind := 'scalar';
    when 'continuity'        then col := 'r.continuity_slug';  kind := 'scalar';
    when 'publisher'         then col := 'r.publisher_slug';   kind := 'scalar';
    when 'series'            then col := 'r.series_slug';      kind := 'scalar';
    when 'media'             then col := 'r.media::text';      kind := 'scalar';
    when 'status'            then col := 'r.status::text';     kind := 'scalar';
    when 'commitment'        then col := 'r.commitment::text'; kind := 'scalar';
    when 'confidence'        then col := 'r.confidence::text'; kind := 'scalar';
    when 'genre'             then col := 'r.genre_slugs';      kind := 'array';
    when 'theme'             then col := 'r.theme_slugs';      kind := 'array';
    when 'character'         then col := 'r.character_slugs';  kind := 'array';
    when 'creator'           then col := 'r.creator_slugs';    kind := 'array';
    when 'story_arc'         then col := 'r.story_arc_slugs';  kind := 'array';
    when 'journey'           then col := 'r.journey_slugs';    kind := 'array';
    when 'beginner_friendly' then col := 'r.beginner_friendly';kind := 'bool';
    when 'standalone'        then col := 'r.standalone';       kind := 'bool';
    when 'is_essential'      then col := 'r.is_essential';     kind := 'bool';
    when 'cover_year'        then col := 'r.the_year';         kind := 'num';
    when 'issue_number'      then col := 'r.number_sort';      kind := 'num';
    when 'page_count'        then col := 'r.page_count';       kind := 'num';
    when 'title'             then col := 'r.title';            kind := 'text';
    when 'reading_status'    then col := null;                 kind := 'progress';
    else return 'true';   -- unknown field: ignored rather than fatal
  end case;

  if op in ('is_null','is_not_null') and kind <> 'progress' then
    return format('(%s is %s null)', col, case when op = 'is_null' then '' else 'not' end);
  end if;

  v := leaf->>'value';
  if leaf ? 'values' and jsonb_typeof(leaf->'values') = 'array' then
    select array_agg(x) into vals from jsonb_array_elements_text(leaf->'values') x;
  end if;

  if kind = 'progress' then
    -- Per-user, so it reads reading_progress for the calling user only.
    if vals is null and v is not null then vals := array[v]; end if;
    if vals is null or array_length(vals,1) is null then return 'true'; end if;
    if op in ('is_not','not_in') then
      return format($q$ not exists (select 1 from public.reading_progress rp
          where rp.user_id = auth.uid()
            and ((r.issue_id is not null and rp.issue_id = r.issue_id)
              or (r.book_id  is not null and rp.book_id  = r.book_id))
            and rp.status::text = any (%s)) $q$, quote_literal(vals::text) || '::text[]');
    end if;
    return format($q$ exists (select 1 from public.reading_progress rp
        where rp.user_id = auth.uid()
          and ((r.issue_id is not null and rp.issue_id = r.issue_id)
            or (r.book_id  is not null and rp.book_id  = r.book_id))
          and rp.status::text = any (%s)) $q$, quote_literal(vals::text) || '::text[]');
  end if;

  if kind = 'bool' then
    if op = 'is_false' or (op = 'is' and lower(coalesce(v,'')) in ('false','f','0'))
      then return format('(%s is false)', col);
    end if;
    return format('(%s is true)', col);
  end if;

  if kind = 'num' then
    lo := leaf->>'min'; hi := leaf->>'max';
    if op = 'between' then
      if lo is null and hi is null then return 'true'; end if;
      if lo is null then return format('(%s <= %s)', col, quote_literal(hi) || '::numeric'); end if;
      if hi is null then return format('(%s >= %s)', col, quote_literal(lo) || '::numeric'); end if;
      return format('(%s between %s and %s)', col,
                    quote_literal(lo) || '::numeric', quote_literal(hi) || '::numeric');
    elsif op = 'gte' then return format('(%s >= %s)', col, quote_literal(coalesce(v,lo)) || '::numeric');
    elsif op = 'lte' then return format('(%s <= %s)', col, quote_literal(coalesce(v,hi)) || '::numeric');
    elsif op = 'is_not' then return format('(%s <> %s)', col, quote_literal(v) || '::numeric');
    else
      if v is null then return 'true'; end if;
      return format('(%s = %s)', col, quote_literal(v) || '::numeric');
    end if;
  end if;

  if kind = 'text' then
    if v is null then return 'true'; end if;
    if op = 'is' then return format('(%s = %s)', col, quote_literal(v)); end if;
    if op = 'is_not' then return format('(%s <> %s)', col, quote_literal(v)); end if;
    return format('(%s ilike %s)', col, quote_literal('%' || v || '%'));
  end if;

  if kind = 'array' then
    if vals is null and v is not null then vals := array[v]; end if;
    if vals is null or array_length(vals,1) is null then return 'true'; end if;
    if op in ('is_not','not_in') then
      return format('(not (%s && %s))', col, quote_literal(vals::text) || '::text[]');
    end if;
    return format('(%s && %s)', col, quote_literal(vals::text) || '::text[]');
  end if;

  -- scalar
  if vals is null and v is not null then vals := array[v]; end if;
  if vals is null or array_length(vals,1) is null then return 'true'; end if;
  if op in ('is_not','not_in') then
    return format('(%s is null or not (%s = any (%s)))', col, col, quote_literal(vals::text) || '::text[]');
  end if;
  if op = 'contains' then
    return format('(%s ilike %s)', col, quote_literal('%' || vals[1] || '%'));
  end if;
  return format('(%s = any (%s))', col, quote_literal(vals::text) || '::text[]');
end $function$
;

CREATE OR REPLACE FUNCTION public.creator_search_refresh()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.search_name := public.norm_text(new.name || ' ' || coalesce(new.sort_name, ''));
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.duplicate_journey(p_journey_id uuid, p_title text DEFAULT NULL::text)
 RETURNS TABLE(journey_id uuid, journey_slug text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.explore_facets(f jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  out jsonb := '{}'::jsonb;
  dim text;
  col text;
  res jsonb;
begin
  foreach dim in array array['universes','continuities','publishers','media','statuses','genres','themes','characters','creators'] loop
    col := case dim
      when 'universes'    then 'v.universe_slug'
      when 'continuities' then 'v.continuity_slug'
      when 'publishers'   then 'v.publisher_slug'
      when 'media'        then 'v.media::text'
      when 'statuses'     then 'v.status::text'
      when 'genres'       then 'v.genre_slugs'
      when 'themes'       then 'v.theme_slugs'
      when 'characters'   then 'v.character_slugs'
      else 'v.creator_slugs'
    end;

    if dim in ('genres','themes','characters','creators') then
      execute format($f$
        select coalesce(jsonb_agg(t order by t.n desc, t.slug asc), '[]'::jsonb) from (
          select s as slug, count(*) as n
            from public.series_facets v, unnest(%s) s
           where %s group by s order by count(*) desc, s asc limit 60
        ) t $f$, col, public.explore_predicate(f, dim)) into res;
    else
      execute format($f$
        select coalesce(jsonb_agg(t order by t.n desc, t.slug asc), '[]'::jsonb) from (
          select %s as slug, count(*) as n
            from public.series_facets v
           where %s and %s is not null group by 1 order by count(*) desc, 1 asc limit 60
        ) t $f$, col, public.explore_predicate(f, dim), col) into res;
    end if;
    out := out || jsonb_build_object(dim, res);
  end loop;

  -- range bounds, so the sliders reflect the real catalog
  execute format($f$
    select jsonb_build_object(
      'yearMin', min(v.start_year), 'yearMax', max(v.start_year),
      'issueCountMin', min(v.issue_count), 'issueCountMax', max(v.issue_count),
      'total', count(*))
    from public.series_facets v where %s $f$, public.explore_predicate(f, null)) into res;
  return out || jsonb_build_object('ranges', res);
end $function$
;

CREATE OR REPLACE FUNCTION public.explore_predicate(f jsonb, skip text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  parts text[] := '{}';
  arr text[];
  n text;
begin
  if skip is distinct from 'universes' then
    select array_agg(x) into arr from jsonb_array_elements_text(f->'universes') x;
    if arr is not null then parts := parts || format('(v.universe_slug = any (%s))', quote_literal(arr::text)||'::text[]'); end if;
  end if;
  if skip is distinct from 'continuities' then
    select array_agg(x) into arr from jsonb_array_elements_text(f->'continuities') x;
    if arr is not null then parts := parts || format('(v.continuity_slug = any (%s))', quote_literal(arr::text)||'::text[]'); end if;
  end if;
  if skip is distinct from 'publishers' then
    select array_agg(x) into arr from jsonb_array_elements_text(f->'publishers') x;
    if arr is not null then parts := parts || format('(v.publisher_slug = any (%s))', quote_literal(arr::text)||'::text[]'); end if;
  end if;
  if skip is distinct from 'media' then
    select array_agg(x) into arr from jsonb_array_elements_text(f->'media') x;
    if arr is not null then parts := parts || format('(v.media::text = any (%s))', quote_literal(arr::text)||'::text[]'); end if;
  end if;
  if skip is distinct from 'statuses' then
    select array_agg(x) into arr from jsonb_array_elements_text(f->'statuses') x;
    if arr is not null then parts := parts || format('(v.status::text = any (%s))', quote_literal(arr::text)||'::text[]'); end if;
  end if;
  if skip is distinct from 'genres' then
    select array_agg(x) into arr from jsonb_array_elements_text(f->'genres') x;
    if arr is not null then parts := parts || format('(v.genre_slugs && %s)', quote_literal(arr::text)||'::text[]'); end if;
  end if;
  if skip is distinct from 'themes' then
    select array_agg(x) into arr from jsonb_array_elements_text(f->'themes') x;
    if arr is not null then parts := parts || format('(v.theme_slugs && %s)', quote_literal(arr::text)||'::text[]'); end if;
  end if;
  if skip is distinct from 'characters' then
    select array_agg(x) into arr from jsonb_array_elements_text(f->'characters') x;
    if arr is not null then parts := parts || format('(v.character_slugs && %s)', quote_literal(arr::text)||'::text[]'); end if;
  end if;
  if skip is distinct from 'creators' then
    select array_agg(x) into arr from jsonb_array_elements_text(f->'creators') x;
    if arr is not null then parts := parts || format('(v.creator_slugs && %s)', quote_literal(arr::text)||'::text[]'); end if;
  end if;

  select array_agg(x) into arr from jsonb_array_elements_text(f->'excludeUniverses') x;
  if arr is not null then parts := parts || format('(v.universe_slug is null or not (v.universe_slug = any (%s)))', quote_literal(arr::text)||'::text[]'); end if;
  select array_agg(x) into arr from jsonb_array_elements_text(f->'excludeCharacters') x;
  if arr is not null then parts := parts || format('(not (v.character_slugs && %s))', quote_literal(arr::text)||'::text[]'); end if;
  select array_agg(x) into arr from jsonb_array_elements_text(f->'excludeCreators') x;
  if arr is not null then parts := parts || format('(not (v.creator_slugs && %s))', quote_literal(arr::text)||'::text[]'); end if;
  select array_agg(x) into arr from jsonb_array_elements_text(f->'excludeGenres') x;
  if arr is not null then parts := parts || format('(not (v.genre_slugs && %s))', quote_literal(arr::text)||'::text[]'); end if;

  -- FIXED: explicit ::text casts
  if coalesce((f->>'beginnerOnly')::boolean, false)     then parts := parts || '(v.beginner_friendly is true)'::text; end if;
  if coalesce((f->>'standaloneOnly')::boolean, false)   then parts := parts || '(v.standalone is true)'::text; end if;
  if coalesce((f->>'essentialOnly')::boolean, false)    then parts := parts || '(v.is_essential is true)'::text; end if;
  if coalesce((f->>'hideUnknownDates')::boolean, false) then parts := parts || '(v.start_date is not null and v.date_precision <> ''unknown'')'::text; end if;

  n := f->>'yearMin';
  if n is not null and n <> '' then parts := parts || format('(v.start_year >= %s)', quote_literal(n)||'::int'); end if;
  n := f->>'yearMax';
  if n is not null and n <> '' then parts := parts || format('(v.start_year <= %s)', quote_literal(n)||'::int'); end if;
  n := f->>'issueCountMin';
  if n is not null and n <> '' then parts := parts || format('(v.issue_count >= %s)', quote_literal(n)||'::int'); end if;
  n := f->>'issueCountMax';
  if n is not null and n <> '' then parts := parts || format('(v.issue_count <= %s)', quote_literal(n)||'::int'); end if;

  n := public.norm_text(f->>'q');
  if n is not null and btrim(n) <> '' then
    parts := parts || format(
      '(v.search_doc @@ websearch_to_tsquery(''simple'', %s) or v.search_name like %s or extensions.similarity(v.search_name, %s) > 0.2)',
      quote_literal(n), quote_literal('%'||n||'%'), quote_literal(n));
  end if;

  if array_length(parts,1) is null then return 'true'; end if;
  return array_to_string(parts, ' and ');
end $function$
;

CREATE OR REPLACE FUNCTION public.explore_series(f jsonb, limit_n integer DEFAULT 48, offset_n integer DEFAULT 0)
 RETURNS TABLE(id uuid, slug text, name text, volume_year integer, volume_label text, media text, status text, issue_count integer, description text, beginner_friendly boolean, standalone boolean, is_essential boolean, confidence text, publisher_name text, universe_name text, universe_slug text, continuity_name text, start_date date, date_precision text, cover_url text, cover_isbn13 text, total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  pred text := public.explore_predicate(f, null);
  ord text;
  nq text := public.norm_text(f->>'q');
begin
  ord := case f->>'sort'
    when 'title_asc'   then 'v.name asc, v.volume_year asc nulls last'
    when 'year_desc'   then 'v.start_year desc nulls last, v.name asc'
    when 'year_asc'    then 'v.start_year asc nulls last, v.name asc'
    when 'issues_desc' then 'v.issue_count desc nulls last, v.name asc'
    when 'issues_asc'  then 'v.issue_count asc nulls last, v.name asc'
    else case when nq is null or btrim(nq) = ''
              then 'v.start_year desc nulls last, v.issue_count desc nulls last, v.name asc'
              else format('extensions.similarity(v.search_name, %s) desc, v.start_year desc nulls last, v.name asc', quote_literal(nq)) end
  end;

  return query execute format($f$
    select v.id, v.slug, v.name, v.volume_year, v.volume_label,
           v.media::text, v.status::text, v.issue_count, v.description,
           v.beginner_friendly, v.standalone, v.is_essential,
           v.confidence::text, v.publisher_name, v.universe_name, v.universe_slug,
           v.continuity_name, v.start_date, v.date_precision::text,
           v.cover_url, v.cover_isbn13, count(*) over ()
      from public.series_facets v
     where %s order by %s limit %s offset %s $f$,
    pred, ord, greatest(1, least(coalesce(limit_n,48), 200)), greatest(0, coalesce(offset_n,0)));
end $function$
;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  insert into profiles (id, display_name)
    values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)))
    on conflict (id) do nothing;
  insert into user_preferences (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.issue_search_refresh()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare sname text; syear text;
begin
  select s.name, coalesce(s.volume_year::text, '') into sname, syear
    from public.series s where s.id = new.series_id;
  new.search_name := public.norm_text(coalesce(sname, '') || ' ' || new.number || ' ' || coalesce(new.title, ''));
  new.search_doc :=
    setweight(to_tsvector('simple', public.norm_text(coalesce(sname, ''))), 'A') ||
    setweight(to_tsvector('simple', public.norm_text(new.number)), 'A') ||
    setweight(to_tsvector('simple', public.norm_text('#' || new.number)), 'A') ||
    setweight(to_tsvector('simple', public.norm_text(coalesce(new.title, ''))), 'B') ||
    setweight(to_tsvector('simple', public.norm_text(syear)), 'C') ||
    setweight(to_tsvector('english', coalesce(new.description, '')), 'D');
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.issues_set_number_sort()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.number_sort is null then
    new.number_sort := parse_issue_number(new.number);
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.journey_search_refresh()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin new.search_name := public.norm_text(new.title || ' ' || coalesce(new.description, '')); return new; end $function$
;

CREATE OR REPLACE FUNCTION public.log_progress_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status then
    insert into reading_history (user_id, issue_id, book_id, from_status, to_status)
      values (new.user_id, new.issue_id, new.book_id,
              case when tg_op = 'UPDATE' then old.status else null end, new.status);
  end if;
  new.updated_at := now();
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.norm_text(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(t, '')))
$function$
;

CREATE OR REPLACE FUNCTION public.parse_issue_number(n text)
 RETURNS numeric
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare m text;
begin
  m := substring(n from '(-?[0-9]+(\.[0-9]+)?)');
  if m is null then return null; end if;
  return m::numeric;
exception when others then return null;
end $function$
;

CREATE OR REPLACE FUNCTION public.playlist_resolved(p_playlist_id uuid)
 RETURNS TABLE(r_issue_id uuid, r_book_id uuid, r_series_id uuid, r_pos numeric, r_source text, r_title text, r_series_name text, r_number text, r_number_sort numeric, r_cover_date date, r_cover_url text, r_media text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_kind public.playlist_kind;
  v_def jsonb;
  v_sort text;
begin
  select kind into v_kind from public.playlists where id = p_playlist_id;
  if v_kind is null then return; end if;
  select definition, sort_by into v_def, v_sort
    from public.smart_playlist_rules where playlist_id = p_playlist_id;

  return query
  with manual as (
    select pe.issue_id, pe.book_id, pe.series_id, pe.position as pos, 'manual'::text as source
      from public.playlist_entries pe
     where pe.playlist_id = p_playlist_id
       and v_kind in ('manual','hybrid')
       and (pe.issue_id is not null or pe.book_id is not null)
  ),
  smart as (
    select s.r_issue_id as issue_id, s.r_book_id as book_id, s.r_series_id as series_id,
           1000000 + (row_number() over ())::numeric as pos, 'smart'::text as source
      from public.smart_playlist_preview(
             coalesce(v_def, '{"match":"all","rules":[]}'::jsonb),
             coalesce(v_sort, 'publication_asc'), 500, 0) s
     where v_kind in ('smart','hybrid') and v_def is not null
  ),
  unioned as (
    select * from manual
    union all
    select sm.* from smart sm
     where not exists (select 1 from manual m
       where m.issue_id is not distinct from sm.issue_id
         and m.book_id is not distinct from sm.book_id)
  ),
  filtered as (
    select u.* from unioned u
     where not exists (select 1 from public.smart_playlist_overrides o
       where o.playlist_id = p_playlist_id and o.mode = 'exclude'
         and ((o.issue_id is not null and o.issue_id = u.issue_id)
           or (o.book_id is not null and o.book_id = u.book_id)))
  )
  select f.issue_id, f.book_id, f.series_id, f.pos, f.source,
         ru.title, coalesce(ru.series_name,''), ru.number, ru.number_sort,
         ru.the_date, ru.cover_url, ru.media::text
    from filtered f
    left join public.readable_units ru
      on (ru.issue_id is not distinct from f.issue_id
      and ru.book_id is not distinct from f.book_id)
   order by f.pos asc;
end $function$
;

CREATE OR REPLACE FUNCTION public.playlist_search_refresh()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin new.search_name := public.norm_text(new.name || ' ' || coalesce(new.description, '')); return new; end $function$
;

CREATE OR REPLACE FUNCTION public.remove_journey_entries(p_version_id uuid, p_entry_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  n integer;
begin
  delete from public.journey_entries e
   where e.version_id = p_version_id and e.id = any(p_entry_ids);
  get diagnostics n = row_count;
  if n = 0 then
    return 0;
  end if;

  update public.journey_entries e
     set seq = -o.idx
    from (select id, row_number() over (order by seq)::integer as idx
            from public.journey_entries where version_id = p_version_id) o
   where e.id = o.id;

  update public.journey_entries e
     set seq = -e.seq
   where e.version_id = p_version_id and e.seq < 0;

  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.reorder_journey_entries(p_version_id uuid, p_entry_ids uuid[])
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.search_catalog(q text, limit_n integer DEFAULT 40)
 RETURNS TABLE(kind text, id uuid, slug text, title text, subtitle text, rank real)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  nq text := public.norm_text(q);
  ts tsquery;
  ts_pre tsquery;
  thresh real := 0.18;
begin
  if nq is null or btrim(nq) = '' then return; end if;
  begin ts := websearch_to_tsquery('simple', nq); exception when others then ts := null; end;
  begin
    ts_pre := to_tsquery('simple',
      array_to_string(array(select w || ':*' from unnest(regexp_split_to_array(btrim(nq), '\s+')) w where w <> ''), ' & '));
  exception when others then ts_pre := null; end;

  return query
  with hits as (
    select 'series'::text as kind, s.id, s.slug,
           s.name || case when s.volume_year is not null then ' (' || s.volume_year || ')' else '' end as title,
           coalesce(p.name, '') as subtitle,
           greatest(coalesce(ts_rank(s.search_doc, ts), 0) * 4.0,
                    coalesce(ts_rank(s.search_doc, ts_pre), 0) * 3.0,
                    extensions.similarity(s.search_name, nq) * 2.2)::real as rank
      from public.series s left join public.publishers p on p.id = s.publisher_id
     where (ts is not null and s.search_doc @@ ts)
        or (ts_pre is not null and s.search_doc @@ ts_pre)
        or extensions.similarity(s.search_name, nq) > thresh
    union all
    select 'issue', i.id, null, s.name || ' #' || i.number, coalesce(i.title, ''),
           greatest(coalesce(ts_rank(i.search_doc, ts), 0) * 4.0,
                    coalesce(ts_rank(i.search_doc, ts_pre), 0) * 3.0,
                    extensions.similarity(i.search_name, nq) * 2.0)::real
      from public.issues i join public.series s on s.id = i.series_id
     where (ts is not null and i.search_doc @@ ts)
        or (ts_pre is not null and i.search_doc @@ ts_pre)
        or extensions.similarity(i.search_name, nq) > thresh
    union all
    select 'book', b.id, b.slug, b.title, coalesce(b.subtitle, ''),
           greatest(coalesce(ts_rank(b.search_doc, ts), 0) * 4.0,
                    coalesce(ts_rank(b.search_doc, ts_pre), 0) * 3.0,
                    extensions.similarity(b.search_name, nq) * 2.2)::real
      from public.books b
     where (ts is not null and b.search_doc @@ ts)
        or (ts_pre is not null and b.search_doc @@ ts_pre)
        or extensions.similarity(b.search_name, nq) > thresh
    union all
    select 'character', c.id, c.slug, c.name,
           coalesce((select string_agg(a.alias, ', ') from public.character_aliases a where a.character_id = c.id), ''),
           greatest(coalesce(ts_rank(c.search_doc, ts), 0) * 4.2,
                    coalesce(ts_rank(c.search_doc, ts_pre), 0) * 3.2,
                    extensions.similarity(c.search_name, nq) * 2.4)::real
      from public.characters c
     where (ts is not null and c.search_doc @@ ts)
        or (ts_pre is not null and c.search_doc @@ ts_pre)
        or extensions.similarity(c.search_name, nq) > thresh
    union all
    select 'creator', cr.id, cr.slug, cr.name, '',
           (extensions.similarity(cr.search_name, nq) * 2.6)::real
      from public.creators cr
     where extensions.similarity(cr.search_name, nq) > thresh or cr.search_name like '%' || nq || '%'
    union all
    select 'story_arc', sa.id, sa.slug, sa.name,
           coalesce((select s2.name from public.series s2 where s2.id = sa.series_id), ''),
           (extensions.similarity(sa.search_name, nq) * 2.3)::real
      from public.story_arcs sa
     where extensions.similarity(sa.search_name, nq) > thresh or sa.search_name like '%' || nq || '%'
    union all
    select 'playlist', pl.id, null, pl.name, coalesce(pl.description, ''),
           (extensions.similarity(pl.search_name, nq) * 2.5)::real
      from public.playlists pl
     where not pl.archived
       and (extensions.similarity(pl.search_name, nq) > thresh or pl.search_name like '%' || nq || '%')
  )
  select h.kind, h.id, h.slug, h.title, h.subtitle, h.rank
    from hits h where h.rank > 0
   order by h.rank desc, h.title asc
   limit greatest(1, least(coalesce(limit_n, 40), 200));
end $function$
;

CREATE OR REPLACE FUNCTION public.series_rename_cascade()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.name is distinct from old.name or new.volume_year is distinct from old.volume_year then
    update public.issues set number = number where series_id = new.id;
  end if;
  return null;
end $function$
;

CREATE OR REPLACE FUNCTION public.series_search_refresh()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare pub text; uni text; creators text; chars text;
begin
  select p.name into pub from public.publishers p where p.id = new.publisher_id;
  select u.name into uni from public.universes u where u.id = new.universe_id;
  select string_agg(c.name, ' ') into creators
    from public.series_credits sc join public.creators c on c.id = sc.creator_id
    where sc.series_id = new.id;
  select string_agg(ch.name, ' ') into chars
    from public.series_characters scc join public.characters ch on ch.id = scc.character_id
    where scc.series_id = new.id;
  new.search_name := public.norm_text(new.name) || ' ' ||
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
end $function$
;

CREATE OR REPLACE FUNCTION public.smart_playlist_count(definition jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare n bigint;
begin
  execute format('select count(*) from public.readable_units r where %s',
                 public.compile_rule_group(definition)) into n;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.smart_playlist_preview(definition jsonb, sort_by text DEFAULT 'publication_asc'::text, limit_n integer DEFAULT 100, offset_n integer DEFAULT 0)
 RETURNS TABLE(r_issue_id uuid, r_book_id uuid, r_series_id uuid, r_title text, r_series_name text, r_number text, r_number_sort numeric, r_cover_date date, r_cover_url text, r_media text, r_total_count bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  pred text := public.compile_rule_group(definition);
  ord text;
  sql text;
begin
  ord := case sort_by
    when 'publication_desc' then 'r.the_date desc nulls last, r.series_name asc, r.number_sort asc nulls last'
    when 'series_then_number' then 'r.series_name asc nulls last, r.number_sort asc nulls last, r.title asc'
    when 'title_asc' then 'r.title asc'
    when 'number_asc' then 'r.number_sort asc nulls last, r.series_name asc'
    else 'r.the_date asc nulls last, r.series_name asc, r.number_sort asc nulls last'
  end;
  sql := format($f$
    select r.issue_id, r.book_id, r.series_id, r.title, coalesce(r.series_name,''),
           r.number, r.number_sort, r.the_date, r.cover_url, r.media::text,
           count(*) over () from public.readable_units r
     where %s order by %s limit %s offset %s $f$,
    pred, ord, greatest(1, least(coalesce(limit_n,100), 500)), greatest(0, coalesce(offset_n,0)));
  return query execute sql;
end $function$
;

CREATE OR REPLACE FUNCTION public.story_arc_search_refresh()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin new.search_name := public.norm_text(new.name); return new; end $function$
;

CREATE OR REPLACE FUNCTION public.touch_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin new.updated_at := now(); return new; end $function$
;

-- views
create or replace view public.readable_units with (security_invoker = true) as
 SELECT i.id AS issue_id,
    NULL::uuid AS book_id,
    i.series_id,
    s.slug AS series_slug,
    s.name AS series_name,
    s.volume_year,
    i.number,
    i.number_sort,
    COALESCE(NULLIF(i.title, ''::text), (s.name || ' #'::text) || i.number) AS title,
    i.title AS issue_title,
    i.cover_date AS the_date,
    i.date_precision,
    EXTRACT(year FROM i.cover_date)::integer AS the_year,
    i.page_count,
    i.confidence,
    s.media,
    s.status,
    s.commitment,
    s.beginner_friendly,
    s.standalone,
    s.is_essential,
    u.slug AS universe_slug,
    co.slug AS continuity_slug,
    p.slug AS publisher_slug,
    ( SELECT c.url
           FROM public.covers c
          WHERE c.issue_id = i.id
          ORDER BY c.is_primary DESC, c.fetched_at DESC
         LIMIT 1) AS cover_url,
    ( SELECT c.attribution
           FROM public.covers c
          WHERE c.issue_id = i.id
          ORDER BY c.is_primary DESC, c.fetched_at DESC
         LIMIT 1) AS cover_attribution,
    COALESCE(( SELECT array_agg(g.slug) AS array_agg
           FROM public.series_genres sg
             JOIN public.genres g ON g.id = sg.genre_id
          WHERE sg.series_id = s.id), '{}'::text[]) AS genre_slugs,
    COALESCE(( SELECT array_agg(t.slug) AS array_agg
           FROM public.series_themes st
             JOIN public.themes t ON t.id = st.theme_id
          WHERE st.series_id = s.id), '{}'::text[]) AS theme_slugs,
    COALESCE(( SELECT array_agg(DISTINCT ch.slug) AS array_agg
           FROM public.characters ch
          WHERE (ch.id IN ( SELECT series_characters.character_id
                   FROM public.series_characters
                  WHERE series_characters.series_id = s.id)) OR (ch.id IN ( SELECT issue_characters.character_id
                   FROM public.issue_characters
                  WHERE issue_characters.issue_id = i.id))), '{}'::text[]) AS character_slugs,
    COALESCE(( SELECT array_agg(DISTINCT cr.slug) AS array_agg
           FROM public.creators cr
          WHERE (cr.id IN ( SELECT series_credits.creator_id
                   FROM public.series_credits
                  WHERE series_credits.series_id = s.id)) OR (cr.id IN ( SELECT issue_credits.creator_id
                   FROM public.issue_credits
                  WHERE issue_credits.issue_id = i.id))), '{}'::text[]) AS creator_slugs,
    COALESCE(( SELECT array_agg(sa.slug) AS array_agg
           FROM public.story_arc_issues sai
             JOIN public.story_arcs sa ON sa.id = sai.story_arc_id
          WHERE sai.issue_id = i.id), '{}'::text[]) AS story_arc_slugs,
    COALESCE(( SELECT array_agg(DISTINCT j.slug) AS array_agg
           FROM public.journey_entries je
             JOIN public.journey_versions jv ON jv.id = je.version_id AND jv.is_current
             JOIN public.journeys j ON j.id = jv.journey_id
          WHERE je.issue_id = i.id OR je.kind = 'series'::public.entry_kind AND je.series_id = s.id), '{}'::text[]) AS journey_slugs
   FROM public.issues i
     JOIN public.series s ON s.id = i.series_id
     LEFT JOIN public.universes u ON u.id = s.universe_id
     LEFT JOIN public.continuities co ON co.id = s.continuity_id
     LEFT JOIN public.publishers p ON p.id = s.publisher_id
UNION ALL
 SELECT NULL::uuid AS issue_id,
    b.id AS book_id,
    b.series_id,
    NULL::text AS series_slug,
    NULL::text AS series_name,
    NULL::integer AS volume_year,
    NULL::text AS number,
    NULL::numeric AS number_sort,
    b.title,
    NULL::text AS issue_title,
    b.first_published AS the_date,
    b.date_precision,
    EXTRACT(year FROM b.first_published)::integer AS the_year,
    ( SELECT max(e.page_count) AS max
           FROM public.editions e
          WHERE e.book_id = b.id) AS page_count,
    b.confidence,
    'book'::public.media_kind AS media,
    'unknown'::public.series_status AS status,
    NULL::public.commitment AS commitment,
    b.beginner_friendly,
    b.standalone,
    NULL::boolean AS is_essential,
    u.slug AS universe_slug,
    co.slug AS continuity_slug,
    p.slug AS publisher_slug,
    ( SELECT e.cover_url
           FROM public.editions e
          WHERE e.book_id = b.id AND e.cover_url IS NOT NULL
          ORDER BY e.publication_date
         LIMIT 1) AS cover_url,
    NULL::text AS cover_attribution,
    COALESCE(( SELECT array_agg(g.slug) AS array_agg
           FROM public.book_genres bg
             JOIN public.genres g ON g.id = bg.genre_id
          WHERE bg.book_id = b.id), '{}'::text[]) AS genre_slugs,
    COALESCE(( SELECT array_agg(t.slug) AS array_agg
           FROM public.book_themes bt
             JOIN public.themes t ON t.id = bt.theme_id
          WHERE bt.book_id = b.id), '{}'::text[]) AS theme_slugs,
    COALESCE(( SELECT array_agg(ch.slug) AS array_agg
           FROM public.book_characters bc
             JOIN public.characters ch ON ch.id = bc.character_id
          WHERE bc.book_id = b.id), '{}'::text[]) AS character_slugs,
    COALESCE(( SELECT array_agg(cr.slug) AS array_agg
           FROM public.book_credits bcr
             JOIN public.creators cr ON cr.id = bcr.creator_id
          WHERE bcr.book_id = b.id), '{}'::text[]) AS creator_slugs,
    '{}'::text[] AS story_arc_slugs,
    COALESCE(( SELECT array_agg(DISTINCT j.slug) AS array_agg
           FROM public.journey_entries je
             JOIN public.journey_versions jv ON jv.id = je.version_id AND jv.is_current
             JOIN public.journeys j ON j.id = jv.journey_id
          WHERE je.book_id = b.id), '{}'::text[]) AS journey_slugs
   FROM public.books b
     LEFT JOIN public.universes u ON u.id = b.universe_id
     LEFT JOIN public.continuities co ON co.id = b.continuity_id
     LEFT JOIN public.publishers p ON p.id = b.publisher_id;

create or replace view public.series_facets as
 SELECT s.id,
    s.slug,
    s.name,
    s.volume_year,
    s.volume_label,
    s.media,
    s.status,
    s.issue_count,
    s.description,
    s.beginner_friendly,
    s.standalone,
    s.is_essential,
    s.commitment,
    s.confidence,
    s.start_date,
    s.end_date,
    s.date_precision,
    s.requires_prior_reading,
    EXTRACT(year FROM s.start_date)::integer AS start_year,
    p.name AS publisher_name,
    p.slug AS publisher_slug,
    u.name AS universe_name,
    u.slug AS universe_slug,
    co.name AS continuity_name,
    co.slug AS continuity_slug,
    COALESCE(( SELECT array_agg(g.slug) AS array_agg
           FROM public.series_genres sg
             JOIN public.genres g ON g.id = sg.genre_id
          WHERE sg.series_id = s.id), '{}'::text[]) AS genre_slugs,
    COALESCE(( SELECT array_agg(t.slug) AS array_agg
           FROM public.series_themes st
             JOIN public.themes t ON t.id = st.theme_id
          WHERE st.series_id = s.id), '{}'::text[]) AS theme_slugs,
    COALESCE(( SELECT array_agg(ch.slug) AS array_agg
           FROM public.series_characters sc
             JOIN public.characters ch ON ch.id = sc.character_id
          WHERE sc.series_id = s.id), '{}'::text[]) AS character_slugs,
    COALESCE(( SELECT array_agg(cr.slug) AS array_agg
           FROM public.series_credits sc
             JOIN public.creators cr ON cr.id = sc.creator_id
          WHERE sc.series_id = s.id), '{}'::text[]) AS creator_slugs,
    COALESCE(( SELECT e.cover_url
           FROM public.editions e
          WHERE e.series_id = s.id AND e.cover_url IS NOT NULL
          ORDER BY e.publication_date
         LIMIT 1), ( SELECT c.url
           FROM public.covers c
          WHERE c.series_id = s.id
          ORDER BY c.is_primary DESC, c.fetched_at
         LIMIT 1), ( SELECT c.url
           FROM public.covers c
             JOIN public.issues i ON i.id = c.issue_id
          WHERE i.series_id = s.id
          ORDER BY i.number_sort, i.cover_date
         LIMIT 1)) AS cover_url,
    ( SELECT e.isbn13
           FROM public.editions e
          WHERE e.series_id = s.id AND e.isbn13 IS NOT NULL
          ORDER BY e.publication_date
         LIMIT 1) AS cover_isbn13,
    s.search_doc,
    s.search_name
   FROM public.series s
     LEFT JOIN public.publishers p ON p.id = s.publisher_id
     LEFT JOIN public.universes u ON u.id = s.universe_id
     LEFT JOIN public.continuities co ON co.id = s.continuity_id;

-- deferred functions
--
-- `match_series_candidates` is the only `language sql` function here, and a
-- SQL body is parsed and resolved at CREATE time, unlike a plpgsql one. It
-- reads `public.norm_text` and the `public.series_facets` view, both of which
-- the catalog export emitted after it -- functions came out alphabetically,
-- and views come after functions entirely -- so creating it in place failed
-- against an empty database with "function public.norm_text(text) does not
-- exist". It is defined here, after both, instead.

CREATE OR REPLACE FUNCTION public.match_series_candidates(q text, year_hint integer DEFAULT NULL::integer, limit_n integer DEFAULT 5)
 RETURNS TABLE(id uuid, slug text, name text, volume_year integer, publisher_name text, issue_count integer, status text, score real)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with norm as (select public.norm_text(q) as nq)
  select v.id, v.slug, v.name, v.volume_year, v.publisher_name,
         v.issue_count, v.status::text,
         (
           case
             when public.norm_text(v.name) = n.nq then 1.00
             when regexp_replace(public.norm_text(v.name), '[^a-z0-9]', '', 'g')
                = regexp_replace(n.nq, '[^a-z0-9]', '', 'g') then 0.95
             when public.norm_text(v.name) like n.nq || '%' then 0.85
             else extensions.similarity(v.search_name, n.nq)
           end
           + case
               when year_hint is null or v.volume_year is null then 0
               when v.volume_year = year_hint then 0.25
               when abs(v.volume_year - year_hint) <= 1 then 0.10
               else 0
             end
         )::real as score
    from public.series_facets v, norm n
   where n.nq is not null
     and btrim(n.nq) <> ''
     and (
       v.search_name OPERATOR(extensions.%) n.nq
       or public.norm_text(v.name) like n.nq || '%'
       or public.norm_text(v.name) = n.nq
     )
   order by score desc, v.issue_count desc nulls last, v.volume_year asc nulls last
   limit greatest(1, least(coalesce(limit_n, 5), 25));
$function$
;

-- triggers
CREATE TRIGGER trg_book_search BEFORE INSERT OR UPDATE OF title, subtitle, description ON public.books FOR EACH ROW EXECUTE FUNCTION public.book_search_refresh();
CREATE TRIGGER trg_character_alias_cascade AFTER INSERT OR DELETE OR UPDATE ON public.character_aliases FOR EACH ROW EXECUTE FUNCTION public.character_alias_cascade();
CREATE TRIGGER trg_character_search BEFORE INSERT OR UPDATE OF name, intro ON public.characters FOR EACH ROW EXECUTE FUNCTION public.character_search_refresh();
CREATE TRIGGER trg_creator_search BEFORE INSERT OR UPDATE OF name, sort_name ON public.creators FOR EACH ROW EXECUTE FUNCTION public.creator_search_refresh();
CREATE TRIGGER issues_number_sort BEFORE INSERT OR UPDATE OF number ON public.issues FOR EACH ROW EXECUTE FUNCTION public.issues_set_number_sort();
CREATE TRIGGER trg_issue_search BEFORE INSERT OR UPDATE OF number, title, description, series_id ON public.issues FOR EACH ROW EXECUTE FUNCTION public.issue_search_refresh();
CREATE TRIGGER trg_journey_search BEFORE INSERT OR UPDATE OF title, description ON public.journeys FOR EACH ROW EXECUTE FUNCTION public.journey_search_refresh();
CREATE TRIGGER trg_playlist_search BEFORE INSERT OR UPDATE OF name, description ON public.playlists FOR EACH ROW EXECUTE FUNCTION public.playlist_search_refresh();
CREATE TRIGGER reading_progress_log BEFORE INSERT OR UPDATE ON public.reading_progress FOR EACH ROW EXECUTE FUNCTION public.log_progress_change();
CREATE TRIGGER series_touch BEFORE UPDATE ON public.series FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
CREATE TRIGGER trg_series_rename_cascade AFTER UPDATE OF name, volume_year ON public.series FOR EACH ROW EXECUTE FUNCTION public.series_rename_cascade();
CREATE TRIGGER trg_series_search BEFORE INSERT OR UPDATE OF name, volume_year, volume_label, description, publisher_id, universe_id ON public.series FOR EACH ROW EXECUTE FUNCTION public.series_search_refresh();
CREATE TRIGGER trg_story_arc_search BEFORE INSERT OR UPDATE OF name ON public.story_arcs FOR EACH ROW EXECUTE FUNCTION public.story_arc_search_refresh();

-- row level security
alter table public.book_characters enable row level security;
alter table public.book_credits enable row level security;
alter table public.book_genres enable row level security;
alter table public.book_themes enable row level security;
alter table public.books enable row level security;
alter table public.character_aliases enable row level security;
alter table public.characters enable row level security;
alter table public.citations enable row level security;
alter table public.continuities enable row level security;
alter table public.covers enable row level security;
alter table public.creators enable row level security;
alter table public.edition_issues enable row level security;
alter table public.editions enable row level security;
alter table public.eras enable row level security;
alter table public.events enable row level security;
alter table public.external_ids enable row level security;
alter table public.external_links enable row level security;
alter table public.favorites enable row level security;
alter table public.folders enable row level security;
alter table public.followed_series enable row level security;
alter table public.genres enable row level security;
alter table public.imprints enable row level security;
alter table public.issue_characters enable row level security;
alter table public.issue_credits enable row level security;
alter table public.issues enable row level security;
alter table public.journey_entries enable row level security;
alter table public.journey_prerequisites enable row level security;
alter table public.journey_versions enable row level security;
alter table public.journeys enable row level security;
alter table public.locations enable row level security;
alter table public.metadata_conflicts enable row level security;
alter table public.metadata_sources enable row level security;
alter table public.notes enable row level security;
alter table public.owned_items enable row level security;
alter table public.playlist_entries enable row level security;
alter table public.playlists enable row level security;
alter table public.profiles enable row level security;
alter table public.publishers enable row level security;
alter table public.ratings enable row level security;
alter table public.reading_goals enable row level security;
alter table public.reading_history enable row level security;
alter table public.reading_progress enable row level security;
alter table public.realities enable row level security;
alter table public.recent_searches enable row level security;
alter table public.saved_filters enable row level security;
alter table public.series enable row level security;
alter table public.series_characters enable row level security;
alter table public.series_credits enable row level security;
alter table public.series_events enable row level security;
alter table public.series_genres enable row level security;
alter table public.series_relations enable row level security;
alter table public.series_teams enable row level security;
alter table public.series_themes enable row level security;
alter table public.smart_playlist_overrides enable row level security;
alter table public.smart_playlist_rules enable row level security;
alter table public.story_arc_issues enable row level security;
alter table public.story_arcs enable row level security;
alter table public.sync_errors enable row level security;
alter table public.sync_runs enable row level security;
alter table public.teams enable row level security;
alter table public.themes enable row level security;
alter table public.universes enable row level security;
alter table public.user_journey_skips enable row level security;
alter table public.user_journeys enable row level security;
alter table public.user_preferences enable row level security;

-- policies
create policy book_characters_read on public.book_characters as permissive for select to anon, authenticated
  using (true);

create policy book_credits_read on public.book_credits as permissive for select to anon, authenticated
  using (true);

create policy book_genres_read on public.book_genres as permissive for select to anon, authenticated
  using (true);

create policy book_themes_read on public.book_themes as permissive for select to anon, authenticated
  using (true);

create policy books_read on public.books as permissive for select to anon, authenticated
  using (true);

create policy character_aliases_read on public.character_aliases as permissive for select to anon, authenticated
  using (true);

create policy characters_read on public.characters as permissive for select to anon, authenticated
  using (true);

create policy citations_read on public.citations as permissive for select to anon, authenticated
  using (true);

create policy continuities_read on public.continuities as permissive for select to anon, authenticated
  using (true);

create policy covers_read on public.covers as permissive for select to anon, authenticated
  using (true);

create policy creators_read on public.creators as permissive for select to anon, authenticated
  using (true);

create policy edition_issues_read on public.edition_issues as permissive for select to anon, authenticated
  using (true);

create policy editions_read on public.editions as permissive for select to anon, authenticated
  using (true);

create policy eras_read on public.eras as permissive for select to anon, authenticated
  using (true);

create policy events_read on public.events as permissive for select to anon, authenticated
  using (true);

create policy external_ids_read on public.external_ids as permissive for select to anon, authenticated
  using (true);

create policy external_links_read on public.external_links as permissive for select to anon, authenticated
  using (true);

create policy favorites_own on public.favorites as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy folders_own on public.folders as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy followed_series_own on public.followed_series as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy genres_read on public.genres as permissive for select to anon, authenticated
  using (true);

create policy imprints_read on public.imprints as permissive for select to anon, authenticated
  using (true);

create policy issue_characters_read on public.issue_characters as permissive for select to anon, authenticated
  using (true);

create policy issue_credits_read on public.issue_credits as permissive for select to anon, authenticated
  using (true);

create policy issues_read on public.issues as permissive for select to anon, authenticated
  using (true);

create policy journey_entries_read on public.journey_entries as permissive for select to anon, authenticated
  using ((EXISTS ( SELECT 1
   FROM (public.journey_versions v
     JOIN public.journeys j ON ((j.id = v.journey_id)))
  WHERE ((v.id = journey_entries.version_id) AND ((j.user_id IS NULL) OR (j.user_id = auth.uid()))))));

create policy journey_entries_write_own on public.journey_entries as permissive for all to authenticated
  using ((EXISTS ( SELECT 1
   FROM (public.journey_versions v
     JOIN public.journeys j ON ((j.id = v.journey_id)))
  WHERE ((v.id = journey_entries.version_id) AND (j.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1
   FROM (public.journey_versions v
     JOIN public.journeys j ON ((j.id = v.journey_id)))
  WHERE ((v.id = journey_entries.version_id) AND (j.user_id = auth.uid())))));

create policy journey_prereqs_read on public.journey_prerequisites as permissive for select to anon, authenticated
  using ((EXISTS ( SELECT 1
   FROM public.journeys j
  WHERE ((j.id = journey_prerequisites.journey_id) AND ((j.user_id IS NULL) OR (j.user_id = auth.uid()))))));

create policy journey_prereqs_write_own on public.journey_prerequisites as permissive for all to authenticated
  using ((EXISTS ( SELECT 1
   FROM public.journeys j
  WHERE ((j.id = journey_prerequisites.journey_id) AND (j.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1
   FROM public.journeys j
  WHERE ((j.id = journey_prerequisites.journey_id) AND (j.user_id = auth.uid())))));

create policy journey_versions_read on public.journey_versions as permissive for select to anon, authenticated
  using ((EXISTS ( SELECT 1
   FROM public.journeys j
  WHERE ((j.id = journey_versions.journey_id) AND ((j.user_id IS NULL) OR (j.user_id = auth.uid()))))));

create policy journey_versions_write_own on public.journey_versions as permissive for all to authenticated
  using ((EXISTS ( SELECT 1
   FROM public.journeys j
  WHERE ((j.id = journey_versions.journey_id) AND (j.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1
   FROM public.journeys j
  WHERE ((j.id = journey_versions.journey_id) AND (j.user_id = auth.uid())))));

create policy journeys_read on public.journeys as permissive for select to anon, authenticated
  using (((user_id IS NULL) OR (user_id = auth.uid())));

create policy journeys_write_own on public.journeys as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy locations_read on public.locations as permissive for select to anon, authenticated
  using (true);

create policy metadata_sources_read on public.metadata_sources as permissive for select to anon, authenticated
  using (true);

create policy notes_own on public.notes as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy owned_items_own on public.owned_items as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy playlist_entries_own on public.playlist_entries as permissive for all to authenticated
  using ((EXISTS ( SELECT 1
   FROM public.playlists p
  WHERE ((p.id = playlist_entries.playlist_id) AND (p.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1
   FROM public.playlists p
  WHERE ((p.id = playlist_entries.playlist_id) AND (p.user_id = auth.uid())))));

create policy playlists_own on public.playlists as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy profiles_own on public.profiles as permissive for all to authenticated
  using ((id = auth.uid()))
  with check ((id = auth.uid()));

create policy publishers_read on public.publishers as permissive for select to anon, authenticated
  using (true);

create policy ratings_own on public.ratings as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy reading_goals_own on public.reading_goals as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy reading_history_own on public.reading_history as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy reading_progress_own on public.reading_progress as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy realities_read on public.realities as permissive for select to anon, authenticated
  using (true);

create policy recent_searches_own on public.recent_searches as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy saved_filters_own on public.saved_filters as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy series_read on public.series as permissive for select to anon, authenticated
  using (true);

create policy series_characters_read on public.series_characters as permissive for select to anon, authenticated
  using (true);

create policy series_credits_read on public.series_credits as permissive for select to anon, authenticated
  using (true);

create policy series_events_read on public.series_events as permissive for select to anon, authenticated
  using (true);

create policy series_genres_read on public.series_genres as permissive for select to anon, authenticated
  using (true);

create policy series_relations_read on public.series_relations as permissive for select to anon, authenticated
  using (true);

create policy series_teams_read on public.series_teams as permissive for select to anon, authenticated
  using (true);

create policy series_themes_read on public.series_themes as permissive for select to anon, authenticated
  using (true);

create policy smart_overrides_own on public.smart_playlist_overrides as permissive for all to authenticated
  using ((EXISTS ( SELECT 1
   FROM public.playlists p
  WHERE ((p.id = smart_playlist_overrides.playlist_id) AND (p.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1
   FROM public.playlists p
  WHERE ((p.id = smart_playlist_overrides.playlist_id) AND (p.user_id = auth.uid())))));

create policy smart_rules_own on public.smart_playlist_rules as permissive for all to authenticated
  using ((EXISTS ( SELECT 1
   FROM public.playlists p
  WHERE ((p.id = smart_playlist_rules.playlist_id) AND (p.user_id = auth.uid())))))
  with check ((EXISTS ( SELECT 1
   FROM public.playlists p
  WHERE ((p.id = smart_playlist_rules.playlist_id) AND (p.user_id = auth.uid())))));

create policy story_arc_issues_read on public.story_arc_issues as permissive for select to anon, authenticated
  using (true);

create policy story_arcs_read on public.story_arcs as permissive for select to anon, authenticated
  using (true);

create policy teams_read on public.teams as permissive for select to anon, authenticated
  using (true);

create policy themes_read on public.themes as permissive for select to anon, authenticated
  using (true);

create policy universes_read on public.universes as permissive for select to anon, authenticated
  using (true);

create policy user_journey_skips_own on public.user_journey_skips as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy user_journeys_own on public.user_journeys as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

create policy user_preferences_own on public.user_preferences as permissive for all to authenticated
  using ((user_id = auth.uid()))
  with check ((user_id = auth.uid()));

-- grants
grant delete, insert, references, select, trigger, truncate, update on public.book_characters to anon;
grant delete, insert, references, select, trigger, truncate, update on public.book_characters to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.book_characters to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.book_credits to anon;
grant delete, insert, references, select, trigger, truncate, update on public.book_credits to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.book_credits to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.book_genres to anon;
grant delete, insert, references, select, trigger, truncate, update on public.book_genres to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.book_genres to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.book_themes to anon;
grant delete, insert, references, select, trigger, truncate, update on public.book_themes to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.book_themes to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.books to anon;
grant delete, insert, references, select, trigger, truncate, update on public.books to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.books to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.character_aliases to anon;
grant delete, insert, references, select, trigger, truncate, update on public.character_aliases to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.character_aliases to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.characters to anon;
grant delete, insert, references, select, trigger, truncate, update on public.characters to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.characters to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.citations to anon;
grant delete, insert, references, select, trigger, truncate, update on public.citations to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.citations to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.continuities to anon;
grant delete, insert, references, select, trigger, truncate, update on public.continuities to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.continuities to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.covers to anon;
grant delete, insert, references, select, trigger, truncate, update on public.covers to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.covers to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.creators to anon;
grant delete, insert, references, select, trigger, truncate, update on public.creators to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.creators to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.edition_issues to anon;
grant delete, insert, references, select, trigger, truncate, update on public.edition_issues to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.edition_issues to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.editions to anon;
grant delete, insert, references, select, trigger, truncate, update on public.editions to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.editions to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.eras to anon;
grant delete, insert, references, select, trigger, truncate, update on public.eras to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.eras to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.events to anon;
grant delete, insert, references, select, trigger, truncate, update on public.events to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.events to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.external_ids to anon;
grant delete, insert, references, select, trigger, truncate, update on public.external_ids to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.external_ids to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.external_links to anon;
grant delete, insert, references, select, trigger, truncate, update on public.external_links to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.external_links to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.favorites to anon;
grant delete, insert, references, select, trigger, truncate, update on public.favorites to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.favorites to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.folders to anon;
grant delete, insert, references, select, trigger, truncate, update on public.folders to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.folders to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.followed_series to anon;
grant delete, insert, references, select, trigger, truncate, update on public.followed_series to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.followed_series to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.genres to anon;
grant delete, insert, references, select, trigger, truncate, update on public.genres to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.genres to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.imprints to anon;
grant delete, insert, references, select, trigger, truncate, update on public.imprints to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.imprints to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.issue_characters to anon;
grant delete, insert, references, select, trigger, truncate, update on public.issue_characters to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.issue_characters to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.issue_credits to anon;
grant delete, insert, references, select, trigger, truncate, update on public.issue_credits to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.issue_credits to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.issues to anon;
grant delete, insert, references, select, trigger, truncate, update on public.issues to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.issues to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.journey_entries to anon;
grant delete, insert, references, select, trigger, truncate, update on public.journey_entries to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.journey_entries to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.journey_prerequisites to anon;
grant delete, insert, references, select, trigger, truncate, update on public.journey_prerequisites to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.journey_prerequisites to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.journey_versions to anon;
grant delete, insert, references, select, trigger, truncate, update on public.journey_versions to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.journey_versions to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.journeys to anon;
grant delete, insert, references, select, trigger, truncate, update on public.journeys to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.journeys to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.locations to anon;
grant delete, insert, references, select, trigger, truncate, update on public.locations to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.locations to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.metadata_conflicts to anon;
grant delete, insert, references, select, trigger, truncate, update on public.metadata_conflicts to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.metadata_conflicts to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.metadata_sources to anon;
grant delete, insert, references, select, trigger, truncate, update on public.metadata_sources to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.metadata_sources to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.notes to anon;
grant delete, insert, references, select, trigger, truncate, update on public.notes to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.notes to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.owned_items to anon;
grant delete, insert, references, select, trigger, truncate, update on public.owned_items to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.owned_items to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.playlist_entries to anon;
grant delete, insert, references, select, trigger, truncate, update on public.playlist_entries to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.playlist_entries to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.playlists to anon;
grant delete, insert, references, select, trigger, truncate, update on public.playlists to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.playlists to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.profiles to anon;
grant delete, insert, references, select, trigger, truncate, update on public.profiles to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.profiles to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.publishers to anon;
grant delete, insert, references, select, trigger, truncate, update on public.publishers to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.publishers to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.ratings to anon;
grant delete, insert, references, select, trigger, truncate, update on public.ratings to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.ratings to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.readable_units to anon;
grant delete, insert, references, select, trigger, truncate, update on public.readable_units to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.readable_units to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.reading_goals to anon;
grant delete, insert, references, select, trigger, truncate, update on public.reading_goals to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.reading_goals to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.reading_history to anon;
grant delete, insert, references, select, trigger, truncate, update on public.reading_history to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.reading_history to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.reading_progress to anon;
grant delete, insert, references, select, trigger, truncate, update on public.reading_progress to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.reading_progress to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.realities to anon;
grant delete, insert, references, select, trigger, truncate, update on public.realities to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.realities to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.recent_searches to anon;
grant delete, insert, references, select, trigger, truncate, update on public.recent_searches to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.recent_searches to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.saved_filters to anon;
grant delete, insert, references, select, trigger, truncate, update on public.saved_filters to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.saved_filters to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.series to anon;
grant delete, insert, references, select, trigger, truncate, update on public.series to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.series to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.series_characters to anon;
grant delete, insert, references, select, trigger, truncate, update on public.series_characters to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.series_characters to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.series_credits to anon;
grant delete, insert, references, select, trigger, truncate, update on public.series_credits to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.series_credits to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.series_events to anon;
grant delete, insert, references, select, trigger, truncate, update on public.series_events to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.series_events to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.series_facets to anon;
grant delete, insert, references, select, trigger, truncate, update on public.series_facets to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.series_facets to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.series_genres to anon;
grant delete, insert, references, select, trigger, truncate, update on public.series_genres to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.series_genres to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.series_relations to anon;
grant delete, insert, references, select, trigger, truncate, update on public.series_relations to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.series_relations to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.series_teams to anon;
grant delete, insert, references, select, trigger, truncate, update on public.series_teams to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.series_teams to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.series_themes to anon;
grant delete, insert, references, select, trigger, truncate, update on public.series_themes to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.series_themes to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.smart_playlist_overrides to anon;
grant delete, insert, references, select, trigger, truncate, update on public.smart_playlist_overrides to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.smart_playlist_overrides to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.smart_playlist_rules to anon;
grant delete, insert, references, select, trigger, truncate, update on public.smart_playlist_rules to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.smart_playlist_rules to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.story_arc_issues to anon;
grant delete, insert, references, select, trigger, truncate, update on public.story_arc_issues to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.story_arc_issues to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.story_arcs to anon;
grant delete, insert, references, select, trigger, truncate, update on public.story_arcs to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.story_arcs to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.sync_errors to anon;
grant delete, insert, references, select, trigger, truncate, update on public.sync_errors to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.sync_errors to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.sync_runs to anon;
grant delete, insert, references, select, trigger, truncate, update on public.sync_runs to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.sync_runs to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.teams to anon;
grant delete, insert, references, select, trigger, truncate, update on public.teams to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.teams to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.themes to anon;
grant delete, insert, references, select, trigger, truncate, update on public.themes to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.themes to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.universes to anon;
grant delete, insert, references, select, trigger, truncate, update on public.universes to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.universes to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.user_journey_skips to anon;
grant delete, insert, references, select, trigger, truncate, update on public.user_journey_skips to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.user_journey_skips to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.user_journeys to anon;
grant delete, insert, references, select, trigger, truncate, update on public.user_journeys to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.user_journeys to service_role;
grant delete, insert, references, select, trigger, truncate, update on public.user_preferences to anon;
grant delete, insert, references, select, trigger, truncate, update on public.user_preferences to authenticated;
grant delete, insert, references, select, trigger, truncate, update on public.user_preferences to service_role;
