/**
 * Hand-written types for the subset of the schema the client touches.
 * Deliberately narrower than the generated Supabase types: every field here is
 * one the UI actually reads, which keeps "unknown" states honest and explicit.
 */

export type Confidence = 'verified' | 'partial' | 'unknown'
export type DatePrecision = 'day' | 'month' | 'year' | 'unknown'
export type MediaKind = 'comic' | 'graphic_novel' | 'book' | 'audiobook'
export type SeriesStatus = 'ongoing' | 'completed' | 'limited' | 'cancelled' | 'unknown'
export type ReadingStatus =
  | 'unread' | 'want_to_read' | 'reading' | 'completed' | 'on_hold' | 'abandoned'
export type PlaylistKind = 'manual' | 'smart' | 'hybrid'
export type EntryKind = 'series' | 'issue' | 'story_arc' | 'book' | 'edition'
export type IncludeMode = 'whole_series' | 'selected_issues' | 'auto_future'
export type JourneyLevel = 'essential' | 'recommended' | 'complete'
export type Commitment = 'short' | 'medium' | 'long'
export type EditionFormat =
  | 'single_issue' | 'tpb' | 'hardcover' | 'omnibus' | 'epic_collection'
  | 'digital_comic' | 'paperback' | 'ebook' | 'audiobook'

export interface Universe { id: string; slug: string; name: string; blurb: string | null }
export interface Continuity { id: string; slug: string; name: string; note: string | null; universe_id: string }
export interface Publisher { id: string; slug: string; name: string }
export interface Genre { id: string; slug: string; name: string; is_fiction: boolean | null }
export interface Theme { id: string; slug: string; name: string }

export interface Creator { id: string; slug: string; name: string; sort_name: string | null; confidence: Confidence }
export interface Character {
  id: string; slug: string; name: string; universe_id: string | null
  intro: string | null; first_appearance_note: string | null; confidence: Confidence
}

export interface Series {
  id: string
  slug: string
  name: string
  volume_year: number | null
  volume_label: string | null
  media: MediaKind
  publisher_id: string | null
  universe_id: string | null
  continuity_id: string | null
  status: SeriesStatus
  issue_count: number | null
  start_date: string | null
  end_date: string | null
  date_precision: DatePrecision
  description: string | null
  beginner_friendly: boolean | null
  standalone: boolean | null
  requires_prior_reading: string | null
  is_essential: boolean | null
  commitment: Commitment | null
  confidence: Confidence
}

export interface Issue {
  id: string
  series_id: string
  number: string
  number_sort: number | null
  title: string | null
  cover_date: string | null
  release_date: string | null
  date_precision: DatePrecision
  page_count: number | null
  description: string | null
  confidence: Confidence
}

export interface Book {
  id: string
  slug: string
  title: string
  subtitle: string | null
  publisher_id: string | null
  universe_id: string | null
  first_published: string | null
  date_precision: DatePrecision
  description: string | null
  is_fiction: boolean | null
  beginner_friendly: boolean | null
  standalone: boolean | null
  confidence: Confidence
}

export interface Edition {
  id: string
  slug: string
  title: string
  format: EditionFormat
  book_id: string | null
  series_id: string | null
  isbn13: string | null
  isbn10: string | null
  publication_date: string | null
  date_precision: DatePrecision
  page_count: number | null
  cover_url: string | null
  confidence: Confidence
}

export interface StoryArc {
  id: string; slug: string; name: string
  series_id: string | null; description: string | null; confidence: Confidence
}

export interface Journey {
  id: string
  slug: string
  title: string
  universe_id: string | null
  continuity_id: string | null
  cover_url: string | null
  description: string | null
  audience: string | null
  objective: string | null
  speculative_note: string | null
}

export interface JourneyVersion {
  id: string; journey_id: string; version: number
  changelog: string | null; is_current: boolean; published_at: string
}

export interface JourneyEntry {
  id: string
  version_id: string
  seq: number
  level: JourneyLevel
  optional: boolean
  kind: EntryKind
  series_id: string | null
  issue_id: string | null
  story_arc_id: string | null
  book_id: string | null
  edition_id: string | null
  note: string | null
}

export interface JourneyPrerequisite {
  id: string; journey_id: string; kind: string; label: string; series_id: string | null
}

export interface UserJourney {
  user_id: string; journey_id: string; version_id: string
  level: JourneyLevel; follow_updates: boolean
  derived_playlist_id: string | null; saved_at: string
}

export interface Folder {
  id: string; user_id: string; parent_id: string | null
  name: string; position: number; created_at: string
}

export interface Playlist {
  id: string
  user_id: string
  folder_id: string | null
  kind: PlaylistKind
  name: string
  description: string | null
  cover_url: string | null
  pinned: boolean
  archived: boolean
  sort_mode: string
  position: number
  created_at: string
  updated_at: string
  accessed_at: string
}

export interface PlaylistEntry {
  id: string
  playlist_id: string
  position: number
  kind: EntryKind
  series_id: string | null
  issue_id: string | null
  story_arc_id: string | null
  book_id: string | null
  edition_id: string | null
  group_series_id: string | null
  include: IncludeMode
  auto_add_future: boolean
  essential: boolean | null
  note: string | null
}

export interface ReadingProgress {
  id: string
  user_id: string
  issue_id: string | null
  book_id: string | null
  edition_id: string | null
  status: ReadingStatus
  pages_read: number | null
  percent: number | null
  reread_count: number
  started_at: string | null
  completed_at: string | null
  updated_at: string
}

export interface SmartPlaylistRules {
  playlist_id: string
  definition: RuleGroup
  sort_by: string
  result_limit: number | null
  updated_at: string
}

export interface SavedFilter {
  id: string; user_id: string; name: string
  definition: FilterState; created_at: string
}

export interface Citation {
  id: string; entity_type: string; entity_id: string
  source_name: string; url: string | null; retrieved_at: string | null; note: string | null
}

/* ------------------------------------------------------------------ */
/* Smart-playlist rule tree. Compiled to SQL server-side by an RPC.   */
/* Purely deterministic — no model calls anywhere in this path.       */
/* ------------------------------------------------------------------ */

export type RuleField =
  | 'universe' | 'continuity' | 'publisher' | 'media' | 'status' | 'genre'
  | 'theme' | 'character' | 'creator' | 'series' | 'story_arc' | 'journey'
  | 'beginner_friendly' | 'standalone' | 'is_essential' | 'commitment'
  | 'cover_year' | 'issue_number' | 'page_count' | 'reading_status'
  | 'confidence' | 'title'

export type RuleOp =
  | 'is' | 'is_not' | 'in' | 'not_in' | 'contains'
  | 'between' | 'gte' | 'lte' | 'is_true' | 'is_false' | 'is_null' | 'is_not_null'

export interface RuleLeaf {
  field: RuleField
  op: RuleOp
  value?: string | number | boolean | null
  values?: (string | number)[]
  min?: number | null
  max?: number | null
}

export interface RuleGroup {
  match: 'all' | 'any'
  rules: (RuleLeaf | RuleGroup)[]
  not?: boolean
}

export const isGroup = (r: RuleLeaf | RuleGroup): r is RuleGroup =>
  typeof (r as RuleGroup).match === 'string' && Array.isArray((r as RuleGroup).rules)

/* ------------------------------------------------------------------ */
/* Faceted Explore filter state (serialisable; saved to saved_filters) */
/* ------------------------------------------------------------------ */

export interface FilterState {
  q: string
  media: MediaKind[]
  universes: string[]
  continuities: string[]
  publishers: string[]
  genres: string[]
  themes: string[]
  characters: string[]
  creators: string[]
  statuses: SeriesStatus[]
  /** exclusions — slug lists that remove results */
  excludeUniverses: string[]
  excludeCharacters: string[]
  excludeCreators: string[]
  excludeGenres: string[]
  beginnerOnly: boolean
  standaloneOnly: boolean
  essentialOnly: boolean
  hideUnknownDates: boolean
  yearMin: number | null
  yearMax: number | null
  issueCountMin: number | null
  issueCountMax: number | null
  sort: 'relevance' | 'title_asc' | 'year_desc' | 'year_asc' | 'issues_desc' | 'issues_asc'
      | 'starters' | 'established'
}

export const emptyFilters = (): FilterState => ({
  q: '',
  media: [], universes: [], continuities: [], publishers: [], genres: [], themes: [],
  characters: [], creators: [], statuses: [],
  excludeUniverses: [], excludeCharacters: [], excludeCreators: [], excludeGenres: [],
  beginnerOnly: false, standaloneOnly: false, essentialOnly: false, hideUnknownDates: false,
  yearMin: null, yearMax: null, issueCountMin: null, issueCountMax: null,
  sort: 'relevance',
})

/* RPC row shapes */

export interface SearchHit {
  kind: 'series' | 'issue' | 'book' | 'character' | 'creator' | 'story_arc' | 'playlist'
  id: string
  slug: string | null
  title: string
  subtitle: string | null
  rank: number
}

export interface SeriesFacetRow {
  id: string
  slug: string
  name: string
  volume_year: number | null
  volume_label: string | null
  media: MediaKind
  status: SeriesStatus
  issue_count: number | null
  description: string | null
  beginner_friendly: boolean | null
  standalone: boolean | null
  is_essential: boolean | null
  confidence: Confidence
  publisher_name: string | null
  universe_name: string | null
  universe_slug: string | null
  continuity_name: string | null
  start_date: string | null
  date_precision: DatePrecision
  cover_url: string | null
  total_count: number
}

export interface SmartResultRow {
  issue_id: string | null
  book_id: string | null
  series_id: string | null
  title: string
  subtitle: string | null
  number: string | null
  number_sort: number | null
  cover_date: string | null
  sort_key: string | null
  total_count: number
}
