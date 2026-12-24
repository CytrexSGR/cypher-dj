#!/usr/bin/env python3
"""Markdown table of the cost lane runs: one row per lane, from the JSONL that cost_lane.py writes.

usage: cost_table.py <runs.jsonl>

Record keys used: lane, rc (a string), load_vor, load_nach, r (the bench JSON line: median_us, p999_us, max_us,
over_budget, keylock_underruns, locked_bytes, decks_real, stretchers_emulated). A record without "lane" (the closing
{"fertig": ...} record) is skipped. A run with rc "99" (load too high, skipped by the driver) counts in "runs" and in
the rc column and never in a number."""
import json
import statistics
import sys

LANE_ORDER = ["strips4", "strips8"] + [f"stretch{n}" for n in range(1, 9)] + ["onset8", "target"]
SKIPPED_RC = "99"
HEADER = ["lane", "runs", "rc != 0", "median us", "worst p99.9 us", "worst max us", "over budget",
          "keylock underruns", "locked MiB", "decks real", "stretchers emulated", "max load before", "max load after"]


def _lane_key(lane):
    """Known lanes in their fixed order, unknown lanes after them alphabetically."""
    if lane in LANE_ORDER:
        return (0, LANE_ORDER.index(lane), "")
    return (1, 0, lane)


def _num(v):
    """A number, or None when the value is missing or not numeric (the driver writes "?" for an unreadable load)."""
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return v
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _fmt(v):
    if v is None:
        return "-"
    if isinstance(v, float) and v == int(v):
        return str(int(v))
    if isinstance(v, float):
        return f"{v:.1f}"
    return str(v)


def _load(v):
    return "-" if v is None else f"{v:.2f}"


def _column(runs, key):
    return [x for x in (_num(r["r"].get(key)) for r in runs) if x is not None]


def _row(lane, records):
    runs = [r for r in records if str(r.get("rc")) != SKIPPED_RC and isinstance(r.get("r"), dict) and r["r"]]
    counted = [r for r in records if str(r.get("rc")) != SKIPPED_RC]
    medians, p999, mx = _column(runs, "median_us"), _column(runs, "p999_us"), _column(runs, "max_us")
    over, under, locked = _column(runs, "over_budget"), _column(runs, "keylock_underruns"), _column(runs, "locked_bytes")
    decks, emu = _column(runs, "decks_real"), _column(runs, "stretchers_emulated")
    load_vor = [x for x in (_num(r.get("load_vor")) for r in counted) if x is not None]
    load_nach = [x for x in (_num(r.get("load_nach")) for r in counted) if x is not None]
    return [lane, str(len(records)), str(sum(1 for r in records if str(r.get("rc")) != "0")),
            _fmt(statistics.median(medians)) if medians else "-",
            _fmt(max(p999)) if p999 else "-", _fmt(max(mx)) if mx else "-",
            _fmt(sum(over)) if over else "-", _fmt(sum(under)) if under else "-",
            f"{max(locked) / 1048576:.1f}" if locked else "-",
            _fmt(max(decks)) if decks else "-", _fmt(max(emu)) if emu else "-",
            _load(max(load_vor) if load_vor else None), _load(max(load_nach) if load_nach else None)]


def table(records):
    """Markdown table, one row per lane; records without a lane (the closing record) are skipped."""
    by_lane = {}
    for r in records:
        if isinstance(r, dict) and "lane" in r:
            by_lane.setdefault(r["lane"], []).append(r)
    lines = ["| " + " | ".join(HEADER) + " |", "|" + "|".join(["---"] * len(HEADER)) + "|"]
    for lane in sorted(by_lane, key=_lane_key):
        lines.append("| " + " | ".join(_row(lane, by_lane[lane])) + " |")
    return "\n".join(lines)


def main(argv):
    if len(argv) != 2:
        sys.exit("usage: cost_table.py <runs.jsonl>")
    with open(argv[1]) as f:
        records = [json.loads(line) for line in f if line.strip()]
    print(table(records))


if __name__ == "__main__":
    main(sys.argv)
