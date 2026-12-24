"""Ties of the hand-written console numbers in JSON schemas to the console source (djk/contract/pult.json).

A JSON file cannot name a generated value. These numbers stay literal and each one fails here, with a message that names it, when the
source changes: the `regler_pfad` console sub-patterns of schemas/defs.schema.json (as a multiset), one bound in folge.schema.json,
one in konfig.schema.json and the pad enum of schemas/mcp.schema.json. Their fence lines are tagged `not-a-count:tripwire`."""
import json
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

HIER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HIER))
import generate_pult as erzeuge_pult  # noqa: E402

WURZEL = HIER.parents[1]
SUB_PATTERN = re.compile(r"(?:(?:deck|pad|place|bus|fx|send|spur|strom|erz|ret|grp|ein)/(?:\[[^\]]*\]|\((?:[^()]|\([^()]*\))*\))|loops/\d+)")


def _top_level(alternation: str) -> list[str]:
    """Split an alternation at the bars outside any bracket or group."""
    items, depth, cur = [], 0, ""
    for ch in alternation:
        depth += ch in "([" and 1 or ch in ")]" and -1 or 0
        if ch == "|" and depth == 0:
            items.append(cur)
            cur = ""
        else:
            cur += ch
    return items + [cur]


def _json(rel: str) -> dict:
    return json.loads((HIER / rel).read_text(encoding="utf-8"))


def _regler_pattern() -> str:
    return _json("schemas/defs.schema.json")["$defs"]["regler_pfad"]["pattern"]


def regler_pattern_findings(pattern: str, d: dict, spur_bk_slots: int, bk_sends: list) -> list[str]:
    """One message per console sub-pattern of the regler_pfad pattern whose count differs from what the source wants."""
    ep = erzeuge_pult
    found = Counter(m.group(0) for m in SUB_PATTERN.finditer(pattern))
    want: Counter = Counter()
    messages: list[str] = []
    for item in _top_level(ep.entity_alternation(d, "place")):
        want[item] += 4
    want[ep.entity_alternation(d, "bus")] += 4
    want["send/" + ep.number_pattern(1, ep.range_max(d, "sends"))] += 3
    want[ep.entity_alternation(d, "player")] += 1
    want["fx/" + ep.number_pattern(1, ep.range_max(d, "fenced.beat_units"))] += 1
    want[ep.entity_alternation(d, "send")] += 1
    want["spur/" + ep.number_pattern(1, ep.range_max(d, "pools.arr_tracks"))] += 2
    want["fx/[123]"] += 2   # the track effect assignment SPUR_FX, fenced as effect-unit
    want["grp/" + ep.number_pattern(1, ep.range_max(d, "pools.groups"))] += 2
    returns = ep.number_pattern(1, ep.range_max(d, "returns.arrangement"))
    want["send/" + returns] += 1
    want["ret/" + returns] += 1
    want["spur/" + ep.number_pattern(1, spur_bk_slots)] += 1
    nums = sorted(int(p.split("/")[1]) for p in bk_sends)
    if nums != list(range(nums[0], nums[-1] + 1)):
        messages.append(f"regler_pfad: the bk send returns {nums} are not contiguous, the pattern writes them as one range")
    else:
        want["fx/" + ep.number_pattern(nums[0], nums[-1])] += 1
    want[ep.entity_alternation(d, "stream")] += 2
    want[ep.entity_alternation(d, "alias_stream")] += 1
    for key in sorted(set(found) | set(want)):
        if found[key] != want[key]:
            messages.append(f"regler_pfad: {key} {found[key]}x, the source wants {want[key]}x")
    return sorted(messages)


def _regler_zeilen_values() -> tuple[int, list]:
    script = (f"import {{ SPUR_BK_SLOTS, BK_SEND_KANAELE }} from {str(WURZEL / 'djk/contract/controls_lines.ts')!r};"
              "console.log(JSON.stringify([SPUR_BK_SLOTS, BK_SEND_KANAELE]))")
    r = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    slots, sends = json.loads(r.stdout)
    return slots, sends


def test_folge_deck_is_the_player_range():
    d = erzeuge_pult.laden()
    deck = _json("folge.schema.json")["$defs"]["deck_wert"]["properties"]["deck"]
    assert deck["minimum"] == 1, "folge.schema.json deck minimum"
    assert deck["maximum"] == erzeuge_pult.range_max(d, "players"), "folge.schema.json deck maximum is not the player count of pult.json"


def test_konfig_voice_input_is_an_input_pair():
    d = erzeuge_pult.laden()
    bound = _json("konfig.schema.json")["$defs"]["kern.toml"]["properties"]["stimme_eingang"]
    assert bound["minimum"] == 0, "konfig.schema.json stimme_eingang minimum"
    assert bound["maximum"] == erzeuge_pult.range_max(d, "inputs.audio_pairs"), \
        "konfig.schema.json stimme_eingang maximum is not the input pair count of pult.json"


def test_mcp_pad_is_a_pad_place_index():
    d = erzeuge_pult.laden()
    pad = _json("schemas/mcp.schema.json")["$defs"]["vorhoeren_eingabe"]["oneOf"][1]["properties"]["pad"]
    assert pad["enum"] == list(range(1, erzeuge_pult.range_max(d, "places.pad") + 1)), \
        "schemas/mcp.schema.json pad enum is not the pad places of pult.json"


def test_regler_pattern_follows_the_source():
    d = erzeuge_pult.laden()
    slots, sends = _regler_zeilen_values()
    pattern = _regler_pattern()
    assert regler_pattern_findings(pattern, d, slots, sends) == []
    for fragment in erzeuge_pult.schema_fragments(d):
        assert fragment in pattern, f"regler_pfad lacks the fragment {fragment!r}"


def test_regler_pattern_tie_is_loud(tmp_path):
    raw = json.loads((HIER / "pult.json").read_text(encoding="utf-8"))
    raw["busse"].append("bus/5")
    copy_path = tmp_path / "pult.json"
    copy_path.write_text(json.dumps(raw), encoding="utf-8")
    d5 = erzeuge_pult.laden(copy_path)
    slots, sends = _regler_zeilen_values()
    findings = regler_pattern_findings(_regler_pattern(), d5, slots, sends)
    assert any("bus/[1-5]" in m for m in findings), findings
