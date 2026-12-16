"""Power status ("is there electricity at home?") derived from the poller output.

Pure functions, no network: easy to test (see test_status.py).

Fields written into anker.json (all old fields are kept untouched):
  grid           "on"  - input from grid/solar (acInW/solarInW/inputW > GRID_W, or AC input plug status = 1)
                 "off" - station is online, but there is no input
                 "unknown" - no fresh data from the station for more than OFFLINE_AFTER_S
                 (a single missed poll keeps the last known value, so the status does not flap)
  gridChangedAt  ISO time when `grid` last changed. After a short "unknown" gap (<= GAP_S) that ends in the
                 same state as before it, the old time is restored (off -> no link -> off = one outage).
                 After a longer gap without data (station offline or our/Anker errors) the real start is unknown:
                 gridChangedAt = end of the gap (first fresh data) and gridChangedApprox = true ("at least").
  gridChangedApprox  true if gridChangedAt is only a lower bound of the current state's age (see above).
  lastOnlineAt   ISO time of the last fresh data from the station.
  runtimeH       hours left at the current output (percent * capacity / outputW), null if output ~0.
  outages        last MAX_OUTAGES periods without confirmed power:
                 {type: "off"|"offline", start, end|null, minutes, offline?, startApprox?, endApprox?}
                 type "off" = grid was confirmed off (station online, no input);
                 type "offline" = the station itself reported "not online" (wifi_online=false) the whole time;
                 offline: true = an "off" period that also had a short no-link part;
                 startApprox/endApprox: true = the real start/end is unknown because of a gap in data
                 (start = first data after the gap, end = last data before it).
                 Poll errors (online=None: our/Anker failure, not the station) never create records.
  lastKnownGrid, lastKnownGridSince  internal: last on/off state, used to bridge no-link gaps.
"""
from datetime import datetime, timezone

GRID_W = 5
OFFLINE_AFTER_S = 15 * 60
GAP_S = 30 * 60  # longer gap in data: the state before it is not carried over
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

    def _set_changed(self, ts_iso, approx=False):
        self.st["gridChangedAt"] = ts_iso
        if approx:
            self.st["gridChangedApprox"] = True
        else:
            self.st.pop("gridChangedApprox", None)

    def observe(self, ts, grid_now, last_online, cause="offline"):
        """grid_now: 'on'/'off' for fresh data, None if no fresh data this time.

        last_online: time of the last fresh data before this poll (for fresh data: the previous one).
        cause (only for grid_now=None): "offline" = the station is not online, "error" = poll failed (our/Anker side).
        """
        st = self.st
        gap = ts - last_online if last_online is not None else None
        long_gap = gap is not None and gap > GAP_S
        if grid_now is not None:
            g = grid_now
        elif gap is None or gap > OFFLINE_AFTER_S:
            g = "unknown"
        else:
            g = st.get("grid") or "unknown"

        prev_g = st.get("grid")
        if g == "unknown":
            if prev_g != "unknown":
                self._set_changed(iso(last_online if last_online is not None else ts))
        else:
            if prev_g == "unknown" and long_gap:
                self._set_changed(iso(ts), approx=True)  # we do not know when the current state began
            elif prev_g == "unknown" and g == st.get("lastKnownGrid") and st.get("lastKnownGridSince"):
                self._set_changed(st["lastKnownGridSince"], st.get("lastKnownGridApprox", False))
            elif g != prev_g or not st.get("gridChangedAt"):
                self._set_changed(iso(ts))
            st["lastKnownGrid"], st["lastKnownGridSince"] = g, st["gridChangedAt"]
            if st.get("gridChangedApprox"):
                st["lastKnownGridApprox"] = True
            else:
                st.pop("lastKnownGridApprox", None)
        st["grid"] = g

        # outages log
        out = st["outages"]
        cur = out[-1] if out and out[-1].get("end") is None else None
        lo = iso(last_online if last_online is not None else ts)
        if grid_now is not None:
            if cur and cur["type"] == "off" and long_gap:
                cur["end"], cur["endApprox"] = lo, True  # off until at least the last data before the gap
                cur.pop("offline", None)
                cur = None
            if g == "on":
                if cur:
                    cur["end"] = iso(ts)
            elif cur is None:
                cur = {"type": "off", "start": st["gridChangedAt"], "end": None}
                if long_gap:
                    cur["startApprox"] = True
                out.append(cur)
            elif cur["type"] == "offline":
                if long_gap:  # no link for long: do not claim the light was off the whole time
                    cur["end"] = iso(ts)
                    out.append({"type": "off", "start": iso(ts), "end": None, "startApprox": True})
                else:
                    cur["type"], cur["offline"] = "off", True
        else:
            if cur and cur["type"] == "off" and long_gap:
                cur["end"], cur["endApprox"] = lo, True
                cur.pop("offline", None)
                cur = None
            if cause == "error":
                if cur and cur["type"] == "offline":
                    cur["end"], cur["endApprox"] = iso(ts), True  # station state unknown from now on
            elif g == "unknown":
                if cur is None:
                    o = {"type": "offline", "start": lo, "end": None}
                    if out and (parse(out[-1]["end"]) or 0) > parse(lo):  # e.g. after poll errors: do not overlap
                        o["start"], o["startApprox"] = out[-1]["end"], True
                    out.append(o)
                elif cur["type"] == "off":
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
            if ts - last > GAP_S:
                tr.observe(last + GAP_S + 1, None, last)
        tr.observe(ts, "on" if (h[2] or 0) > GRID_W else "off", ts)
        last = ts
    return st


STATE_KEYS = ("grid", "gridChangedAt", "gridChangedApprox", "lastKnownGrid", "lastKnownGridSince",
              "lastKnownGridApprox", "outages")


def apply(result, prev, ts, grid_now):
    """Update `result` (the new anker.json dict) in place.

    prev: previous anker.json; ts: now (unix); grid_now: 'on'/'off' if this poll got fresh data, else None.
    result["online"]: True = fresh data, False = station not online, None = poll error (our/Anker side).
    """
    prev_online = parse(prev.get("lastOnlineAt")) or parse(prev.get("updatedAt"))
    if "outages" in prev and "grid" in prev:
        st = {k: prev[k] for k in STATE_KEYS if k in prev}
        st["outages"] = [dict(o) for o in prev.get("outages") or []]
    else:
        # first run with the new fields: history in prev does not include this poll yet
        st = seed_from_history(prev.get("history"))
    cause = "error" if grid_now is None and result.get("online") is None else "offline"
    Tracker(st).observe(ts, grid_now, prev_online, cause)
    last_online = ts if grid_now is not None else prev_online
    for k in STATE_KEYS:  # result starts as a copy of prev: drop flags that are no longer set
        result.pop(k, None)
    result.update(st)
    result["lastOnlineAt"] = iso(last_online)
    result["runtimeH"] = runtime_h(result)
    return result
