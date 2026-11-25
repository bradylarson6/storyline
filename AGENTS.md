# AGENTS.md — Storyline

Shared working agreement for the agents building Storyline. Read this before
starting any work. It is binding on both Claude Code and Codex.

---

## 1. Product vision

Storyline is a premium, mobile-first **reading discovery and organization
platform**. Spotify's library and playlist organization crossed with
Letterboxd's discovery and visual presentation.

> **Core philosophy: spend time reading, not figuring out what to read or
> managing your library.**

It launches comics-first (Marvel and Star Wars) but the data model is universal
from day one: traditional books, graphic novels and audiobooks across every
genre — biography, finance, history, business, fantasy, personal development.

Storyline is a **companion to existing reading platforms, not a replacement for
their content readers.** (A built-in PDF/EPUB reader for files the user owns is
under consideration as a Phase 3 exception — see `ROADMAP.md`.)

It must feel like an established consumer entertainment product, **not an
administrative dashboard**.

### What this is actually for

Storyline exists because **the Marvel Comics app does not organize Brady's
reading well enough.** That is the problem being solved. Everything else is in
service of it.

Consequences for prioritisation — apply these when trading one feature off
against another:

- **Organization beats discovery.** Library, playlists, journeys and reading
  progress are the product. Explore is support.
- **Search beats browse.** He arrives knowing what he wants ("the 2017 Darth
  Vader run"), not looking for inspiration. Search covers all 18,149 series;
  browsing 18,149 series is not a goal and never was.
- **Catalog depth matters only where he reads.** A few hundred Marvel and
  Star Wars series with real issue lists and cover art is worth far more than
  18,149 series with neither. Breadth serves search; depth serves reading.
- **The acceptance test is a workflow, not a screen:** find a series, add it to
  a playlist, mark issues read, and see that progress reflected everywhere that
  issue appears. If that round-trip is not solid, nothing else matters.

---

## 2. Architecture and stack

| Layer | Choice | Notes |
|---|---|---|
| Frontend | React 18 + TypeScript + Vite | strict mode, `noUnusedLocals` on |
| Styling | Tailwind 3 + CSS custom properties | tokens in `src/index.css` |
| Routing | react-router-dom 7 | SPA, `_redirects` + `netlify.toml` fallback |
| Backend | Supabase | Postgres, Auth, RLS, Edge Functions |
| Hosting | Netlify | site `storyline-reading`, auto-deploy from `main` |
| PWA | manifest + iOS standalone meta | installable |

**Supabase project ref: `bbhtkpyrbytjgiwnnulv`** (us-east-1, free tier).

### Non-negotiable technical constraints

- **No AI APIs, AI subscriptions or paid AI services anywhere.** Search,
  filtering, smart playlists and recommendations are deterministic SQL. The
  architecture must stay extensible so AI can be added later without
  restructuring — but nothing ships that depends on it.
- **Never load the whole catalog into the browser.** 18,149 series and growing.
  Filter, sort and paginate server-side.
- **Secrets.** `VITE_*` values are inlined into the client bundle and are public
  by design; `.env.production` is committed on purpose and holds only the
  publishable key. The `service_role` key, Metron credentials and any other
  privileged value live **only** in Supabase Edge Function secrets or a local
  gitignored `.env.local`. Never commit one, never print one, never prefix one
  with `VITE_`.

---

## 3. The accuracy rule — read this twice

> **Do not fabricate catalog metadata. Ever.**

A smaller accurate catalog beats a larger unreliable one. Where a value is
unknown, store `null` and render an honest "unknown" state. The schema carries
`confidence` (`verified` / `partial` / `unknown`), `date_precision` and a
`citations` table precisely so this is possible.

### Ratings: there is no ratings source

This has already been introduced once from a mockup and removed. **There is no
licensed source of community ratings or review counts.** Do not render a star
score, an aggregate rating, a review count, or a "Highly Rated" filter sourced
from anything but the signed-in user's own `ratings` row.

If a mockup shows `★ 9.3 (12k)`, the mockup is wrong. Implement the user's own
rating (half-star, 0.5–5.0, Letterboxd-style) or show nothing.

### Metadata providers — verified, do not re-research

| Provider | Status |
|---|---|
| **Marvel Developer API** | **Dead.** `developer.marvel.com` 301s to marvel.com. |
| **Metron** (metron.cloud) | **In use.** Issue-level data + cover art. HTTP Basic. 20 req/min burst, 5000/day. |
| **Comic Vine** | Non-commercial only; forbids reproducing data "on any other medium". **Not enabled.** |
| **Grand Comics DB** | API exposes only `series` and `publisher`. Too thin. |
| **Open Library** | **No API key.** Covers by ISBN at `covers.openlibrary.org/b/isbn/{isbn13}-L.jpg`. 1 req/s anon. Use for books and collected editions. |
| **Google Books** | ToS forbids permanent copies. **Never a storage source.** |

---

## 4. Architectural invariants

Breaking any of these breaks a spec requirement. Do not refactor them away.

1. **`reading_progress` is the single source of truth.** One row per
   `(user, issue)` or `(user, book)`, enforced by partial unique indexes.
   Playlists reference issues and books — they never copy them. This is what
   makes "complete an issue in one playlist, progress updates everywhere" true.
2. **Canonical sequence is separate from display grouping.**
   `playlist_entries.position` is the reading order. `group_series_id` is only a
   display key. This is what lets a crossover interleave issues from several
   series in exact order while the UI still collapses them under each series.
3. **Journeys are versioned.** `journey_versions.is_current`. A reader sits on a
   pinned version and is *offered* updates. Never silently reorder someone's
   in-progress sequence.
4. **Smart playlists are a JSONB rule tree compiled to SQL server-side** by
   `compile_rule_group` / `compile_rule_leaf`. Fields and operators are
   whitelisted, every value goes through `quote_literal`, depth is capped.
   Do not build SQL from user input anywhere else.
5. **Issue numbers are `text`** ("0", "1.MU", "Annual 1") with a `number_sort`
   numeric projection kept by a trigger. **Always order by `number_sort`.**
6. **Ongoing series are "caught up", never "completed."** Comic issues and
   full-length books are never summed into one completion metric.
7. **RLS is the security boundary.** Catalog tables are public-read; every
   user-owned table is owner-only. A new table ships with its policy in the
   same migration.

---

## 5. Division of responsibilities

### Claude Code owns
- Application architecture and business logic
- Supabase: schema, migrations, RLS, Edge Functions, auth
- Comic metadata, catalog ingestion and accuracy
- Search, advanced filters, discovery queries
- Journeys, nested playlists, smart playlists, reading progress
- Backend integrations, performance, correctness

Primary files: `supabase/migrations/**`, `scripts/**`, `src/lib/db.ts`,
`src/types/db.ts`, `src/hooks/**`, `data/catalog/**`

### Codex owns
- UI/UX design and frontend presentation
- Visual consistency, design tokens, typography, spacing
- Responsive layouts — phone, **iPad**, desktop
- Animation and interaction polish

Primary files: `src/index.css`, `tailwind.config.js`, `src/components/ui.tsx`,
`src/components/catalog.tsx`, `src/components/AppShell.tsx`, page layout/markup

### Shared
`src/pages/**` — Codex owns markup, layout and class names; Claude Code owns the
data fetching, state and query calls in the same file. Touch your own half.

---

## 6. Rules for preserving each other's work

1. **Check GitHub before starting.** `git fetch && git log origin/main` — read
   what the other agent changed before you write anything.
2. **Never overwrite another agent's work.** If a change seems wrong, say so in
   `ROADMAP.md` under Known issues and raise it with Brady. Do not silently
   revert it.
3. **Preserve visual design decisions.** Claude Code does not restyle Codex's
   work unless a functional requirement demands it, and says why in the commit.
4. **Preserve functional behaviour.** Codex does not change query shapes,
   filter semantics, progress logic or ordering. If a layout needs different
   data, request the field rather than rewriting the query.
5. **Do not remove or simplify planned features without Brady's approval.** The
   original product specification is the long-term vision.
6. **Never force-push. Never rewrite shared history.**
7. **Work in milestones.** Build, typecheck, commit and push after each one.
   Small commits beat large ones.

---

## 7. Development conventions

```bash
npm install
npm run dev        # local dev server
npm run typecheck  # tsc -b --noEmit — must be clean before commit
npm run build      # tsc -b && vite build — must pass before push
```

- **Both `typecheck` and `build` must pass before any push.** No exceptions.
- Commit messages: imperative subject under ~72 chars, body explaining *why*.
- Branch `main` is deployable at all times.
- Path alias `@/` → `src/`.
- Prefer `null` over `undefined` for "unknown" so it round-trips to Postgres.
- Every new DB object ships as a migration file in `supabase/migrations/`,
  **even when applied through a connector.** The repo must be able to rebuild
  the database from scratch.

---

## 8. Feature requirements (Phase 1)

Four destinations: **Home · Explore · Journeys · Library**. Media type is a
filter, never a separate tab. Bottom bar on mobile honouring
`env(safe-area-inset-bottom)`; sidebar from `md`.

- **Home** — continue reading, next unread, active journeys, recommendations
  (deterministic), new releases from followed series, goals. Active journeys
  outrank new releases. Sections are user-hideable.
- **Explore** — faceted filtering with combinable multi-select filters,
  exclusions, numeric ranges, removable chips, saved presets, live counts, and
  convert-to-smart-playlist. Common filters first, advanced in an expandable
  panel. **Only show filters the metadata actually supports.**
- **Journeys** — curated, versioned reading orders at three levels (Essential /
  Recommended / Complete) with exact sequence, prerequisites and sources.
- **Library** — folders → playlists → **collapsed series groups** → issues.
  Manual, smart and hybrid playlists. Drag ordering, bulk edit, pinning.
- **Search** — titles, partial titles, characters and aliases, creators,
  publishers, series, issue numbers ("New Avengers 31"), ISBNs, genres,
  playlists. Typo tolerant. Results grouped by kind.
- **Progress** — issue-level, bulk complete, mark-all-through-X, undo, rereads,
  page/percent/audio tracking.

Do not overwhelm casual users. Restraint is a feature: the mockup's six
"Popular Filters" with everything else folded away is the right instinct.
