# ROADMAP.md — Storyline

Living status document. Update it in the same commit as the work it describes.

**Live:** https://storyline-reading.netlify.app
**Supabase:** project ref `bbhtkpyrbytjgiwnnulv` (us-east-1, free tier)
**Repo:** `bradylarson6/storyline` — `main` is deployable

Last updated: 2026-11-25

---

## Completed

### Database
- Full normalized schema, ~55 tables (spec §18): publishers, imprints,
  universes, continuities, eras, realities, creators, characters + aliases,
  teams, locations, events, genres, themes, series, issues, story arcs, books,
  editions, edition_issues, covers, credits, appearances, series_relations,
  external_ids, external_links, citations, metadata_sources, sync bookkeeping.
- User domain: profiles, preferences, folders, playlists, playlist_entries,
  smart playlist rules + overrides, saved filters, followed series, journeys +
  versions + entries, user_journeys, reading_progress, reading_history,
  ratings, notes, favorites, owned_items, reading_goals, recent_searches.
- **RLS on every table.** Catalog public-read, user data owner-only.
- Security hardening: `handle_new_user` no longer callable as a REST RPC,
  `search_path` pinned on all functions, extensions moved out of `public`.
- `tsvector` + `pg_trgm` search indexes. Character aliases folded into the
  character document; parent series name folded into the issue document so
  "new avengers 31" matches a single row.
- `search_catalog` — websearch + prefix + trigram, unioned and ranked,
  SECURITY INVOKER so playlist hits stay RLS-scoped.
- `explore_series` / `explore_facets` / `explore_predicate` with live counts.
- `compile_rule_leaf` / `compile_rule_group` — JSONB rule tree → SQL. Nested
  AND/OR, negation, inclusion, exclusion, numeric ranges, per-user reading
  status. Whitelisted fields/operators, `quote_literal` on values, depth cap 8.
- `smart_playlist_preview` / `_count`, `playlist_resolved`.
- Views: `readable_units`, `series_facets`.

### Catalog
- **18,149 series** ingested from Metron across **245 publishers**, with
  publisher, volume year, issue count and run status.
- `scripts/harvest_metron.py` — resumable, self-pacing harvester.
- `scripts/load_catalog.py` — bulk loader using the service_role key.

### Application
- App shell: four destinations, bottom bar with `env(safe-area-inset-bottom)`,
  sidebar from `md` with pinned playlists.
- ⌘K global search, results grouped by kind.
- Auth: email+password and magic link, guarded user routes.
- Series / issue / character detail pages with tabs.
- Journeys with three levels and version pinning.
- Issue progress: complete-all, mark-all-through-X.
- Playlist detail collapsing by series while `position` stays canonical.
- **iPad layout verified at 834×1112**: sidebar replaces the tab bar, filters
  become a permanent left rail, grid reflows to 5 columns.
- PWA manifest, iOS standalone meta, SPA fallback, security headers.
- **Deployed and verified in a browser.**

---

## Known issues

| # | Issue | Severity | Owner |
|---|---|---|---|
| 1 | **No issues loaded.** `issues` table is empty, so every series page shows an empty issue list and progress tracking has nothing to track. The per-issue Metron harvest (~1,201 series, carries real cover URLs from `static.metron.cloud`) was never run to completion. | **Blocking** | Claude Code |
| 2 | **No cover art.** `covers` is empty; every cover is the generated typographic fallback. Resolved by #1. | **Blocking** | Claude Code |
| 3 | **Zero journeys.** All ten curated journeys unwritten. Journeys tab renders an honest empty state. | High | Claude Code |
| 4 | **Provenance gap — `explore_*`, `compile_rule_*`, `smart_playlist_*`, `playlist_resolved`, and the `readable_units` / `series_facets` views exist only in the live database.** They are not in `supabase/migrations/`. The database cannot currently be rebuilt from the repo. | **High** | Claude Code |
| 5 | `scripts/load_catalog.py` reads back series ids without pagination, so PostgREST's 1000-row cap meant only ~1,000 of 18,149 series got `external_ids` and `citations` rows. | Medium | Claude Code |
| 6 | `series.status` is partly **inferred**, not sourced (no end year → ongoing; end year → completed; "Limited Series" → limited). It is an inference from real data and should be labelled as such, not presented as fact. | Medium | Claude Code |
| 7 | No editorial metadata at all: `beginner_friendly`, `standalone`, `is_essential` are null across all 18,149 series. Metron does not supply them. The "Beginner friendly" and "Self-contained" filter chips therefore return zero results. | Medium | Product decision |
| 8 | Netlify's "Powered by Netlify" badge overlaps the bottom nav on mobile, partly covering Journeys and Library. | Low | Codex |
| 9 | Most screens still have no visual verification — only Home, Explore and Journeys have been looked at in a browser. | Medium | Codex |
| 10 | No characters, creators, genres or themes loaded, so those facets are empty and character/creator pages have no data. | Medium | Claude Code |

### Fixed
- ~~`explore_predicate` raised `22P02: malformed array literal` for every
  boolean filter flag~~ — `text[] || unknown` resolved as array‖array; fixed
  with explicit `::text` casts. *(This broke Home entirely.)*
- ~~Explore's default sort surfaced 1,698-issue anthologies~~ — `relevance`
  with an empty query fell through to `issue_count desc`; now recency-first.
- ~~"Good places to start" rendered the *longest* runs~~ — the beginner-friendly
  query always returns empty (see issue #7) and fell back to `issues_desc`.
- ~~"1 issues"~~ — two call sites formatted counts inline instead of `plural()`.

---

## In progress

Nothing currently in flight.

---

## Planned

### Next milestone — make the catalog real
1. Run the per-issue Metron harvest to completion and load issues + covers (#1, #2).
2. Backfill characters, creators, genres, themes (#10).
3. Export the live-only database objects into migrations (#4).
4. Fix the loader pagination bug and backfill provenance (#5).

### Phase 1 completion
- Write the ten curated journeys: Road to Doomsday, Essential Doctor Doom, Road
  to Secret Wars (2015), Essential Darth Vader, Darth Vader chronological,
  Star Wars: The Old Republic, Star Wars: The Clone Wars, Essential Darth Maul,
  Beginner's Guide to Marvel Comics, Beginner's Guide to Star Wars Comics.
  Each verified against sources, versioned, spoiler-free. **"Road to Doomsday"
  must not imply a confirmed film adaptation.**
- Saved filter presets and convert-filters-to-smart-playlist.
- Hybrid playlists: follow a series, auto-add future issues.
- Reading goals and statistics (optional, quiet — not a productivity tracker).
- Verified external reading links with `exact` / `provider` / `search` precision.
- Work through the 14 test scenarios in the spec and record which pass.

### Phase 2
- Automated catalog refresh on a schedule, respecting Metron's 5000/day.
- Universe hubs, character pages, fictional timelines.
- Books and audiobooks via Open Library; mixed-media journeys.
- Deterministic recommendations from favourites, history and ratings.

### Phase 3 — under consideration
- **Scripture tracking.** Fits the existing model almost directly: a book like
  1 Nephi is a `series`, chapters are `issues`. Costs one `media_kind` enum
  value plus seed data. Gospel Library deep links use the existing
  `external_links` precision model.
- **Built-in PDF/EPUB reader** for files the user owns. Reverses the
  "companion, not a reader" principle in spec §1 — deliberately — because it is
  the only way to make progress tracking automatic rather than manual.
  Needs a private Supabase Storage bucket and a `user_uploads` table; progress
  flows through existing `reading_progress` columns. **Cost: Supabase free tier
  is 1 GB (~20–100 books); beyond that is $25/month.** First recurring cost in
  the project. DRM-free files only.
- **Movies — separate application**, sharing the Supabase project for account
  and auth but not the UI. Watching is not reading.

### Explicitly not planned yet
AI-generated journeys, AI conversational recommendations, social feeds, public
reviews, community playlist sharing, paid subscriptions, native mobile apps.

---

## Costs

| Service | Plan | Cost |
|---|---|---|
| Supabase | Free | $0 |
| Netlify | Free | $0 |
| Metron | Free account | $0 |
| Open Library | No key | $0 |
| **Total** | | **$0/month** |

A built-in reader (Phase 3) would be the first thing to change this.

---

## Environment variables

**Committed, public by design** — `.env.production`:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

**Never committed** — Supabase Edge Function secrets or a local `.env.local`:
- `SUPABASE_SERVICE_ROLE_KEY` — bypasses RLS entirely
- `METRON_USERNAME` / `METRON_PASSWORD` — HTTP Basic
- `OPENLIBRARY_USER_AGENT` — contact string, 1 req/s anon vs 3 req/s identified
