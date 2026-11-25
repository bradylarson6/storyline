#!/usr/bin/env python3
"""
Harvest issues for a named shortlist of series, ahead of the broad run.

The full per-issue harvest is ~2,400 requests at Metron's 20/min ceiling, which
is over two hours. The series the curated journeys actually reference are a few
dozen, so they are fetched first and the long tail follows. Appends to the same
issues.ndjson the broad harvest uses, so restarting that afterwards skips
whatever this already did.
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harvest_metron import get, API, OUT, SLEEP          # noqa: E402
import time                                              # noqa: E402

# (name fragment, volume year or None) -- matched against the harvested index.
WANTED = [
    ("darth vader", 2015), ("darth vader", 2017),
    ("star wars", 2015), ("star wars: vader down", None),
    ("doctor aphra", 2017), ("darth maul", 2017),
    ("books of doom", None), ("doctor doom", 2019),
    ("infamous iron man", None), ("secret wars", 2015),
    ("marvel super heroes secret wars", None),
    ("fantastic four", 1961), ("fantastic four", 1998),
    ("marvel graphic novel", None),
    ("star wars: the old republic", None), ("star wars: clone wars", None),
]

def pick(index):
    out, seen = [], set()
    for frag, year in WANTED:
        best = None
        for r in index:
            nm = (r.get("series") or "").lower()
            if frag not in nm:
                continue
            if year is not None and r.get("year_began") != year:
                continue
            # prefer the closest name match, then the largest run
            score = (len(nm) - len(frag), -(r.get("issue_count") or 0))
            if best is None or score < best[0]:
                best = (score, r)
        if best and best[1]["id"] not in seen:
            seen.add(best[1]["id"])
            out.append(best[1])
    return out

def main():
    index = [json.loads(l) for l in open(f"{OUT}/series.ndjson")]
    sel = pick(index)
    print(f"{len(sel)} priority series:", flush=True)
    for r in sel:
        print(f"   - {r['series']} ({r.get('year_began')}) {r.get('issue_count')} issues", flush=True)

    path = f"{OUT}/issues.ndjson"
    done = set()
    if os.path.exists(path):
        for line in open(path):
            try: done.add(json.loads(line)["series"]["id"])
            except Exception: pass

    with open(path, "a") as f:
        for i, s in enumerate(sel, 1):
            if s["id"] in done:
                print(f"  [{i}/{len(sel)}] {s['series']} already harvested", flush=True); continue
            url = f"{API}/issue/?series_id={s['id']}&page=1"
            n = 0
            while url:
                d = get(url)
                for row in d["results"]:
                    f.write(json.dumps(row) + "\n"); n += 1
                url = d.get("next")
                if url: time.sleep(SLEEP)
            f.flush()
            print(f"  [{i}/{len(sel)}] {s['series']} -> {n} issues", flush=True)
            time.sleep(SLEEP)
    print("priority harvest complete", flush=True)

if __name__ == "__main__":
    main()
