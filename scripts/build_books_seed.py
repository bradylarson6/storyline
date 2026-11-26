#!/usr/bin/env python3
"""
Build the verified books/editions seed from Open Library.

Input:  data/catalog/research/books_targets.json -- the curated list. Those
        records hold EDITORIAL fields only (slug, expected title, expected
        author, genres, universe, spoiler-free description). No facts.
Output: data/catalog/{books,editions,book_series,creators,genres,publishers}.json

Everything factual -- the real title and subtitle, the author's canonical name,
the first publication year, the edition's publisher, date, page count and
ISBN-13 -- is read from Open Library in this run and cited. Nothing is recalled.

Why Open Library: it needs no API key, and it is the one cover source we may
hotlink (AGENTS.md section 3). `covers.openlibrary.org/b/isbn/<isbn13>-L.jpg`
is the whole reason an ISBN is worth having here.

Three checks must pass before a book ships. All three are HTTP, not belief:

  1. the chosen edition's ISBN-13 resolves at openlibrary.org/isbn/<isbn>.json
     AND resolves to that same edition key -- so the number we store is the
     number for the book we describe, not a near neighbour;
  2. covers.openlibrary.org returns a real image for that ISBN (default=false,
     so a missing cover 404s rather than returning a blank GIF);
  3. the work's title and author, as Open Library spells them, still match the
     target after normalisation.

A target that fails any check is dropped and listed in the report. A wrong ISBN
renders a stranger's book, so a shorter file is always the right trade.

Open Library asks for 1 request/second anonymous; RATE enforces that globally.
Responses are cached under data/catalog/research/.ol-cache so a re-run costs
nothing and the picks stay reproducible.

Usage:
  python3 scripts/build_books_seed.py            # build from cache + network
  python3 scripts/build_books_seed.py --no-cache # ignore the cache
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import date

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATALOG = os.path.join(REPO, "data", "catalog")
RESEARCH = os.path.join(CATALOG, "research")
CACHE = os.path.join(RESEARCH, ".ol-cache")
TARGETS = os.path.join(RESEARCH, "books_targets.json")

OL = "https://openlibrary.org"
COVERS = "https://covers.openlibrary.org/b/isbn"
UA = "StorylineSeedBuilder/1.0 (reading-list app; contact via repository)"
RETRIEVED = date.today().isoformat()
RATE = 1.05  # seconds between requests; Open Library asks for <=1/s anonymous

_last_call = [0.0]


def _throttle() -> None:
    gap = time.monotonic() - _last_call[0]
    if gap < RATE:
        time.sleep(RATE - gap)
    _last_call[0] = time.monotonic()


def _cache_path(url: str) -> str:
    return os.path.join(CACHE, hashlib.sha1(url.encode()).hexdigest() + ".json")


def get_json(url: str, use_cache: bool = True) -> dict | None:
    """GET a JSON document, cached on disk. None on any failure."""
    path = _cache_path(url)
    if use_cache and os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    _throttle()
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=40) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                final = resp.geturl()
            os.makedirs(CACHE, exist_ok=True)
            with open(path, "w", encoding="utf-8") as fh:
                json.dump({"_url": final, **body} if isinstance(body, dict) else body, fh)
            return {"_url": final, **body} if isinstance(body, dict) else body
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(2 + 3 * attempt)
        except Exception:
            time.sleep(2 + 3 * attempt)
    return None


def cover_bytes(isbn13: str, use_cache: bool = True) -> int:
    """Size of the real cover image for this ISBN, or 0 if there is none.

    `default=false` is what makes a missing cover a 404 instead of a 1x1 GIF.
    """
    url = f"{COVERS}/{isbn13}-L.jpg?default=false"
    marker = _cache_path("COVERSIZE:" + url)
    if use_cache and os.path.exists(marker):
        with open(marker, encoding="utf-8") as fh:
            return int(json.load(fh)["size"])
    _throttle()
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    size = 0
    try:
        with urllib.request.urlopen(req, timeout=40) as resp:
            size = len(resp.read())
    except Exception:
        size = 0
    os.makedirs(CACHE, exist_ok=True)
    with open(marker, "w", encoding="utf-8") as fh:
        json.dump({"size": size}, fh)
    return size


# --------------------------------------------------------------------------- #
# normalisation                                                               #
# --------------------------------------------------------------------------- #

def fold(s: str) -> str:
    """Casefold, strip accents and punctuation: for comparison only."""
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.lower().replace("&", " and ")
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def slugify(s: str) -> str:
    """Match the publisher slugs already in the database (Metron import)."""
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r"[^A-Za-z0-9 ]+", " ", s.lower())
    return re.sub(r"\s+", "-", s.strip())


def initials_form(name: str) -> str:
    """"j r r tolkien" and "jrr tolkien" compare equal."""
    return re.sub(r"\b([a-z]) (?=[a-z]\b)", r"\1", fold(name))


MONTHS = {m: i + 1 for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july",
     "august", "september", "october", "november", "december"])}
MONTHS.update({m[:3]: i for m, i in list(MONTHS.items())})
MONTHS["sept"] = 9


def parse_ol_date(raw: str | None) -> tuple[str | None, str]:
    """Open Library publish_date is free text. Return (ISO date, precision).

    Never interpolates: a month-only date becomes the 1st with precision
    'month', a year-only date the 1st of January with precision 'year'.
    """
    if not raw:
        return None, "unknown"
    s = str(raw).strip()
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return s, "day"
    m = re.fullmatch(r"(\d{4})-(\d{2})", s)
    if m:
        return f"{m[1]}-{m[2]}-01", "month"
    # "Aug 25, 2018" / "August 2018" / "25 August 2018"
    words = re.findall(r"[A-Za-z]+|\d+", s)
    mon = next((MONTHS[w.lower()] for w in words if w.lower() in MONTHS), None)
    year = next((int(w) for w in words if re.fullmatch(r"\d{4}", w)), None)
    day = next((int(w) for w in words if re.fullmatch(r"\d{1,2}", w)), None)
    if year and mon and day and 1 <= day <= 31:
        return f"{year:04d}-{mon:02d}-{day:02d}", "day"
    if year and mon:
        return f"{year:04d}-{mon:02d}-01", "month"
    if year:
        return f"{year:04d}-01-01", "year"
    return None, "unknown"


def isbn13_ok(raw: str | None) -> str | None:
    """13 digits with a valid check digit, or None."""
    if not raw:
        return None
    d = re.sub(r"[^0-9]", "", str(raw))
    if len(d) != 13:
        return None
    total = sum(int(c) * (1 if i % 2 == 0 else 3) for i, c in enumerate(d[:12]))
    return d if (10 - total % 10) % 10 == int(d[12]) else None


# --------------------------------------------------------------------------- #
# Open Library lookups                                                        #
# --------------------------------------------------------------------------- #

PRINT_FORMATS = (
    "hardcover", "paperback", "mass market paperback", "trade paperback",
    "library binding", "", "softcover", "paperback / softback",
)
AUDIO_HINTS = ("audio", "cd", "cassette", "mp3")


def find_work(target: dict, use_cache: bool) -> dict | None:
    """The Open Library work whose title and author match the target."""
    q = urllib.parse.urlencode({
        "title": target["title"],
        "author": target["author"],
        "fields": "key,title,subtitle,author_name,author_key,first_publish_year,language",
        "limit": "12",
    })
    res = get_json(f"{OL}/search.json?{q}", use_cache)
    if not res or not res.get("docs"):
        return None

    want_t, want_a = fold(target["title"]), initials_form(target["author"])
    best = None
    for doc in res["docs"]:
        got_t = fold(doc.get("title", ""))
        authors = [initials_form(a) for a in (doc.get("author_name") or [])]
        if not any(want_a == a or want_a in a or a in want_a for a in authors):
            continue
        # The target title must be the work's title or a leading part of it:
        # Open Library prefixes franchise titles ("Star Wars - Thrawn").
        exact = got_t == want_t
        contained = want_t in got_t
        if not (exact or contained):
            continue
        score = (2 if exact else 0) + (1 if doc.get("first_publish_year") else 0)
        # shorter titles are closer to the plain work
        score -= len(got_t) / 500.0
        if best is None or score > best[0]:
            best = (score, doc)
    return best[1] if best else None


def pick_editions(work_key: str, target: dict, use_cache: bool) -> tuple[dict | None, dict | None]:
    """(print edition, audio edition) for a work, best English candidates first."""
    res = get_json(f"{OL}{work_key}/editions.json?limit=500", use_cache)
    entries = (res or {}).get("entries") or []
    want_t = fold(target["title"])

    def english(e: dict) -> bool:
        langs = [l.get("key", "") for l in (e.get("languages") or [])]
        if langs:
            return "/languages/eng" in langs
        return False  # no language recorded: not good enough to claim English

    def is_audio(e: dict) -> bool:
        fmt = (e.get("physical_format") or "").lower()
        pub = " ".join(e.get("publishers") or []).lower()
        return any(h in fmt for h in AUDIO_HINTS) or "audio" in pub

    def score(e: dict, audio: bool) -> float:
        isbn = next((i for i in (e.get("isbn_13") or []) if isbn13_ok(i)), None)
        if not isbn or not e.get("covers"):
            return -1
        fmt = (e.get("physical_format") or "").lower()
        if audio != is_audio(e):
            return -1
        if not audio and fmt and fmt not in PRINT_FORMATS:
            return -1
        s = 0.0
        s += 40 if english(e) else 0
        s += 12 if e.get("publishers") else 0
        s += 10 if e.get("number_of_pages") else 0
        s += 8 if e.get("publish_date") else 0
        s += 6 if fmt in ("hardcover", "paperback", "trade paperback") else 0
        s += 4 if want_t in fold(e.get("title", "")) else 0
        return s

    def best(audio: bool) -> dict | None:
        ranked = sorted(
            ((score(e, audio), e) for e in entries),
            key=lambda p: p[0], reverse=True,
        )
        return ranked[0][1] if ranked and ranked[0][0] > 0 and english(ranked[0][1]) else None

    return best(False), best(True)


def verify_isbn(isbn13: str, edition_key: str, use_cache: bool) -> bool:
    """openlibrary.org/isbn/<isbn>.json must resolve to this very edition."""
    doc = get_json(f"{OL}/isbn/{isbn13}.json", use_cache)
    return bool(doc) and doc.get("key") == edition_key


# --------------------------------------------------------------------------- #
# build                                                                       #
# --------------------------------------------------------------------------- #

GENRE_NAMES = {
    "science-fiction": "Science Fiction", "fantasy": "Fantasy",
    "superhero": "Superhero", "mystery": "Mystery", "history": "History",
    "biography": "Biography", "memoir": "Memoir", "business": "Business",
    "finance": "Finance", "personal-development": "Personal Development",
    "psychology": "Psychology", "technology": "Technology",
    "science": "Science", "politics": "Politics",
}
NONFICTION_GENRES = {
    "history", "biography", "memoir", "business", "finance",
    "personal-development", "psychology", "technology", "science", "politics",
}
SERIES_NAMES = {
    "thrawn-canon": ("Thrawn", "star-wars", "canon"),
    "the-thrawn-trilogy": ("The Thrawn Trilogy", "star-wars", "legends"),
    "the-lord-of-the-rings": ("The Lord of the Rings", None, None),
}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-cache", action="store_true")
    args = ap.parse_args()
    use_cache = not args.no_cache

    with open(TARGETS, encoding="utf-8") as fh:
        targets = json.load(fh)

    books, editions, creators, publishers = [], [], {}, {}
    genres, series_rows = {}, {}
    report, dropped = [], []

    for t in targets:
        slug = t["slug"]
        work = find_work(t, use_cache)
        if not work:
            dropped.append((slug, "no Open Library work matched title + author"))
            continue
        work_key = work["key"]
        print_ed, audio_ed = pick_editions(work_key, t, use_cache)
        if not print_ed:
            dropped.append((slug, f"no English edition with ISBN-13 and cover ({work_key})"))
            continue

        isbn = next((i for i in (print_ed.get("isbn_13") or []) if isbn13_ok(i)), None)
        ed_key = print_ed["key"]
        if not verify_isbn(isbn, ed_key, use_cache):
            dropped.append((slug, f"ISBN {isbn} does not resolve to {ed_key}"))
            continue
        size = cover_bytes(isbn, use_cache)
        if size < 2000:
            dropped.append((slug, f"no cover image for ISBN {isbn} ({size} bytes)"))
            continue

        author_name = (work.get("author_name") or [t["author"]])[0]
        author_key = (work.get("author_key") or [None])[0]
        author_slug = slugify(author_name)
        creators.setdefault(author_slug, {
            "slug": author_slug,
            "name": author_name,
            "sort_name": None,
            "sources": [{
                "name": "Open Library",
                "url": f"{OL}/authors/{author_key}" if author_key else f"{OL}{work_key}",
                "retrieved": RETRIEVED,
            }],
            "confidence": "verified",
        })

        gs = t.get("genres") or []
        for g in gs:
            genres.setdefault(g, {"slug": g, "name": GENRE_NAMES.get(g, g.replace("-", " ").title()),
                                  "is_fiction": g not in NONFICTION_GENRES})

        fpy = work.get("first_publish_year")
        first_published = f"{int(fpy):04d}-01-01" if fpy else None
        is_fiction = t.get("is_fiction")
        if is_fiction is None:
            is_fiction = not any(g in NONFICTION_GENRES for g in gs) if gs else None

        ser = t.get("book_series")
        if ser and ser in SERIES_NAMES:
            name, uni, cont = SERIES_NAMES[ser]
            row = series_rows.setdefault(ser, {
                "slug": ser, "name": name, "media": "book",
                "universe": uni, "continuity": cont,
                "status": "completed", "volumes": 0,
                "sources": [], "confidence": "verified",
            })
            row["volumes"] += 1

        sources = [
            {"name": "Open Library", "url": f"{OL}{work_key}", "retrieved": RETRIEVED},
            {"name": "Open Library", "url": f"{OL}{ed_key}", "retrieved": RETRIEVED},
        ]
        books.append({
            "slug": slug,
            "title": work.get("title") or t["title"],
            "subtitle": work.get("subtitle"),
            "media": t.get("media", "book"),
            "book_series": ser,
            "series_position": t.get("series_position"),
            "universe": t.get("universe"),
            "continuity": t.get("continuity"),
            "first_published": first_published,
            "date_precision": "year" if first_published else "unknown",
            "description": t.get("description"),
            "is_fiction": is_fiction,
            "language": "en",
            "credits": [{"creator": author_slug, "role": "author"}],
            "genres": gs,
            "sources": sources,
            "confidence": "verified",
        })

        for e, fmt in ((print_ed, None), (audio_ed, "audiobook")):
            if not e:
                continue
            e_isbn = next((i for i in (e.get("isbn_13") or []) if isbn13_ok(i)), None)
            if not e_isbn:
                continue
            if fmt == "audiobook":
                if not verify_isbn(e_isbn, e["key"], use_cache):
                    report.append(f"  note {slug}: audio ISBN {e_isbn} did not resolve, skipped")
                    continue
                if cover_bytes(e_isbn, use_cache) < 2000:
                    report.append(f"  note {slug}: audio ISBN {e_isbn} has no cover, skipped")
                    continue
            pub_name = (e.get("publishers") or [None])[0]
            pub_slug = slugify(pub_name) if pub_name else None
            if pub_slug:
                publishers.setdefault(pub_slug, {"slug": pub_slug, "name": pub_name})
            pdate, prec = parse_ol_date(e.get("publish_date"))
            phys = (e.get("physical_format") or "").lower()
            if fmt == "audiobook":
                ed_format = "audiobook"
            elif "hardcover" in phys or "library binding" in phys:
                ed_format = "hardcover"
            else:
                ed_format = "paperback"
            editions.append({
                "slug": f"{slug}-{ed_format.replace('_', '-')}",
                "book_slug": slug,
                "book_series": ser,
                "title": e.get("title") or (work.get("title") or t["title"]),
                "format": ed_format,
                "publisher": pub_slug,
                "isbn13": e_isbn,
                "isbn10": next((i for i in (e.get("isbn_10") or []) if i), None),
                "publication_date": pdate,
                "date_precision": prec,
                "page_count": e.get("number_of_pages") if fmt is None else None,
                "audio_seconds": None,
                "language": "en",
                "cover_url": f"{COVERS}/{e_isbn}-L.jpg",
                "sources": [{"name": "Open Library", "url": f"{OL}{e['key']}", "retrieved": RETRIEVED}],
                "confidence": "verified",
            })
            report.append(
                f"  {slug:<42} {ed_format:<9} {e_isbn}  {pub_name or '(publisher unknown)'}"
                f"  {e.get('publish_date') or '(no date)'}"
            )

    # A one-volume "series" is not a series; drop those and null the links.
    thin = {s for s, r in series_rows.items() if r["volumes"] < 2}
    for s in thin:
        del series_rows[s]
    for b in books:
        if b["book_series"] in thin:
            b["book_series"], b["series_position"] = None, None
    for e in editions:
        if e["book_series"] in thin:
            e["book_series"] = None

    for r in series_rows.values():
        r["issue_count"] = None  # volume counts are not issue counts
        r["sources"] = [{"name": "Open Library", "url": OL, "retrieved": RETRIEVED}]
        del r["volumes"]

    out = {
        "books.json": books,
        "editions.json": editions,
        "book_series.json": sorted(series_rows.values(), key=lambda r: r["slug"]),
        "creators.json": sorted(creators.values(), key=lambda r: r["slug"]),
        "genres.json": sorted(genres.values(), key=lambda r: r["slug"]),
        "publishers.json": sorted(publishers.values(), key=lambda r: r["slug"]),
    }
    for name, rows in out.items():
        with open(os.path.join(CATALOG, name), "w", encoding="utf-8") as fh:
            json.dump(rows, fh, indent=2, ensure_ascii=False)
            fh.write("\n")

    print(f"\n{len(books)} books, {len(editions)} editions, "
          f"{len(out['book_series.json'])} book series, {len(creators)} creators, "
          f"{len(publishers)} publishers\n")
    print("verified editions (slug, format, ISBN-13, publisher, publisher date):")
    for line in report:
        print(line)
    if dropped:
        print(f"\ndropped {len(dropped)} target(s) -- nothing unverified ships:")
        for slug, why in dropped:
            print(f"  {slug:<42} {why}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
