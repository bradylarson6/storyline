#!/usr/bin/env python3
"""
Load harvested story arcs into Supabase via PostgREST.

Why a separate file: `load_catalog.py` is owned by the main session and has
uncommitted work in it, so per TASKS.md this adds a new entry point rather
than a new subcommand there. **It should be folded into `load_catalog.py` as
`load_catalog.py arcs` once that session's work has landed.** It reuses that
module's request, upsert, paging and slug helpers, so there is one
implementation of each.

Auth: SUPABASE_SERVICE_ROLE_KEY from the environment or a gitignored
.env.local. Never commit it, never prefix it with VITE_.

Usage:
  load_arcs.py               # upsert story_arcs + external_ids
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from load_catalog import DATA, fetch_all, req, slugify, upsert  # noqa: E402


def load_arcs():
    """Load story arcs from the harvested name list.

    Same restraint as `load_catalog.py people`: the list endpoint gives an id
    and a name, so that is what gets stored. `description` stays null rather
    than carrying an invented blurb, and `series_id` / `universe_id` /
    `event_id` stay null because the list endpoint does not say which series,
    universe or event an arc belongs to -- and an arc that crosses six series
    (Vader Down) has no single parent series to name anyway.

    What this buys: `story_arcs` is a search kind `search_catalog` already
    queries and it was empty, so "Vader Down" and "Secret Wars" matched
    nothing at all. Issue membership is linked separately and on demand by the
    fetch-arc-issues Edge Function.
    """
    src_id = req("GET", "/metadata_sources?select=id&slug=eq.metron")[0]["id"]

    path = os.path.join(DATA, "arcs.ndjson")
    if not os.path.exists(path):
        raise SystemExit("arcs.ndjson not harvested yet; run harvest_arcs.py")

    rows = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    print(f"  {len(rows)} arcs harvested", flush=True)

    seen, out, by_slug = set(), [], {}
    for r in rows:
        name = (r.get("name") or "").strip()
        if not name:
            continue
        slug = slugify(name)
        if not slug:
            continue
        if slug in seen:
            # Distinct arcs that collide after slugification. Suffix with the
            # stable provider id instead of dropping one silently.
            slug = f"{slug}-{r['id']}"
            if slug in seen:
                continue
        seen.add(slug)
        by_slug[slug] = r["id"]
        out.append({"slug": slug, "name": name, "confidence": "verified"})

    print(f"  upserting {len(out)} story arcs", flush=True)
    upsert("story_arcs", out, "slug", chunk=1000)

    live = fetch_all("/story_arcs", "id,slug")
    ext = []
    for rec in live:
        mid = by_slug.get(rec["slug"])
        if not mid:
            continue
        ext.append({
            "entity_type": "story_arc", "entity_id": rec["id"], "source_id": src_id,
            "external_id": str(mid), "url": f"https://metron.cloud/arc/{mid}/",
        })
    print(f"  upserting {len(ext)} story arc external ids", flush=True)
    if ext:
        upsert("external_ids", ext, "source_id,entity_type,external_id", chunk=1000)
    print("arc load complete", flush=True)


if __name__ == "__main__":
    load_arcs()
