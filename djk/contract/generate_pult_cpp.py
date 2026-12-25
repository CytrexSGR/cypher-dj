"""C++ (pult_table.h) and plain C (pult_zahlen.h) targets of the pult generator."""
from __future__ import annotations

import re
from pathlib import Path

from generate_pult_source import (CHAIN_SEPARATOR, FADER_CLOSED_DB, FIXED_PLACE_KINDS, KOPF, PultFehler, REC_KINDS, RING_KINDS, ZIELE, _ohne_bk, _q,
                                 range_max)
from generate_pult_tables import (ALIAS_PREFIX, INPUT_PAIR_PREFIX, STREAM_PREFIX, _enum_line, _enumerator, _mask_field, _mix_starts, _table_line,
                                 envelope_slots, mask_layouts, rec_table)


CPP_FUNCTIONS = r'''inline constexpr bool is_place(int n) noexcept { return n >= 1 && n <= PULT_PLACES; }
inline constexpr bool is_player(int n) noexcept { return n >= 1 && n <= PULT_PLAYERS; }
inline constexpr bool is_bus(int n) noexcept { return n >= 1 && n <= PULT_BUSSE; }
inline constexpr bool is_send(int n) noexcept { return n >= 1 && n <= PULT_SENDS; }
inline constexpr bool is_stream(int n) noexcept { return n >= 1 && n <= PULT_STREAMS; }
inline constexpr bool is_alias_stream(int n) noexcept {
    for (int i = 0; i < PULT_ALIAS_STROEME_N; ++i)
        if (PULT_ALIAS_STROEME[i] == n) return true;
    return false;
}
inline constexpr bool is_input_pair(int n) noexcept { return n >= 1 && n <= PULT_INPUT_PAIRS; }
inline constexpr bool is_midi_in_port(int n) noexcept { return n >= 1 && n <= PULT_MIDI_IN_PORTS; }

// places and their players; the pad index counts the pad places from 1, 0 means "no pad place"
inline constexpr PultPlaceKind kind_of_place(int n) noexcept { return is_place(n) ? PULT_PLACE_KIND[n - 1] : PultPlaceKind::none; }
inline constexpr int pad_index(int place) noexcept {
    int k = 0;
    for (int i = 0; i < PULT_PLACES; ++i) {
        if (PULT_PLACE_KIND[i] != PultPlaceKind::pad) continue;
        ++k;
        if (i + 1 == place) return k;
    }
    return 0;
}
inline constexpr int place_of_pad(int pad) noexcept {
    int k = 0;
    for (int i = 0; i < PULT_PLACES; ++i) {
        if (PULT_PLACE_KIND[i] != PultPlaceKind::pad) continue;
        ++k;
        if (k == pad) return i + 1;
    }
    return 0;
}
// a place whose type is fixed by its kind (kind loops): the place type cannot be chosen
inline constexpr bool is_fixed_place(int n) noexcept {
    for (int i = 0; i < PULT_FIXED_PLACES_N; ++i)
        if (PULT_FIXED_PLACES[i] == n) return true;
    return false;
}
inline constexpr const char* strip_of_place(int n) noexcept { return is_place(n) ? PULT_CONTAINER_PFAD[n - 1] : nullptr; }
inline constexpr int player_of_place(int n) noexcept { return is_place(n) ? PULT_CONTAINER_PLAYER[n - 1] : PULT_NO_PLAYER; }

// mixer order: places, then busses, then the master (0-based index, -1 / 0 when there is none)
inline constexpr int mix_index_of_place(int n) noexcept { return is_place(n) ? PULT_MIX_PLACE_FIRST + n - 1 : -1; }
inline constexpr int mix_index_of_bus(int n) noexcept { return is_bus(n) ? PULT_MIX_BUS_FIRST + n - 1 : -1; }
inline constexpr int place_of_mix_index(int k) noexcept {
    return (k >= PULT_MIX_PLACE_FIRST && k < PULT_MIX_PLACE_FIRST + PULT_PLACES) ? k - PULT_MIX_PLACE_FIRST + 1 : 0;
}
inline constexpr int bus_of_mix_index(int k) noexcept {
    return (k >= PULT_MIX_BUS_FIRST && k < PULT_MIX_BUS_FIRST + PULT_BUSSE) ? k - PULT_MIX_BUS_FIRST + 1 : 0;
}

// envelope ring slots; -1 when there is no slot (`any` takes the first slot of the kind whatever its member)
inline constexpr int pult_envelope_find(PultEnvelopeSlotKind kind, int member, bool any = false) noexcept {
    for (int i = 0; i < PULT_ENVELOPE_SLOTS_N; ++i)
        if (PULT_ENVELOPE_SLOT[i].kind == kind && (any || PULT_ENVELOPE_SLOT[i].member == member)) return i;
    return -1;
}
inline constexpr int envelope_slot_of_place(int place) noexcept { return pult_envelope_find(PultEnvelopeSlotKind::place_strip, place); }
inline constexpr int envelope_slot_of_player_tap(int player) noexcept { return pult_envelope_find(PultEnvelopeSlotKind::player_tap, player); }
// a stream strip, the extension slot of a stream or the production strip (its stream number): the slot whose name is erz/<stream>
inline constexpr int envelope_slot_of_stream(int stream) noexcept {
    const int slot = pult_envelope_find(PultEnvelopeSlotKind::stream, stream);
    if (slot >= 0) return slot;
    const int extension = pult_envelope_find(PultEnvelopeSlotKind::extension, stream);
    return extension >= 0 ? extension : pult_envelope_find(PultEnvelopeSlotKind::production_strip, stream);
}
inline constexpr int envelope_slot_of_production() noexcept { return pult_envelope_find(PultEnvelopeSlotKind::production_strip, 0, true); }
inline constexpr int envelope_slot_of_master() noexcept { return pult_envelope_find(PultEnvelopeSlotKind::master, 0, true); }
inline constexpr int envelope_slot_of_cue() noexcept { return pult_envelope_find(PultEnvelopeSlotKind::cue, 0, true); }

// REC codes: the index of a tap code in PULT_REC_TAP_CODE, and whether a code is an external audio input pair
inline constexpr int rec_tap_slot(int code) noexcept {
    for (int i = 0; i < PULT_REC_TAPS; ++i)
        if (PULT_REC_TAP_CODE[i] == code) return i;
    return -1;
}
inline constexpr bool rec_is_external(int code) noexcept {
    for (int i = 0; i < PULT_REC_CODES_N; ++i)
        if (PULT_REC_CODE[i].code == code && PULT_REC_CODE[i].kind == PultRecKind::input_pair) return true;
    return false;
}

// path parser. A number is read with all its digits, has no leading zero and is followed by the end or by '/'.
enum class PultEntity : int { none = 0, place = 1, player = 2, bus = 3, send = 4, stream = 5, alias_stream = 6, input_pair = 7 };
struct PultPath {
    PultEntity entity;
    int member;
    std::string_view rest;
};
inline constexpr int pult_number_after(std::string_view path, std::string_view prefix, std::string_view* rest) noexcept {
    if (path.size() <= prefix.size() + 1 || path.substr(0, prefix.size()) != prefix || path[prefix.size()] != '/') return 0;
    std::string_view::size_type i = prefix.size() + 1;
    if (path[i] < '1' || path[i] > '9') return 0;
    int n = 0;
    while (i < path.size() && path[i] >= '0' && path[i] <= '9') {
        n = n * 10 + (path[i] - '0');
        if (n > 1000000) return 0;
        ++i;
    }
    if (i < path.size() && path[i] != '/') return 0;
    if (rest != nullptr) *rest = i < path.size() ? path.substr(i + 1) : std::string_view();
    return n;
}
inline constexpr int pult_member_of_table(const char* const* table, int count, std::string_view path, std::string_view* rest) noexcept {
    for (int i = 0; i < count; ++i) {
        const std::string_view p(table[i]);
        if (path.size() < p.size() || path.substr(0, p.size()) != p) continue;
        if (path.size() > p.size() && path[p.size()] != '/') continue;
        if (rest != nullptr) *rest = path.size() > p.size() ? path.substr(p.size() + 1) : std::string_view();
        return i + 1;
    }
    return 0;
}
// the member number of `path` for one entity (0 when the path is none of it); `rest` gets the text after the member and its '/'
inline constexpr int member_of_path(PultEntity e, std::string_view path, std::string_view* rest = nullptr) noexcept {
    std::string_view prefix;
    switch (e) {
        case PultEntity::place: return pult_member_of_table(PULT_CONTAINER_PFAD, PULT_PLACES, path, rest);
        case PultEntity::bus: return pult_member_of_table(PULT_BUS_PFAD, PULT_BUSSE, path, rest);
        case PultEntity::send: return pult_member_of_table(PULT_SEND_PFAD, PULT_SENDS, path, rest);
        case PultEntity::player: prefix = PULT_PLAYER_PRAEFIX; break;
        case PultEntity::stream: prefix = "@STROM@"; break;
        case PultEntity::alias_stream: prefix = "@ALIAS@"; break;
        case PultEntity::input_pair: prefix = "@EIN@"; break;
        case PultEntity::none: return 0;
    }
    std::string_view r;
    const int n = pult_number_after(path, prefix, &r);
    const bool ok = (e == PultEntity::player && is_player(n)) || (e == PultEntity::stream && is_stream(n)) ||
                    (e == PultEntity::alias_stream && is_alias_stream(n)) || (e == PultEntity::input_pair && is_input_pair(n));
    if (!ok) return 0;
    if (rest != nullptr) *rest = r;
    return n;
}
// tries place, bus, send, stream, alias_stream, input_pair, player in this order: deck/1/... is place 1, deck/3/... is player 3
inline constexpr PultPath parse_path(std::string_view path) noexcept {
    constexpr PultEntity order[7] = {PultEntity::place, PultEntity::bus, PultEntity::send, PultEntity::stream, PultEntity::alias_stream,
                                     PultEntity::input_pair, PultEntity::player};
    for (const PultEntity e : order) {
        std::string_view rest;
        const int n = member_of_path(e, path, &rest);
        if (n != 0) return PultPath{e, n, rest};
    }
    return PultPath{PultEntity::none, 0, std::string_view()};
}'''.replace("@STROM@", STREAM_PREFIX).replace("@ALIAS@", ALIAS_PREFIX).replace("@EIN@", INPUT_PAIR_PREFIX)


def _cpp_additions(d: dict) -> list[str]:
    """The names added by the /2 source, appended to pult_table.h before the namespace ends."""
    c, o = d["container"], d["outputs"]
    s, stream_members = d["streams"], d["streams"]["members"]
    kinds = [_enumerator("place_kinds", k) for k in d["place_kinds"]]
    stream_kinds = [_enumerator("streams.kinds", k) for k in s["kinds"]]
    ring, rec, masks = envelope_slots(d), rec_table(d), mask_layouts(d)
    mix_place, mix_bus, mix_master = _mix_starts(d)
    z = ["// one source /2: names added in train D; the lines above keep their text"]
    machine_places = range_max(d, "machines.places")
    z += ["inline constexpr int PULT_PLACES = PULT_CONTAINER;", f"inline constexpr int PULT_PLAYERS = {d['players']['count']};",
          "inline constexpr int PULT_NO_PLAYER = 0;", "inline constexpr int PULT_STREAMS = PULT_STROEME;",
          f"inline constexpr int PULT_CHAIN_SLOTS = {d['chain_slots']};",
          f"inline constexpr char PULT_CHAIN_SEPARATOR = '{CHAIN_SEPARATOR}';",
          f"inline constexpr int PULT_ARR_RETURNS = {d['returns']['arrangement']};",
          f"inline constexpr int PULT_STREAM_RETURNS = {d['returns']['streams']};",
          f"inline constexpr int PULT_INPUT_PAIRS = {d['inputs']['audio_pairs']};",
          f"inline constexpr int PULT_MIDI_IN_PORTS = {d['inputs']['midi_in_ports']};",
          f"inline constexpr int PULT_ARR_TRACKS = {d['pools']['arr_tracks']};", f"inline constexpr int PULT_GROUPS = {d['pools']['groups']};",
          f"inline constexpr int PULT_INSERT_HOSTS = {d['pools']['insert_hosts']};",
          f"inline constexpr int PULT_ARR_HOST_SLOTS = {d['pools']['arr_host_slots']};",
          f"inline constexpr int PULT_MACHINES_PER_PLACE = {d['machines']['per_place']};",
          f"inline constexpr int PULT_MACHINE_PLACES = {machine_places};", f"inline constexpr int PULT_MACHINE_CELLS = {d['machines']['cells']};",
          f"inline constexpr int PULT_FENCED_BEAT_UNITS = {d['fenced']['beat_units']};",
          f"inline constexpr int PULT_FENCED_LOOP_DECKS = {d['fenced']['loop_decks']};",
          f"inline constexpr int PULT_FENCED_LOOP_TRACKS = {d['fenced']['loop_tracks']};",
          f"inline constexpr int PULT_FENCED_LOOP_CELLS = {d['fenced']['loop_cells']};",
          f"inline constexpr int PULT_FENCED_LAUNCHER_TRACKS = {range_max(d, 'fenced.launcher_tracks')};",
          f"inline constexpr int PULT_KEY_TABLE_SIZE = {len(c) + d['strom_n']};",
          f"inline constexpr int PULT_MIX_PLACE_FIRST = {mix_place};", f"inline constexpr int PULT_MIX_BUS_FIRST = {mix_bus};",
          f"inline constexpr int PULT_MIX_MASTER = {mix_master};", ""]
    # places
    z += [_enum_line("PultPlaceKind", kinds, zero_name="none"),
          _table_line("PultPlaceKind", "PULT_PLACE_KIND", [f"PultPlaceKind::{x['kind']}" for x in c], "PULT_PLACES", "PultPlaceKind::none"),
          f"inline constexpr float PULT_FADER_CLOSED_DB = {FADER_CLOSED_DB}.0f;",   # default of a channel fader, by PultPlaceKind
          _table_line("float", "PULT_KIND_FADER_DEFAULT_DB",
                      ["PULT_FADER_CLOSED_DB"] + [f"{d.get('strip_fader_default_db', {}).get(k, FADER_CLOSED_DB)}.0f" for k in d["place_kinds"]],
                      str(len(d["place_kinds"]) + 1), "PULT_FADER_CLOSED_DB"),
          _table_line("const char*", "PULT_PLACE_ID", [_q(x["id"]) for x in c], "PULT_PLACES", "nullptr"),
          _table_line("int", "PULT_PLACE_NUMBERS", list(range(1, len(c) + 1)), "PULT_PLACES", "0"),
          _table_line("int", "PULT_PLAYER_NUMBERS", list(range(1, d["players"]["count"] + 1)), "PULT_PLAYERS", "0")]
    for kind in kinds:
        place_numbers = [i for i, x in enumerate(c, 1) if x["kind"] == kind]
        n = f"PULT_{kind.upper()}_PLACES_N"
        z += [f"inline constexpr int {n} = {len(place_numbers)};", _table_line("int", f"PULT_{kind.upper()}_PLACES", place_numbers, n, "0")]
    fixed = [i for i, x in enumerate(c, 1) if x["kind"] in FIXED_PLACE_KINDS]
    z += [f"inline constexpr int PULT_FIXED_PLACES_N = {len(fixed)};", _table_line("int", "PULT_FIXED_PLACES", fixed, "PULT_FIXED_PLACES_N", "0")]
    if "pad" not in kinds:
        raise PultFehler("place_kinds: pad_index and place_of_pad need the kind pad")
    z.append("")
    # streams
    kind_of = {m["n"]: m["kind"] for m in stream_members}
    instrument_streams = [m["n"] for m in stream_members if m["kind"] in s.get("graph_kinds", [])]
    bk = [m["n"] for m in stream_members if m["kind"] == "bk"]
    host_streams = [m["n"] for m in stream_members if m["kind"] == "instrument"]
    midi = {m["n"]: m["midi_target"] for m in stream_members if "midi_target" in m}
    z += [_enum_line("PultStreamKind", stream_kinds),
          _table_line("PultStreamKind", "PULT_STREAM_KIND", [f"PultStreamKind::{kind_of[n]}" for n in range(1, d["strom_n"] + 1)], "PULT_STREAMS",
                f"PultStreamKind::{stream_kinds[0]}"),
          f"inline constexpr int PULT_INSTRUMENT_STREAMS_N = {len(instrument_streams)};",
          _table_line("int", "PULT_INSTRUMENT_STREAMS", instrument_streams, "PULT_INSTRUMENT_STREAMS_N", "0"),
          f"inline constexpr int PULT_BK_STREAMS_N = {len(bk)};", _table_line("int", "PULT_BK_STREAMS", bk, "PULT_BK_STREAMS_N", "0"),
          f"inline constexpr int PULT_HOST_STREAMS_N = {len(host_streams)};",
          _table_line("int", "PULT_HOST_STREAMS", host_streams, "PULT_HOST_STREAMS_N", "0"),
          f"inline constexpr int PULT_STREAM_SENDS = {len(s['send_targets'])};",
          _table_line("const char*", "PULT_STREAM_SEND_TARGET", [_q(t) for t in s["send_targets"]], "PULT_STREAM_SENDS", "nullptr"),
          f"inline constexpr int PULT_STREAM_MIDI_PORTS = {s['midi_ports']};",
          f"inline constexpr int PULT_DEVICE_PORTS_N = {len(s.get('device_ports', []))};",
          _table_line("int", "PULT_DEVICE_PORT", s.get("device_ports", []), "PULT_DEVICE_PORTS_N", "0"),
          _table_line("const char*", "PULT_STREAM_MIDI_TARGET", [_q(midi[n]) if n in midi else "nullptr" for n in range(1, d["strom_n"] + 1)],
                "PULT_STREAMS", "nullptr"), ""]
    # outputs and the audio ring
    firsts, total = [], 0
    for x in o:
        firsts.append(total)
        total += x["channels"]
    z += [f"inline constexpr int PULT_OUTPUTS = {len(o)};",
          _table_line("const char*", "PULT_OUTPUT_ROLE", [_q(x["role"]) for x in o], "PULT_OUTPUTS", "nullptr"),
          _table_line("int", "PULT_OUTPUT_CHANNELS", [x["channels"] for x in o], "PULT_OUTPUTS", "0"),
          _table_line("int", "PULT_OUTPUT_FIRST", firsts, "PULT_OUTPUTS", "0"), f"inline constexpr int PULT_RING_CHANNELS = {total};", ""]
    # envelope ring
    main_count = sum(1 for x in ring if x["kind"] != "extension")
    z += [_enum_line("PultEnvelopeSlotKind", list(RING_KINDS)),
          "struct PultEnvelopeSlot { PultEnvelopeSlotKind kind; int member; const char* name; };",
          f"inline constexpr int PULT_ENVELOPE_SLOTS_N = {len(ring)};", f"inline constexpr int PULT_ENVELOPE_MAIN_SLOTS = {main_count};",
          f"inline constexpr int PULT_ENVELOPE_EXTENSION_SLOTS = {len(ring) - main_count};",
          f"inline constexpr PultEnvelopeSlot PULT_ENVELOPE_SLOT[PULT_ENVELOPE_SLOTS_N] = {{"]
    z += [f"    {{PultEnvelopeSlotKind::{x['kind']}, {x['member']}, {_q(x['name'])}}}," for x in ring]
    z += ["};", ""]
    # REC
    mix_of_place = {x["pfad"]: mix_place + i for i, x in enumerate(c)}
    taps = [x for x in rec if x["kind"] in ("stream", "place")]
    tap_sources = [("true" if x["kind"] == "stream" else "false", x["member"] if x["kind"] == "stream" else mix_of_place[x["name"]]) for x in taps]
    z += [_enum_line("PultRecKind", list(REC_KINDS)), "struct PultRecCode { int code; PultRecKind kind; int member; bool active; };",
          f"inline constexpr int PULT_REC_CODES_N = {len(rec)};",
          f"inline constexpr PultRecCode PULT_REC_CODE[PULT_REC_CODES_N] = {{"]
    z += [f"    {{{x['code']}, PultRecKind::{x['kind']}, {x['member']}, {'true' if x['active'] else 'false'}}}," for x in rec]
    z += ["};", f"inline constexpr int PULT_REC_CODE_MAX = {range_max(d, 'rec_codes')};",
          "// the number of external input codes (kind input_pair); the other codes are taps or inactive",
          f"inline constexpr int PULT_REC_EXTERNAL = {sum(1 for x in rec if x['kind'] == 'input_pair')};",
          f"inline constexpr int PULT_REC_TAPS = {len(taps)};",
          _table_line("int", "PULT_REC_TAP_CODE", [x["code"] for x in taps], "PULT_REC_TAPS", "0"),
          "// stream: the stream buffer n (1-based); not stream: the mixer input n (0-based mixer index) of the place",
          "struct PultRecTap { bool stream; int n; };",
          _table_line("PultRecTap", "PULT_REC_TAP_SOURCE", [f"{{{b}, {n}}}" for b, n in tap_sources], "PULT_REC_TAPS", "{false, 0}"), ""]
    # masks
    ordered = []
    for name, m in masks.items():
        base = f"PULT_MASK_{_enumerator('masks', name.lower()).upper()}"
        z.append(f"inline constexpr int {base}_BITS = {m['bits']};")
        for f in m["fields"]:
            field = f"{base}_{_mask_field(f['entity'])}"
            z += [f"inline constexpr int {field}_FROM = {f['from']};", f"inline constexpr int {field}_WIDTH = {f['width']};"]
            ordered.append((name, base, field, f))
            z.append(f'static_assert({field}_FROM + {field}_WIDTH <= {base}_BITS, "pult.json masks.{name}: {f["entity"]} does not fit the word");')
    for i, (name, _, a, fa) in enumerate(ordered):
        for name_b, _, b, fb in ordered[i + 1:]:
            if name_b == name:
                z.append(f'static_assert({a}_FROM + {a}_WIDTH <= {b}_FROM || {b}_FROM + {b}_WIDTH <= {a}_FROM, '
                         f'"pult.json masks.{name}: {fa["entity"]} and {fb["entity"]} overlap");')
    functions = CPP_FUNCTIONS
    if any(x["kind"] == "extension" and x["member"] < 0 for x in envelope_slots(d)):
        # a place may own an extension slot (member = minus its place number, so that it never meets a stream number)
        old = "inline constexpr int envelope_slot_of_place(int place) noexcept { return pult_envelope_find(PultEnvelopeSlotKind::place_strip, place); }"
        new = ("inline constexpr int envelope_slot_of_place(int place) noexcept {\n"
               "    const int slot = pult_envelope_find(PultEnvelopeSlotKind::place_strip, place);\n"
               "    return slot >= 0 ? slot : pult_envelope_find(PultEnvelopeSlotKind::extension, -place);\n}")
        if old not in functions:
            raise PultFehler("erzeuge_pult_cpp: envelope_slot_of_place line not found")
        functions = functions.replace(old, new)
    z += ["", functions, ""]
    return z


def erzeuge_cpp(d: dict) -> str:
    c, r = d["container"], d["regler"]
    z = ["// " + s for s in KOPF.split("\n")]
    z += ["// The suffix tables hold the suffixes below one strip WITHOUT the bk/<k> token (that family is PULT_BK_N wide).",
          "#pragma once", "#include <string_view>", "", "namespace cdj {", "",
          f"inline constexpr int PULT_CONTAINER = {len(c)};",
          f"inline constexpr int PULT_BUSSE = {len(d['busse'])};",
          f"inline constexpr int PULT_SENDS = {len(d['sends'])};",
          f"inline constexpr int PULT_BK_N = {d['bk_n']};",
          f"inline constexpr int PULT_STROEME = {d['strom_n']};",
          f"inline constexpr const char* PULT_PLAYER_PRAEFIX = {_q(d['player_praefix'])};", "",
          f"inline constexpr const char* PULT_CONTAINER_PFAD[{len(c)}] = {{" + ", ".join(_q(x["pfad"]) for x in c) + "};",
          f"inline constexpr int PULT_CONTAINER_PLAYER[{len(c)}] = {{" + ", ".join(str(x.get("player") or 0) for x in c) + "};",
          f"inline constexpr const char* PULT_BUS_PFAD[{len(d['busse'])}] = {{" + ", ".join(_q(x) for x in d["busse"]) + "};",
          f"inline constexpr const char* PULT_SEND_PFAD[{len(d['sends'])}] = {{" + ", ".join(_q(x) for x in d["sends"]) + "};",
          f"inline constexpr int PULT_ALIAS_STROEME_N = {len(d['alias_stroeme'])};",
          f"inline constexpr int PULT_ALIAS_STROEME[PULT_ALIAS_STROEME_N] = {{" + ", ".join(str(n) for n in d["alias_stroeme"]) + "};",
          f"inline constexpr int PULT_MIX_INDEX_N = {len(d['mix_index'])};",
          f"inline constexpr const char* PULT_MIX_INDEX[PULT_MIX_INDEX_N] = {{" + ", ".join(_q(x) for x in d["mix_index"]) + "};", ""]
    for name, fam in (("ZUG", "zug"), ("BUS", "bus"), ("PLAYER", "player")):
        l = _ohne_bk(r[fam])
        z.append(f"inline constexpr int PULT_{name}_N = {len(l)};")
        z.append(f"inline constexpr const char* PULT_{name}_SUFFIX[PULT_{name}_N] = {{")
        z += [f"    {_q(s)}," for s in l]
        z.append("};")
        z.append("")
    z += _cpp_additions(d)
    z += ["}  // namespace cdj", ""]
    return "\n".join(z)


def erzeuge_c(d: dict) -> str:
    """pult_zahlen.h: counts and the envelope slot X macro as plain macros (valid C11 and C++20). The ring and envelope values carry the
    unsigned suffix of ring.h and hulls.h so that one side can take its value from here without a type change."""
    o, ring = d["outputs"], envelope_slots(d)
    kind_of = {m["n"]: m["kind"] for m in d["streams"]["members"]}
    main_count = sum(1 for x in ring if x["kind"] != "extension")
    bk_slots = [x for x in ring if x["kind"] in ("stream", "extension") and kind_of.get(x["member"]) == "bk"]
    guard = "CYPHERDJ_" + re.sub(r"[^A-Z0-9]", "_", Path(ZIELE["c"]).name.upper())   # the include guard comes from the target file name
    z = ["/* " + KOPF.split("\n")[0], " * " + KOPF.split("\n")[1] + " */", f"#ifndef {guard}", f"#define {guard}", "",
         f"#define CDJ_PULT_PLACES {len(d['container'])}", f"#define CDJ_PULT_PLAYERS {d['players']['count']}",
         f"#define CDJ_PULT_BUSSES {len(d['busse'])}", f"#define CDJ_PULT_SENDS {len(d['sends'])}", f"#define CDJ_PULT_STREAMS {d['strom_n']}",
         f"#define CDJ_PULT_INPUT_PAIRS {d['inputs']['audio_pairs']}", f"#define CDJ_PULT_MIDI_IN_PORTS {d['inputs']['midi_in_ports']}",
         f"#define CDJ_PULT_ARR_RETURNS {d['returns']['arrangement']}", f"#define CDJ_PULT_STREAM_RETURNS {d['returns']['streams']}",
         f"#define CDJ_PULT_OUTPUTS {len(o)}"]
    first = 0
    for x in o:
        role = _enumerator("outputs", re.sub(r"[^a-z0-9_]", "_", str(x["role"]).lower())).upper()
        z += [f"#define CDJ_PULT_OUTPUT_{role}_FIRST {first}", f"#define CDJ_PULT_OUTPUT_{role}_CHANNELS {x['channels']}"]
        first += x["channels"]
    z += ["/* the audio ring channels (outputs in order); ring.h takes CDJ_RING_KANAELE from here (train E) */",
          f"#define CDJ_PULT_RING_CHANNELS {first}u", f"#define CDJ_PULT_ENVELOPE_MAIN_SLOTS {main_count}u",
          f"#define CDJ_PULT_ENVELOPE_EXTENSION_SLOTS {len(ring) - main_count}u",
          "#define CDJ_PULT_ENVELOPE_BK_STREAM_SLOTS(X) " + " ".join(f"X({x['member']}, {x['slot']})" for x in bk_slots),
          "", "#endif", ""]
    return "\n".join(z)
