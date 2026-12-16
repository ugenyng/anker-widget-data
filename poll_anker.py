"""Poll an Anker SOLIX power station (default: C2000 Gen 2, A1783) and write a small JSON.

Credentials come only from env vars: ANKER_EMAIL, ANKER_PASSWORD, ANKER_COUNTRY (default UA).
Output (always written, also on error, so the widget can show the problem):
  {"percent": 87, "inputW": 0, "outputW": 120, "updatedAt": "...", "checkedAt": "...", "ok": true, "error": null}
On error the last good percent/updatedAt are kept and ok=false.
Derived power-status fields (grid, gridChangedAt, lastOnlineAt, runtimeH, outages) come from status.py.
"""
import argparse
import asyncio
import json
import os
import sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))

from aiohttp import ClientSession  # noqa: E402
from anker_solix_api import api  # noqa: E402

sys.path.insert(0, HERE)
import status  # noqa: E402
from status import grid_from  # noqa: E402

PREFERRED_PN = ("A1783", "A1785")
STALE_MSG_S = 15 * 60  # device message older than this = station not live


class StationOffline(RuntimeError):
    """Anker cloud answered, but the station itself sent no fresh data."""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def iso(ts) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="seconds")


def num(v):
    try:
        return round(float(v))
    except (TypeError, ValueError):
        return None


def first(d: dict, *keys):
    for k in keys:
        if d.get(k) not in (None, ""):
            return d.get(k)
    return None


async def fetch(wait: int, debug: bool) -> dict:
    email = os.environ.get("ANKER_EMAIL")
    password = os.environ.get("ANKER_PASSWORD")
    country = os.environ.get("ANKER_COUNTRY", "UA")
    if not email or not password:
        raise RuntimeError("ANKER_EMAIL / ANKER_PASSWORD not set in .env")

    async with ClientSession() as session:
        myapi = api.AnkerSolixApi(email, password, countryId=country, websession=session)
        # Since 2026-12-14 the Anker cloud returns an empty update_time for the energy offset,
        # which crashes the library. The offset is optional (energy stats), so never let it fail the poll.
        _orig_offset = myapi.get_device_energy_offset

        async def _safe_offset(*args, **kwargs):
            try:
                return await _orig_offset(*args, **kwargs)
            except Exception:  # noqa: BLE001
                return {}

        myapi.get_device_energy_offset = _safe_offset
        await myapi.async_authenticate()
        await myapi.update_sites()
        await myapi.update_device_details()

        devs = list(myapi.devices.values())
        if not devs:
            # standalone devices without a site
            ud = await myapi.get_user_devices()
            for d in (ud or {}).get("pps_list") or []:
                if d.get("device_sn"):
                    myapi.devices.setdefault(d["device_sn"], d)
            await myapi.update_device_details()
            devs = list(myapi.devices.values())
        if debug:
            for d in devs:
                print("device", d.get("device_pn"), d.get("name") or d.get("device_name"), "mqtt", d.get("mqtt_supported"))
        target = next((d for d in devs if (d.get("device_pn") or "").upper() in PREFERRED_PN), None)
        target = target or next((d for d in devs if d.get("mqtt_supported")), None) or (devs[0] if devs else None)
        if not target:
            raise RuntimeError("no Anker device found in this account")
        sn = target.get("device_sn")

        data: dict = {}
        mqtt = await myapi.startMqttSession()
        if mqtt and mqtt.is_connected():
            topic = f"{mqtt.get_topic_prefix(deviceDict=target)}#"
            mqtt.subscribe(topic)
            await asyncio.sleep(1)
            for cmd in ("realtime_trigger", "status_request"):
                try:
                    from anker_solix_api.mqtt_factory import SolixMqttDeviceFactory  # type: ignore
                    dev = SolixMqttDeviceFactory(api_instance=myapi, device_sn=sn).create_device()
                except Exception:  # noqa: BLE001
                    from anker_solix_api.mqtt_pps import SolixMqttDevicePps
                    dev = SolixMqttDevicePps(api_instance=myapi, device_sn=sn)
                try:
                    if cmd == "realtime_trigger":
                        await dev.realtime_trigger(timeout=60)
                    else:
                        await dev.status_request()
                except Exception as exc:  # noqa: BLE001
                    if debug:
                        print(f"{cmd} failed: {exc}")
            for _ in range(wait):
                await asyncio.sleep(1)
                data = (myapi.devices.get(sn) or {}).get("mqtt_data") or mqtt.mqtt_data.get(sn) or {}
                if data.get("battery_soc") not in (None, ""):
                    break
            mqtt.cleanup()
        elif debug:
            print("MQTT connection failed, using cloud values only")

        cloud = myapi.devices.get(sn) or target
        if debug:
            print("MQTTDUMP " + json.dumps(data, default=str))
            print("CLOUDKEYS " + json.dumps({k: v for k, v in cloud.items() if not isinstance(v, (dict, list))}, default=str))
        wifi_online = cloud.get("wifi_online")
        if data.get("battery_soc") in (None, ""):
            # No realtime MQTT message from the station during this run. Cloud values (if any) are
            # stale, so do not use them: the station is offline (or the Anker cloud failed).
            if wifi_online is False:
                raise StationOffline("станция не в сети (Anker: wifi_online=false)")
            raise StationOffline("станция не в сети: нет данных от станции (did not report)")
        msg_ts = num(data.get("msg_timestamp"))
        if msg_ts and int(datetime.now(timezone.utc).timestamp()) - msg_ts > STALE_MSG_S:
            raise StationOffline(f"станция не в сети: последние данные от станции {iso(msg_ts)}")
        percent = num(data.get("battery_soc"))
        def f(k):
            try:
                return float(data.get(k) or 0)
            except (TypeError, ValueError):
                return 0.0

        ac_in, dc_in = f("ac_input_power_total") or f("ac_input_power"), f("dc_input_power_total") or f("dc_input_power")
        usbc = sum(f(f"usbc_{i}_power") for i in (1, 2, 3))
        usba = f("usba_1_power")
        out_total = data.get("output_power_total")
        if out_total in (None, ""):
            out_total = f("ac_output_power") + f("dc_output_power_total") + usbc + usba
        rem = data.get("remaining_time_hours")
        return {
            "percent": percent,
            "inputW": round(ac_in + dc_in),
            "outputW": num(out_total),
            "acInW": round(ac_in),
            "solarInW": round(dc_in),
            "acOutW": round(f("ac_output_power")),
            "carOutW": round(f("dc_output_power_total")),
            "usbcOutW": round(usbc),
            "usbaOutW": round(usba),
            "tempC": num(data.get("temperature")),
            "remainingH": float(rem) if rem not in (None, "") else None,
            "capacityWh": num(cloud.get("battery_capacity") or cloud.get("battery_size")) or 2048,
            "energyWh": num(cloud.get("battery_energy")),
            "wifiSignal": num(cloud.get("wifi_signal")),
            "acOn": str(data.get("ac_output_power_switch")) == "1",
            "acInPlug": str(data.get("ac_input_plug_status")) == "1",
            "deviceTs": msg_ts,
            "name": cloud.get("alias") or cloud.get("name") or "Anker",
        }


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--out", required=True)
    p.add_argument("--wait", type=int, default=40)
    p.add_argument("--debug", action="store_true")
    a = p.parse_args()

    try:
        with open(a.out, encoding="utf-8") as f:
            prev = json.load(f)
    except Exception:  # noqa: BLE001
        prev = {}

    result = dict(prev)
    result["checkedAt"] = now()
    got, ts = None, None
    try:
        got = asyncio.run(fetch(a.wait, a.debug))
        ts = int(datetime.now(timezone.utc).timestamp())
        result.update(got)
        result.update({"updatedAt": iso(ts), "ok": True, "error": None, "online": True})
        # 24h history for the widget chart: [unix_ts, percent, inputW, outputW]
        hist = [h for h in (prev.get("history") or []) if isinstance(h, list) and ts - h[0] <= 24 * 3600]
        hist.append([ts, got["percent"], got.get("inputW") or 0, got.get("outputW") or 0])
        result["history"] = hist[-400:]
        rc = 0
    except StationOffline as exc:
        result.update({"ok": False, "error": str(exc)[:200], "online": False})
        rc = 1
    except Exception as exc:  # noqa: BLE001
        result.update({"ok": False, "error": str(exc)[:200], "online": None})
        rc = 1
    ts = ts or int(datetime.now(timezone.utc).timestamp())
    try:
        status.apply(result, prev, ts, grid_from(got) if got else None)
    except Exception as exc:  # noqa: BLE001  never let the status logic break the data feed
        print(now(), "status logic failed:", exc)
    result.pop("status", None)
    tmp = a.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False)
    os.replace(tmp, a.out)
    print(now(), "ok" if rc == 0 else "error", result.get("percent"), "grid=%s" % result.get("grid"), result.get("error") or "")
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
