"""Witness test: every value of pult.json (outside the /1 keys) equals what the running code holds today.

Each row reads one consumer file, finds a literal with a regex and compares it with the value of the source
(`erzeuge_pult.laden()`). A row passes when the literal equals the source value, or when the file names one of the
listed generated names (so a later strand can switch a consumer to the generated name without touching this test).
A row fails with `<file>: neither today's value <v> nor a generated name (<names>)`.

When a later strand deletes a constant entirely, it removes that row in the same commit: a test that reads product
source moves with the strand that rewrites that source.

Run: cd djk/contract && python3 -m pytest -q tests/test_pult_today.py
"""
import json
import re
import sys
from pathlib import Path

import pytest

CONTRACT_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = CONTRACT_DIR.parents[1]
sys.path.insert(0, str(CONTRACT_DIR))
import generate_pult as erzeuge_pult  # noqa: E402

INC = "djk/core/include/cypherdj/"


def _d() -> dict:
    # the path is passed explicitly so that a monkeypatch of erzeuge_pult.PULT_JSON reaches this test
    return erzeuge_pult.laden(erzeuge_pult.PULT_JSON)


def _num(text: str):
    """An integer literal as the consumer writes it (a `u` suffix and digit separators are allowed)."""
    t = text.strip().replace("_", "")
    return int(t[:-1] if t.endswith("u") else t)


def _ints(text: str) -> list[int]:
    return [_num(x) for x in text.split(",") if x.strip()]


# ---- values derived from the source, in the way the running code writes them ----

def _slot_names(d: dict) -> list[tuple[int, str]]:
    """(slot, name) of every ring slot: place strip -> container path, player tap -> deck/<n>, stream and extension -> erz/<n>,
    production strip -> erz/<production stream>, master and cue by their names."""
    path_of = {c["id"]: c["pfad"] for c in d["container"]}
    production = [m["n"] for m in d["streams"]["members"] if m["kind"] == "production"]
    out = []
    for s in d["ring"]["slots"]:
        k = s["kind"]
        if k == "place_strip":
            name = path_of[s["place"]]
        elif k == "player_tap":
            name = f"{d['player_praefix']}/{s['player']}"
        elif k == "extension" and "place" in s:
            name = path_of[s["place"]]
        elif k in ("stream", "extension"):
            name = f"erz/{s['stream']}"
        elif k == "production_strip":
            name = f"erz/{production[0]}"
        else:
            name = k
        out.append((s["slot"], name))
    return out


def _bk_stream_slots(d: dict) -> str:
    kind = {m["n"]: m["kind"] for m in d["streams"]["members"]}
    return " ".join(f"X({s['stream']}, {s['slot']})" for s in d["ring"]["slots"]
                    if s["kind"] in ("stream", "extension") and "stream" in s and kind[s["stream"]] == "bk")


def _taps(d: dict) -> list[dict]:
    """The recording taps in table order: the codes of kind stream or place, with their name and source."""
    path_of = {c["id"]: c["pfad"] for c in d["container"]}
    mix = d["mix_index"]
    out = []
    for c in d["rec_codes"]:
        if c["kind"] == "stream":
            out.append({"code": c["code"], "name": f"erz/{c['member']}", "stream": True, "n": c["member"]})
        elif c["kind"] == "place":
            out.append({"code": c["code"], "name": path_of[c["member"]], "stream": False, "n": mix.index(path_of[c["member"]])})
    return out


def _tap_sources(d: dict) -> str:
    return ", ".join("{%s, %d}" % ("true" if t["stream"] else "false", t["n"]) for t in _taps(d))


def _by_kind(d: dict, kinds: tuple) -> list[int]:
    return [m["n"] for m in d["streams"]["members"] if m["kind"] in kinds]


# ---- parsers of block rows ----

def _pairs_num_text(text: str) -> dict:
    return {int(n): v for n, v in re.findall(r"(\d+): '([^']+)'", text)}


def _pairs_text_num(text: str) -> dict:
    return {k: int(n) for k, n in re.findall(r"'([^']+)': (\d+)", text)}


def _items(text: str) -> list[str]:
    return re.findall(r"'([^']+)'", text)


def _scope_pairs(text: str) -> dict:
    return {k: int(n) for k, n in re.findall(r"'?([\w/]+)'?: (\d+)", text)}


def _same_words(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip())


def _row(n, file, regex, parse, expected, names, flags=0):
    return pytest.param(n, file, regex, parse, expected, names, flags, id=f"{n}-{Path(file).name}")


ROWS = [
    _row(1, INC + "ring.h", r"#define CDJ_RING_KANAELE (\w+)", _num, lambda d: sum(o["channels"] for o in d["outputs"]), ("CDJ_PULT_RING_CHANNELS",)),
    _row(2, INC + "hulls.h", r"#define CDJ_HUELLEN_KANAELE (\w+)", _num,
         lambda d: sum(1 for s in d["ring"]["slots"] if s["kind"] != "extension"), ("CDJ_PULT_ENVELOPE_MAIN_SLOTS",)),
    _row(3, INC + "hulls.h", r"#define CDJ_HUELLEN_ZUSATZ (\w+)", _num,
         lambda d: sum(1 for s in d["ring"]["slots"] if s["kind"] == "extension"), ("CDJ_PULT_ENVELOPE_EXTENSION_SLOTS",)),
    _row(4, INC + "hulls.h", r"#define CDJ_HUELLEN_STROM_SLOTS\(X\) (.+?)\s*$", _same_words, _bk_stream_slots,
         ("CDJ_PULT_ENVELOPE_BK_STREAM_SLOTS",), re.MULTILINE),
    _row(5, INC + "recording.h", r"constexpr int REC_ABGRIFFE = (\w+);", _num, lambda d: len(_taps(d)), ("PULT_REC_TAPS",)),
    _row(6, INC + "recording.h", r"REC_CODES\[REC_ABGRIFFE\] = \{([^}]*)\}", _ints, lambda d: [t["code"] for t in _taps(d)],
         ("PULT_REC_TAP_CODE",)),
    _row(7, INC + "recording.h", r"REC_QUELLEN\[REC_ABGRIFFE\] = \{(.*)\};", _same_words, _tap_sources, ("PULT_REC_TAP_SOURCE",)),
    _row(8, INC + "input.h", r"constexpr int EIN_PAARE = (\w+);", _num, lambda d: d["inputs"]["audio_pairs"], ("PULT_INPUT_PAIRS",)),
    _row(9, INC + "input.h", r"constexpr int MIDI_EIN_PORTS = (\w+);", _num, lambda d: d["inputs"]["midi_in_ports"], ("PULT_MIDI_IN_PORTS",)),
    _row(10, INC + "generator.h", r"constexpr int ERZ_STROEME = (\w+);", _num, lambda d: d["strom_n"], ("PULT_STROEME", "PULT_STREAMS")),
    _row(11, INC + "generator.h", r"constexpr int ERZ_SENDS = (\w+);", _num, lambda d: len(d["streams"]["send_targets"]), ("PULT_STREAM_SENDS",)),
    _row(12, INC + "generator.h", r"constexpr int ERZ_MIDI_PORTS = (\w+);", _num, lambda d: d["streams"]["midi_ports"], ("PULT_STREAM_MIDI_PORTS",)),
    _row(13, INC + "arr_playback.h", r"constexpr int ARR_RETURNS = (\w+);", _num, lambda d: d["returns"]["arrangement"], ("PULT_ARR_RETURNS",)),
    _row(14, INC + "arr_playback.h", r"constexpr int ARR_SPUREN = (\w+);", _num, lambda d: d["pools"]["arr_tracks"], ("PULT_ARR_TRACKS",)),
    _row(15, INC + "arr_playback.h", r"constexpr int ARR_GRUPPEN = (\w+);", _num, lambda d: d["pools"]["groups"], ("PULT_GROUPS",)),
    _row(16, INC + "arr_playback.h", r"constexpr int ARR_INS_HOST = (\w+);", _num, lambda d: d["pools"]["insert_hosts"], ("PULT_INSERT_HOSTS",)),
    _row(41, INC + "arr_playback.h", r"constexpr int ARR_WIRT_SLOTS = (\w+);", _num, lambda d: d["pools"]["arr_host_slots"], ("PULT_ARR_HOST_SLOTS",)),
    _row(17, INC + "arr_playback.h", r"constexpr int ARR_ZELLEN = (\w+);", _num, lambda d: d["fenced"]["loop_cells"], ("PULT_FENCED_LOOP_CELLS",)),
    _row(18, INC + "arr_playback.h", r"constexpr int ARR_SCHLUESSEL = ([^;]+)", _same_words,
         lambda d: f"{len(d['container'])} + {d['strom_n']}", ("PULT_KEY_TABLE_SIZE",)),
    _row(19, INC + "arr_mz_limits.h", r"constexpr int ARR_MZELLEN = (\w+);", _num, lambda d: d["machines"]["cells"], ("PULT_MACHINE_CELLS",)),
    _row(20, INC + "arr_types.h", r"constexpr int ARR_LAUNCH_SPUREN = (\w+);", _num,
         lambda d: d["fenced"]["loop_decks"] * d["fenced"]["loop_tracks"], ("PULT_FENCED_LAUNCHER_TRACKS",)),
    _row(21, INC + "arr_types.h", r"constexpr int ARR_FX_EINHEITEN = (\w+);", _num, lambda d: d["fenced"]["beat_units"], ("PULT_FENCED_BEAT_UNITS",)),
    _row(22, INC + "mixer.h", r"static constexpr int FX_EINHEITEN = (\w+);", _num, lambda d: d["fenced"]["beat_units"], ("PULT_FENCED_BEAT_UNITS",)),
    _row(23, "djk/core/signalbox/include/cypherdj/signalbox/controls.h", r"constexpr int MASCHINE_PLAETZE = (\w+);", _num,
         lambda d: sum(1 for c in d["container"] if c["kind"] != "loops") * d["machines"]["per_place"], ("PULT_MACHINE_PLACES",)),   # D12: the fixed place holds no machine
    _row(24, INC + "deck.h", r"constexpr int DECKS = (\w+);", _num, lambda d: d["players"]["count"], ("PULT_PLAYERS",)),
    _row(25, INC + "quellpuffer.h", r"QP_PLAYER = (\w+)", _num, lambda d: d["players"]["count"], ("PULT_PLAYERS",)),
    _row(26, INC + "core.h", r"const float\* rueck_l_\[(\w+)\]", _num, lambda d: d["returns"]["streams"], ("PULT_STREAM_RETURNS",)),
    _row(27, "djk/ui/project/model_types.ts", r"export const PLAETZE = (\w+)", _num, lambda d: len(d["container"]), ("pultPlaces",)),
    _row(28, "djk/ui/project/model_types.ts", r"MAX_STROEME = (\w+);", _num, lambda d: d["strom_n"], ("pultStroeme",)),
    _row(29, "djk/ui/project/model_types.ts", r"export const MAX_RETURNS = (\w+);", _num, lambda d: d["returns"]["arrangement"], ("pultArrReturns",)),
    _row(30, "djk/ui/project/model_types.ts", r"LOOP_ZELLEN = (\d+)", _num, lambda d: d["fenced"]["loop_cells"], ("pultFencedLoopCells",)),
    _row(31, "djk/ui/project/model_types.ts", r"LOOP_PLAYER_TRACKS = (\w+)", _num, lambda d: d["fenced"]["loop_tracks"], ("pultFencedLoopTracks",)),
    _row(32, "djk/contract/streams.ts", r"INSTRUMENT_STROEME = \[([^\]]*)\]", _ints,
         lambda d: _by_kind(d, tuple(d["streams"]["graph_kinds"])), ("pultInstrumentStreams",)),
    _row(33, "djk/contract/streams.ts", r"BK_STROEME = \[([^\]]*)\]", _ints, lambda d: _by_kind(d, ("bk",)), ("pultBkStreams",)),
    _row(34, "djk/contract/streams.ts", r"STROM_MIDI_ZIEL = \{(.*?)\}", _pairs_num_text,
         lambda d: {m["n"]: m["midi_target"] for m in d["streams"]["members"] if "midi_target" in m}, ("pultStreamMidiTarget",), re.DOTALL),
    _row(35, "djk/contract/streams.ts", r"REC_EINGANG = \{(.*?)\}", lambda t: list(_pairs_text_num(t).items()),
         lambda d: [(t["name"], t["code"]) for t in _taps(d)], ("pultRecInputByName",), re.DOTALL),
    _row(36, "djk/contract/streams.ts", r"INTERNE_EINGAENGE = \[(.*?)\]", _items, lambda d: [t["name"] for t in _taps(d)],
         ("pultInternalInputs",), re.DOTALL),
    _row(37, "djk/ui/ear.ts", r"OSZI_KANAELE: Record<string, number> = \{(.*?)\};", lambda t: sorted(_scope_pairs(t).items()),
         lambda d: sorted((name, slot) for slot, name in _slot_names(d)), ("pultEnvelopeSlotOfName",), re.DOTALL),
    _row(38, "djk/contract/controls_lines.ts", r"export const PLUG_HOSTS = (\d+);", _num, lambda d: d["pools"]["insert_hosts"], ("pultInsertHosts",)),
    _row(39, "djk/ui/server_kopf.ts", r"OFFENE_DECKS = \[([^\]]*)\]", _ints, lambda d: list(range(1, d["players"]["count"] + 1)),
         ("pultPlayerNumbers",)),
]


def _check(file: str, text: str, regex: str, parse, expected, names, flags=0) -> None:
    """The rule of the file: the literal equals the source value, or the file names one of the generated names."""
    if any(n in text for n in names):
        return
    m = re.search(regex, text, flags)
    if m is None:
        pytest.fail(f"{file}: neither today's value {expected!r} nor a generated name ({', '.join(names)}); the literal is not found")
    found = parse(m.group(1))
    assert found == expected, f"{file}: neither today's value {expected!r} nor a generated name ({', '.join(names)}); the file holds {found!r}"


@pytest.mark.parametrize("n,file,regex,parse,expected,names,flags", ROWS)
def test_today_value(n, file, regex, parse, expected, names, flags):
    d = _d()
    text = (REPO_ROOT / file).read_text(encoding="utf-8")
    _check(file, text, regex, parse, expected(d), names, flags)


def test_insert_hosts_tie_with_insert_module():
    """Row 40: `pools.insert_hosts` equals the `host` instances of the insert module source (always compared)."""
    module = json.loads((REPO_ROOT / "docs/interfaces/insert_module.json").read_text(encoding="utf-8"))
    hosts = [a["instanzen"] for a in module["arten"] if a.get("art") == "host"]
    assert len(hosts) == 1, "insert_module.json: exactly one kind `host` expected"
    assert _d()["pools"]["insert_hosts"] == hosts[0]

