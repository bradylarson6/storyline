#!/usr/bin/env python3
"""
Harvest the Metron catalog into newline-delimited JSON on local disk.

Why a harvest step at all: Metron rate-limits at 20 requests/minute (burst) and
5000/day (sustained), so ingestion has to be paced and resumable. Harvesting to
disk first means a failed load can be retried without re-spending the quota.

Credentials: METRON_USERNAME and METRON_PASSWORD, read from the environment or
from a gitignored .env.local at the repo root. Metron authenticates with HTTP
Basic. If neither is set the request is sent unauthenticated, which is correct
inside a container whose network proxy injects the credential. Nothing secret is
written to disk or to the repo.

Usage:
  harvest_metron.py series            # all series list pages  (~182 requests)
  harvest_metron.py issues           # issue lists for selected series
  harvest_metron.py detail           # series detail for selected series
  harvest_metron.py covers           # every series' first issue, for cover art
  harvest_metron.py characters       # every character name + id (~461 requests)
  harvest_metron.py creators         # every creator name + id (~202 requests)
"""
import base64, json, os, sys, time, urllib.error, urllib.request

def _load_env_file(name=".env.local"):
    """Read KEY=VALUE lines from a gitignored env file at the repo root.

    Kept dependency-free on purpose: these scripts must run from a bare
    checkout. Values already present in the real environment win, so CI and
    the cloud container are unaffected.
    """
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
            k, v = k.strip(), v.strip().strip('"').strip("'")
            os.environ.setdefault(k, v)


_load_env_file()

_REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.environ.get("HARVEST_DIR", os.path.join(_REPO, "data", "metron"))
API = "https://metron.cloud/api"
# 20/min burst; stay well under it.
SLEEP = float(os.environ.get("HARVEST_SLEEP", "3.6"))
UA = "Storyline/0.1 (catalog ingestion; contact via repository owner)"
PAGE = 100  # Metron's list page size, used to resume a partial sweep

_USER = os.environ.get("METRON_USERNAME")
_PASS = os.environ.get("METRON_PASSWORD")
if _USER and _PASS:
    _AUTH = "Basic " + base64.b64encode(f"{_USER}:{_PASS}".encode()).decode()
else:
    _AUTH = None  # proxy-injected inside the cloud container

os.makedirs(OUT, exist_ok=True)


def get(url, tries=8):
    for n in range(tries):
        _h = {"Accept": "application/json", "User-Agent": UA}
        if _AUTH:
            _h["Authorization"] = _AUTH
        req = urllib.request.Request(url, headers=_h)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429:
                wait = int(e.headers.get("Retry-After", 65))
                print(f"  429, sleeping {wait}s", flush=True)
                time.sleep(wait)
                continue
            if e.code in (401, 403):
                raise SystemExit(
                    "Metron rejected the credentials (HTTP %d).\n"
                    "Set METRON_USERNAME and METRON_PASSWORD in .env.local "
                    "(gitignored) or in the environment." % e.code)
            if e.code in (500, 502, 503, 504):
                time.sleep(5 * (n + 1))
                continue
            raise
        except Exception as ex:
            # Connection resets happen on long sweeps. Back off further than the
            # HTTP cases: the first cover harvest died at page 86 because 5
            # tries topping out at 25s were not enough, throwing away 86 pages
            # of work. Caps at 120s.
            wait = min(120, 10 * (n + 1))
            print(f"  retry {n+1}/{tries} in {wait}s: {ex}", flush=True)
            time.sleep(wait)
    raise SystemExit(f"gave up on {url}")


def paged(path, writer, label, first_page=1, seen=0):
    """Walk every page of a list endpoint, writing each result row.

    first_page/seen let a failed sweep resume where it stopped instead of
    re-spending the quota on pages already on disk.
    """
    url = f"{API}/{path}"
    n = seen
    page = first_page - 1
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


def harvest_covers():
    """Harvest one cover per series, via every issue numbered 1.

    Why this endpoint: Metron has no series-level image. A series cover has to
    come from one of its issues, and fetching each series' issue list would be
    18,149 requests -- about fifteen hours at the 20/min ceiling, for art we
    want on the very first screen.

    `/issue/?number=1` instead returns every series' first issue in one paged
    sweep: ~17,350 rows at 100 a page, so about 174 requests and ten minutes.
    Each row carries `image` and its `series`, which is all the mapping needs.

    Series whose first issue is not numbered "1" (a #0, an "Alpha", a one-shot)
    are not covered and keep the typographic fallback. That is roughly 4% of the
    catalog, and an honest gap rather than a guessed image.
    """
    path = f"{OUT}/first_issues.ndjson"

    # Resume from whatever is already on disk. The endpoint returns a stable
    # 100 rows a page, so the line count says which page to ask for next. A
    # sweep this long will hit a connection reset sooner or later, and losing
    # ninety pages of quota to it once was enough.
    have = 0
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            have = sum(1 for line in fh if line.strip())
    start = have // PAGE + 1
    if have:
        print(f"  resuming: {have} rows on disk, starting at page {start}", flush=True)

    with open(path, "a" if have else "w") as f:
        total = paged(f"issue/?number=1&page={start}",
                      lambda r: f.write(json.dumps(r) + "\n"), "first issues",
                      first_page=start, seen=have)
    print(f"wrote {total} first issues -> {path}", flush=True)


def _resumable(endpoint, filename, label):
    """Page a list endpoint into ndjson, resuming from whatever is on disk.

    Same shape as the cover harvest: these sweeps run for tens of minutes and
    a dropped connection partway through must not cost the whole run.
    """
    path = f"{OUT}/{filename}"
    have = 0
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            have = sum(1 for line in fh if line.strip())
    start = have // PAGE + 1
    if have:
        print(f"  resuming: {have} rows on disk, starting at page {start}", flush=True)
    with open(path, "a" if have else "w") as f:
        total = paged(f"{endpoint}/?page={start}",
                      lambda r: f.write(json.dumps(r) + "\n"), label,
                      first_page=start, seen=have)
    print(f"wrote {total} {label} -> {path}", flush=True)


def harvest_characters():
    """Every character Metron knows, for search.

    The list endpoint carries only id and name -- no image, no aliases. Those
    live on the per-character detail endpoint, which would be 46,036 requests,
    so they are left unknown rather than guessed. Names alone are still what
    search needs: "Doctor Doom" currently matches nothing at all.
    """
    _resumable("character", "characters.ndjson", "characters")


def harvest_creators():
    """Every creator Metron knows, for search and credits."""
    _resumable("creator", "creators.ndjson", "creators")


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
    {"series": harvest_series, "issues": harvest_issues,
     "detail": harvest_detail, "covers": harvest_covers,
     "characters": harvest_characters, "creators": harvest_creators}[cmd]()
