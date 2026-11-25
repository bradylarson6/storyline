# Storyline seed catalog contract

Every file below is a JSON array. The loader (`scripts/load-seed.ts`) reads these
and upserts into Supabase. **Accuracy is the only thing that matters here.**

## Hard rules

1. **Never invent a value.** If you cannot verify a field from a source, omit it
   or set it to `null`. Omitted/null means "unknown" in the UI and is rendered as
   such. A wrong date is far worse than a missing one.
2. **Every record carries `sources`** — at least one `{name, url, retrieved}`.
   Preferred sources, in order: publisher solicitations/official listings,
   Wookieepedia (for Star Wars continuity), Marvel Fandom, Grand Comics
   Database (comics.org), Comic Vine, League of Comic Geeks.
3. **`confidence`** is `"verified"` (two independent sources agree, or one
   authoritative), `"partial"` (one weak source), or `"unknown"`.
   Anything `"unknown"` must still be structurally valid.
4. **No ratings, no review counts.** Do not populate rating fields at all. We do
   not have a licensed ratings source; the UI shows "not rated" and that is
   correct. Do not substitute your own opinion as a rating.
5. **Spoiler-free descriptions.** 1-3 sentences, present tense, premise only.
   No plot twists, no deaths, no endings.
6. **Dates** are ISO `YYYY-MM-DD`. If only month/year is known, use the 1st and
   set `date_precision` to `"month"`. If only a year, `YYYY-01-01` and
   `date_precision: "year"`.
7. **Slugs** are lowercase, hyphenated, and include the volume year for comic
   series: `darth-vader-2015`. They are the primary key across files.

---

## `publishers.json`
```json
[{ "slug": "marvel-comics", "name": "Marvel Comics", "imprints": ["Star Comics"] }]
```

## `universes.json`
```json
[{ "slug": "star-wars", "name": "Star Wars",
   "continuities": [
     { "slug": "canon",   "name": "Canon",   "note": "2014-present" },
     { "slug": "legends", "name": "Legends", "note": "pre-2014 Expanded Universe" }],
   "eras": [
     { "slug": "old-republic",    "name": "The Old Republic",  "order": 1,
       "in_universe_start": "-3956", "in_universe_end": "-3640", "date_precision": "year" }]
}]
```
`in_universe_start/end` for Star Wars are BBY/ABY as signed integers-as-strings
(BBY negative). For Marvel, leave null — Marvel has no agreed in-universe
calendar; use `eras` as publication-era labels instead and say so in `note`.

## `creators.json`
```json
[{ "slug": "kieron-gillen", "name": "Kieron Gillen",
   "sources": [...], "confidence": "verified" }]
```

## `characters.json`
```json
[{ "slug": "darth-vader", "name": "Darth Vader",
   "aliases": ["Anakin Skywalker"], "universe": "star-wars",
   "intro": "spoiler-free 1-2 sentences",
   "first_appearance": { "series_slug": null, "issue_number": null, "note": "Star Wars (1977) #4" },
   "sources": [...], "confidence": "verified" }]
```

## `series.json`
```json
[{
  "slug": "darth-vader-2015",
  "name": "Darth Vader",
  "volume_year": 2015,
  "volume_label": "Vol. 1",
  "publisher": "marvel-comics",
  "imprint": null,
  "universe": "star-wars",
  "continuity": "canon",
  "status": "completed",                  // ongoing | completed | limited | cancelled
  "issue_count": 25,
  "start_date": "2015-02-11",
  "end_date": "2016-10-12",
  "date_precision": "day",
  "description": "spoiler-free premise",
  "credits": [{ "creator": "kieron-gillen", "role": "writer" }],
  "characters": ["darth-vader", "doctor-aphra"],
  "genres": ["science-fiction"],
  "themes": ["redemption"],
  "tone": null,
  "reading_notes": {
    "beginner_friendly": true,
    "standalone": false,
    "requires_prior_reading": "Star Wars: Episode IV",
    "essential": true
  },
  "sources": [...],
  "confidence": "verified"
}]
```
`status` note: use `"limited"` only for series solicited as a finite mini-series.
A series that ran to a planned end is `"completed"`.

## `issues.json`
One record per single issue. This is the canonical reading unit.
```json
[{
  "series_slug": "darth-vader-2015",
  "number": "1",                          // string: handles "0", "1.MU", "Annual 1"
  "title": "Vader",
  "cover_date": "2015-04-01",
  "date_precision": "month",
  "release_date": "2015-02-11",
  "page_count": null,
  "story_arc": "vader-2015-arc-1",
  "credits": [{ "creator": "kieron-gillen", "role": "writer" }],
  "sources": [...],
  "confidence": "verified"
}]
```
If you can verify the issue *count* and the run's start/end but not each issue's
individual cover date, emit the issues with `number` + `confidence: "partial"`
and `cover_date: null`. **Do not interpolate dates.**

## `story_arcs.json`
```json
[{ "slug": "vader-2015-arc-1", "name": "Vader", "series_slug": "darth-vader-2015",
   "issue_numbers": ["1","2","3","4","5","6"],
   "description": "spoiler-free", "sources": [...], "confidence": "verified" }]
```

## `collected_editions.json`
**High value — ISBNs give us real cover art via Open Library with no API key.**
```json
[{
  "slug": "darth-vader-vol-1-vader-tpb",
  "title": "Darth Vader Vol. 1: Vader",
  "format": "tpb",                        // tpb | hardcover | omnibus | epic-collection | digital
  "publisher": "marvel-comics",
  "isbn13": "9780785192558",
  "isbn10": null,
  "publication_date": "2015-10-06",
  "date_precision": "day",
  "page_count": 160,
  "collects": [{ "series_slug": "darth-vader-2015", "issue_numbers": ["1","2","3","4","5","6"] }],
  "sources": [...],
  "confidence": "verified"
}]
```
ISBN-13 must be 13 digits, no hyphens, and **must be verified** — a wrong ISBN
renders someone else's book cover, which is the worst possible failure mode.
Verify by checking the ISBN resolves on openlibrary.org or the publisher listing.

## `journeys.json`
```json
[{
  "slug": "essential-darth-vader",
  "title": "Essential Darth Vader",
  "universe": "star-wars",
  "continuity": "canon",
  "version": 1,
  "description": "spoiler-free, 2-3 sentences",
  "audience": "who this is for",
  "objective": "what the reader will have read by the end",
  "levels": ["essential", "recommended", "complete"],
  "prerequisites": [{ "kind": "film", "label": "Star Wars: Episode IV" }],
  "entries": [
    { "seq": 1, "level": "essential", "optional": false,
      "kind": "issue",                    // issue | series | arc | book | collected_edition
      "series_slug": "darth-vader-2015", "issue_number": "1",
      "note": "why this is here, spoiler-free" }
  ],
  "order_rationale": "publication order, because ...",
  "sources": [{ "name": "...", "url": "...", "retrieved": "2026-11-25" }],
  "confidence": "verified"
}]
```
- `seq` is the **exact reading sequence** and must be dense and 1-based. For a
  crossover, interleave issues from different series at the right `seq` — this is
  the whole point of a journey, so get it right and cite the order's source.
- `level`: an entry at `"essential"` is in all three versions; `"recommended"`
  is in Recommended + Complete; `"complete"` only in Complete.
- If a journey legitimately has only one sensible version, set
  `levels: ["essential"]` and mark every entry `"essential"`.
