#!/usr/bin/env python3
"""
Load the verified books seed into Supabase through PostgREST.

A new file rather than a change to `scripts/load_catalog.py`: that one belongs
to the catalog session (TASKS.md), and two agents editing it at once is how
work gets lost. It should be folded in later.

Auth: SUPABASE_SERVICE_ROLE_KEY from the environment or a gitignored
.env.local. The key bypasses row-level security -- never commit it, never
print it, never prefix it with VITE_.

The same rows also ship as `supabase/migrations/20261126214000_books_seed.sql`,
generated from the same JSON, so the repo can rebuild the database without this
script. This exists because the migration is 4,400 lines and pushing it through
a connector is impractical; the file is the source of truth for a rebuild.

Order matters: a book's search document folds in its authors' names, and the
trigger that builds it reads `book_credits`. So credits are written before the
books are touched again at the end to re-fire the trigger. Without that final
pass, searching an author's name finds nothing -- which is the kind of silent
failure TASKS.md rule 9 is about, so `scripts/smoke_test.py` now checks it.

Usage:  python3 scripts/load_books.py [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG = os.path.join(REPO, "data", "catalog")


def _load_env_file(name: str = ".env.local") -> None:
    path = os.path.join(REPO, name)
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, _, v = line.partition("=")
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_env_file()

BASE = os.environ.get(
    "SUPABASE_URL", os.environ.get("VITE_SUPABASE_URL", "")
).rstrip("/") + "/rest/v1"
KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
if not KEY or not BASE.startswith("http"):
    raise SystemExit("SUPABASE_SERVICE_ROLE_KEY and SUPABASE_URL must be set")

HDRS = {
    "apikey": KEY,
    "Authorization": f"Bearer {KEY}",
    "Content-Type": "application/json",
    "Accept": "application/json",
}

DRY = False


def req(method: str, path: str, payload=None, prefer: str | None = None):
    if DRY and method != "GET":
        print(f"  [dry-run] {method} {path} "
              f"({len(payload) if isinstance(payload, list) else 1} row(s))")
        return None
    headers = dict(HDRS)
    if prefer:
        headers["Prefer"] = prefer
    r = urllib.request.Request(
        f"{BASE}{path}",
        data=json.dumps(payload).encode() if payload is not None else None,
        method=method, headers=headers,
    )
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            body = resp.read().decode()
            return json.loads(body) if body.strip() else None
    except urllib.error.HTTPError as e:
        detail = e.read().decode()[:400]
        raise SystemExit(f"{method} {path} failed: HTTP {e.code} {detail}")


def load(name: str) -> list[dict]:
    path = os.path.join(CATALOG, name)
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def upsert(table: str, rows: list[dict], on_conflict: str, merge: bool = True):
    """Upsert in one request. `merge=False` leaves an existing row alone."""
    if not rows:
        return
    resolution = "merge-duplicates" if merge else "ignore-duplicates"
    req("POST", f"/{table}?on_conflict={on_conflict}", rows,
        prefer=f"resolution={resolution},return=minimal")


def ids_by_slug(table: str, slugs: list[str]) -> dict[str, str]:
    """Slug -> id, in batches, so the seed never hardcodes a generated id."""
    out: dict[str, str] = {}
    uniq = sorted({s for s in slugs if s})
    for i in range(0, len(uniq), 150):
        chunk = uniq[i:i + 150]
        inlist = ",".join('"' + s.replace('"', '') + '"' for s in chunk)
        rows = req("GET", f"/{table}?select=id,slug&slug=in.({inlist})") or []
        for r in rows:
            out[r["slug"]] = r["id"]
    return out


UNIVERSE_NAMES = {"star-wars": ("Star Wars", True), "marvel": ("Marvel", False)}
CONTINUITY_NOTES = {"canon": "2014-present", "legends": "pre-2014 Expanded Universe"}


def main() -> int:
    global DRY
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    DRY = args.dry_run

    books = load("books.json")
    editions = load("editions.json")
    series = load("book_series.json")
    creators = load("creators.json")
    genres = load("genres.json")
    publishers = load("publishers.json")
    if not books:
        raise SystemExit("no data/catalog/books.json -- run build_books_seed.py first")

    print(f"loading {len(books)} books, {len(editions)} editions")

    print("metadata source")
    upsert("metadata_sources", [{
        "slug": "openlibrary", "name": "Open Library",
        "base_url": "https://openlibrary.org", "reliability": 4,
        "license_note": "Open data; cover images may be hotlinked by ISBN.",
    }], "slug", merge=False)

    # Publishers already imported from Metron keep their own names: a slug
    # collision means we are looking at the same publisher, and Metron's
    # spelling is no worse than Open Library's.
    print(f"publishers ({len(publishers)})")
    upsert("publishers", [{"slug": p["slug"], "name": p["name"]} for p in publishers],
           "slug", merge=False)

    print(f"genres ({len(genres)})")
    upsert("genres", [{"slug": g["slug"], "name": g["name"],
                       "is_fiction": g.get("is_fiction")} for g in genres], "slug")

    print(f"authors ({len(creators)})")
    upsert("creators", [{"slug": c["slug"], "name": c["name"],
                         "sort_name": c.get("sort_name")} for c in creators], "slug")

    unis = sorted({b["universe"] for b in books if b.get("universe")})
    if unis:
        print(f"universes ({len(unis)})")
        upsert("universes", [{
            "slug": u,
            "name": UNIVERSE_NAMES.get(u, (u.replace("-", " ").title(), False))[0],
            "has_in_universe_calendar": UNIVERSE_NAMES.get(u, (u, False))[1],
        } for u in unis], "slug", merge=False)

        uni_ids = ids_by_slug("universes", unis)
        conts = sorted({(b["universe"], b["continuity"])
                        for b in books if b.get("continuity")})
        if conts and not DRY:
            print(f"continuities ({len(conts)})")
            upsert("continuities", [{
                "universe_id": uni_ids[u], "slug": c, "name": c.title(),
                "note": CONTINUITY_NOTES.get(c),
            } for u, c in conts], "slug", merge=False)

    uni_ids = ids_by_slug("universes", unis) if unis and not DRY else {}
    cont_ids = ids_by_slug(
        "continuities", [b.get("continuity") for b in books]) if not DRY else {}

    if series:
        print(f"book series ({len(series)})")
        # issue_count stays null: volume counts are not issue counts, and comics
        # and books are never summed into one completion metric (invariant 6).
        upsert("series", [{
            "slug": s["slug"], "name": s["name"], "media": "book",
            "status": s.get("status", "unknown"), "issue_count": None,
            "universe_id": uni_ids.get(s.get("universe")),
            "continuity_id": cont_ids.get(s.get("continuity")),
            "confidence": s.get("confidence", "verified"),
        } for s in series], "slug")

    series_ids = ids_by_slug(
        "series", [s["slug"] for s in series]) if series and not DRY else {}

    print(f"books ({len(books)})")
    upsert("books", [{
        "slug": b["slug"], "title": b["title"], "subtitle": b.get("subtitle"),
        "media": b.get("media", "book"),
        "series_id": series_ids.get(b.get("book_series")),
        "series_position": b.get("series_position"),
        "universe_id": uni_ids.get(b.get("universe")),
        "continuity_id": cont_ids.get(b.get("continuity")),
        "first_published": b.get("first_published"),
        "date_precision": b.get("date_precision", "unknown"),
        "description": b.get("description"),
        "is_fiction": b.get("is_fiction"),
        "language": "en",
        "confidence": b.get("confidence", "verified"),
    } for b in books], "slug")

    if DRY:
        print("dry run: stopping before the id-dependent writes")
        return 0

    book_ids = ids_by_slug("books", [b["slug"] for b in books])
    creator_ids = ids_by_slug("creators", [c["slug"] for c in creators])
    genre_ids = ids_by_slug("genres", [g["slug"] for g in genres])
    pub_ids = ids_by_slug("publishers", [p["slug"] for p in publishers])
    src = (req("GET", "/metadata_sources?select=id&slug=eq.openlibrary") or [{}])[0].get("id")

    credits = [{"book_id": book_ids[b["slug"]], "creator_id": creator_ids[c["creator"]],
                "role": c["role"]}
               for b in books for c in b.get("credits", [])
               if b["slug"] in book_ids and c["creator"] in creator_ids]
    print(f"book credits ({len(credits)})")
    upsert("book_credits", credits, "book_id,creator_id,role", merge=False)

    bgenres = [{"book_id": book_ids[b["slug"]], "genre_id": genre_ids[g]}
               for b in books for g in b.get("genres", [])
               if b["slug"] in book_ids and g in genre_ids]
    print(f"book genres ({len(bgenres)})")
    upsert("book_genres", bgenres, "book_id,genre_id", merge=False)

    print(f"editions ({len(editions)})")
    upsert("editions", [{
        "slug": e["slug"], "title": e["title"], "format": e["format"],
        "book_id": book_ids.get(e["book_slug"]),
        "series_id": series_ids.get(e.get("book_series")),
        "publisher_id": pub_ids.get(e.get("publisher")),
        "isbn13": e.get("isbn13"), "isbn10": e.get("isbn10"),
        "publication_date": e.get("publication_date"),
        "date_precision": e.get("date_precision", "unknown"),
        "page_count": e.get("page_count"), "audio_seconds": e.get("audio_seconds"),
        "language": e.get("language"), "cover_url": e.get("cover_url"),
        "cover_source_id": src,
        "confidence": e.get("confidence", "verified"),
    } for e in editions], "slug")

    edition_ids = ids_by_slug("editions", [e["slug"] for e in editions])

    # Citations have no unique key, so existing ones are read first rather than
    # blindly re-inserted. Re-running this script must not multiply them.
    print("citations")
    existing = set()
    for kind in ("book", "edition", "creator"):
        rows = req("GET", f"/citations?select=entity_id,source_name,url"
                          f"&entity_type=eq.{kind}") or []
        for r in rows:
            existing.add((r["entity_id"], r["source_name"], r.get("url")))

    cites = []
    for b in books:
        bid = book_ids.get(b["slug"])
        for s in b.get("sources", []):
            note = None
            if b.get("provider_title") and b["provider_title"] != b["title"]:
                note = f"Open Library work title: {b['provider_title']}"
            if bid and (bid, s["name"], s.get("url")) not in existing:
                cites.append({"entity_type": "book", "entity_id": bid,
                              "source_name": s["name"], "url": s.get("url"),
                              "retrieved_at": s.get("retrieved"), "note": note})
    for e in editions:
        eid = edition_ids.get(e["slug"])
        for s in e.get("sources", []):
            if eid and (eid, s["name"], s.get("url")) not in existing:
                cites.append({"entity_type": "edition", "entity_id": eid,
                              "source_name": s["name"], "url": s.get("url"),
                              "retrieved_at": s.get("retrieved"), "note": None})
    for c in creators:
        cid = creator_ids.get(c["slug"])
        for s in c.get("sources", []):
            if cid and (cid, s["name"], s.get("url")) not in existing:
                cites.append({"entity_type": "creator", "entity_id": cid,
                              "source_name": s["name"], "url": s.get("url"),
                              "retrieved_at": s.get("retrieved"), "note": None})
    if cites:
        for i in range(0, len(cites), 200):
            req("POST", "/citations", cites[i:i + 200], prefer="return=minimal")
    print(f"  {len(cites)} new, {len(existing)} already present")

    # Re-fire the book search trigger now that credits exist, so an author's
    # name is in the search document. Writing the same title back is enough:
    # the trigger is BEFORE UPDATE OF title.
    print("refreshing book search documents")
    for b in books:
        req("PATCH", f"/books?slug=eq.{urllib.parse.quote(b['slug'])}",
            {"title": b["title"]}, prefer="return=minimal")

    print("\ndone")
    return 0


if __name__ == "__main__":
    sys.exit(main())
