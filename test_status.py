"""Scenario tests for status.py on fake data. Run: python3 test_status.py"""
import status
from status import apply, iso

T0 = 1_796_500_000
STEP = 300


def poll(prev, ts, reading, error=False):
    """Simulate one poller cycle like poll_anker.main(): reading=None means no fresh data.

    error=True: the poll itself failed (our/Anker side, online=None), not "station offline"."""
    res = dict(prev)
    if reading is not None:
        res.update(reading)
        res["updatedAt"] = iso(ts)
        res["ok"], res["online"] = True, True
        res["history"] = (prev.get("history") or []) + [[ts, reading["percent"], reading["inputW"], reading["outputW"]]]
        g = status.grid_from(reading)
    else:
        res["ok"], res["online"] = False, (None if error else False)
        g = None
    return apply(res, prev, ts, g)


ON = {"percent": 100, "inputW": 130, "outputW": 120, "acInW": 130, "solarInW": 0, "acInPlug": True, "capacityWh": 2048}
OFF = {"percent": 90, "inputW": 0, "outputW": 200, "acInW": 0, "solarInW": 0, "acInPlug": False, "capacityWh": 2048}
FULL_PASSTHRU_IDLE = dict(ON, inputW=0, acInW=0, outputW=0)  # full battery, nothing on: plug status says on


def show(tag, d):
    print(f"{tag:<34} grid={d['grid']:<8} changed={d['gridChangedAt'][11:16]} lastOnline={d['lastOnlineAt'][11:16]} "
          f"runtimeH={d['runtimeH']} outages={[(o['type'], o['start'][11:16], (o['end'] or '-')[11:16], o['minutes'], o.get('offline', False)) for o in d['outages']]}")


def run():
    t = T0
    d = {}
    d = poll(d, t, ON); show("1 first run, light on", d)
    assert d["grid"] == "on" and d["outages"] == []
    t += STEP; d = poll(d, t, ON)
    t += STEP; d = poll(d, t, OFF); show("2 light went off", d)
    assert d["grid"] == "off" and d["gridChangedAt"] == iso(t) and d["outages"][-1]["end"] is None
    assert d["runtimeH"] == round(0.9 * 2048 / 200, 1)
    off_start = t
    for _ in range(4):
        t += STEP; d = poll(d, t, OFF)
    show("3 off 20 min", d)
    assert d["outages"][-1]["minutes"] == 20 and d["gridChangedAt"] == iso(off_start)
    t += STEP; d = poll(d, t, ON); show("4 light back", d)
    assert d["grid"] == "on" and d["outages"][-1] == {"type": "off", "start": iso(off_start), "end": iso(t), "minutes": 25}
    online = t
    t += STEP; d = poll(d, t, None); show("5 one missed poll (5 min)", d)
    assert d["grid"] == "on" and d["lastOnlineAt"] == iso(online) and len(d["outages"]) == 1
    t += STEP; d = poll(d, t, None)
    t += STEP; d = poll(d, t, None); show("6 no link 15 min", d)
    assert d["grid"] == "on"
    t += STEP; d = poll(d, t, None); show("7 no link 20 min -> unknown", d)
    assert d["grid"] == "unknown" and d["gridChangedAt"] == iso(online)
    assert d["outages"][-1]["type"] == "offline" and d["outages"][-1]["start"] == iso(online)
    t += STEP; d = poll(d, t, ON); show("8 back online, light on", d)
    assert d["grid"] == "on" and d["outages"][-1]["end"] == iso(t) and d["outages"][-1]["minutes"] == 25
    # off -> no link -> off again = one outage, duration kept
    t += STEP; d = poll(d, t, OFF); off2 = t
    for _ in range(5):
        t += STEP; d = poll(d, t, None)
    show("9 off, then no link 25 min", d)
    assert d["grid"] == "unknown" and d["outages"][-1]["type"] == "off" and d["outages"][-1].get("offline")
    t += STEP; d = poll(d, t, OFF); show("10 back online, still off", d)
    assert d["grid"] == "off" and d["gridChangedAt"] == iso(off2) and d["outages"][-1]["start"] == iso(off2)
    t += STEP; d = poll(d, t, FULL_PASSTHRU_IDLE); show("11 light on, 0 W but plug=1", d)
    assert d["grid"] == "on" and d["runtimeH"] is None and d["outages"][-1]["end"] == iso(t)
    n = len(d["outages"])
    assert n == 3, n

    # first run with an old anker.json (no new fields): seed from history
    hist = []
    t = T0
    for i in range(12):  # 1h on
        hist.append([t, 100, 130, 120]); t += STEP
    for i in range(12):  # 1h off
        hist.append([t, 95, 0, 200]); t += STEP
    t += 3600  # 1h gap
    for i in range(3):  # on again
        hist.append([t, 90, 1800, 100]); t += STEP
    for i in range(2):  # off now
        hist.append([t, 92, 0, 100]); t += STEP
    old = {"percent": 92, "inputW": 0, "outputW": 100, "updatedAt": iso(hist[-1][0]), "ok": True, "history": hist}
    d = poll(old, t, OFF); show("12 first run from old json + history", d)
    assert d["grid"] == "off" and d["gridChangedAt"] == iso(hist[-2][0])
    # the 1h gap (> GAP_S) is not merged into the outage: off (end unknown), no link, off again
    assert [o["type"] for o in d["outages"]] == ["off", "offline", "off"], d["outages"]
    assert d["outages"][0].get("endApprox") and d["outages"][-1]["end"] is None

    # first run while the station is offline: old json, stale updatedAt
    old2 = {"percent": 50, "updatedAt": iso(T0), "ok": False, "history": [[T0, 50, 0, 100]]}
    d = poll(old2, T0 + 3600, None); show("13 first run, station offline 1h", d)
    assert d["grid"] == "unknown" and d["lastOnlineAt"] == iso(T0)
    assert [o["type"] for o in d["outages"]] == ["off", "offline"] and d["outages"][0]["end"] == iso(T0)

    run_gaps()
    print("ALL OK")


def steps(d, t, n, reading=None, error=False):
    for _ in range(n):
        t += STEP
        d = poll(d, t, reading, error)
    return d, t


def run_gaps():
    # 14 A: light off, then 36 h of poll errors (Anker returns garbage), then data again: still off
    t = T0
    d = poll({}, t, ON)
    t += STEP; d = poll(d, t, OFF); off_start = t
    d, t = steps(d, t, 2, OFF); last = t
    d, t = steps(d, t, 3, error=True); show("14 off, errors 15 min", d)
    assert d["grid"] == "off" and d["outages"][-1]["end"] is None  # one missed poll window: keep state
    d, t = steps(d, t, 1, error=True); show("15 off, errors 20 min", d)
    assert d["grid"] == "unknown" and len(d["outages"]) == 1 and "offline" not in d["outages"][-1]
    d, t = steps(d, t, 3, error=True); show("16 off, errors 35 min", d)
    o = d["outages"][-1]
    assert o["end"] == iso(last) and o.get("endApprox") and o["minutes"] == (last - off_start) // 60, o
    d, t = steps(d, t, 36 * 12, error=True); show("17 errors 36 h", d)
    assert len(d["outages"]) == 1 and all(o["type"] == "off" for o in d["outages"])
    t += STEP; d = poll(d, t, OFF); show("18 data back, still off", d)
    assert d["grid"] == "off" and d["gridChangedAt"] == iso(t) and d.get("gridChangedApprox") is True
    assert len(d["outages"]) == 2 and d["outages"][-1] == {"type": "off", "start": iso(t), "end": None, "minutes": 0, "startApprox": True}
    t2 = t
    d, t = steps(d, t, 3, OFF); show("19 off 15 min after the gap", d)
    assert d["gridChangedAt"] == iso(t2) and d.get("gridChangedApprox") and d["outages"][-1]["minutes"] == 15
    # a short no-link gap after that keeps the approximate start (and the flag)
    d, t = steps(d, t, 4)
    d, t = steps(d, t, 1, OFF); show("20 short no link, still off", d)
    assert d["gridChangedAt"] == iso(t2) and d.get("gridChangedApprox") and len(d["outages"]) == 2
    t += STEP; d = poll(d, t, ON); show("21 light on: exact time again", d)
    assert d["grid"] == "on" and d["gridChangedAt"] == iso(t) and "gridChangedApprox" not in d
    assert d["outages"][-1]["end"] == iso(t) and "endApprox" not in d["outages"][-1]

    # 22: long error gap that ends with light on: closed off record, approx "on since"
    d, t = steps(d, t, 1, OFF); last = t
    d, t = steps(d, t, 24, error=True)
    t += STEP; d = poll(d, t, ON); show("22 off, errors 2 h, light on", d)
    assert d["grid"] == "on" and d.get("gridChangedApprox") and d["gridChangedAt"] == iso(t)
    assert d["outages"][-1]["end"] == iso(last) and d["outages"][-1]["endApprox"]

    # 23: short errors (20 min) while off: same outage, exact start restored, no "offline" flag
    d, t = steps(d, t, 1, OFF); off3 = t
    d, t = steps(d, t, 4, error=True)
    d, t = steps(d, t, 1, OFF); show("23 off, errors 20 min, off", d)
    assert d["gridChangedAt"] == iso(off3) and "gridChangedApprox" not in d
    assert d["outages"][-1]["start"] == iso(off3) and d["outages"][-1]["end"] is None and "offline" not in d["outages"][-1]

    # 24: the real 14-16.12 case: off, station offline 3 h, then poll errors 34 h, then off again
    d, t = steps(d, t, 1, OFF); last = t
    n0 = len(d["outages"])
    d, t = steps(d, t, 36)  # station offline 3 h
    show("24a off, station offline 3 h", d)
    assert d["grid"] == "unknown" and [o["type"] for o in d["outages"][n0 - 1:]] == ["off", "offline"]
    assert d["outages"][n0 - 1]["end"] == iso(last) and d["outages"][-1]["start"] == iso(last)
    d, t = steps(d, t, 1, error=True); err_start = t
    d, t = steps(d, t, 34 * 12, error=True); show("24b then errors 34 h", d)
    assert d["outages"][-1] == {"type": "offline", "start": iso(last), "end": iso(err_start), "minutes": 185, "endApprox": True}
    t += STEP; d = poll(d, t, OFF); show("24c data back, off", d)
    assert d["grid"] == "off" and d["gridChangedAt"] == iso(t) and d["gridChangedApprox"]
    assert [o["type"] for o in d["outages"][n0 - 1:]] == ["off", "offline", "off"] and d["outages"][-1]["startApprox"]

    # 25: station offline 40 min while on, back on: no outage claimed, "on since" is approximate
    d, t = steps(d, t, 1, ON)
    d, t = steps(d, t, 8)
    t += STEP; d = poll(d, t, ON); show("25 on, offline 45 min, on", d)
    assert d["grid"] == "on" and d["gridChangedApprox"] and d["outages"][-1]["type"] == "offline" and d["outages"][-1]["end"] == iso(t)

    # 26: station offline 40 min while on, back off: offline record + new off with unknown start
    d, t = steps(d, t, 1, ON)
    d, t = steps(d, t, 8)
    t += STEP; d = poll(d, t, OFF); show("26 on, offline 45 min, off", d)
    assert [o["type"] for o in d["outages"][-2:]] == ["offline", "off"] and d["outages"][-1]["startApprox"]
    assert d["outages"][-2]["end"] == d["outages"][-1]["start"] == iso(t)

    # 27: errors, then the station reports offline: offline record does not overlap the errors
    d, t = steps(d, t, 1, OFF); last = t
    d, t = steps(d, t, 10, error=True)
    d, t = steps(d, t, 2)
    show("27 off, errors 50 min, offline", d)
    o = d["outages"][-1]
    assert o["type"] == "offline" and o["start"] == d["outages"][-2]["end"] == iso(last) and o["end"] is None


if __name__ == "__main__":
    run()
