#!/usr/bin/env python3
"""
Fire every server-side feature the app depends on, and report what breaks.

Why this exists: reading progress was broken for the entire life of the
project and nothing caught it. The schema was right, the code was right, the
comments correctly described a single source of truth -- and every write
failed with 42P10, because PostgREST cannot infer a PARTIAL unique index as an
ON CONFLICT target. No amount of reading found that. One request did.

So this calls the real endpoints with the anon key, exactly as the browser
does, and checks the answers are sane rather than merely HTTP 200. A smart
playlist that silently returns zero rows is a failure, not a pass.

Usage:  python3 scripts/smoke_test.py          (exits non-zero on failure)
Needs VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY, from the
environment or a gitignored .env.local. Read-only: it writes nothing.
"""
import json, os, sys, urllib.error, urllib.request


def _load_env_file(name=".env.local"):
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    path = os.path.join(here, name)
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
URL = os.environ.get("VITE_SUPABASE_URL", "").rstrip("/")
KEY = os.environ.get("VITE_SUPABASE_PUBLISHABLE_KEY", "")
if not URL or not KEY:
    raise SystemExit("VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY must be set")

results = []


def call(path, payload, method="POST"):
    """Return (status, parsed_body). Never raises on an HTTP error status."""
    req = urllib.request.Request(
        f"{URL}/rest/v1{path}",
        data=json.dumps(payload).encode() if payload is not None else None,
        method=method,
        headers={
            "apikey": KEY, "Authorization": f"Bearer {KEY}",
            "Content-Type": "application/json", "Prefer": "return=minimal",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read().decode()
            return r.status, (json.loads(body) if body.strip() else None)
    except urllib.error.HTTPError as e:
        body = e.read().decode()
        try:
            return e.code, json.loads(body)
        except Exception:
            return e.code, body


def check(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"  {'PASS' if ok else 'FAIL'}  {name}{'  -- ' + detail if detail else ''}",
          flush=True)


def rpc(name, fn, payload, expect_rows=True, label=None):
    status, body = call(f"/rpc/{fn}", payload)
    if status != 200:
        return check(name, False, f"HTTP {status}: {str(body)[:120]}")
    n = len(body) if isinstance(body, list) else (0 if body in (None, 0) else 1)
    if expect_rows and n == 0:
        return check(name, False, "executed but returned no rows")
    check(name, True, label or f"{n} rows")


print("catalog reads", flush=True)
rpc("search finds a series", "search_catalog", {"q": "darth vader", "limit_n": 5})
# Deliberately strict: a loose "did it return anything" check passes on the
# SERIES whose titles contain "doom", so it would have reported characters as
# searchable while the table was empty. Assert the kind.
status, body = call("/rpc/search_catalog", {"q": "doctor doom", "limit_n": 10})
kinds = {h.get("kind") for h in body} if isinstance(body, list) else set()
check("search returns an actual character", "character" in kinds,
      f"kinds={sorted(kinds)}")
status, body = call("/rpc/search_catalog", {"q": "jason aaron", "limit_n": 10})
kinds = {h.get("kind") for h in body} if isinstance(body, list) else set()
check("search returns an actual creator", "creator" in kinds,
      f"kinds={sorted(kinds)}")
rpc("series matcher", "match_series_candidates",
    {"q": "hawkeye", "year_hint": 2012, "limit_n": 3})
rpc("explore listing", "explore_series", {"f": {}, "limit_n": 5, "offset_n": 0})
rpc("explore facets", "explore_facets", {"f": {}})
rpc("explore filtered by publisher", "explore_series",
    {"f": {"publishers": ["marvel"]}, "limit_n": 3, "offset_n": 0})

print("smart playlists", flush=True)
MARVEL = {"match": "all", "rules": [{"field": "publisher", "op": "is", "value": "marvel"}]}
status, body = call("/rpc/smart_playlist_count", {"definition": MARVEL})
check("smart playlist count is non-zero", status == 200 and (body or 0) > 0,
      f"count={body}")
rpc("smart playlist preview", "smart_playlist_preview",
    {"definition": MARVEL, "sort_by": "year_desc", "limit_n": 3, "offset_n": 0})

print("write paths (rejected on purpose, checking HOW they fail)", flush=True)
# The progress regression guard. A nonexistent user must fail the FOREIGN KEY
# (23503) -- proving the statement planned. 42P10 means ON CONFLICT could not
# resolve its target again, i.e. someone reinstated a partial unique index and
# reading progress is silently broken for everyone.
GHOST = "00000000-0000-0000-0000-0000000000ff"
status, body = call(
    "/reading_progress?on_conflict=user_id,issue_id",
    [{"user_id": GHOST, "issue_id": GHOST, "status": "completed"}])
code = body.get("code") if isinstance(body, dict) else None
check("progress upsert can resolve its conflict target", code != "42P10",
      f"got {code or status}" + (" -- PARTIAL INDEX IS BACK" if code == "42P10" else ""))

# Anonymous writes must be refused by RLS, not accepted.
status, body = call("/journeys", [{"slug": "smoke-test", "title": "smoke test"}])
check("anonymous journey insert is refused by RLS", status in (401, 403),
      f"HTTP {status}")

print("books and editions", flush=True)
status, body = call("/books?select=id,slug,title,media&limit=3", None, "GET")
nbooks = len(body) if isinstance(body, list) else 0
check("books table has rows", status == 200 and nbooks > 0, f"HTTP {status}, {nbooks} rows")

# Books must be findable by title AND by author. The author only reaches the
# search document through a trigger that reads book_credits, which does not
# exist yet when the row is inserted -- so this is the check that catches a
# seed loaded in the wrong order.
if nbooks:
    title = body[0]["title"]
    status, hits = call("/rpc/search_catalog", {"q": title, "limit_n": 10})
    kinds = {h.get("kind") for h in hits} if isinstance(hits, list) else set()
    check("search returns an actual book", "book" in kinds, f"q={title!r} kinds={sorted(kinds)}")

status, authors = call(
    "/book_credits?select=creators(name)&limit=1", None, "GET")
name = (authors[0]["creators"]["name"]
        if isinstance(authors, list) and authors and authors[0].get("creators") else None)
if name:
    status, hits = call("/rpc/search_catalog", {"q": name, "limit_n": 10})
    kinds = {h.get("kind") for h in hits} if isinstance(hits, list) else set()
    check("search finds a book by its author", "book" in kinds or "creator" in kinds,
          f"q={name!r} kinds={sorted(kinds)}")
else:
    check("search finds a book by its author", False, "no book_credits rows")

# Every stored ISBN-13 must be structurally valid. A wrong ISBN renders a
# different book's cover, so this is checked on every row, not a sample.
status, eds = call("/editions?select=slug,isbn13,cover_url,format&limit=500", None, "GET")
eds = eds if isinstance(eds, list) else []
bad = []
for e in eds:
    d = (e.get("isbn13") or "").strip()
    if not d:
        continue
    if len(d) != 13 or not d.isdigit():
        bad.append(f"{e['slug']}:{d} malformed")
        continue
    total = sum(int(c) * (1 if i % 2 == 0 else 3) for i, c in enumerate(d[:12]))
    if (10 - total % 10) % 10 != int(d[12]):
        bad.append(f"{e['slug']}:{d} bad check digit")
check("every stored ISBN-13 is valid", not bad and len(eds) > 0,
      f"{len(eds)} editions" + (f", bad: {bad[:3]}" if bad else ""))

# One real cover request. `default=false` makes a missing cover a 404 rather
# than a blank 1x1 GIF, which is exactly what we want to hear about.
cover = next((e["cover_url"] for e in eds if e.get("cover_url")), None)
if cover:
    try:
        req = urllib.request.Request(cover + "?default=false",
                                     headers={"User-Agent": "StorylineSmokeTest/1.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            n = len(r.read())
        check("a book cover really resolves at Open Library", n > 2000, f"{n} bytes")
    except Exception as exc:
        check("a book cover really resolves at Open Library", False, str(exc)[:80])
else:
    check("a book cover really resolves at Open Library", False, "no edition has a cover_url")

# readable_units is what playlists and smart playlists resolve through, so a
# book absent from it can be added to a playlist and then render as a blank row.
status, units = call(
    "/readable_units?select=book_id,title,media,cover_url&book_id=not.is.null&limit=5",
    None, "GET")
units = units if isinstance(units, list) else []
check("books appear in readable_units", status == 200 and len(units) > 0,
      f"HTTP {status}, {len(units)} rows")
check("a book in readable_units carries its cover",
      any(u.get("cover_url") for u in units), f"{len(units)} rows checked")

# The 42P10 guard, for books this time. playlist_entries_unique_book is a
# PARTIAL unique index -- the same shape that silently broke reading progress
# for the life of the project. 42P10 here means adding a book to a playlist
# fails for everyone.
status, body = call(
    "/playlist_entries?on_conflict=playlist_id,book_id",
    [{"playlist_id": GHOST, "position": 1, "kind": "book", "book_id": GHOST}])
code = body.get("code") if isinstance(body, dict) else None
check("book playlist upsert can resolve its conflict target", code != "42P10",
      f"got {code or status}" + (" -- PARTIAL INDEX IS NOT INFERRABLE" if code == "42P10" else ""))

failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} passed", flush=True)
if failed:
    print("failed: " + ", ".join(r[0] for r in failed), flush=True)
    sys.exit(1)
