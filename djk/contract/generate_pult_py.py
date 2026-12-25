"""Python (pult_table.py) and shell (pult.sh) targets of the pult generator."""
from __future__ import annotations

import re

from generate_pult_source import CHAIN_SEPARATOR, FADER_CLOSED_DB, FIXED_PLACE_KINDS, KOPF, PultFehler, chain_extra_slots, chain_strips, range_max
from generate_pult_tables import ALIAS_PREFIX, INPUT_PAIR_PREFIX, STREAM_PREFIX, _enumerator, _mix_starts, envelope_slots, mask_layouts, rec_table


PY_FUNCTIONS = r"""def _is_int(n):
    return isinstance(n, int) and not isinstance(n, bool)


def is_place(n):
    return _is_int(n) and 1 <= n <= PLACES


def is_player(n):
    return _is_int(n) and 1 <= n <= PLAYERS


def is_bus(n):
    return _is_int(n) and 1 <= n <= BUSSES


def is_send(n):
    return _is_int(n) and 1 <= n <= SENDS


def is_stream(n):
    return _is_int(n) and 1 <= n <= STREAMS


def is_alias_stream(n):
    return _is_int(n) and n in ALIAS_STREAMS


def is_input_pair(n):
    return _is_int(n) and 1 <= n <= INPUT_PAIRS


def is_midi_in_port(n):
    return _is_int(n) and 1 <= n <= MIDI_IN_PORTS


# places and their players; the pad index counts the pad places from 1, 0 means "no pad place"
def kind_of_place(n):
    return PLACE_KINDS[n - 1] if is_place(n) else None


# the value of <strip>/fader while the core has reported none: the default of the place kind of the strip, else closed
def fader_default(strip):
    kind = PLACE_KINDS[PLACE_STRIPS.index(strip)] if strip in PLACE_STRIPS else None
    return KIND_FADER_DEFAULT_DB.get(kind, FADER_CLOSED_DB)


def pad_index(place):
    k = 0
    for i, kind in enumerate(PLACE_KINDS):
        if kind != "pad":
            continue
        k += 1
        if i + 1 == place:
            return k
    return 0


def place_of_pad(pad):
    k = 0
    for i, kind in enumerate(PLACE_KINDS):
        if kind != "pad":
            continue
        k += 1
        if k == pad:
            return i + 1
    return 0


# a place whose type is fixed by its kind (kind loops): the place type cannot be chosen
def is_fixed_place(n):
    return n in FIXED_PLACES


def strip_of_place(n):
    return PLACE_STRIPS[n - 1] if is_place(n) else None


def player_of_place(n):
    return PLACE_PLAYER[n - 1] if is_place(n) else None


# mixer order: places, then busses, then the master (0-based index, -1 / 0 when there is none)
def mix_index_of_place(n):
    return MIX_PLACE_FIRST + n - 1 if is_place(n) else -1


def mix_index_of_bus(n):
    return MIX_BUS_FIRST + n - 1 if is_bus(n) else -1


def place_of_mix_index(k):
    return k - MIX_PLACE_FIRST + 1 if _is_int(k) and MIX_PLACE_FIRST <= k < MIX_PLACE_FIRST + PLACES else 0


def bus_of_mix_index(k):
    return k - MIX_BUS_FIRST + 1 if _is_int(k) and MIX_BUS_FIRST <= k < MIX_BUS_FIRST + BUSSES else 0


# the envelope ring slot of a strip name (deck/1, erz/5, master, ...), -1 when there is none
def envelope_slot_of(name):
    return ENVELOPE_SLOT_OF_NAME.get(name, -1) if isinstance(name, str) else -1


# path parser. A number is read with all its digits, has no leading zero and is followed by the end or by '/'.
def _number_after(path, prefix):
    if len(path) <= len(prefix) + 1 or not path.startswith(prefix) or path[len(prefix)] != "/":
        return None
    i = len(prefix) + 1
    if path[i] < "1" or path[i] > "9":
        return None
    n = 0
    while i < len(path) and "0" <= path[i] <= "9":
        n = n * 10 + (ord(path[i]) - 48)
        if n > 1000000:
            return None
        i += 1
    if i < len(path) and path[i] != "/":
        return None
    return n, (path[i + 1:] if i < len(path) else "")


def _member_of_table(table, path):
    for i, p in enumerate(table):
        if len(path) < len(p) or not path.startswith(p):
            continue
        if len(path) > len(p) and path[len(p)] != "/":
            continue
        return i + 1, (path[len(p) + 1:] if len(path) > len(p) else "")
    return None


def _member_of_numbered(prefix, path, ok):
    hit = _number_after(path, prefix)
    return (hit[0], hit[1]) if hit is not None and ok(hit[0]) else None


# the member number of `path` for one entity and the text after the member and its '/', None when the path is none of it;
# `<kind>_place` gives the place number of a place of that kind
def member_of_path(entity, path):
    if not isinstance(path, str) or not isinstance(entity, str):
        return None
    if entity == "place":
        return _member_of_table(PLACE_STRIPS, path)
    if entity == "bus":
        return _member_of_table(BUS_PATHS, path)
    if entity == "send":
        return _member_of_table(SEND_PATHS, path)
    if entity == "player":
        return _member_of_numbered(PLAYER_PREFIX, path, is_player)
    if entity == "stream":
        return _member_of_numbered("@STROM@", path, is_stream)
    if entity == "alias_stream":
        return _member_of_numbered("@ALIAS@", path, is_alias_stream)
    if entity == "input_pair":
        return _member_of_numbered("@EIN@", path, is_input_pair)
    kind = entity[:-len("_place")] if entity.endswith("_place") else ""
    hit = _member_of_table(PLACE_STRIPS, path) if kind else None
    return hit if hit is not None and PLACE_KINDS[hit[0] - 1] == kind else None


# tries place, bus, send, stream, alias_stream, input_pair, player in this order: deck/1/... is place 1, deck/3/... is player 3
def parse_path(path):
    for entity in ("place", "bus", "send", "stream", "alias_stream", "input_pair", "player"):
        hit = member_of_path(entity, path)
        if hit is not None:
            return entity, hit[0], hit[1]
    return None


# regex builder: the same algorithm as number_pattern, list_pattern and entity_alternation of djk/contract/generate_pult.py
def _digit_set(a, b):
    if a == b:
        return str(a)
    return f"[{a}{b}]" if b == a + 1 else f"[{a}-{b}]"


def _tens_part(first_tens, hi):
    tens, units = divmod(hi, 10)
    if units == 9:
        return [_digit_set(first_tens, tens) + "[0-9]"]
    out = [_digit_set(first_tens, tens - 1) + "[0-9]"] if tens > first_tens else []
    out.append(str(tens) + _digit_set(0, units))
    return out


def number_pattern(lo, hi):
    if not _is_int(lo) or not _is_int(hi) or lo < 1 or hi < lo:
        raise ValueError(f"number_pattern: need 1 <= lo <= hi, got {lo}..{hi}")
    if hi <= 9:
        return _digit_set(lo, hi)
    if lo != 1 or hi > 999:
        raise ValueError(f"number_pattern: ranges above 9 start at 1 and end at 999 at most, got {lo}..{hi}")
    alt = ["[1-9]"] + _tens_part(1, min(hi, 99))
    hundreds, rest = divmod(hi, 100)
    if hundreds:
        if rest == 99:
            alt.append(_digit_set(1, hundreds) + "[0-9][0-9]")
        else:
            if hundreds > 1:
                alt.append(_digit_set(1, hundreds - 1) + "[0-9][0-9]")
            alt += [str(hundreds) + x for x in _tens_part(0, rest)]
    return "(" + "|".join(alt) + ")"


def list_pattern(numbers):
    numbers = list(numbers)
    if not numbers or not all(_is_int(n) and n > 0 for n in numbers):
        raise ValueError("list_pattern: need a non-empty list of positive integers")
    if numbers == list(range(1, len(numbers) + 1)):
        return number_pattern(1, len(numbers))
    return "(" + "|".join(str(n) for n in numbers) + ")"


def _entity_paths(entity):
    if entity == "place":
        return list(PLACE_STRIPS)
    if entity == "player":
        return [PLAYER_PREFIX + "/" + str(n) for n in PLAYER_NUMBERS]
    if entity == "bus":
        return list(BUS_PATHS)
    if entity == "send":
        return list(SEND_PATHS)
    if entity == "stream":
        return ["@STROM@/" + str(n) for n in STREAM_NUMBERS]
    if entity == "alias_stream":
        return ["@ALIAS@/" + str(n) for n in ALIAS_STREAMS]
    if entity == "input_pair":
        return ["@EIN@/" + str(n) for n in INPUT_PAIR_NUMBERS]
    kind = entity[:-len("_place")] if isinstance(entity, str) and entity.endswith("_place") else ""
    out = [p for p, k in zip(PLACE_STRIPS, PLACE_KINDS) if kind and k == kind]
    if not out:
        raise ValueError(f"entity_alternation: unknown entity {entity}")
    return out


def entity_alternation(entity):
    groups = {}
    for p in _entity_paths(entity):
        prefix, _, number = p.rpartition("/")
        groups.setdefault(prefix + "/", []).append(int(number))
    return "|".join(prefix + list_pattern(numbers) for prefix, numbers in groups.items())
"""


def _py_constants(d: dict) -> list[str]:
    """The constant lines of pult_table.py: one `NAME = <literal>` per name, values as Python literals."""
    c, o, s = d["container"], d["outputs"], d["streams"]
    kinds = [_enumerator("place_kinds", k) for k in d["place_kinds"]]
    ring, rec = envelope_slots(d), rec_table(d)
    kind_of = {m["n"]: m["kind"] for m in s["members"]}
    numbers = list(range(1, d["strom_n"] + 1))
    taps = [x for x in rec if x["kind"] in ("stream", "place")]
    mix_place, mix_bus, mix_master = _mix_starts(d)
    main_count = sum(1 for x in ring if x["kind"] != "extension")
    first = 0
    outputs_info = []
    for x in o:
        outputs_info.append({"role": x["role"], "channels": x["channels"], "first": first})
        first += x["channels"]
    pairs = [("PLACES", len(c)), ("PLAYERS", d["players"]["count"]), ("NO_PLAYER", None), ("PLACE_IDS", [x["id"] for x in c]),
             ("PLACE_STRIPS", [x["pfad"] for x in c]), ("PLACE_KINDS", [x["kind"] for x in c]), ("PLACE_KIND_NAMES", kinds),
             ("FIXED_PLACES", [i for i, x in enumerate(c, 1) if x["kind"] in FIXED_PLACE_KINDS]),
             ("FADER_CLOSED_DB", FADER_CLOSED_DB), ("KIND_FADER_DEFAULT_DB", d.get("strip_fader_default_db", {})),
             ("PLACE_PLAYER", [x.get("player") for x in c]), ("PLACE_NUMBERS", list(range(1, len(c) + 1))),
             ("PLAYER_NUMBERS", list(range(1, d["players"]["count"] + 1)))]
    pairs += [(f"{a.upper()}_PLACES", [i for i, x in enumerate(c, 1) if x["kind"] == a]) for a in kinds]
    pairs += [("PLAYER_PREFIX", d["player_praefix"]), ("BUSSES", len(d["busse"])), ("BUS_PATHS", d["busse"]),
              ("BUS_NUMBERS", list(range(1, len(d["busse"]) + 1))), ("SENDS", len(d["sends"])), ("SEND_PATHS", d["sends"]),
              ("SEND_NUMBERS", list(range(1, len(d["sends"]) + 1))), ("MASTER", d["master"]), ("CUE", d["cue"]),
              ("SERVICES", d["dienste"]), ("BK_N", d["bk_n"]), ("CHAIN_SLOTS", d["chain_slots"]), ("CHAIN_SEPARATOR", CHAIN_SEPARATOR),
              ("CHAIN_STRIPS", chain_strips(d)), ("CHAIN_EXTRA_SLOTS", chain_extra_slots(d)), ("STREAMS", d["strom_n"]), ("STREAM_NUMBERS", numbers),
              ("STREAM_KINDS", {n: kind_of[n] for n in numbers}), ("ALIAS_STREAMS", d["alias_stroeme"]),
              ("INSTRUMENT_STREAMS", [m["n"] for m in s["members"] if m["kind"] in s.get("graph_kinds", [])]),
              ("BK_STREAMS", [m["n"] for m in s["members"] if m["kind"] == "bk"]),
              ("HOST_STREAMS", [m["n"] for m in s["members"] if m["kind"] == "instrument"]),
              ("STREAM_MIDI_TARGETS", {m["n"]: m["midi_target"] for m in s["members"] if "midi_target" in m}),
              ("STREAM_SEND_TARGETS", s["send_targets"]), ("STREAM_MIDI_PORTS", s["midi_ports"]), ("DEVICE_PORTS", s.get("device_ports", [])),
              ("ARR_RETURNS", d["returns"]["arrangement"]), ("STREAM_RETURNS", d["returns"]["streams"]),
              ("INPUT_PAIRS", d["inputs"]["audio_pairs"]), ("INPUT_PAIR_NUMBERS", list(range(1, d["inputs"]["audio_pairs"] + 1))),
              ("MIDI_IN_PORTS", d["inputs"]["midi_in_ports"]),
              ("MIDI_IN_PORT_NUMBERS", list(range(1, d["inputs"]["midi_in_ports"] + 1))),
              ("INTERNAL_INPUTS", [x["name"] for x in taps]), ("OUTPUTS", outputs_info), ("OUTPUT_CHANNELS", first),
              ("RING_CHANNELS", first), ("ENVELOPE_SLOTS", ring), ("ENVELOPE_MAIN_SLOTS", main_count),
              ("ENVELOPE_EXTENSION_SLOTS", len(ring) - main_count), ("ENVELOPE_SLOT_OF_NAME", {x["name"]: x["slot"] for x in ring}),
              ("ENVELOPE_BK_STREAM_SLOTS", {x["name"]: x["slot"] for x in ring
                                            if x["kind"] in ("stream", "extension") and kind_of.get(x["member"]) == "bk"}),
              ("REC_CODES", rec), ("REC_TAP_CODES", [x["code"] for x in taps]),
              ("REC_INPUT_BY_NAME", {x["name"]: x["code"] for x in taps}), ("REC_CODE_MAX", range_max(d, "rec_codes")),
              ("MASKS", mask_layouts(d)), ("ARR_TRACKS", d["pools"]["arr_tracks"]), ("GROUPS", d["pools"]["groups"]),
              ("INSERT_HOSTS", d["pools"]["insert_hosts"]), ("ARR_HOST_SLOTS", d["pools"]["arr_host_slots"]),
              ("MACHINES_PER_PLACE", d["machines"]["per_place"]),
              ("MACHINE_PLACES", range_max(d, "machines.places")), ("MACHINE_CELLS", d["machines"]["cells"]),
              ("FENCED_BEAT_UNITS", d["fenced"]["beat_units"]), ("FENCED_LOOP_DECKS", d["fenced"]["loop_decks"]),
              ("FENCED_LOOP_TRACKS", d["fenced"]["loop_tracks"]), ("FENCED_LOOP_CELLS", d["fenced"]["loop_cells"]),
              ("FENCED_LAUNCHER_TRACKS", range_max(d, "fenced.launcher_tracks")), ("MIX_INDEX", d["mix_index"]),
              ("MIX_PLACE_FIRST", mix_place), ("MIX_BUS_FIRST", mix_bus), ("MIX_MASTER", mix_master),
              ("KEY_TABLE_SIZE", len(c) + d["strom_n"])]
    return [f"{name} = {value!r}" for name, value in pairs]


def erzeuge_py(d: dict) -> str:
    """pult_table.py: the constants of the console source as literals and the lookup functions, stdlib only."""
    if "pad" not in d["place_kinds"]:
        raise PultFehler("place_kinds: pad_index and place_of_pad need the kind pad")
    z = ["# " + s for s in KOPF.split("\n")]
    z += ['"""Console counts and tables for Python tools (import with djk/contract on sys.path)."""', ""]
    z += _py_constants(d)
    text = PY_FUNCTIONS.replace("@STROM@", STREAM_PREFIX).replace("@ALIAS@", ALIAS_PREFIX).replace("@EIN@", INPUT_PAIR_PREFIX)
    z += ["", ""] + text.split("\n")
    return "\n".join(z) + "\n"


def erzeuge_sh(d: dict) -> str:
    """djk/start/pult.sh: shell variables and functions for start scripts; sourcing it has no side effect."""
    c, o = d["container"], d["outputs"]
    z = ["# " + s for s in KOPF.split("\n")]
    z += ["# Sourced by start scripts: variables and functions only, no side effect.", "# shellcheck disable=SC2034", "",
          f"PULT_PLACES={len(c)}", f"PULT_PLAYERS={d['players']['count']}", f"PULT_BUSSES={len(d['busse'])}",
          f"PULT_SENDS={len(d['sends'])}", f"PULT_STREAMS={d['strom_n']}", f"PULT_INPUT_PAIRS={d['inputs']['audio_pairs']}",
          f"PULT_MIDI_IN_PORTS={d['inputs']['midi_in_ports']}", f"PULT_ARR_HOST_SLOTS={d['pools']['arr_host_slots']}"]
    ring_channels = 0
    for x in o:
        ring_channels += x["channels"]
    numbers = lambda n: " ".join(str(i) for i in range(1, n + 1))  # noqa: E731
    z += [f"PULT_RING_CHANNELS={ring_channels}", f'PULT_PLACE_STRIPS="{" ".join(x["pfad"] for x in c)}"',
          f'PULT_PLAYER_NUMBERS="{numbers(d["players"]["count"])}"', f'PULT_BUS_PATHS="{" ".join(d["busse"])}"',
          f'PULT_SEND_PATHS="{" ".join(d["sends"])}"', f'PULT_ALIAS_STREAMS="{" ".join(str(n) for n in d["alias_stroeme"])}"',
          f'PULT_BK_STREAMS="{" ".join(str(m["n"]) for m in d["streams"]["members"] if m["kind"] == "bk")}"',
          f'PULT_HOST_STREAMS="{" ".join(str(m["n"]) for m in d["streams"]["members"] if m["kind"] == "instrument")}"',
          f'PULT_INPUT_PAIR_NUMBERS="{numbers(d["inputs"]["audio_pairs"])}"',
          f'PULT_MIDI_IN_PORT_NUMBERS="{numbers(d["inputs"]["midi_in_ports"])}"',
          f'PULT_OUTPUT_ROLES="{" ".join(str(x["role"]) for x in o)}"']
    for x in o:
        role = _enumerator("outputs", re.sub(r"[^a-z0-9_]", "_", str(x["role"]).lower())).upper()
        z.append(f"PULT_OUTPUT_{role}_CHANNELS={x['channels']}")
    z.append("")
    z.append("# rc 0 = yes, 1 = no (also for anything that is not a plain positive number of at most nine digits)")
    for name, limit in (("place", len(c)), ("player", d["players"]["count"]), ("input_pair", d["inputs"]["audio_pairs"]),
                         ("midi_in_port", d["inputs"]["midi_in_ports"])):
        z.append(f"pult_is_{name}() {{ case \"${{1:-}}\" in ''|*[!0-9]*|0*|??????????*) return 1;; esac; "
                 f"[ \"$1\" -ge 1 ] && [ \"$1\" -le {limit} ]; }}")
    return "\n".join(z) + "\n"
