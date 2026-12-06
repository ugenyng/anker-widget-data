"""Scenario tests for status.py on fake data. Run: python3 test_status.py"""
import status
from status import apply, iso

T0 = 1_796_500_000
STEP = 300


def poll(prev, ts, reading):
    """Simulate one poller cycle like poll_anker.main(): reading=None means no fresh data."""
    res = dict(prev)
    if reading is not None:
        res.update(reading)
        res["updatedAt"] = iso(ts)
        res["ok"], res["online"] = True, True
        res["history"] = (prev.get("history") or []) + [[ts, reading["percent"], reading["inputW"], reading["outputW"]]]
        g = status.grid_from(reading)
    else:
        res["ok"], res["online"] = False, False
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
    assert [o["type"] for o in d["outages"]] == ["off", "off"], d["outages"]
    assert d["outages"][0]["offline"] is True and d["outages"][-1]["end"] is None

    # first run while the station is offline: old json, stale updatedAt
    old2 = {"percent": 50, "updatedAt": iso(T0), "ok": False, "history": [[T0, 50, 0, 100]]}
    d = poll(old2, T0 + 3600, None); show("13 first run, station offline 1h", d)
    assert d["grid"] == "unknown" and d["lastOnlineAt"] == iso(T0) and d["outages"][-1]["type"] == "off"
    print("ALL OK")


if __name__ == "__main__":
    run()
