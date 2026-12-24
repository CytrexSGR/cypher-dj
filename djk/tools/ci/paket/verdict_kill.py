#!/usr/bin/env python3
"""verdict_kill.py RESULT_DIR: judges the guest log of the kill stage (safety_stage.sh) and prints the verdict.

Reads RESULT_DIR/guest.log. Prints every KILL line taken from "K kill_line=<line>" entries, then exactly one of
  RESULT PASS
  RESULT FAIL <first failing kill line, or the text of the KILL RESULT FAIL line>
  RESULT SETUP <what>
Exit 0, 1, 2. PASS needs exactly four kill lines, all ready=yes and lost=no, and a KILL RESULT PASS line. A "K setup_problem=<what>"
entry is SETUP. Fewer than four kill lines or no KILL RESULT line is SETUP (the guest ended early), never a pass.
"""
import os
import re
import sys

KILLS_EXPECTED = 4
KV = re.compile(r"K (\w+)=(.*)$")
KILL_LINE = re.compile(r"KILL (?P<name>.+?) unit=(?P<unit>\S+) ready=(?P<ready>\S+) ready_s=(?P<ready_s>\S+) lost=(?P<lost>\S+)$")
RESULT_LINE = re.compile(r"KILL RESULT (?P<verdict>PASS|FAIL)(?: (?P<text>.*))?$")


def judge(log_lines):
    """-> (exit code, output lines) from the lines of guest.log."""
    kill_lines, setup, result = [], None, None
    for raw in log_lines:
        m = KV.match(raw.rstrip("\n"))
        if not m:
            continue
        key, value = m.groups()
        if key == "setup_problem" and setup is None:
            setup = value
        elif key == "kill_line" and value.startswith("KILL "):
            if RESULT_LINE.match(value):
                result = value
            else:
                kill_lines.append(value)
    out = kill_lines + ([result] if result else [])
    if setup is not None:
        return 2, out + [f"RESULT SETUP {setup}"]
    if len(kill_lines) < KILLS_EXPECTED or result is None:
        return 2, out + ["RESULT SETUP guest ended early"]
    bad = None
    for line in kill_lines:
        m = KILL_LINE.match(line)
        if not m or m.group("ready") != "yes" or m.group("lost") != "no":
            bad = line
            break
    rm = RESULT_LINE.match(result)
    if bad is None and len(kill_lines) > KILLS_EXPECTED:
        bad = f"expected {KILLS_EXPECTED} kill lines, got {len(kill_lines)}"
    if bad is None and rm.group("verdict") == "PASS":
        return 0, out + ["RESULT PASS"]
    if bad is None:
        bad = rm.group("text") or "KILL RESULT FAIL"
    return 1, out + [f"RESULT FAIL {bad}"]


def main(argv):
    if len(argv) != 2:
        print("usage: verdict_kill.py <result dir>", file=sys.stderr)
        return 2
    path = os.path.join(argv[1], "guest.log")
    try:
        with open(path, errors="replace") as f:
            lines = f.read().splitlines()
    except OSError:
        print("RESULT SETUP no guest log")
        return 2
    code, out = judge(lines)
    print("\n".join(out))
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv))
