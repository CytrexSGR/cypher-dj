"""Ties of the pult generator to the hand-written files defs.schema.json and osc.json (generated lines and ranges inside them)."""
from __future__ import annotations

import json
import re
from pathlib import Path

from generate_pult_source import PLACEHOLDER, PultFehler, WURZEL, chain_extra_slots, members, range_max
from generate_pult_tables import _entity_paths, entity_alternation, number_pattern


SCHEMA_FILE = "djk/contract/schemas/defs.schema.json"
SCHEMA_OLD_PATTERN = re.compile(r'("pattern": )"(?:[^"\\]|\\.)*"(\},?)$')


def _schema_lines(d: dict) -> tuple[dict, list[tuple[str, str]]]:
    """The generated part of defs.schema.json: the new numbers or patterns of the three old keys, and the ten new lines in order."""
    place_alt = entity_alternation(d, "place")
    bus_alt = entity_alternation(d, "bus")
    channel_pattern = f"^({place_alt}|{bus_alt}|{d['master']}|{d['cue']})$"
    listen_pattern = f"^({entity_alternation(d, 'player')}|{entity_alternation(d, 'pad_place')})$"
    rewrites = {"kanal": ("pattern", channel_pattern), "hoer_kanal": ("pattern", listen_pattern), "deck_nr": ("range", range_max(d, "players"))}

    def number_def(key: str, label: str, name: str) -> tuple[str, str]:
        text = f"{label}; generated from djk/contract/pult.json"
        return key, (f'  "{key}": {{"description": {json.dumps(text)}, "type": "integer", "minimum": 1, '
                     f'"maximum": {range_max(d, name)}}},')

    def path_def(key: str, label: str, entity: str) -> tuple[str, str]:
        text = f"{label}; generated from djk/contract/pult.json"
        alternation = entity_alternation(d, entity)
        if len({p.rpartition("/")[0] for p in _entity_paths(d, entity)}) > 1:   # several prefixes: the group keeps the anchors apart
            alternation = f"({alternation})"
        return key, (f'  "{key}": {{"description": {json.dumps(text)}, "type": "string", '
                     f'"pattern": {json.dumps("^" + alternation + "$")}}},')

    new_lines = [number_def("place_nr", "A DJ place (container) number", "places"),
           path_def("place_strip", "The channel strip path of a DJ place", "place"),
           number_def("bus_nr", "A bus number", "busses"),
           path_def("bus_path", "A bus strip path", "bus"),
           number_def("send_nr", "A send number", "sends"),
           path_def("send_path", "A send (effect return) path", "send"),
           number_def("input_pair_nr", "An audio input pair number", "inputs.audio_pairs"),
           path_def("input_pair_path", "An audio input pair path", "input_pair"),
           number_def("midi_in_port_nr", "A raw MIDI input port number", "inputs.midi_in_ports"),
           number_def("stream_nr", "A stream number", "streams")]
    return rewrites, new_lines


_PLACE_ITEM = r"(?:deck|pad|place|loops)/(?:\[[^\]]*\]|\d+|\((?:[^()]|\([^()]*\))*\))"
PLACE_RUN = re.compile(rf"(?<=[(|]){_PLACE_ITEM}(?:\|{_PLACE_ITEM})*(?![/\w\[(])")
CHAIN_SLOT_RUN = re.compile(r"\\\\\.\[2-[1-9]\]")   # the slot suffix `\.[2-n]` in the JSON text of the pattern line


def chain_slot_pattern(d: dict) -> str:
    """The suffix of a chain slot behind slot 1 as a regex: `.2` up to `.<chain_slots>`."""
    return r"\." + number_pattern(2, d["chain_slots"])


def regler_places_rewrite(d: dict, lines: list[str]) -> None:
    """In the pattern line of `regler_pfad` every run of place alternatives (`deck/[12]|pad/[12]`, the strips of the places: not the player
    range `deck/[1-4]/stem`, which is followed by a slash) is written from the places of the source. The rest of the hand-written pattern stays."""
    start = next((i for i, z in enumerate(lines) if z.startswith('  "regler_pfad": ')), -1)
    at = next((i for i in range(start + 1, len(lines)) if lines[i].startswith('   "pattern": ')), -1) if start >= 0 else -1
    if at < 0:
        raise PultFehler("defs.schema.json: no pattern line in regler_pfad")
    place_alt = entity_alternation(d, "place")
    lines[at], n = PLACE_RUN.subn(lambda m: place_alt, lines[at])
    if n < 1:
        raise PultFehler("defs.schema.json: regler_pfad holds no place alternatives")
    slots = json.dumps(chain_slot_pattern(d))[1:-1]   # as the pattern line spells it (JSON escapes)
    lines[at], n = CHAIN_SLOT_RUN.subn(lambda m: slots, lines[at])
    if n < 1:
        raise PultFehler("defs.schema.json: regler_pfad holds no chain slot alternatives")


def schema_rewrite(d: dict, text: str) -> str:
    """defs.schema.json with its generated parts current: the pattern of kanal and hoer_kanal, the numbers of deck_nr and the ten
    generated lines after deck_nr. Everything else stays byte for byte; PultFehler when an owned old key has no line."""
    rewrites, new_lines = _schema_lines(d)
    lines = text.split("\n")

    def find(key: str) -> int:
        for i, z in enumerate(lines):
            if z.startswith(f'  "{key}": '):
                return i
        return -1

    for key, (mode, value) in rewrites.items():
        i = find(key)
        if i < 0:
            raise PultFehler(f"defs.schema.json: line of {key} not found")
        if mode == "pattern":
            lines[i], n = SCHEMA_OLD_PATTERN.subn(lambda m: m.group(1) + json.dumps(value) + m.group(2), lines[i])
            if n != 1:
                raise PultFehler(f"defs.schema.json: no pattern in the line of {key}")
        else:
            lines[i] = re.sub(r'("minimum": )\d+', lambda m: m.group(1) + "1", lines[i])
            lines[i] = re.sub(r'("maximum": )\d+', lambda m: m.group(1) + str(value), lines[i])
    regler_places_rewrite(d, lines)
    previous = "deck_nr"
    for key, line in new_lines:
        i = find(key)
        if i >= 0:
            lines[i] = line
        else:
            lines.insert(find(previous) + 1, line)
        previous = key
    return "\n".join(lines)


def schema_fragments(d: dict) -> list[str]:
    """The pieces of regler_pfad.pattern that name console entities, written the way the pattern spells them. They are checked against the
    hand-written pattern (pruefen), never rewritten."""
    place_alt, bus_alt, sends = entity_alternation(d, "place"), entity_alternation(d, "bus"), entity_alternation(d, "send")
    send_pattern = number_pattern(1, range_max(d, "sends"))
    ret = number_pattern(1, range_max(d, "returns.arrangement"))
    return [f"({place_alt})/(fader", f"{bus_alt}/(fader", f"send/{send_pattern}|ziel", f"send/{send_pattern}|xseite",
            f"{entity_alternation(d, 'player')}/stem/", f"{sends}/rueckweg", f"({place_alt}|{bus_alt})/util/", f"{bus_alt}/mb/", f"{bus_alt}/lim/",
            f"({place_alt})/gate/", f"{entity_alternation(d, 'stream')}/bk/", f"{entity_alternation(d, 'stream')}/komp/",
            f"{entity_alternation(d, 'alias_stream')}/(fader", f"spur/{number_pattern(1, range_max(d, 'pools.arr_tracks'))}/(fader",
            f"grp/{number_pattern(1, range_max(d, 'pools.groups'))}/(fader", f"ret/{ret}/(fader", f")/send/{ret}|",
            f"/bk/{number_pattern(1, range_max(d, 'bk'))}", chain_slot_pattern(d)]


def _schema_text(root: Path) -> str:
    p = Path(root) / SCHEMA_FILE
    if not p.is_file():
        raise PultFehler(f"{SCHEMA_FILE} not found below {root}")
    return p.read_text(encoding="utf-8")


OSC_FILE = "djk/contract/osc.json"
OSC_FIELD = re.compile(r'("bereich": \[[^\],]+, )([^\],]+)(\], "entity": )(\[[^\]]*\]|"[^"]*")')
OSC_LIST = re.compile(r'("liste": )(\[[^\]]*\])(, "template": )(\[[^\]]*\])')
OSC_ADDRESS = re.compile(r'"adresse": "([^"]+)"')
OSC_FIELD_NAME = re.compile(r'\{"name": "([^"]+)"')
OSC_VALUE_NAME = re.compile(r'^\s*"([^"]+)": \{')
OSC_PLACEHOLDERS = ("place_strip", "place", "instrument_stream", "bus", "send", "player", "alias_stream", "chain_slot")


def _osc_values(d: dict, placeholder: str) -> list[str]:
    """The values one placeholder of an osc.json value-list template stands for: `<place_strip>` the strip paths, the others member numbers."""
    if placeholder == "place_strip":
        return [c["pfad"] for c in d["container"]]
    if placeholder == "place":
        return [str(n) for n, _ in members(d, "container")]
    if placeholder == "instrument_stream":
        return [str(m["n"]) for m in d["streams"]["members"] if m["kind"] in d["streams"]["graph_kinds"]]
    if placeholder == "bus":
        return [str(n) for n, _ in members(d, "busse")]
    if placeholder == "send":
        return [str(n) for n, _ in members(d, "sends")]
    if placeholder == "player":
        return [str(n) for n, _ in members(d, "players")]
    if placeholder == "alias_stream":
        return [str(n) for n in d["alias_stroeme"]]
    if placeholder == "chain_slot":   # the names of the chain slots behind slot 1 (<strip>.<n>)
        return chain_extra_slots(d)
    raise PultFehler(f"unknown placeholder <{placeholder}>")


def osc_expand_template(d: dict, template: list) -> list[str]:
    """A value-list template of osc.json expanded: an item with one placeholder becomes one item per member, other items stay literal."""
    out: list[str] = []
    for item in template:
        if not isinstance(item, str):
            raise PultFehler(f"template item {item!r} is not a string")
        found = PLACEHOLDER.findall(item)
        if not found:
            out.append(item)
        elif len(found) > 1:
            raise PultFehler(f"template item {item!r} has more than one placeholder")
        else:
            out += [item.replace(f"<{found[0]}>", w) for w in _osc_values(d, found[0])]
    return out


def osc_rewrite(d: dict, text: str, root: Path = WURZEL) -> str:
    """osc.json with its entity-tied parts current: the upper bound of every `"bereich"` that carries an `"entity"` key (the highest range
    maximum of the named ranges) and every `"liste"` that carries a `"template"` key (the expansion). Line-based; everything else stays byte
    for byte. `root` is part of the interface; the ties read nothing besides `d`."""
    lines = text.split("\n")
    address = "?"
    for i, z in enumerate(lines):
        a = OSC_ADDRESS.search(z)
        if a:
            address = a.group(1)
        if '"entity":' in z:
            name = OSC_FIELD_NAME.search(z)
            where = f"osc.json {address}.{name.group(1) if name else '?'}"
            m = OSC_FIELD.search(z)
            if not m:
                raise PultFehler(f'{where}: "entity" needs a "bereich" in front of it')
            try:
                entity = json.loads(m.group(4))
            except ValueError as e:
                raise PultFehler(f"{where}: bad entity ({e})") from e
            names = [entity] if isinstance(entity, str) else entity
            if not names or not all(isinstance(n, str) for n in names):
                raise PultFehler(f"{where}: entity must be a range name or a list of range names")
            try:
                highest = max(range_max(d, n) for n in names)
            except PultFehler as e:
                raise PultFehler(f"{where}: {e}") from e
            lines[i] = z[:m.start(2)] + str(highest) + z[m.end(2):]
        if '"template":' in z:
            name = OSC_VALUE_NAME.match(z)
            where = f"osc.json {name.group(1) if name else '?'}"
            m = OSC_LIST.search(z)
            if not m:
                raise PultFehler(f'{where}: "template" needs a "liste" in front of it')
            try:
                expanded = osc_expand_template(d, json.loads(m.group(4)))
            except (ValueError, PultFehler) as e:
                raise PultFehler(f"{where}: {e}") from e
            lines[i] = z[:m.start(2)] + json.dumps(expanded) + z[m.end(2):]
    return "\n".join(lines)


def _osc_text(root: Path) -> str:
    p = Path(root) / OSC_FILE
    if not p.is_file():
        raise PultFehler(f"{OSC_FILE} not found below {root}")
    return p.read_text(encoding="utf-8")
