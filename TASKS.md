# TASKS.md — parallel work queue

Five independent tasks, one per session. Read this whole file before starting:
the rules of engagement matter more than the task description, because several
agents are working on this repository at the same time.

---

## Rules of engagement

1. **Read `AGENTS.md` first.** It is the binding working agreement — product
   vision, the accuracy rule, architectural invariants, file ownership.
2. **`git fetch && git log origin/main` before you write anything.** Other
   agents are pushing. What you remember about this repo may be stale.
3. **Work on a branch named `task/<n>-<slug>`**, e.g. `task/2-importer-tests`.
   Do not push to `main`. Seven agents pushing to one branch will produce
   conflicts nobody can untangle. Tell Brady when your branch is ready.
4. **Stay inside your task's files.** The ownership map below is not advisory.
   If your task genuinely needs a file someone else owns, say so in your
   report rather than editing it.
5. **Never invent catalog data.** No made-up issue numbers, dates, creators,
   ISBNs, ratings or popularity scores. Unknown is `null` and renders as
   "unknown". A smaller accurate catalog beats a larger unreliable one.
6. **No AI APIs, no paid services.** Everything deterministic.
7. **`npm run typecheck`, `npm test` and `npm run build` must all pass before
   you push.** CI now enforces this on every pull request and every push to
   `main` (`.github/workflows/ci.yml`), so a red check is a real failure
   rather than a Netlify preview that happened to build. Run them locally
   first anyway — it is faster than waiting for the runner.
8. **Ship every database object as a migration file**, even when you applied it
   through a connector. The repo must be able to rebuild the database.
9. **Test the real path, don't read the code and conclude.** Reading progress
   was broken for the life of this project while the schema, the code and the
   comments all said it worked — every write failed with `42P10`. One real
   request found what no amount of reading did. `scripts/smoke_test.py` fires
   the live endpoints; run it before and after your change.

### File ownership right now

| Area | Owner | Files |
|---|---|---|
| Visual design, layout, markup | **Codex** | `src/index.css`, `tailwind.config.js`, `src/components/ui.tsx`, `src/components/catalog.tsx`, `src/components/AppShell.tsx`, page markup |
| Catalog ingestion, recommender | **Claude Code (main session)** | `scripts/harvest_metron.py`, `scripts/load_catalog.py`, suggested-series work in `src/lib/db.ts` |
| Everything else | whoever's task names it | — |

In shared page files, Codex owns markup and class names; the data fetching,
state and query calls in the same file belong to the logic owner. Touch your
own half.

---

## Task 1 — Rehearse a database rebuild from the repo

**Why.** `supabase/migrations/` now holds a baseline schema plus later
migrations, but they have never been run against an empty database. "The repo
can rebuild the database" is currently an untested claim, and it is the last
provenance gap.

**Do.** Stand up a scratch Postgres — local Docker, or a Supabase branch —
and apply every file in `supabase/migrations/` in filename order. Record each
failure. Likely breakage: ordering between enum types, tables and views;
`alter type ... add value` cannot be used in the same transaction that adds it;
views that reference functions defined later in the sequence.

**Fix the migrations, not the database.** The live database is already correct;
the point is that the files reproduce it.

**Done when** a blank Postgres reaches the current schema in one clean pass,
and you have said in `ROADMAP.md` what the rebuild does *not* reproduce
(column comments and non-default collations are known gaps).

---

## Task 2 — Unit tests for the reading-order importer

**Why.** `src/lib/parseReadingOrder.ts` has had three real bugs in a single
day and has no tests. It is a pure function with no I/O, so there is no excuse.

**Do.** Add vitest. Cover at minimum:
- bare list numbering: `1 Books of Doom (2005) #1-6` must parse as
  "Books of Doom", not "1 Books of Doom"
- titles that legitimately begin with digits must survive: `100 Bullets`,
  `1602`, `2000 AD`. This is decided across the whole document, not per line
- trailing edition descriptors: `... Triumph and Torment (1989) Graphic novel`
- compound crossover lines: `Avengers #35-44, New Avengers #24-33` splits into
  two entries with the right ranges
- `#67-70, #500` yields exactly five issues
- tie detection in `src/lib/importOrder.ts`: four Avengers volumes scoring
  1.00 must NOT auto-select

**Done when** `npm test` passes and each case above fails if the behaviour
regresses. Do not change parser behaviour to suit a test — if a test disagrees
with the parser, work out which is right and say so.

---

## Task 3 — Story arcs from Metron

**Why.** `story_arcs` is empty, and `search_catalog` already has a branch for
it, so arcs are a search result kind that can never match.

**Do.** Metron has an `/arc/` list endpoint. Harvest it the way
`harvest_metron.py covers` works: resumable, counting rows already on disk to
find its resume page, with patient retries. Load names and Metron ids into
`story_arcs` plus `external_ids`. Then link arcs to issues on demand via
`/issue/?arc_id=`, mirroring `supabase/functions/fetch-character-series`.

Metron's rate limit is 20 requests/minute and 5,000/day. Space requests ~3.6s.

**Coordinate:** the harvest and load scripts are owned by the main session.
Add new commands in new files (`scripts/harvest_arcs.py`) rather than editing
those, and say in your report that they should be folded in later.

**Done when** searching "Vader Down" or "Time Runs Out" returns an arc.

---

## Task 4 — Books and editions via Open Library

**Why.** The data model is universal from day one, but `books` and `editions`
are empty, so the non-comics half of the product does not exist. Storyline is
meant to cover traditional books, graphic novels and audiobooks.

**Do.** Open Library needs no API key; covers resolve at
`covers.openlibrary.org/b/isbn/{isbn13}-L.jpg`, 1 request/second anonymous.
Build a seed set in `data/catalog/` following `data/catalog/SCHEMA.md` exactly.

**Every ISBN-13 must be verified to resolve.** A wrong ISBN renders a
different book's cover, which `SCHEMA.md` calls the worst possible failure
mode. Verify against openlibrary.org or the publisher listing, and record the
source for each record.

**Done when** a book appears in search, appears on Home, and can be added to a
playlist with reading progress tracked against it.

---

## Task 5 — Issue-level creator credits

**Why.** `issue_credits` is empty, so no issue page says who wrote or drew it,
and `search_catalog`'s creator branch has nothing to match.

**Do.** Metron's issue *detail* endpoint carries credits; the issue *list* does
not. That means one request per issue, which at 20/min is expensive — so do it
only for series someone actually opens, extending
`supabase/functions/fetch-series-issues` rather than running a bulk harvest.
Consider fetching credits lazily on the issue page instead of for every issue
in a series.

Roles come from Metron and must be stored as given — do not infer that the
first name listed is the writer.

**Done when** Darth Vader (2015) #1 shows Kieron Gillen as writer and Salvador
Larroca as artist, read from the provider rather than hardcoded.

---

## Already in flight — do not duplicate

- **Main Claude session:** harvesting 46,036 character and 20,184 creator
  names for search; building a deterministic suggested-series recommender
  from reading progress and search history.
- **Codex:** journey artwork, Library folders, visual design throughout.
- **Done today, don't redo:** cover art for 15,516 series, all 18,149 Metron
  series ids backfilled, the reading-progress `42P10` fix, journey hand-editing,
  ten curated journeys, Explore's `starters` and `established` sorts.
