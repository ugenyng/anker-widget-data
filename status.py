"""Power status ("is there electricity at home?") derived from the poller output.

Pure functions, no network: easy to test (see test_status.py).

Fields written into anker.json (all old fields are kept untouched):
  grid           "on"  - input from grid/solar (acInW/solarInW/inputW > GRID_W, or AC input plug status = 1)
                 "off" - station is online, but there is no input
                 "unknown" - no fresh data from the station for more than OFFLINE_AFTER_S
                 (a single missed poll keeps the last known value, so the status does not flap)
  gridChangedAt  ISO time when `grid` last changed. After an "unknown" gap that ends in the same
                 state as before it, the old time is restored (off -> no link -> off = one outage).
  lastOnlineAt   ISO time of the last fresh data from the station.
  runtimeH       hours left at the current output (percent * capacity / outputW), null if output ~0.
  outages        last MAX_OUTAGES periods without confirmed power:
                 {type: "off"|"offline", start, end|null, minutes, offline?: true}
                 type "off" = grid was confirmed off (station online, no input);
                 type "offline" = no data from the station the whole time;
                 offline: true = an "off" period that also had a no-link part.
  lastKnownGrid, lastKnownGridSince  internal: last on/off state, used to bridge no-link gaps.
"""
from datetime import datetime, timezone

GRID_W = 5
OFFLINE_AFTER_S = 15 * 60
MAX_OUTAGES = 50


def iso(ts):
    return datetime.fromtimestamp(int(ts), timezone.utc).isoformat(timespec="seconds") if ts is not None else None


def parse(s):
    if not s:
        return None
    try:
        return int(datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp())
    except ValueError:
        return None


def _w(d, k):
    try:
        return float(d.get(k) or 0)
    except (TypeError, ValueError):
        return 0.0


def grid_from(d):
    """'on'/'off' from one fresh reading (dict with acInW/solarInW/inputW/acInPlug)."""
    if max(_w(d, "acInW"), _w(d, "solarInW"), _w(d, "inputW")) > GRID_W or d.get("acInPlug") is True:
        return "on"
    return "off"


def runtime_h(d):
    out = _w(d, "outputW")
    p, cap = d.get("percent"), d.get("capacityWh") or 2048
    if out < GRID_W or p is None:
        return None
    return round(float(p) / 100 * cap / out, 1)


class Tracker:
    """State machine over observations; state lives in the json dict itself."""

    def __init__(self, st):
        self.st = st
        self.st.setdefault("outages", [])

    def observe(self, ts, grid_now, last_online):
        """grid_now: 'on'/'off' for fresh data, None if no fresh data this time."""
        st = self.st
        if grid_now is not None:
            g = grid_now
        elif last_online is None or ts - last_online > OFFLINE_AFTER_S:
            g = "unknown"
        else:
            g = st.get("grid") or "unknown"

        prev_g = st.get("grid")
        if g == "unknown":
            if prev_g != "unknown":
                st["gridChangedAt"] = iso(last_online if last_online is not None else ts)
        else:
            if prev_g == "unknown" and g == st.get("lastKnownGrid") and st.get("lastKnownGridSince"):
                st["gridChangedAt"] = st["lastKnownGridSince"]
            elif g != prev_g or not st.get("gridChangedAt"):
                st["gridChangedAt"] = iso(ts)
            st["lastKnownGrid"], st["lastKnownGridSince"] = g, st["gridChangedAt"]
        st["grid"] = g

        # outages log
        out = st["outages"]
        cur = out[-1] if out and out[-1].get("end") is None else None
        phase = "offline" if g == "unknown" else g
        if phase == "on":
            if cur:
                cur["end"] = iso(ts)
        else:
            if cur is None:
                start = st["gridChangedAt"] if phase == "off" else iso(last_online if last_online is not None else ts)
                cur = {"type": phase, "start": start, "end": None}
                out.append(cur)
            elif phase == "off" and cur["type"] == "offline":
                cur["type"], cur["offline"] = "off", True
            elif phase == "offline" and cur["type"] == "off":
                cur["offline"] = True
        for o in out[-3:]:
            s, e = parse(o["start"]), parse(o["end"]) or ts
            o["minutes"] = max(0, round((e - s) / 60)) if s else None
        del out[:-MAX_OUTAGES]


def seed_from_history(hist):
    """First run: rebuild grid state and outages from history [[ts, percent, inW, outW], ...]."""
    st = {}
    tr = Tracker(st)
    last = None
    for h in sorted((h for h in hist or [] if isinstance(h, list) and len(h) >= 3), key=lambda h: h[0]):
        ts = int(h[0])
        if last is not None and ts - last > OFFLINE_AFTER_S:
            tr.observe(last + OFFLINE_AFTER_S + 1, None, last)  # gap in data = no link
        tr.observe(ts, "on" if (h[2] or 0) > GRID_W else "off", ts)
        last = ts
    return st


STATE_KEYS = ("grid", "gridChangedAt", "lastKnownGrid", "lastKnownGridSince", "outages")


def apply(result, prev, ts, grid_now):
    """Update `result` (the new anker.json dict) in place.

    prev: previous anker.json; ts: now (unix); grid_now: 'on'/'off' if this poll got fresh data, else None.
    """
    if grid_now is not None:
        last_online = ts
    else:
        last_online = parse(prev.get("lastOnlineAt")) or parse(prev.get("updatedAt"))
    if "outages" in prev and "grid" in prev:
        st = {k: prev[k] for k in STATE_KEYS if k in prev}
        st["outages"] = [dict(o) for o in prev.get("outages") or []]
    else:
        # first run with the new fields: history in prev does not include this poll yet
        st = seed_from_history(prev.get("history"))
    Tracker(st).observe(ts, grid_now, last_online)
    result.update(st)
    result["lastOnlineAt"] = iso(last_online)
    result["runtimeH"] = runtime_h(result)
    return result
