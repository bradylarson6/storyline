# ROADMAP.md — Storyline

Living status document. Update it in the same commit as the work it describes.

**Live:** https://storyline-reading.netlify.app
**Supabase:** project ref `bbhtkpyrbytjgiwnnulv` (us-east-1, free tier)
**Repo:** `bradylarson6/storyline` — `main` is deployable

Last updated: 2026-12-20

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
- **49 books and 70 editions from Open Library**, across Star Wars canon and
  Legends novels, a Marvel history, a graphic novel, fantasy, science fiction,
  business, finance, personal development, psychology, history and biography.
  21 of the editions are audiobooks. Every one of the 70 ISBN-13s was verified
  over HTTP before it was stored: it resolves at
  `openlibrary.org/isbn/<isbn>.json` to an edition of the same work, and
  `covers.openlibrary.org` returns a real image for it. Nine curated targets
  failed a check and were dropped rather than guessed at.
- `scripts/build_books_seed.py` — builds and verifies the seed from Open
  Library; `scripts/emit_books_migration.py` turns it into a migration;
  `scripts/load_books.py` loads it. The editorial input (which titles, which
  genres, a spoiler-free premise) is `data/catalog/research/books_targets.json`
  and carries no facts; every fact comes from the provider at build time.

### Application
- App shell: four destinations, bottom bar with `env(safe-area-inset-bottom)`,
  sidebar from `md` with pinned playlists.
- ⌘K global search, results grouped by kind.
- Auth: email+password and magic link, guarded user routes.
- Series / issue / character detail pages with tabs.
- Journeys with three levels and version pinning.
- Issue progress: complete-all, mark-all-through-X.
- Home's Continue Reading opens an in-progress comic issue or the first unread
  issue in a recent run, shows its real issue count, and omits caught-up runs.
  Other active runs appear as compact links beneath the lead.
- Read history is available from Home and Library and lists currently completed
  items newest first. Marking an item unread removes it from this view.
- Adding a series to a manual playlist appends missing issues in catalog order
  and uses the series ID for display grouping only.
- Playlist detail collapsing by series while `position` stays canonical.
- Journey reading orders collapse by **consecutive** series run, so a crossover
  stays visibly interleaved; owners can reorder groups by drag (pointer events,
  so touch works) or with the arrow keys.
- Paste a reading order to create a journey or playlist: deterministic parsing
  and trigram matching, with per-row candidate review. No AI.
- Journey detail preserves the full cover. Journey cards on Home and Journeys
  use a tighter, subject-biased crop. Issue pages link to the reading-order builder.
- Journeys has search and a personal view that groups created and saved orders.
  The featured Home journey has separate artwork and text panels.
- Journeys has universe and continuity filters, remembered List / Grid layouts,
  and an Add to Library action with a dedicated Library tab. Reading-level
  buttons are shown only for distinct entry sets.
- Playlist detail leads with available comic covers, progress, and a shortcut
  to the first unread issue. Journey and playlist rows share a denser reading
  layout. Library stays highlighted and announced while viewing a playlist.
- Star Wars: The Old Republic has a verified seed order for the original
  50-issue run and the five-issue War continuation. All 55 issues resolved in
  the live catalog when the personal journey was created. The shared seed
  still needs to be loaded separately.
- Doctor Doom and the Masters of Evil has source-backed display notes while the
  catalog fields are pending ingestion. Its continuity is still unverified.
- Library folders can contain subfolders and ordered playlists at any depth.
  Importing from a folder saves into that folder. Playlist display groups only
  consecutive runs of the same series so crossover order stays visible.
- Library folders can link to existing journeys without copying their versions
  or progress. The owner-protected association requires the folder journeys
  migration on Supabase. Local development also has a sign-in-free sample
  Library with browser-local folders and journey links.
- Books are a first-class reading unit, not a second tab: they appear in
  global search under Books, on Home as "Books and graphic novels", and have a
  detail page at `/book/:slug` with every edition, its publisher, date, page
  count and ISBN. A book can be added to a playlist and marked read, and
  because `reading_progress` is keyed on the book rather than an edition, one
  reading position covers the hardcover and the audiobook alike.
- A multi-volume book series is a `series` row with `media = 'book'`: its page
  lists volumes instead of issues and never calls Metron, which has nothing for
  prose and a 20 request/minute budget worth protecting.
- **Playlists hold journeys.** `playlist_journeys` is a join table, not a copy:
  the same journey can sit in several playlists and still have one
  `reading_progress` row per issue, so finishing an issue in one place shows
  everywhere. A playlist detail page lists its journeys with per-journey and
  roll-up progress, collapsible issue lists, pointer-event drag reordering that
  works on touch, and keyboard reordering. `playlist_progress` counts a shared
  issue once.
- **A whole playlist imports in one paste.** A first-level heading names the
  playlist, second-level headings name the journeys, and the lines under each
  become its issues. Markdown markers are optional — when a copy strips them,
  blank-line-separated sections are read the same way, and a heading is only
  treated as one when the lines around it are comics, so a flat crossover order
  or a plain list of series still imports as it did before. Parsing is
  deterministic and unit-tested (18 cases); matching reuses the existing
  trigram matcher with one shared candidate cache across journeys, and every
  journey is reviewed and editable before anything is written.
  `create_playlist_with_journeys` writes the playlist and all its journeys in
  one transaction.
- **Folders nest, and things can be filed into them.** Folder -> folder ->
  playlist -> journey -> issues, as deep as you like: a "Star Wars" folder
  holding a "Darth Vader" folder holding playlists, more folders, or journeys
  pinned straight in. The shape was already in the schema; what was missing
  was the filing, so `move_folder` and `move_playlist_to_folder` were added
  with the checks RLS cannot express -- a recursive guard that refuses to drop
  a folder inside its own branch (which would take the branch off the tree
  where nothing could reach it again), and an ownership check on the
  destination, which the plain foreign key does not do. `folder_counts()`
  returns what is in every folder in one round trip, direct and whole-branch.
  Deleting a folder deletes the folders inside it and nothing else: playlists
  return to the top level, journeys and every reading position are untouched.
- **An existing journey can be moved or split.** A journey detail page can join
  or leave any playlist without touching progress, and `split_journey` breaks a
  long journey into named parts — defaulted to its consecutive series runs,
  validated whole before anything moves, and optionally dropped straight into a
  new or existing playlist.
- **iPad layout verified at 834×1112**: sidebar replaces the tab bar, filters
  become a permanent left rail, grid reflows to 5 columns.
- A journey page no longer opens by declaring itself empty. The entry count
  and the reading order waited on `entries`, which resolved to `[]` before the
  version to read was known, so a 53-entry journey rendered "0 entries" and
  "No entries at this level" first. That window is now part of the loading
  state.
- **Phone pass at 375×812**, measured in a browser rather than eyeballed: no
  horizontal overflow on any page checked; controls are 16px on a coarse
  pointer so iOS Safari stops zooming the page on focus; small buttons, chips,
  checkbox rows, facet inputs and inline links all reach a 38–44px touch
  target below `sm:` and are unchanged from `sm:` up.
- PWA manifest, iOS standalone meta, SPA fallback, security headers.
- **Deployed and verified in a browser.**

---

## Known issues

| # | Issue | Severity | Owner |
|---|---|---|---|
| 1 | **A rebuild from the repo is rehearsed and passes.** All 11 migrations apply to an empty Postgres 17 in one pass, each in its own transaction, no errors; they also survive all 11 in a single transaction. Three defects were found and fixed in the files: `create extension supabase_vault` (platform-only, nothing reads it); `match_series_candidates`, the one `language sql` function, emitted alphabetically ahead of both `norm_text` and the `series_facets` view it reads, and resolved at CREATE time unlike a plpgsql body; and 36 missing table grants on `folder_journeys` and `journey_display` — Supabase's default privileges grant ALL on new tables in `public` to anon/authenticated/service_role automatically, so connector-made objects pick them up silently and a migration file does not. Verified against live by catalog checksum: columns, constraints, enums, indexes, views, policies, RLS, triggers and all 1,449 grants now match **exactly**. The one remaining difference is cosmetic: 14 of 30 function bodies differ from live in whitespace and line-wrapping (`search_catalog` diffed in full, semantically identical) because live's copies were applied through the connector from differently-formatted text. **What a rebuild does not reproduce:** column comments and non-default collations, neither captured by the export; and the `auth` schema, `auth.users`, `auth.uid()`, the `extensions` schema and the anon/authenticated/service_role roles, all of which Supabase provides before any migration runs — a non-Supabase target must create them first. | Low | Claude Code |
| 2 | **Catalog depth is uneven, by design.** 15,516 of 18,149 series (85.5%) have cover art, but issue lists still arrive on demand — a series nobody has opened shows art and no issues until it is visited. The 2,633 without art either have no issue numbered "1" (a #0, an "Alpha", a one-shot) or their Metron name+year did not map to a catalog slug. | Medium | Claude Code |
| 3 | `series.status` is partly **inferred**, not sourced (no end year → ongoing; end year → completed; "Limited Series" → limited). It is an inference from real data and should be labelled as such, not presented as fact. | Medium | Claude Code |
| 4 | No editorial metadata at all: `beginner_friendly`, `standalone`, `is_essential` are null across all 18,149 series. Metron does not supply them. Explore omits these shortcuts while the editorial fields are unpopulated. Existing presets can still display and clear these rules. | Medium | Product decision |
| 5 | Genres and themes are still empty for comics: `series_genres` and `series_themes` hold no rows, and `themes` holds none at all, so both facets render their honest empty note. The books seed loaded 35 authors and 14 genres, but they attach to books only, and Explore is comics-only. **Creators and characters are no longer in this bucket** — see the Fixed entry on the roll-up — but their coverage is bounded by catalog depth: 50 (series, creator) pairs across 4 series today, and `issue_characters` is still empty, so the Characters facet stays empty until appearances are harvested. | Medium | Claude Code |
| 10 | **Books carry no first-publication year, deliberately.** Open Library's work-level `first_publish_year` was wrong for at least 6 of 49 titles when checked against what the books are (The Return of the King 1950, Mistborn 2001, Zero to One 2001, Atomic Habits 2016, Team of Rivals 2003, Shoe Dog 2014); one stray edition record drags the whole work. Corroborating it against the work's own editions does not help, because the stray edition corroborates itself. So `books.first_published` is null and renders as unknown, while each edition keeps the date on its own record. Fixing this needs a second source, not more inference. | Medium | Claude Code |
| 11 | Book publishers come from Open Library verbatim, so near-duplicates exist: "Del Rey", "Del Ray" (their typo) and "Del Rey, an imprint of Random House" are three rows. They are invisible in Explore, whose publisher facet is derived from `series_facets` and so only sees comic publishers, but they do show on a book page. Normalising them means a mapping table, not a guess. | Low | Claude Code |
| 13 | **Explore filter coverage is limited by its data source.** Creator links from search and issue details can yield an empty result because `series_facets` reads series credits only. Publisher choices are capped at 60 by `explore_facets`; Explore discloses the cap. Books in Explore still use series facets, while smart playlists include book-level credits and genres through `readable_units`. Sparse universe, continuity, character, genre, and theme coverage needs verified catalog links. | High | Claude Code |
| 14 | **Array rule null checks need array-aware semantics.** The compiler applies SQL null checks even though readable-unit array fields default to empty arrays. The current UI does not emit these operators for array fields. | Low | Claude Code |
| 6 | Visual verification is still partial. Looked at in a browser at 375×812: Home, Explore (including the filter sheet), Journeys, a journey detail, a series detail, sign-in, and the playlist import review end to end through the dev-only `/import-preview` route. **Not looked at: every signed-in screen** — Library, playlist detail, the new playlist journey list, the split sheet and read history — because this session had no account to sign in with, and signing in would have sent credentials to the hosted Supabase project. Their data layer was rehearsed against a real Postgres instead. | Medium | Codex |
| 15 | **RLS and the API surface were tidied on 2026-12-20.** `series_facets` was the last SECURITY DEFINER view and now runs as the caller like `journey_display` and `readable_units`; five rollup trigger functions are no longer executable from `/rest/v1/rpc/`; 27 policies that called `auth.uid()` once per row now call it once per statement; the four journey tables no longer evaluate two permissive policies on every signed-in read; and two indexes that duplicated their own primary key byte for byte were dropped. Access is unchanged, demonstrated rather than asserted: the same fixture and probe run against two databases built from 20 and 21 migrations produce byte-identical output across anon, owner and non-owner reads and writes. Supabase's security linter now reports no ERROR and no SECURITY DEFINER warnings. | Fixed | Claude Code |
| 16 | Three internal tables (`sync_runs`, `sync_errors`, `metadata_conflicts`) have RLS on and no policy, which the linter reports at INFO. That is deny-all, which is the right state for sync bookkeeping nobody should read through the API — recorded so it is not "fixed" by accident. | Low | Claude Code |
| 17 | Leaked-password protection is off in Supabase Auth. It is a dashboard toggle (Authentication → Policies), not something a migration can set. | Low | Brady |
| 7 | Netlify's "Powered by Netlify" badge overlaps the bottom nav on mobile, partly covering Journeys and Library. | Low | Codex |
| 8 | The `service_role` key was copied into a cloud session's proxy and should be rotated. | Medium | Brady |
| 9 | A session token for the one account was pasted into a chat transcript during verification on 2026-11-25. The access token expires an hour after issue, but the refresh token should be revoked (Supabase → Authentication → Users → sign out) or the password changed. | Medium | Brady |
| 10 | **`/issue/?arc_id=` silently does not filter.** Metron's issue list ignores query parameters it does not implement and answers 200 with the entire 188,909-issue catalog, so the filter looks like it worked. The real route is `/arc/{id}/issue_list/`. `fetch-arc-issues` uses it; anything else reaching for an arc filter should too. | Low | Claude Code |
| 11 | **The `creator` and `playlist` search branches rank on trigram similarity alone** (x2.6 / x2.5), while series and issues rank on full-text (x4.0). Story arcs had the same flaw and `20261126200000_story_arc_search_rank.sql` fixed arcs only. **Creators are now loaded (20,184) and measured: "jason aaron" returns the creator first at 2.60, because its only competition scores ~1.3. The flaw is real but does not bite today**, so it is recorded rather than fixed. Playlists remain untested at volume. | Low | Claude Code |
| 12 | **Arc issue membership is bounded by catalog depth.** `fetch-arc-issues` links only issues already ingested, matched by Metron issue id, because inserting an arc's missing issues would leave a series holding one issue of forty and `fetch-series-issues` treats "has any issues" as "fully cached". Vader Down links 6 of 6; a crossover touching unharvested series will link fewer, and the response reports the gap. | Medium | Claude Code |

- ~~Only two of the ten curated journeys were written~~ — all ten exist now.
  The eight new ones are single runs read in issue order, so the sequence
  asserts nothing beyond the publisher's own numbering. Every series, issue
  range and creator credit was checked against Metron before being written
  down, not recalled: 238 entries, each resolving to a real catalog issue.

- ~~On-demand issue fetching failed for most of the catalog~~ — only 1,000 of
  18,149 series had their Metron id stored, the residue of a paging bug fixed
  in code but never backfilled. Without an id the fetcher fell back to
  searching Metron by name, which fails for any title that does not round trip
  ("Dr. Strange and Dr. Doom: Triumph and Torment GN" returned *No matching
  series at Metron*). All 18,149 are mapped now, from the harvest already on
  disk, with no API calls. Verified: the graphic novel that failed now fetches,
  and a cold series opened from scratch loads its issues and covers on the spot.
| 13 | **`20261126220000_complete_table_grants.sql` is on main but was never applied to the live project.** No functional gap: grants are idempotent and live already carries them, because Supabase's default privileges grant ALL on anything created through the connector. The file exists so a from-scratch rebuild matches live exactly (1,449 grants across 69 objects). Applying it to live would be a no-op. | Low | Claude Code |
| 14 | **`character_series_links` is absent from the Supabase migration ledger.** It was applied with `execute_sql` rather than `apply_migration`, so `list_migrations` does not show it even though the file is on main and its objects are verified present: the `series_characters` and `series_credits` unique indexes, and the `unknown` value on `appearance_role`. Cosmetic bookkeeping only; a rebuild from the files produces the right schema either way. | Low | Claude Code |

### Fixed
- ~~Explore's creator and character filters could not match anything~~, which
  made global search a dead end: a creator hit ranks first ("jason aaron" at
  2.60), `SearchOverlay` sends it to `/explore?creator=<slug>`, and the page
  answered "Nothing matches" for **every** creator in the catalog. The cause
  was that `series_facets.creator_slugs` read only `series_credits`, which has
  always been empty — Metron publishes credits per *issue*, so the harvest
  fills `issue_credits`. `readable_units`, the smart-playlist side of the same
  question, already unioned both levels, so a smart playlist rule on a creator
  worked where Explore did not.
  Reading the issue level directly inside the view (20261129000000) is correct
  but does not scale: `issue_credits` fits in one page, so the planner scans
  all of it once per series — 1,089,120 probes and 573 ms with 60 credits
  loaded, growing as |series| × |issue_credits|. Neither LATERAL nor a
  reordered join changes that plan. So 20261129001000 pays the join once per
  credit instead: `series_credit_rollup` and `series_character_rollup` hold the
  distinct pairs, maintained by trigger (row-level inserts, transition-table
  statement triggers for deletes, including an issue being removed outright),
  and the view reads them with one index lookup per series. 573 ms → 108 ms,
  and the cost now scales with credits *per series*, not with the whole table.
  Verified live: the roll-up round trip (insert a credit → it appears in the
  view → delete it → it is pruned) passes, `/explore?creator=kieron-gillen`
  returns Doctor Aphra and Darth Vader, and the Creators facet lists 40 real
  creators with counts.
- ~~Creator and character chips rendered raw slugs~~ — `lookupNames` caps those
  two tables at 4,000 rows, against 20,208 creators and 46,036 characters, so
  anything outside the window showed as "jason-aaron". `lookupSlugNames`
  resolves exactly the slugs on screen.
- ~~A creator with no harvested credits looked like a broken filter~~ — Explore
  said "Nothing matches". It now names them and says the credit data has not
  arrived yet, rather than implying they did no work.
- ~~Auth emails redirected to `localhost:3000`~~, where nothing runs, so every
  confirmation and magic link landed on a dead page while having actually
  worked server-side. Site URL is now the Netlify origin and the allow list
  carries `http://localhost:5173/**` and `https://storyline-reading.netlify.app/**`.
  The app always asked for the right destination via `emailRedirectTo`;
  Supabase refused it because the allow list was empty and substituted the
  Site URL.
- ~~Almost no cover art: 151 of 18,149 series~~ — now **15,516 (85.5%)**.
  Rendering was never broken; there was simply nothing to render, because a
  series' cover was only derived from its cached issues and issues arrive on
  demand. Metron has no series-level image, but `/issue/?number=1` returns
  every series' first issue in one sweep: 174 requests rather than 18,149.
  Loaded as series-scoped `covers` rows, which `series_facets` already prefers.
  Verified on the live site: Explore renders 43 covers, 22 loaded above the
  fold, none broken.
- ~~Journeys had no cover art~~ — `journey_display` resolves one from the first
  entry's cover, the pattern `series_facets` already uses. `security_invoker`,
  because it reads the user-owned `journeys` table.
- ~~A 174-page harvest lost all its work to one dropped connection~~ — it died
  at page 86 and restarted from page 1 on a retry. Now resumes from the row
  count on disk, with transport retries backing off to 120s.
- ~~Sign-up claimed success for an already-registered email~~ and sent the user
  looking for mail Supabase never sends; it reports the collision and switches
  to sign in.
- ~~The database could not be rebuilt from the repo~~ — the repo held two
  migrations and not one `create table`; every table, enum, index, constraint,
  trigger, policy and function existed only in the live project, so nothing
  could be reviewed as a diff. Now exported as a baseline migration, generated
  from the system catalogs so function, view, trigger, constraint and index
  text is verbatim rather than retyped. Counts were cross-checked against the
  live catalogs and match exactly. See issue #2 for what remains.
- ~~A journey could only be created by pasting, never edited~~ — entries can now
  be added (from the journey page or a series page), removed, and moved one
  issue at a time or a whole series run at a time. `add_journey_entries` /
  `remove_journey_entries` renumber transactionally, because `(version_id, seq)`
  is unique and a half-renumbered reading order is a corrupted one.
  **Verified end to end as a signed-in user**: copy a curated journey (53
  entries and its prerequisite copied), insert mid-order, reverse the whole
  sequence, remove entries, and the same through the real UI — a Move later
  click and a Remove click both wrote through and left `seq` contiguous. A
  partial reorder is refused with a clear message, an anonymous insert is
  refused by RLS, and a refused write rolls back rather than leaving a
  half-renumbered order.
- ~~The curated journeys could not be adapted~~ — `duplicate_journey` copies one
  into a journey you own, which is what makes an editorial order a starting
  point rather than a dead end.
- ~~Reorder handle was inert on touch~~ — it used HTML5 drag-and-drop, which
  fires no events on touch at all, so it did nothing on iPad. Rebuilt on
  pointer events (mouse, trackpad, touch, stylus) plus arrow-key reordering.
  The move test compares against the *neighbour's* midpoint one step at a time;
  testing every row's midpoint makes rows of differing heights oscillate.
- ~~No issues loaded / no cover art~~ — there was no issue loader at all, and a
  2.4-hour pre-harvest was the wrong shape. Replaced by the
  `fetch-series-issues` Edge Function, which pulls a series' issues and covers
  from Metron the first time anyone opens it (~4s for a short run).
- ~~Metron returned 401 from the Edge Function~~ — a trailing whitespace
  character in the pasted `METRON_USERNAME` secret went straight into the Basic
  auth header. Credentials are now trimmed. *(Not a bad credential.)*
- ~~Zero journeys~~ — two curated journeys load, with the verified Vader Down
  interleaving. Vader Down had been marked `recommended`, so the default
  Essential view dropped it and showed exactly the out-of-order reading the
  journey exists to prevent; it is `essential` now.
- ~~Journey entries labelled "Darth Vader #1 #1"~~ — the provider display string
  already carried the number. Volume year added, so the 2015 and 2017 runs are
  distinguishable.
- ~~`load_catalog.py` read back series ids without pagination~~, so PostgREST's
  1000-row cap meant only ~1,000 of 18,149 series got `external_ids` and
  `citations` rows.
- ~~`explore_predicate` raised `22P02: malformed array literal` for every
  boolean filter flag~~ — `text[] || unknown` resolved as array‖array; fixed
  with explicit `::text` casts. *(This broke Home entirely.)*
- ~~Explore's default sort surfaced 1,698-issue anthologies~~ — `relevance`
  with an empty query fell through to `issue_count desc`; now recency-first.
- ~~"Good places to start" rendered the *longest* runs~~ — the beginner-friendly
  query always returns empty (see issue #4) and fell back to `issues_desc`.
- ~~"1 issues"~~ — two call sites formatted counts inline instead of `plural()`.
- ~~Series had no cover art of their own~~, only issues did.
- ~~Duplicate journey prerequisites~~ — the loader had no uniqueness guard;
  deduped, and `journey_prereq_unique` added.

---

## In progress

- **Issue-level creator credits (Task 5)** — the Edge Function
  `fetch-series-issues` now takes `{ issueId }` and writes `issue_credits` for
  one issue in a single Metron request, and the issue page reads those credits
  and asks for them on first open. Credits are lazy because Metron carries them
  only on its issue *detail* endpoint, so they cost one request per issue
  against a 20/min, 5000/day ceiling shared by every session — a whole-catalog
  credit backfill is not viable on this quota and is not planned.

  **Verified against the provider on 2026-11-26**, in a browser, in three
  Metron requests. Darth Vader (2015) #1 renders Kieron Gillen (writer),
  Salvador Larroca (artist), Edgar Delgado (colorist), Joe Caramagna
  (letterer), Jordan D. White (editor) and ten cover artists collapsed behind
  a "+7 more" toggle — 15 rows, every creator carrying its Metron id. Darth
  Vader #2 reused all six of its creator rows rather than duplicating them.
  Doctor Aphra #1 returns Kevin Walker on art, the case that would have gone
  wrong had the mapping guessed from credit order.

  **Roles are mapped, not copied.** Metron has 41 roles and `credit_role` has
  11, so storing them "exactly as given" is not possible as stated. Only
  faithful pairs are kept and the rest are dropped rather than approximated,
  confirmed with Brady on 2026-11-26. Darth Vader (2015) #1 is the case that
  decides it: flattening Axel Alonso's *Editor In Chief* onto `editor` would
  state that Marvel's editor-in-chief edited this issue when Jordan D. White
  did, so that credit is dropped and the list stays honestly incomplete.
  Also dropped: assist and separation crafts, non-pencilling layout crafts,
  production crafts the enum cannot name, and corporate credits.

  The cost of that choice, in numbers: `ROLE_MAP` keeps **15 of Metron's 41
  roles and drops 26**, 13 of the dropped being ranked or corporate editorial
  roles. On Darth Vader (2015) #1 that is 7 of 22 provider credits dropped —
  Executive Producer, Editor In Chief, two Executive Editors, Assistant
  Editor, Publisher and Chief Creative Officer. The 15 kept collapse onto 9 of
  the enum's 11 values; `author` and `narrator` are for books and audiobooks
  and have no Metron equivalent.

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
- Library smart and hybrid playlist creation opens the Explore rule picker
  before saving. Existing ruleless lists can be configured from their page.
- Explore filters open at every viewport size. Detail and import pages show a
  Back action with a fallback for direct links.
- Hybrid playlists: follow a series, auto-add future issues.
- Reading goals and statistics (optional, quiet — not a productivity tracker).
- Verified external reading links with `exact` / `provider` / `search` precision.
- Work through the 14 test scenarios in the spec and record which pass.

### Phase 2
- Automated catalog refresh on a schedule, respecting Metron's 5000/day.
- Universe hubs, character pages, fictional timelines.
- Public book discovery is paused while the book experience is unfinished. Home,
  Explore and global search are focused on comics. Existing book links and
  saved data remain available, and new Explore playlists use comic rules.
- Books and audiobooks via Open Library; mixed-media journeys.
- Deterministic recommendations from favourites, history and ratings.

### Phase 3 — under consideration
- **Long-term direction:** make Storyline the single place to read, organize,
  and track reading where content access allows. Start with owned content and
  open formats. Support licensed catalogs in-app through provider agreements
  or supported integrations, with verified external links for other titles.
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
