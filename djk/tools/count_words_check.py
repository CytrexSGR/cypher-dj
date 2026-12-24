#!/usr/bin/env python3
"""count_words_check.py: prose counts of the console are tied to djk/contract/pult.json (through its generated pult_table.py).

  count_words_check.py [--root DIR]         check: every count phrase of the documents is in the baseline, with the value of its key
  count_words_check.py [--root DIR] --list  print every hit as a baseline line with key "?" (to record a baseline)

Hit: a number word or digit (1 to 16) followed by up to two words and an entity word (place, player, deck, bus, send, input pair, stream,
return), in the documents below. Baseline djk/tools/count_words/baseline.txt: <path> TAB <matched text, blanks collapsed> TAB <key>.
The key names the value of pult_table.py the phrase must equal (KEYS), or "none:<reason>" when the phrase states no count of the console
(stems, channels, knobs, a historic statement). Findings, exit 1:
  NEW <path>:<line> '<text>'                        a hit without a baseline line
  GONE <path> '<text>'                              a baseline line without a hit (count per text, a multiset)
  COUNT <path> '<text>' says <n>, pult.json <key> is <m>
  KEY <path> '<text>' has no usable key             key "?" or not in KEYS and not none:<reason>
Type no console count in prose: name it in words that carry no number, or change pult.json and the generated files.
"""
import argparse
import importlib.util
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASELINE = "djk/tools/count_words/baseline.txt"
TABLE = "djk/contract/pult_table.py"

# key -> name of the value in pult_table.py; a list value counts by its length
KEYS = {
    "places": "PLACES", "players": "PLAYERS", "busses": "BUSSES", "sends": "SENDS", "input_pairs": "INPUT_PAIRS", "streams": "STREAMS",
    "alias_streams": "ALIAS_STREAMS", "bk_streams": "BK_STREAMS", "host_streams": "HOST_STREAMS", "deck_places": "DECK_PLACES",
    "pad_places": "PAD_PLACES", "stream_sends": "STREAM_SEND_TARGETS", "arr_returns": "ARR_RETURNS", "stream_returns": "STREAM_RETURNS",
    "midi_in_ports": "MIDI_IN_PORTS", "fenced_beat_units": "FENCED_BEAT_UNITS", "fenced_loop_decks": "FENCED_LOOP_DECKS",
    "fenced_loop_tracks": "FENCED_LOOP_TRACKS", "fenced_loop_cells": "FENCED_LOOP_CELLS",
}

WORDS = ("one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen",
         "fifteen", "sixteen")
NUMBER_OF = {w: i + 1 for i, w in enumerate(WORDS)}
HIT_RX = re.compile(
    r"(?<![\w/.-])(?P<num>" + "|".join(WORDS) + r"|1[0-6]|[1-9])\s+(?:[A-Za-z-]+\s+){0,2}?"
    r"(?:places?|players?|decks?|busses|buses|sends?|input pairs?|streams?|returns?)\b", re.I)

# the document set (tracked files only)
DOC_RX = re.compile(r"MAP\.md|djk/hand/AUFRUF\.md|djk/hand/[^/]+\.ts|docs/architecture/INTERFACES\.md|docs/veroeffentlichung/public/README\.md"
                    r"|docs/veroeffentlichung/public/(?:docs|skills)/.+\.md")
WALK_DIRS = ("djk/hand", "docs/architecture", "docs/veroeffentlichung/public")


def tracked_documents(root):
    """The tracked document paths: git ls-files in a git tree (a worktree has a .git file), else every file of the fake trees of the tests."""
    root = Path(root)
    if (root / ".git").exists():
        r = subprocess.run(["git", "-C", str(root), "ls-files", "-z"], capture_output=True)
        if r.returncode != 0:
            raise SystemExit(f"count_words_check: git ls-files failed in {root}: {r.stderr.decode(errors='replace').strip()}")
        names = [f for f in r.stdout.decode().split("\0") if f]
    else:
        names = ["MAP.md"] + [p.relative_to(root).as_posix() for d in WALK_DIRS for p in (root / d).rglob("*") if p.is_file()]
    return sorted(f for f in set(names) if DOC_RX.fullmatch(f) and (root / f).is_file())


def number_of(token):
    token = token.lower()
    return NUMBER_OF[token] if token in NUMBER_OF else int(token)


def hits_of(text):
    """(line, collapsed text, number) per hit, in text order."""
    out = []
    for m in HIT_RX.finditer(text):
        out.append((text.count("\n", 0, m.start()) + 1, " ".join(m.group(0).split()), number_of(m.group("num"))))
    return out


def scan(root):
    """path -> list of (line, text, number) over the document set."""
    found = {}
    for rel in tracked_documents(root):
        try:
            text = (Path(root) / rel).read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        hits = hits_of(text)
        if hits:
            found[rel] = hits
    return found


def list_hits(root):
    """Every hit as a baseline line with key "?", sorted, one line per hit."""
    return sorted(f"{rel}\t{text}\t?" for rel, hits in scan(root).items() for _, text, _ in hits)


def load_values(root):
    spec = importlib.util.spec_from_file_location("pult_tabelle_of_root", Path(root) / TABLE)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    values = {}
    for key, name in KEYS.items():
        if hasattr(mod, name):
            v = getattr(mod, name)
            values[key] = len(v) if isinstance(v, (list, tuple, dict)) else v
    return values


def read_baseline(root):
    """List of (path, text, key); comment lines (# at the start) and blank lines are skipped."""
    path = Path(root) / BASELINE
    if not path.is_file():
        return []
    rows = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        if not raw.strip() or raw.startswith("#"):
            continue
        parts = raw.split("\t")
        rows.append((parts[0], parts[1] if len(parts) > 1 else "", parts[2] if len(parts) > 2 else ""))
    return rows


def check(root):
    """The findings of the check (empty list: ok)."""
    root = Path(root)
    found = scan(root)
    baseline = read_baseline(root)
    values = load_values(root)
    findings = []
    base_count = Counter((p, t) for p, t, _ in baseline)
    seen = Counter()
    for rel in sorted(found):
        for line, text, num in found[rel]:
            seen[(rel, text)] += 1
            if seen[(rel, text)] > base_count[(rel, text)]:
                findings.append(f"NEW {rel}:{line} '{text}'")
    for (rel, text), n in sorted(base_count.items()):
        have = sum(1 for _, t, _ in found.get(rel, []) if t == text)
        if have < n:
            findings.extend([f"GONE {rel} '{text}'"] * (n - have))
    for rel, text, key in baseline:
        if key.startswith("none:") and key[5:].strip():
            continue
        if key not in values:
            findings.append(f"KEY {rel} '{text}' has no usable key ('{key}')")
            continue
        nums = {num for _, t, num in found.get(rel, []) if t == text}
        for num in sorted(nums):
            if num != values[key]:
                findings.append(f"COUNT {rel} '{text}' says {num}, pult.json {key} is {values[key]}")
    return findings


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("--root", default=str(ROOT))
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args(argv)
    if args.list:
        for line in list_hits(args.root):
            print(line)
        return 0
    findings = check(args.root)
    if findings:
        for f in findings:
            print(f)
        return 1
    print("count_words_check: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
