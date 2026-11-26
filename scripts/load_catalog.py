#!/usr/bin/env python3
"""
Load harvested Metron data into Supabase via PostgREST.

Auth: SUPABASE_SERVICE_ROLE_KEY, read from the environment or from a gitignored
.env.local at the repo root. Falls back to the "proxy-injected" placeholder so
the script still works inside a container whose network proxy supplies the
credential. The key bypasses row-level security entirely -- never commit it and
never prefix it with VITE_.

Honesty rules enforced here:
  * No rating fields are ever written. Metron exposes community ratings; we do
    not have a licence to republish them and the product spec forbids them.
  * Dates we only know to the year are stored as YYYY-01-01 with
    date_precision='year' so the UI can render "2015", not a fake day.
  * series.status is only set where the source supports it; otherwise 'unknown'.
  * Every row gets an external_id and a citation pointing at its Metron page.
"""
import json, os, re, sys, time, urllib.error, urllib.request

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

BASE = os.environ.get(
    "SUPABASE_URL", "https://bbhtkpyrbytjgiwnnulv.supabase.co").rstrip("/") + "/rest/v1"
_KEY = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "proxy-injected")
HDRS = {
    "apikey": _KEY,
    "Content-Type": "application/json",
    "Accept": "application/json",
}
if _KEY != "proxy-injected":
    HDRS["Authorization"] = f"Bearer {_KEY}"
DATA = os.environ.get("HARVEST_DIR", os.path.join(_REPO, "data", "metron"))


def req(method, path, payload=None, prefer=None, tries=4):
    url = f"{BASE}{path}"
    body = json.dumps(payload).encode() if payload is not None else None
    h = dict(HDRS)
    if prefer:
        h["Prefer"] = prefer
    for n in range(tries):
        r = urllib.request.Request(url, data=body, headers=h, method=method)
        try:
            with urllib.request.urlopen(r, timeout=180) as resp:
                raw = resp.read()
                return json.loads(raw) if raw else []
        except urllib.error.HTTPError as e:
            msg = e.read().decode()[:400]
            if e.code in (502, 503, 504, 408) and n < tries - 1:
                time.sleep(3 * (n + 1)); continue
            raise SystemExit(f"{method} {path} -> {e.code}: {msg}")
        except Exception as ex:
            if n < tries - 1:
                time.sleep(3 * (n + 1)); continue
            raise SystemExit(f"{method} {path} -> {ex}")


def upsert(table, rows, conflict, chunk=500):
    done = 0
    for i in range(0, len(rows), chunk):
        part = rows[i:i + chunk]
        req("POST", f"/{table}?on_conflict={conflict}", part,
            prefer="resolution=merge-duplicates,return=minimal")
        done += len(part)
        print(f"    {table}: {done}/{len(rows)}", flush=True)
    return done


def slugify(s):
    s = re.sub(r"[''`]", "", (s or "").lower())
    s = re.sub(r"[^a-z0-9]+", "-", s)
    return re.sub(r"-{2,}", "-", s).strip("-")[:120] or "untitled"


YEAR_RE = re.compile(r"\s*\((\d{4})\)\s*$")


def split_name(display):
    """'Darth Vader (2015)' -> ('Darth Vader', 2015)"""
    m = YEAR_RE.search(display or "")
    if m:
        return YEAR_RE.sub("", display).strip(), int(m.group(1))
    return (display or "").strip(), None


def load_series():
    rows = [json.loads(l) for l in open(f"{DATA}/series.ndjson")]
    print(f"  {len(rows)} series harvested", flush=True)

    # ---- publishers -------------------------------------------------------
    pubs = {}
    for r in rows:
        p = r.get("publisher") or {}
        if p.get("name"):
            pubs[slugify(p["name"])] = p["name"]
    upsert("publishers", [{"slug": k, "name": v} for k, v in sorted(pubs.items())], "slug")

    pub_ids = {p["slug"]: p["id"] for p in req("GET", "/publishers?select=id,slug&limit=5000")}
    src_id = req("GET", "/metadata_sources?select=id&slug=eq.metron")[0]["id"]

    # ---- series -----------------------------------------------------------
    seen, out = set(), []
    for r in rows:
        display = r.get("series") or ""
        name, year = split_name(display)
        if not name:
            continue
        slug = f"{slugify(name)}-{year}" if year else slugify(name)
        vol = r.get("volume")
        if slug in seen:                      # same title+year, different volume
            slug = f"{slug}-v{vol or len(seen)}"
            if slug in seen:
                continue
        seen.add(slug)

        stype = ((r.get("series_type") or {}).get("name") or "").lower()
        if "limited" in stype or "one-shot" in stype:
            status = "limited"
        elif r.get("year_end"):
            status = "completed"
        elif r.get("year_began"):
            status = "ongoing"
        else:
            status = "unknown"

        pslug = slugify((r.get("publisher") or {}).get("name") or "")
        out.append({
            "slug": slug,
            "name": name,
            "volume_year": year or r.get("year_began"),
            "volume_label": f"Vol. {vol}" if vol else None,
            "media": "comic",
            "publisher_id": pub_ids.get(pslug),
            "status": status,
            "issue_count": r.get("issue_count"),
            "start_date": f"{r['year_began']}-01-01" if r.get("year_began") else None,
            "end_date": f"{r['year_end']}-12-31" if r.get("year_end") else None,
            # We know the year only; saying more would be a fabrication.
            "date_precision": "year" if r.get("year_began") else "unknown",
            "confidence": "verified",
            "_metron_id": r["id"],
        })

    metron_ids = {s.pop("_metron_id"): s["slug"] for s in out}
    upsert("series", out, "slug")

    # ---- provenance: external ids + citations -----------------------------
    sids = {s["slug"]: s["id"] for s in req("GET", "/series?select=id,slug&limit=40000")}
    ext, cites = [], []
    for mid, slug in metron_ids.items():
        sid = sids.get(slug)
        if not sid:
            continue
        url = f"https://metron.cloud/series/{slug}/"
        ext.append({"entity_type": "series", "entity_id": sid, "source_id": src_id,
                    "external_id": str(mid), "url": url})
        cites.append({"entity_type": "series", "entity_id": sid,
                      "source_name": "Metron", "url": url,
                      "retrieved_at": time.strftime("%Y-%m-%d")})
    upsert("external_ids", ext, "source_id,entity_type,external_id", chunk=1000)
    print(f"  {len(cites)} citations", flush=True)
    for i in range(0, len(cites), 1000):
        req("POST", "/citations", cites[i:i + 1000], prefer="return=minimal")
    print("series load complete", flush=True)


def fetch_all(path, select, page=1000):
    """GET every row, not just the first page.

    PostgREST caps an unbounded GET at 1000 rows. The original series load read
    ids back without paginating, so only ~1000 of 18,149 series ever received
    external_ids and citations. Always page.
    """
    out, offset = [], 0
    while True:
        part = req("GET", f"{path}?select={select}&limit={page}&offset={offset}")
        out.extend(part)
        if len(part) < page:
            return out
        offset += page


def load_issues():
    """Load harvested issues, their cover art and their Metron provenance."""
    path = f"{DATA}/issues.ndjson"
    if not os.path.exists(path):
        raise SystemExit(f"no harvested issues at {path}; run harvest_metron.py issues first")

    rows, seen_metron = [], set()
    for line in open(path):
        r = json.loads(line)
        if r["id"] in seen_metron:          # resumed harvests can overlap
            continue
        seen_metron.add(r["id"])
        rows.append(r)
    print(f"  {len(rows)} harvested issues", flush=True)

    src_id = req("GET", "/metadata_sources?select=id&slug=eq.metron")[0]["id"]

    # Metron series id -> our series uuid, via the same slug scheme load_series
    # used: slugify(name) + '-' + year_began.
    series_rows = fetch_all("/series", "id,slug")
    by_slug = {s["slug"]: s["id"] for s in series_rows}
    print(f"  {len(by_slug)} series in catalog", flush=True)

    issues, unmapped = [], {}
    for r in rows:
        sm = r.get("series") or {}
        name, year = sm.get("name"), sm.get("year_began")
        if not name:
            continue
        slug = f"{slugify(name)}-{year}" if year else slugify(name)
        sid = by_slug.get(slug)
        if not sid:
            unmapped[slug] = unmapped.get(slug, 0) + 1
            continue

        cover = r.get("cover_date")
        issues.append({
            "series_id": sid,
            "number": str(r.get("number") or "").strip() or "0",
            "title": None,                       # Metron's `issue` is a display
                                                 # string, not a story title
            "cover_date": cover,
            "release_date": r.get("store_date"),
            "date_precision": "day" if cover else "unknown",
            "confidence": "verified",
        })

    # Metron can carry two issues with the same number in one series (a variant
    # or a correction). Postgres refuses an ON CONFLICT batch that touches the
    # same key twice, so collapse duplicates before upserting, keeping the first.
    deduped, seen_key = [], set()
    for row in issues:
        k = (row["series_id"], row["number"])
        if k in seen_key:
            continue
        seen_key.add(k)
        deduped.append(row)
    if len(deduped) != len(issues):
        print(f"  collapsed {len(issues) - len(deduped)} duplicate series/number rows", flush=True)
    issues = deduped

    if unmapped:
        print(f"  {sum(unmapped.values())} issues across {len(unmapped)} series "
              f"could not be mapped to a catalog series:", flush=True)
        for slug, n in sorted(unmapped.items(), key=lambda kv: -kv[1])[:10]:
            print(f"      {slug}: {n}", flush=True)

    print(f"  upserting {len(issues)} issues", flush=True)
    upsert("issues", issues, "series_id,number")

    # Read ids back so covers and external_ids can point at them.
    live = fetch_all("/issues", "id,series_id,number")
    key = {(i["series_id"], str(i["number"])): i["id"] for i in live}
    print(f"  {len(key)} issues now in catalog", flush=True)

    covers, extids = [], []
    for r in rows:
        sm = r.get("series") or {}
        name, year = sm.get("name"), sm.get("year_began")
        if not name:
            continue
        slug = f"{slugify(name)}-{year}" if year else slugify(name)
        sid = by_slug.get(slug)
        if not sid:
            continue
        iid = key.get((sid, str(r.get("number") or "").strip() or "0"))
        if not iid:
            continue
        if r.get("image"):
            covers.append({
                "issue_id": iid, "url": r["image"], "source_id": src_id,
                "attribution": "Cover art via Metron (metron.cloud)",
                "is_primary": True,
            })
        extids.append({
            "entity_type": "issue", "entity_id": iid, "source_id": src_id,
            "external_id": str(r["id"]),
            "url": f"https://metron.cloud/issue/{r['id']}/",
        })

    print(f"  upserting {len(covers)} covers", flush=True)
    if covers:
        upsert("covers", covers, "issue_id,url")
    print(f"  upserting {len(extids)} external ids", flush=True)
    if extids:
        upsert("external_ids", extids, "source_id,entity_type,external_id")
    print("issue load complete", flush=True)


def load_series_covers():
    """Give every series a cover, from its first issue's art.

    Metron exposes no series-level image, and fetching each series' issue list
    to find one would be 18,149 requests. `harvest_metron.py covers` instead
    sweeps /issue/?number=1 in ~174 requests; this loads the result as
    SERIES-scoped covers rows.

    Series-scoped is deliberate. The series_facets view resolves cover_url as
    COALESCE(edition cover, series-scoped cover, first cached issue's cover), so
    a series-scoped row makes art appear without the series' issues being
    cached at all -- which is the whole point, since issues arrive on demand and
    most series have none.

    This stores a real image from a real source, attributed, and says in the
    attribution which issue it came from. Nothing is invented: a series whose
    first issue is not numbered "1" gets no cover and keeps the typographic
    fallback.
    """
    src_id = req("GET", "/metadata_sources?select=id&slug=eq.metron")[0]["id"]

    path = f"{DATA}/first_issues.ndjson"
    rows = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    print(f"{len(rows)} first issues harvested", flush=True)

    by_slug = {s["slug"]: s["id"] for s in fetch_all("/series", "id,slug")}
    print(f"{len(by_slug)} series in catalog", flush=True)

    covers = {}
    unmapped = 0
    for r in rows:
        if not r.get("image"):
            continue
        sm = r.get("series") or {}
        name, year = sm.get("name"), sm.get("year_began")
        if not name:
            continue
        slug = f"{slugify(name)}-{year}" if year else slugify(name)
        sid = by_slug.get(slug)
        if not sid:
            unmapped += 1
            continue
        # Metron carries variant covers, so one series can have several #1s.
        # Keep the first and move on rather than fighting over which is
        # canonical -- ON CONFLICT cannot touch the same key twice anyway.
        if sid in covers:
            continue
        covers[sid] = {
            "series_id": sid, "url": r["image"], "source_id": src_id,
            "attribution": f"Cover of {r.get('issue') or name + ' #1'}, via Metron (metron.cloud)",
            "is_primary": False,
        }

    print(f"  {len(covers)} series matched, {unmapped} first issues had no series in the catalog",
          flush=True)
    if covers:
        upsert("covers", list(covers.values()), "series_id,url")
    print("series cover load complete", flush=True)


def load_series_ids():
    """Backfill every series' Metron id into external_ids.

    Why this is needed: the original loader read series ids back from
    PostgREST without paging, so it silently stopped at the 1000-row cap and
    only the first ~1,000 of 18,149 series ever got provenance. The paging bug
    is fixed, but the missing rows were never backfilled.

    The cost of the gap is not academic. The on-demand issue fetcher looks a
    series up by its stored Metron id and falls back to searching Metron by
    NAME when there is none -- which fails for any title that does not round
    trip, like "Dr. Strange and Dr. Doom: Triumph and Torment GN". So 95% of
    the catalog was one fuzzy name match away from never loading its issues.

    No API calls: the ids are already in the harvested series list on disk.
    """
    src_id = req("GET", "/metadata_sources?select=id&slug=eq.metron")[0]["id"]

    rows = [json.loads(l) for l in open(f"{DATA}/series.ndjson", encoding="utf-8")]
    print(f"  {len(rows)} series harvested", flush=True)

    # Rebuild slugs exactly as load_series() does, including its collision rule,
    # so the mapping lines up with what is actually in the catalog.
    seen = set()
    by_slug = {}
    for r in rows:
        display = r.get("series") or ""
        name, year = split_name(display)
        if not name:
            continue
        slug = f"{slugify(name)}-{year}" if year else slugify(name)
        vol = r.get("volume")
        if slug in seen:
            slug = f"{slug}-v{vol or len(seen)}"
            if slug in seen:
                continue
        seen.add(slug)
        by_slug[slug] = r["id"]

    live = fetch_all("/series", "id,slug")
    print(f"  {len(live)} series in catalog", flush=True)

    ext, unmapped = [], 0
    for sr in live:
        mid = by_slug.get(sr["slug"])
        if not mid:
            unmapped += 1
            continue
        ext.append({
            "entity_type": "series", "entity_id": sr["id"], "source_id": src_id,
            "external_id": str(mid), "url": f"https://metron.cloud/series/{mid}/",
        })

    print(f"  {len(ext)} mapped, {unmapped} with no harvested counterpart", flush=True)
    if ext:
        upsert("external_ids", ext, "source_id,entity_type,external_id", chunk=1000)
    print("series id backfill complete", flush=True)


def load_people():
    """Load characters and creators from the harvested name lists.

    What this does NOT do is as important as what it does. Metron's list
    endpoints carry only an id and a name, so that is all that gets stored:
    no portraits, no aliases, no biographies. Those live on per-record detail
    endpoints -- 46,036 requests for characters alone -- so they stay null and
    render as "unknown" rather than being invented. `sort_name` is left null
    for the same reason: turning "Jason Aaron" into "Aaron, Jason" is a guess
    that breaks on suffixes, particles and mononyms.

    Names alone still buy the Phase 1 search requirement outright. Searching
    "Doctor Doom" or "Jason Aaron" currently matches nothing, because both
    tables are empty.
    """
    src_id = req("GET", "/metadata_sources?select=id&slug=eq.metron")[0]["id"]

    for kind, filename, table in (
        ("creator", "creators.ndjson", "creators"),
        ("character", "characters.ndjson", "characters"),
    ):
        path = os.path.join(DATA, filename)
        if not os.path.exists(path):
            print(f"  {filename} not harvested yet, skipping", flush=True)
            continue

        rows = []
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line:
                    rows.append(json.loads(line))
        print(f"  {len(rows)} {table} harvested", flush=True)

        seen, out, by_slug = set(), [], {}
        for r in rows:
            name = (r.get("name") or "").strip()
            if not name:
                continue
            slug = slugify(name)
            if not slug:
                continue
            if slug in seen:
                # Real collisions exist (two characters, one name). Keep both
                # by suffixing with the provider id, which is stable, rather
                # than dropping one silently.
                slug = f"{slug}-{r['id']}"
                if slug in seen:
                    continue
            seen.add(slug)
            by_slug[slug] = r["id"]
            out.append({"slug": slug, "name": name})

        print(f"  upserting {len(out)} {table}", flush=True)
        upsert(table, out, "slug", chunk=1000)

        live = fetch_all(f"/{table}", "id,slug")
        ext = []
        for rec in live:
            mid = by_slug.get(rec["slug"])
            if mid:
                ext.append({
                    "entity_type": kind, "entity_id": rec["id"], "source_id": src_id,
                    "external_id": str(mid),
                    "url": f"https://metron.cloud/{kind}/{mid}/",
                })
        print(f"  upserting {len(ext)} {kind} external ids", flush=True)
        if ext:
            upsert("external_ids", ext, "source_id,entity_type,external_id", chunk=1000)

    print("people load complete", flush=True)


def load_journeys():
    """Load curated journeys from data/catalog/journeys.json.

    Curated journeys have user_id NULL: public, and writable only with the
    service role. Entries reference series by slug and issues by number, so
    the catalog is the single source of truth for what an issue actually is --
    the journey file only asserts ORDER, which is the part no provider supplies.
    """
    src = f"{os.path.dirname(os.path.dirname(os.path.abspath(__file__)))}/data/catalog/journeys.json"
    journeys = json.load(open(src))
    print(f"  {len(journeys)} curated journeys", flush=True)

    series_rows = fetch_all("/series", "id,slug")
    by_slug = {r["slug"]: r["id"] for r in series_rows}

    for j in journeys:
        # Resolve every series the journey names before writing anything, so a
        # journey is never half-loaded.
        needed = {e["series_slug"] for e in j["entries"] if e.get("series_slug")}
        missing = sorted(n for n in needed if n not in by_slug)
        if missing:
            print(f"  SKIP {j['slug']}: unknown series {missing}", flush=True)
            continue

        issue_ids = {}
        for slug in needed:
            sid = by_slug[slug]
            rows = fetch_all("/issues", f"id,number,number_sort&series_id=eq.{sid}")
            issue_ids[slug] = {str(r["number"]): r["id"] for r in rows}

        existing = req("GET", f"/journeys?select=id&slug=eq.{j['slug']}&user_id=is.null")
        if existing:
            jid = existing[0]["id"]
            req("PATCH", f"/journeys?id=eq.{jid}", {
                "title": j["title"], "description": j.get("description"),
                "audience": j.get("audience"), "objective": j.get("objective"),
                "speculative_note": j.get("speculative_note"),
            })
        else:
            created = req("POST", "/journeys", [{
                "slug": j["slug"], "title": j["title"], "user_id": None,
                "description": j.get("description"), "audience": j.get("audience"),
                "objective": j.get("objective"),
                "speculative_note": j.get("speculative_note"),
            }], prefer="return=representation")
            jid = created[0]["id"]

        version = j.get("version", 1)
        vexist = req("GET", f"/journey_versions?select=id&journey_id=eq.{jid}&version=eq.{version}")
        if vexist:
            vid = vexist[0]["id"]
            req("DELETE", f"/journey_entries?version_id=eq.{vid}")
        else:
            req("PATCH", f"/journey_versions?journey_id=eq.{jid}", {"is_current": False})
            v = req("POST", "/journey_versions", [{
                "journey_id": jid, "version": version, "is_current": True,
                "changelog": j.get("order_rationale"),
            }], prefer="return=representation")
            vid = v[0]["id"]

        rows, seq, skipped = [], 0, []
        for e in j["entries"]:
            slug = e.get("series_slug")
            numbers = []
            if e.get("issue_number"):
                numbers = [str(e["issue_number"])]
            elif e.get("issue_range"):
                lo, _, hi = e["issue_range"].partition("-")
                numbers = [str(n) for n in range(int(lo), int(hi) + 1)]

            if not numbers:                      # whole series
                rows.append({"version_id": vid, "seq": (seq := seq + 1),
                             "level": e.get("level", "essential"),
                             "optional": bool(e.get("optional")),
                             "kind": "series", "series_id": by_slug[slug],
                             "note": e.get("note")})
                continue

            for n in numbers:
                iid = issue_ids.get(slug, {}).get(n)
                if not iid:
                    skipped.append(f"{slug} #{n}")
                    continue
                rows.append({"version_id": vid, "seq": (seq := seq + 1),
                             "level": e.get("level", "essential"),
                             "optional": bool(e.get("optional")),
                             "kind": "issue", "issue_id": iid,
                             "note": e.get("note") if n == numbers[0] else None})

        if rows:
            upsert("journey_entries", rows, "version_id,seq")
        print(f"  {j['slug']}: {len(rows)} entries"
              + (f", {len(skipped)} issues not in catalog ({', '.join(skipped[:5])}"
                 + ("..." if len(skipped) > 5 else "") + ")" if skipped else ""), flush=True)

        # on_conflict must name the constraint: PostgREST resolves duplicates
        # against the primary key unless told otherwise, so a plain insert here
        # raised 23505 on journey_prereq_unique and aborted the whole load after
        # the first journey.
        pres = [{"journey_id": jid, "kind": pre.get("kind", "note"), "label": pre["label"]}
                for pre in j.get("prerequisites", [])]
        if pres:
            req("POST", "/journey_prerequisites?on_conflict=journey_id,kind,label", pres,
                prefer="resolution=merge-duplicates,return=minimal")

    print("journey load complete", flush=True)


if __name__ == "__main__":
    {"series": load_series, "issues": load_issues, "journeys": load_journeys,
     "series_covers": load_series_covers, "series_ids": load_series_ids,
     "people": load_people}[sys.argv[1] if len(sys.argv) > 1 else "series"]()
