#!/usr/bin/env python3
"""Output latency downstream of one port of the audio server, in microseconds (for the Link bridge's --ausgang-us).

The core knows only its own delay (ausgang_vorhalt of /zustand/rec). The part behind its master port (graph, device) is
reported by the audio server as the param Latency of the port: a list of {direction, maxQuantum, maxRate, maxNs, ...}. For an
output port the entry with direction "Input" is the latency downstream of that port; "Output" entries are ignored.

Usage: latency.py PORT [--quantum 256] [--dump FILE]     PORT = port.alias (or object.path) like cypherdj-kern:master_L
       DJK_PW_DUMP=FILE works like --dump (a recorded pw-dump instead of the live one; same pattern as target.py).
Output: one integer, round((maxQuantum * quantum + maxRate) / 48000 * 1e6 + maxNs / 1000).
Return: 0 ok, 2 the dump is no JSON or pw-dump failed or the usage is wrong, 3 port or its Latency not found (prints 0)."""
import json
import os
import subprocess
import sys

RATE = 48000


def lade(dump_datei):
    if dump_datei:
        with open(dump_datei, encoding="utf-8") as f:
            return json.load(f)
    r = subprocess.run(["pw-dump"], capture_output=True, text=True, timeout=10)
    if r.returncode != 0:
        raise ValueError("pw-dump failed")
    return json.loads(r.stdout)


def finde(daten, name):
    for o in daten if isinstance(daten, list) else []:
        if not isinstance(o, dict) or o.get("type") != "PipeWire:Interface:Port":
            continue
        info = o.get("info") or {}
        p = info.get("props") or {}
        if name in (p.get("port.alias"), p.get("object.path")):
            return info.get("params") or {}
    return None


def mikrosekunden(params, quantum):
    for e in params.get("Latency") or []:
        if isinstance(e, dict) and e.get("direction") == "Input":
            return round((float(e.get("maxQuantum", 0)) * quantum + float(e.get("maxRate", 0))) / RATE * 1e6
                         + float(e.get("maxNs", 0)) / 1000)
    return None


def main(argv):
    args = list(argv)
    dump = os.environ.get("DJK_PW_DUMP") or None
    quantum = 256
    for opt in ("--dump", "--quantum"):
        if opt in args:
            i = args.index(opt)
            if i + 1 >= len(args):
                print(f"latency.py: {opt} needs a value", file=sys.stderr)
                return 2
            if opt == "--dump":
                dump = args[i + 1]
            else:
                try:
                    quantum = int(args[i + 1])
                except ValueError:
                    print("latency.py: --quantum needs a whole number", file=sys.stderr)
                    return 2
            del args[i:i + 2]
    if len(args) != 1:
        print("usage: latency.py PORT [--quantum 256] [--dump FILE]", file=sys.stderr)
        return 2
    try:
        daten = lade(dump)
    except (OSError, ValueError, subprocess.SubprocessError) as e:
        print(f"latency.py: {e}", file=sys.stderr)
        return 2
    params = finde(daten, args[0])
    us = None if params is None else mikrosekunden(params, quantum)
    if us is None:
        print(0)
        print(f"latency.py: no Latency of port {args[0]!r} found", file=sys.stderr)
        return 3
    print(us)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
