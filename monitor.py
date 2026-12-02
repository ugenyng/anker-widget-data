#!/usr/bin/env python3
"""Anker widget uptime monitor.

check  : read the published anker.json, append one line to uptime.csv, restart the
         local poller (anker-srv/run_local.sh on this OpenBot host) when its loop is gone
         or data is stale (>15 min).
         Prints one JSON line: {"status": "ok"|"stale"|"error", ...}
summary: print uptime stats for the last N hours (default 24) and since start.
"""
import csv
import json
import os
import subprocess
import sys
import urllib.request
from datetime import datetime, timedelta, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
LOG = os.path.join(HERE, "uptime.csv")
SRV = os.path.join(os.path.dirname(HERE), "anker-srv")
LOOP = os.path.join(SRV, "run_local.sh")
START = os.path.join(SRV, "start_local.sh")
API = "https://api.github.com/repos/ugenyng/anker-widget-data/contents/anker.json?ref=main"
STALE_MIN = 15
GH_TOKEN_FILE = "/var/lib/openbot/.config/OpenBot/agent-api-keys/.vault/agent-250a37a5-606f-40ad-bbd9-f7633207baea/GH_TOKEN"


def now():
    return datetime.now(timezone.utc)


def sh(cmd, timeout=40):
    try:
        r = subprocess.run(["bash", "-c", cmd], capture_output=True, text=True, timeout=timeout)
        return r.returncode, (r.stdout + r.stderr).strip()
    except Exception as e:  # noqa: BLE001
        return 255, str(e)


def check():
    t = now()
    row = {"time": t.isoformat(timespec="seconds"), "status": "", "percent": "", "age_min": "",
           "error": "", "restarted": ""}
    try:
        d = None
        # 1) GitHub API, authenticated if a token is saved (5000 req/h instead of 60)
        try:
            h = {"Accept": "application/vnd.github.raw+json", "User-Agent": "anker-monitor"}
            if os.path.exists(GH_TOKEN_FILE):
                h["Authorization"] = "token " + open(GH_TOKEN_FILE).read().strip()
            d = json.loads(urllib.request.urlopen(urllib.request.Request(API, headers=h), timeout=20).read())
        except Exception:  # noqa: BLE001
            d = None
        # 2) fallback: read the local file written by the poller
        if d is None:
            d = json.load(open(os.path.join(SRV, "anker.json")))
        upd = d.get("updatedAt")
        age = (t - datetime.fromisoformat(upd)).total_seconds() / 60 if upd else 9999
        chk = d.get("checkedAt")
        chk_age = (t - datetime.fromisoformat(chk)).total_seconds() / 60 if chk else 9999
        row["percent"] = d.get("percent")
        row["age_min"] = round(age)
        if chk_age > STALE_MIN:
            row["status"] = "stale"  # server loop is not publishing
            row["error"] = f"server silent for {round(chk_age)} min"
        elif not d.get("ok"):
            row["status"] = "error"  # server runs, but Anker/station failed
            row["error"] = (d.get("error") or "")[:150]
        else:
            row["status"] = "ok"
    except Exception as e:  # noqa: BLE001
        row["status"] = "check_failed"  # the monitor itself could not read data; not a server fault
        row["error"] = f"read failed: {e}"[:150]

    # make sure the local loop runs (no systemd/cron on this host); restart when gone or stale
    alive = sh(f"pgrep -f '^/bin/bash {LOOP}' >/dev/null")[0] == 0
    if not alive or row["status"] == "stale":
        if alive:
            row["restarted"] = "ALIVE" if row["status"] != "stale" else ""
        rc, out = sh(f"{START} >/dev/null 2>&1; sleep 2; pgrep -f '^/bin/bash {LOOP}' >/dev/null && echo RESTARTED || echo START_FAILED")
        row["restarted"] = out.splitlines()[-1] if out else "START_FAILED"

    new = not os.path.exists(LOG)
    with open(LOG, "a", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(row))
        if new:
            w.writeheader()
        w.writerow(row)
    print(json.dumps(row, ensure_ascii=False))


def summary(hours=24):
    if not os.path.exists(LOG):
        print("no data yet")
        return
    rows = list(csv.DictReader(open(LOG)))
    t = now()

    def stats(rs):
        rs = [r for r in rs if r["status"] != "check_failed"]  # monitor's own failures don't count
        n = len(rs)
        ok = sum(r["status"] == "ok" for r in rs)
        return n, ok, (round(100 * ok / n, 1) if n else 0)

    recent = [r for r in rows if datetime.fromisoformat(r["time"]) >= t - timedelta(hours=hours)]
    n, ok, pct = stats(recent)
    N, OK, PCT = stats(rows)
    restarts = [r for r in recent if r["restarted"]]
    problems = {}
    for r in recent:
        if r["status"] != "ok":
            k = f'{r["status"]}: {r["error"][:80]}'
            problems[k] = problems.get(k, 0) + 1
    last = rows[-1]
    print(json.dumps({
        "last_hours": hours, "checks": n, "ok": ok, "uptime_pct": pct,
        "since": rows[0]["time"], "checks_total": N, "uptime_total_pct": PCT,
        "restarts": [(r["time"], r["restarted"]) for r in restarts],
        "problems": problems,
        "last": {"time": last["time"], "status": last["status"], "percent": last["percent"]},
    }, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "summary":
        summary(int(sys.argv[2]) if len(sys.argv) > 2 else 24)
    else:
        check()
