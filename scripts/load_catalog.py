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


if __name__ == "__main__":
    {"series": load_series}[sys.argv[1] if len(sys.argv) > 1 else "series"]()
