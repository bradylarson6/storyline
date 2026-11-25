#!/usr/bin/env python3
"""
Harvest the Metron catalog into newline-delimited JSON on local disk.

Why a harvest step at all: Metron rate-limits at 20 requests/minute (burst) and
5000/day (sustained), so ingestion has to be paced and resumable. Harvesting to
disk first means a failed load can be retried without re-spending the quota.

Credentials: none are read here. metron.cloud requests are authenticated by the
session's network proxy, which injects the stored HTTP Basic credential. Nothing
secret is ever written to disk or to the repo.

Usage:
  harvest_metron.py series            # all series list pages  (~182 requests)
  harvest_metron.py issues           # issue lists for selected series
  harvest_metron.py detail           # series detail for selected series
"""
import json, os, sys, time, urllib.error, urllib.request

OUT = os.environ.get("HARVEST_DIR", "/home/user/storyline/data/metron")
API = "https://metron.cloud/api"
# 20/min burst; stay well under it.
SLEEP = float(os.environ.get("HARVEST_SLEEP", "3.6"))
UA = "Storyline/0.1 (catalog ingestion; contact via repository owner)"

os.makedirs(OUT, exist_ok=True)


def get(url, tries=5):
    for n in range(tries):
        req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429:
                wait = int(e.headers.get("Retry-After", 65))
                print(f"  429, sleeping {wait}s", flush=True)
                time.sleep(wait)
                continue
            if e.code in (500, 502, 503, 504):
                time.sleep(5 * (n + 1))
                continue
            raise
        except Exception as ex:
            print(f"  retry {n+1}: {ex}", flush=True)
            time.sleep(5 * (n + 1))
    raise SystemExit(f"gave up on {url}")


def paged(path, writer, label):
    """Walk every page of a list endpoint, writing each result row."""
    url = f"{API}/{path}"
    n = 0
    page = 0
    while url:
        page += 1
        d = get(url)
        for row in d["results"]:
            writer(row)
            n += 1
        print(f"  {label} page {page}: {n}/{d['count']}", flush=True)
        url = d.get("next")
        if url:
            time.sleep(SLEEP)
    return n


def harvest_series():
    path = f"{OUT}/series.ndjson"
    with open(path, "w") as f:
        total = paged("series/?page=1", lambda r: f.write(json.dumps(r) + "\n"), "series")
    print(f"wrote {total} series -> {path}", flush=True)


# Series we want full per-issue data (and therefore real cover art) for.
# Keyword-driven so it is auditable and so the journeys' series are all covered.
KEYWORDS = [
    # Star Wars
    "star wars", "darth vader", "darth maul", "doctor aphra", "obi-wan",
    "knights of the old republic", "the old republic", "clone wars", "high republic",
    "bounty hunters", "han solo", "lando", "poe dameron", "vader down",
    # Doom / Fantastic Four / Secret Wars
    "fantastic four", "doctor doom", "books of doom", "infamous iron man",
    "secret wars", "avengers", "new avengers", "ff ", "infinity",
    # Marvel beginner spine
    "ultimate spider-man", "hawkeye", "ms. marvel", "daredevil", "vision",
    "black panther", "immortal hulk", "thor", "silver surfer", "captain marvel",
]
MAX_ISSUES = 220  # skip giant runs we'd never page through


def selected_series():
    rows = []
    with open(f"{OUT}/series.ndjson") as f:
        for line in f:
            r = json.loads(line)
            name = (r.get("series") or "").lower()
            if any(k in name for k in KEYWORDS):
                if (r.get("issue_count") or 0) <= MAX_ISSUES:
                    rows.append(r)
    # Deterministic order so a resumed run is stable.
    rows.sort(key=lambda r: r["id"])
    return rows


def harvest_issues():
    sel = selected_series()
    print(f"{len(sel)} series selected for per-issue harvest", flush=True)
    path = f"{OUT}/issues.ndjson"
    done = set()
    if os.path.exists(path):
        with open(path) as f:
            for line in f:
                try:
                    done.add(json.loads(line)["series"]["id"])
                except Exception:
                    pass
        print(f"  resuming; {len(done)} series already harvested", flush=True)
    with open(path, "a") as f:
        for i, s in enumerate(sel, 1):
            if s["id"] in done:
                continue
            url = f"{API}/issue/?series_id={s['id']}&page=1"
            while url:
                d = get(url)
                for row in d["results"]:
                    f.write(json.dumps(row) + "\n")
                url = d.get("next")
                if url:
                    time.sleep(SLEEP)
            f.flush()
            print(f"  [{i}/{len(sel)}] {s['series']} ({s.get('issue_count')} issues)", flush=True)
            time.sleep(SLEEP)
    print(f"issue harvest complete -> {path}", flush=True)


def harvest_detail():
    """Series detail adds description, status, genres and associated volumes."""
    sel = selected_series()
    path = f"{OUT}/series_detail.ndjson"
    done = set()
    if os.path.exists(path):
        with open(path) as f:
            for line in f:
                try:
                    done.add(json.loads(line)["id"])
                except Exception:
                    pass
    with open(path, "a") as f:
        for i, s in enumerate(sel, 1):
            if s["id"] in done:
                continue
            f.write(json.dumps(get(f"{API}/series/{s['id']}/")) + "\n")
            f.flush()
            if i % 25 == 0:
                print(f"  detail {i}/{len(sel)}", flush=True)
            time.sleep(SLEEP)
    print(f"detail harvest complete -> {path}", flush=True)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "series"
    {"series": harvest_series, "issues": harvest_issues, "detail": harvest_detail}[cmd]()
