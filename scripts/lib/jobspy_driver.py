#!/usr/bin/env python3
# scripts/lib/jobspy_driver.py — JobSpy sidecar for scripts/scrape.
#
# Invoked by scripts/lib/jobspy.mjs as (exact invocation tested 2026-08-12):
#
#   echo '<config json>' | uv run --quiet --with python-jobspy==1.1.82 \
#     python scripts/lib/jobspy_driver.py
#
# stdin:  {"searches": [{"sites": ["linkedin","indeed"], "search_term": "...",
#           "location": "...", "distance": 50, "is_remote": false,
#           "results_wanted": 20, "hours_old": 72,
#           "linkedin_fetch_description": true}, ...],
#          "sleep_seconds": 8}
# stdout: {"results": [{"search": <idx>, "site": "...", "ok": true|false,
#           "count": n, "error": null|"...", "jobs": [<records>]}]}
# stderr: progress/error log lines (mirrored into the scrape run output).
#
# Privacy: this process receives ONLY search terms,
# locations, and caps — no resume content, no name, no email. JobSpy supplies
# its own User-Agents (LinkedIn: its rotating browser UA against the public
# guest endpoint; Indeed: the "Indeed App 193.1" iOS UA its mobile-API
# adapter requires — read in the vendored source).
#
# Failure contract:
# each (search, site) pair is isolated — a blocked/broken site logs to stderr,
# reports ok:false for its pairs, and never takes the other site or the
# process down. Exit code is 0 unless stdin itself is unusable. No proxies,
# no captcha handling, no retries beyond what JobSpy itself does.
import json
import math
import sys
import time
from datetime import date, datetime


def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def clean(v):
    """JSON-safe scalar: NaN/NaT -> None, dates -> ISO strings."""
    if v is None:
        return None
    if isinstance(v, float) and math.isnan(v):
        return None
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, (str, int, float, bool)):
        return v
    return str(v)


def main() -> int:
    try:
        cfg = json.load(sys.stdin)
    except Exception as e:
        log(f"jobspy_driver: unreadable stdin config: {e}")
        return 1

    try:
        from jobspy import scrape_jobs
    except Exception as e:
        log(f"jobspy_driver: python-jobspy import failed: {e}")
        # Soft-fail: emit an empty result set so the scrape run continues.
        print(json.dumps({"results": [], "fatal": f"import failed: {e}"}))
        return 0

    keep_cols = [
        "id", "site", "title", "company", "location", "job_url",
        "job_url_direct", "date_posted", "is_remote", "job_type",
        "description", "min_amount", "max_amount", "interval", "currency",
        "salary_source", "company_industry",
    ]

    results = []
    searches = cfg.get("searches", [])
    sleep_s = float(cfg.get("sleep_seconds", 8))
    first = True
    for i, s in enumerate(searches):
        for site in s.get("sites", []):
            if not first:
                time.sleep(sleep_s)
            first = False
            desc = (
                f"{site} '{s.get('search_term')}' @ '{s.get('location')}'"
                f"{' (remote)' if s.get('is_remote') else ''}"
            )
            log(f"jobspy_driver: search {i} {desc}")
            try:
                df = scrape_jobs(
                    site_name=[site],
                    search_term=s.get("search_term"),
                    location=s.get("location"),
                    distance=int(s.get("distance", 50)),
                    is_remote=bool(s.get("is_remote", False)),
                    results_wanted=int(s.get("results_wanted", 20)),
                    hours_old=int(s.get("hours_old", 72)),
                    country_indeed="USA",
                    linkedin_fetch_description=bool(
                        s.get("linkedin_fetch_description", True)
                    ),
                    verbose=0,
                )
                jobs = [
                    {k: clean(rec.get(k)) for k in keep_cols}
                    for rec in df.to_dict("records")
                ]
                results.append({"search": i, "site": site, "ok": True,
                                "count": len(jobs), "error": None, "jobs": jobs})
                log(f"jobspy_driver:   -> {len(jobs)} jobs")
            except Exception as e:
                # Blocks (429s, rotated Indeed mobile key, HTML changes) land
                # here: log, report, move on. Never fatal (decision 2026-08-12).
                results.append({"search": i, "site": site, "ok": False,
                                "count": 0, "error": str(e)[:300], "jobs": []})
                log(f"jobspy_driver:   !! {site} failed: {e}")

    print(json.dumps({"results": results}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
