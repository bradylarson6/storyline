#!/usr/bin/env python3
"""
Harvest Metron's story arcs into newline-delimited JSON on local disk.

Why a separate file: `harvest_metron.py` is owned by the main session and has
uncommitted work in it, so per TASKS.md this adds a new entry point instead of
a new subcommand there. **It should be folded into `harvest_metron.py` as
`harvest_metron.py arcs` once that session's work has landed** -- the body is
three lines, and everything it needs already exists in that module.

It reuses `harvest_metron`'s request helpers rather than restating them, so
there is still exactly one implementation of the rate limiting, the 429
back-off and the resume logic.

Resumability comes free from `_resumable`: it counts the rows already on disk
to work out which page to ask for next, so a dropped connection partway
through costs a page rather than the whole sweep. Only 2,269 arcs exist -- 23
pages at 100 a page, under two minutes at 3.6s between requests.

Credentials: METRON_USERNAME / METRON_PASSWORD from the environment or a
gitignored .env.local at the repo root. Nothing secret is written to disk.

Usage:
  harvest_arcs.py            # every story arc name + id (~23 requests)
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from harvest_metron import _resumable  # noqa: E402  (path set up above)


def harvest_arcs():
    """Every story arc Metron knows, for search.

    The list endpoint carries id, name and modified. The per-arc detail
    endpoint adds `desc` and `image`, but that is 2,269 more requests for
    fields that are empty on most arcs -- Vader Down's `desc` is "" -- so they
    stay null and render as unknown rather than being invented.

    Arc names keep the disambiguating suffix the source gives them. "Secret
    Wars" and "Secret Wars (2015)" are two different arcs at Metron, so
    stripping the year the way series names are split would collapse two real
    arcs into one.
    """
    _resumable("arc", "arcs.ndjson", "arcs")


if __name__ == "__main__":
    harvest_arcs()
