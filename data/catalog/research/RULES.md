# Research rules (binding)

You are producing seed data for a reading-discovery app. **Accuracy is the only
thing that matters.** A missing field is fine. A wrong field is a defect.

1. **Never invent a value.** Cannot verify it from a real source you actually
   fetched? Use `null`. Do NOT interpolate dates, guess issue counts, or
   reconstruct a run from memory.
2. **No ratings. No review counts. No scores of any kind.** Omit those fields
   entirely. There is no licensed ratings source.
3. **Every record carries `sources`**: an array of at least one
   `{ "name": "...", "url": "...", "retrieved": "2026-11-25" }`. The URL must be
   a page you actually fetched in this task.
4. **`confidence`** is exactly one of:
   - `"verified"` — two independent sources agree, or one authoritative source
     (publisher listing, Grand Comics Database, Wookieepedia with citations).
   - `"partial"` — one weak source, or the structure is right but some fields
     are unverified.
   - `"unknown"` — you could not confirm it. Still emit valid structure.
5. **Spoiler-free descriptions.** 1-3 sentences, present tense, premise only. No
   twists, no deaths, no endings, no "it is revealed that".
6. **Dates** ISO `YYYY-MM-DD`. Month-only known -> use the 1st and
   `date_precision: "month"`. Year-only -> `YYYY-01-01` + `"year"`. Unknown ->
   `null` + `"unknown"`.
7. **Slugs** lowercase-hyphenated, and comic series slugs MUST include the
   volume year: `darth-vader-2015`, `star-wars-2015`.
8. **ISBN-13 must be verified.** 13 digits, no hyphens. Confirm it resolves on
   openlibrary.org (`https://openlibrary.org/isbn/<isbn13>.json`) or a publisher
   listing. A wrong ISBN renders a stranger's book cover — the worst failure
   mode we have. If you cannot confirm it, set `isbn13: null`. Only include a
   collected edition at all if the ISBN is confirmed OR the edition is
   independently useful without one.
9. If sources disagree, pick the more authoritative one, set
   `confidence: "partial"`, and record the disagreement in a `"note"` field.
10. Do not pad. A short accurate file beats a long speculative one. If you can
    only verify 12 of 25 issues, emit 12 and say so in your report.

## Tooling
You likely need web tools. Call `ToolSearch` with
`select:WebSearch,WebFetch` first (if `WebFetch` is unavailable, use `WebSearch`
with `mode: "extended"`). Good sources, in order of preference:
- Grand Comics Database `comics.org` — best for issue numbers and cover dates
- `openlibrary.org` — ISBN verification
- Wookieepedia `starwars.fandom.com` — Star Wars continuity and reading order
- Marvel Fandom `marvel.fandom.com`
- League of Comic Geeks, Comic Vine — cross-checking only
- Publisher/retailer listings for ISBNs and page counts

Rate-limit yourself; if a site refuses automated fetches, use another source.

## Output
Write ONE file: the exact path given in your task. Valid JSON. No comments, no
trailing commas. Then report, in prose: what you verified, what you left null
and why, where sources disagreed, and anything you could not confirm at all.
