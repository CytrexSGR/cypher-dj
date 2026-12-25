"""TypeScript (pult.ts) and JS (pult.js) targets of the pult generator."""
from __future__ import annotations

import json
import re

from generate_pult_page import page_lines
from generate_pult_source import (CHAIN_SEPARATOR, FADER_CLOSED_DB, FIXED_PLACE_KINDS, KOPF, PultFehler, _q, chain_extra_slots, chain_strips, kanten_liste,
                                 range_max)
from generate_pult_tables import ALIAS_PREFIX, INPUT_PAIR_PREFIX, STREAM_PREFIX, _enumerator, _mix_starts, envelope_slots, mask_layouts, rec_table


TS_FUNCTIONS = r"""export function isPlace(n@[: number]@)@[: boolean]@ { return Number.isInteger(n) && n >= 1 && n <= pultPlaces; }
export function isPlayer(n@[: number]@)@[: boolean]@ { return Number.isInteger(n) && n >= 1 && n <= pultPlayers; }
export function isBus(n@[: number]@)@[: boolean]@ { return Number.isInteger(n) && n >= 1 && n <= pultBusse; }
export function isSend(n@[: number]@)@[: boolean]@ { return Number.isInteger(n) && n >= 1 && n <= pultSends; }
export function isStream(n@[: number]@)@[: boolean]@ { return Number.isInteger(n) && n >= 1 && n <= pultStroeme; }
export function isAliasStream(n@[: number]@)@[: boolean]@ { return (PULT_ALIAS_STROEME@[ as readonly number[]]@).includes(n); }
export function isInputPair(n@[: number]@)@[: boolean]@ { return Number.isInteger(n) && n >= 1 && n <= pultInputPairs; }
export function isMidiInPort(n@[: number]@)@[: boolean]@ { return Number.isInteger(n) && n >= 1 && n <= pultMidiInPorts; }

// places and their players; the pad index counts the pad places from 1, 0 means "no pad place"
export function kindOfPlace(n@[: number]@)@[: PultPlaceKind | null]@ { return isPlace(n) ? pultPlaceKinds[n - 1] : null; }
export function padIndex(place@[: number]@)@[: number]@ {
  let k = 0;
  for (let i = 0; i < pultPlaceKinds.length; i++) {
    if (pultPlaceKinds[i] !== 'pad') continue;
    k++;
    if (i + 1 === place) return k;
  }
  return 0;
}
export function placeOfPad(pad@[: number]@)@[: number]@ {
  let k = 0;
  for (let i = 0; i < pultPlaceKinds.length; i++) {
    if (pultPlaceKinds[i] !== 'pad') continue;
    k++;
    if (k === pad) return i + 1;
  }
  return 0;
}
// a place whose type is fixed by its kind (kind loops): the place type cannot be chosen
export function isFixedPlace(n@[: number]@)@[: boolean]@ { return (pultFixedPlaces@[ as readonly number[]]@).includes(n); }
export function stripOfPlace(n@[: number]@)@[: string | null]@ { return isPlace(n) ? pultContainerPfad[n - 1] : null; }
// the value of <strip>/fader while the core has reported none (the core reports a row only when it leaves its default): the default of the
// place kind of the strip; every other strip (bus, alias, unknown) starts closed
export function pultFaderDefault(strip@[: string]@)@[: number]@ {
  const i = (pultContainerPfad@[ as readonly string[]]@).indexOf(strip);
  return i < 0 ? pultFaderClosedDb : (pultKindFaderDefaultDb@[ as Record<string, number>]@)[pultPlaceKinds[i]] ?? pultFaderClosedDb;
}
export function playerOfPlace(n@[: number]@)@[: number | null]@ { return isPlace(n) ? pultContainerPlayer[n - 1] : null; }

// mixer order: places, then busses, then the master (0-based index, -1 / 0 when there is none)
export function mixIndexOfPlace(n@[: number]@)@[: number]@ { return isPlace(n) ? pultMixPlaceFirst + n - 1 : -1; }
export function mixIndexOfBus(n@[: number]@)@[: number]@ { return isBus(n) ? pultMixBusFirst + n - 1 : -1; }
export function placeOfMixIndex(k@[: number]@)@[: number]@ {
  return Number.isInteger(k) && k >= pultMixPlaceFirst && k < pultMixPlaceFirst + pultPlaces ? k - pultMixPlaceFirst + 1 : 0;
}
export function busOfMixIndex(k@[: number]@)@[: number]@ {
  return Number.isInteger(k) && k >= pultMixBusFirst && k < pultMixBusFirst + pultBusse ? k - pultMixBusFirst + 1 : 0;
}

// the envelope ring slot of a strip name (deck/1, erz/5, master, ...), -1 when there is none
export function envelopeSlotOf(name@[: string]@)@[: number]@ {
  return Object.prototype.hasOwnProperty.call(pultEnvelopeSlotOfName, name) ? (pultEnvelopeSlotOfName@[ as Record<string, number>]@)[name] : -1;
}

// path parser. A number is read with all its digits, has no leading zero and is followed by the end or by '/'.
function pultNumberAfter(path@[: string]@, prefix@[: string]@)@[: { n: number; rest: string } | null]@ {
  if (path.length <= prefix.length + 1 || !path.startsWith(prefix) || path[prefix.length] !== '/') return null;
  let i = prefix.length + 1;
  if (path[i] < '1' || path[i] > '9') return null;
  let n = 0;
  while (i < path.length && path[i] >= '0' && path[i] <= '9') {
    n = n * 10 + (path.charCodeAt(i) - 48);
    if (n > 1000000) return null;
    i++;
  }
  if (i < path.length && path[i] !== '/') return null;
  return { n, rest: i < path.length ? path.slice(i + 1) : '' };
}
function pultMemberOfTable(table@[: readonly string[]]@, path@[: string]@)@[: { member: number; rest: string } | null]@ {
  for (let i = 0; i < table.length; i++) {
    const p = table[i];
    if (path.length < p.length || !path.startsWith(p)) continue;
    if (path.length > p.length && path[p.length] !== '/') continue;
    return { member: i + 1, rest: path.length > p.length ? path.slice(p.length + 1) : '' };
  }
  return null;
}
function pultMemberOfNumbered(prefix@[: string]@, path@[: string]@, ok@[: (n: number) => boolean]@)@[: { member: number; rest: string } | null]@ {
  const hit = pultNumberAfter(path, prefix);
  return hit !== null && ok(hit.n) ? { member: hit.n, rest: hit.rest } : null;
}
// the member number of `path` for one entity and the text after the member and its '/', null when the path is none of it;
// `<kind>_place` gives the place number of a place of that kind
export function memberOfPath(entity@[: PultEntity]@, path@[: string]@)@[: { member: number; rest: string } | null]@ {
  if (typeof path !== 'string') return null;
  switch (entity) {
    case 'place': return pultMemberOfTable(pultContainerPfad, path);
    case 'bus': return pultMemberOfTable(pultBusPfad, path);
    case 'send': return pultMemberOfTable(pultSendPfad, path);
    case 'player': return pultMemberOfNumbered(pultPlayerPraefix, path, isPlayer);
    case 'stream': return pultMemberOfNumbered('@STROM@', path, isStream);
    case 'alias_stream': return pultMemberOfNumbered('@ALIAS@', path, isAliasStream);
    case 'input_pair': return pultMemberOfNumbered('@EIN@', path, isInputPair);
    default: {
      const kind = typeof entity === 'string' && entity.endsWith('_place') ? entity.slice(0, -6) : '';
      const hit = kind === '' ? null : pultMemberOfTable(pultContainerPfad, path);
      return hit !== null && pultPlaceKinds[hit.member - 1] === kind ? hit : null;
    }
  }
}
// tries place, bus, send, stream, alias_stream, input_pair, player in this order: deck/1/... is place 1, deck/3/... is player 3
export function parsePath(path@[: string]@)@[: { entity: PultEntity; member: number; rest: string } | null]@ {
  const order@[: readonly PultEntity[]]@ = ['place', 'bus', 'send', 'stream', 'alias_stream', 'input_pair', 'player'];
  for (const entity of order) {
    const hit = memberOfPath(entity, path);
    if (hit !== null) return { entity, member: hit.member, rest: hit.rest };
  }
  return null;
}

// regex builder: the same algorithm as number_pattern, list_pattern and entity_alternation of djk/contract/generate_pult.py
function pultDigitSet(a@[: number]@, b@[: number]@)@[: string]@ {
  if (a === b) return String(a);
  return b === a + 1 ? '[' + a + b + ']' : '[' + a + '-' + b + ']';
}
function pultTensPart(firstTens@[: number]@, hi@[: number]@)@[: string[]]@ {
  const tens = Math.floor(hi / 10);
  const units = hi % 10;
  if (units === 9) return [pultDigitSet(firstTens, tens) + '[0-9]'];
  const out@[: string[]]@ = tens > firstTens ? [pultDigitSet(firstTens, tens - 1) + '[0-9]'] : [];
  out.push(String(tens) + pultDigitSet(0, units));
  return out;
}
export function numberPattern(lo@[: number]@, hi@[: number]@)@[: string]@ {
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 1 || hi < lo) throw new RangeError('numberPattern: need 1 <= lo <= hi, got ' + lo + '..' + hi);
  if (hi <= 9) return pultDigitSet(lo, hi);
  if (lo !== 1 || hi > 999) throw new RangeError('numberPattern: ranges above 9 start at 1 and end at 999 at most, got ' + lo + '..' + hi);
  const alt@[: string[]]@ = ['[1-9]', ...pultTensPart(1, Math.min(hi, 99))];
  const hundreds = Math.floor(hi / 100);
  const rest = hi % 100;
  if (hundreds > 0) {
    if (rest === 99) {
      alt.push(pultDigitSet(1, hundreds) + '[0-9][0-9]');
    } else {
      if (hundreds > 1) alt.push(pultDigitSet(1, hundreds - 1) + '[0-9][0-9]');
      for (const x of pultTensPart(0, rest)) alt.push(String(hundreds) + x);
    }
  }
  return '(' + alt.join('|') + ')';
}
export function listPattern(numbers@[: readonly number[]]@)@[: string]@ {
  if (numbers.length === 0) throw new RangeError('listPattern: empty list');
  if (numbers.every((n, i) => n === i + 1)) return numberPattern(1, numbers.length);
  return '(' + numbers.join('|') + ')';
}
function pultEntityPaths(entity@[: PultEntity]@)@[: string[]]@ {
  switch (entity) {
    case 'place': return [...pultContainerPfad];
    case 'player': return pultPlayerNumbers.map((n) => pultPlayerPraefix + '/' + n);
    case 'bus': return [...pultBusPfad];
    case 'send': return [...pultSendPfad];
    case 'stream': return pultStreamNumbers.map((n) => '@STROM@/' + n);
    case 'alias_stream': return PULT_ALIAS_STROEME.map((n) => '@ALIAS@/' + n);
    case 'input_pair': return pultInputPairNumbers.map((n) => '@EIN@/' + n);
    default: {
      const kind = typeof entity === 'string' && entity.endsWith('_place') ? entity.slice(0, -6) : '';
      const out = pultContainerPfad.filter((_p, i) => kind !== '' && pultPlaceKinds[i] === kind);
      if (out.length === 0) throw new RangeError('entityAlternation: unknown entity ' + entity);
      return out;
    }
  }
}
export function entityAlternation(entity@[: PultEntity]@)@[: string]@ {
  const groups@[: Map<string, number[]>]@ = new Map();
  for (const p of pultEntityPaths(entity)) {
    const cut = p.lastIndexOf('/');
    const prefix = p.slice(0, cut + 1);
    const group = groups.get(prefix);
    if (group === undefined) groups.set(prefix, [Number(p.slice(cut + 1))]);
    else group.push(Number(p.slice(cut + 1)));
  }
  return [...groups].map(([prefix, numbers]) => prefix + listPattern(numbers)).join('|');
}"""


def _ts_additions(d: dict, typed: bool) -> list[str]:
    """The names added by the /2 source, appended after pultMixIndex: types (ts only), constants and the functions of TS_FUNCTIONS."""
    c, o, s = d["container"], d["outputs"], d["streams"]
    kinds = [_enumerator("place_kinds", k) for k in d["place_kinds"]]
    if "pad" not in kinds:
        raise PultFehler("place_kinds: padIndex and placeOfPad need the kind pad")
    ring, rec = envelope_slots(d), rec_table(d)
    kind_of = {m["n"]: m["kind"] for m in s["members"]}
    numbers = list(range(1, d["strom_n"] + 1))
    taps = [x for x in rec if x["kind"] in ("stream", "place")]
    mix_place, mix_bus, mix_master = _mix_starts(d)
    main_count = sum(1 for x in ring if x["kind"] != "extension")
    ending = " as const;" if typed else ";"
    export_const = lambda name, w: f"export const {name} = {json.dumps(w)}{ending}"  # noqa: E731
    first = 0
    outputs_info = []
    for x in o:
        outputs_info.append({"role": x["role"], "channels": x["channels"], "first": first})
        first += x["channels"]
    z = ["// one source /2: names added in train D; the lines above keep their text"]
    if typed:
        entity_names = ["place", "player", "bus", "send", "stream", "alias_stream", "input_pair"] + [f"{a}_place" for a in kinds]
        z += ["export type PultPlaceKind = " + " | ".join(f"'{a}'" for a in kinds) + ";",
              "export type PultEntity = " + " | ".join(f"'{g}'" for g in entity_names) + ";"]
    z += [f"export const pultPlaces = {len(c)};", f"export const pultPlayers = {d['players']['count']};",
          export_const("pultPlaceIds", [x["id"] for x in c]), export_const("pultPlaceKinds", [x["kind"] for x in c]),
          export_const("pultPlaceKindNames", kinds),
          f"export const pultFaderClosedDb = {FADER_CLOSED_DB};", export_const("pultKindFaderDefaultDb", d.get("strip_fader_default_db", {})),
          export_const("pultFixedPlaces", [i for i, x in enumerate(c, 1) if x["kind"] in FIXED_PLACE_KINDS]), export_const("pultPlaceNumbers", list(range(1, len(c) + 1))),
          export_const("pultPlayerNumbers", list(range(1, d["players"]["count"] + 1)))]
    for a in kinds:
        z.append(export_const(f"pult{a.capitalize()}Places", [i for i, x in enumerate(c, 1) if x["kind"] == a]))
    z += [f"export const pultChainSlots = {d['chain_slots']};", export_const("pultChainSeparator", CHAIN_SEPARATOR),
          export_const("pultChainStrips", chain_strips(d)), export_const("pultChainExtraSlots", chain_extra_slots(d))]
    z += [export_const("pultBusNumbers", list(range(1, len(d["busse"]) + 1))), export_const("pultSendNumbers", list(range(1, len(d["sends"]) + 1))),
          export_const("pultServices", d["dienste"]), export_const("pultStreamNumbers", numbers),
          export_const("pultStreamKind", {str(n): kind_of[n] for n in numbers}),
          export_const("pultInstrumentStreams", [m["n"] for m in s["members"] if m["kind"] in s.get("graph_kinds", [])]),
          export_const("pultBkStreams", [m["n"] for m in s["members"] if m["kind"] == "bk"]),
          export_const("pultHostStreams", [m["n"] for m in s["members"] if m["kind"] == "instrument"]),
          export_const("pultStreamMidiTarget", {str(m["n"]): m["midi_target"] for m in s["members"] if "midi_target" in m}),
          export_const("pultStreamSendTargets", s["send_targets"]), f"export const pultStreamMidiPorts = {s['midi_ports']};",
          export_const("pultDevicePorts", s.get("device_ports", [])),
          f"export const pultArrReturns = {d['returns']['arrangement']};", f"export const pultStreamReturns = {d['returns']['streams']};",
          f"export const pultInputPairs = {d['inputs']['audio_pairs']};",
          export_const("pultInputPairNumbers", list(range(1, d["inputs"]["audio_pairs"] + 1))),
          f"export const pultMidiInPorts = {d['inputs']['midi_in_ports']};",
          export_const("pultMidiInPortNumbers", list(range(1, d["inputs"]["midi_in_ports"] + 1))),
          export_const("pultInternalInputs", [x["name"] for x in taps]), export_const("pultOutputs", outputs_info),
          f"export const pultOutputChannels = {first};", f"export const pultRingChannels = {first};",
          export_const("pultEnvelopeSlots", ring), f"export const pultEnvelopeMainSlots = {main_count};",
          f"export const pultEnvelopeExtensionSlots = {len(ring) - main_count};",
          export_const("pultEnvelopeSlotOfName", {x["name"]: x["slot"] for x in ring}),
          export_const("pultEnvelopeBkStreamSlots", {x["name"]: x["slot"] for x in ring
                                             if x["kind"] in ("stream", "extension") and kind_of.get(x["member"]) == "bk"}),
          export_const("pultRecCodes", rec), export_const("pultRecTapCodes", [x["code"] for x in taps]),
          export_const("pultRecInputByName", {x["name"]: x["code"] for x in taps}), f"export const pultRecCodeMax = {range_max(d, 'rec_codes')};",
          export_const("pultMasks", mask_layouts(d)), f"export const pultArrTracks = {d['pools']['arr_tracks']};",
          f"export const pultGroups = {d['pools']['groups']};", f"export const pultInsertHosts = {d['pools']['insert_hosts']};",
          f"export const pultArrHostSlots = {d['pools']['arr_host_slots']};",
          f"export const pultMachinesPerPlace = {d['machines']['per_place']};",
          f"export const pultMachinePlaces = {range_max(d, 'machines.places')};",
          f"export const pultMachineCells = {d['machines']['cells']};",
          f"export const pultFencedBeatUnits = {d['fenced']['beat_units']};",
          f"export const pultFencedLoopDecks = {d['fenced']['loop_decks']};",
          f"export const pultFencedLoopTracks = {d['fenced']['loop_tracks']};",
          f"export const pultFencedLoopCells = {d['fenced']['loop_cells']};",
          f"export const pultFencedLauncherTracks = {range_max(d, 'fenced.launcher_tracks')};",
          f"export const pultMixPlaceFirst = {mix_place};", f"export const pultMixBusFirst = {mix_bus};",
          f"export const pultMixMaster = {mix_master};", f"export const pultKeyTableSize = {len(c) + d['strom_n']};"]
    z += page_lines(d, typed) + [""]
    text = TS_FUNCTIONS.replace("@STROM@", STREAM_PREFIX).replace("@ALIAS@", ALIAS_PREFIX).replace("@EIN@", INPUT_PAIR_PREFIX)
    z += re.sub(r"@\[(.*?)\]@", r"\1" if typed else "", text).split("\n")
    return z + [""]


def _ts_wert(d: dict, typisiert: bool) -> list[str]:
    c = d["container"]
    tupel = lambda l: "[" + ", ".join(_q(x) for x in l) + "]" + (" as const" if typisiert else "")  # noqa: E731
    z = [f"export const pultContainer = {len(c)};", f"export const pultBusse = {len(d['busse'])};",
         f"export const pultSends = {len(d['sends'])};",
         f"export const pultContainerPfad = {tupel([x['pfad'] for x in c])};",
         "export const pultContainerPlayer = [" + ", ".join("null" if x.get("player") is None else str(x["player"]) for x in c) + "]"
         + (" as const;" if typisiert else ";"),
         f"export const pultBusPfad = {tupel(d['busse'])};",
         f"export const pultSendPfad = {tupel(d['sends'])};",
         f"export const pultBkN = {d['bk_n']};", f"export const pultStroeme = {d['strom_n']};",
         f"export const pultPlayerPraefix = {_q(d['player_praefix'])};"]
    for name, fam in (("Zug", "zug"), ("Bus", "bus"), ("Player", "player"), ("Strom", "strom")):
        z.append(f"export const pultRegler{name} = {tupel(d['regler'][fam])};")
    z.append(f"export const pultAliasSuffixe = {tupel(d['alias_suffixe'])};")
    z.append(f"export const PULT_ALIAS_SUFFIXE = {tupel(d['alias_suffixe'])};")
    z.append("export const PULT_ALIAS_STROEME = [" + ", ".join(str(n) for n in d["alias_stroeme"]) + "]"
             + (" as const;" if typisiert else ";"))
    z.append(f"export const pultMixIndexListe = {tupel(d['mix_index'])};")
    z.append("// The fixed console topology with the container/bus classes expanded (source: `kanten` of pult.json). `zeile` is the control row that carries")
    z.append("// the live value of the edge; `ziel` the value of the target switch row that selects it.")
    z.append("export const pultKanten = " + json.dumps(kanten_liste(d)) + (" as const;" if typisiert else ";"))
    place_count = len(c)
    union = " | ".join(str(i) for i in range(1, place_count + 1))
    mix_place, mix_bus, mix_master = _mix_starts(d)
    sig = f"(pfad: string): {union} | null" if typisiert else "(pfad)"
    z += ["", f"/** Container number 1..{place_count} for a container path or any control path below it, else null (player N is container N). */",
          f"export function containerVonPfad{sig} {{",
          "  for (let i = 0; i < pultContainerPfad.length; i++) {",
          "    const p = pultContainerPfad[i];",
          "    if (pfad === p || (typeof pfad === 'string' && pfad.startsWith(p + '/') && pfad.length > p.length + 1))"
          + (f" return (i + 1) as {union};" if typisiert else " return i + 1;"),
          "  }", "  return null;", "}", "",
          f"/** Mixer index (containers {mix_place}..{mix_place + place_count - 1}, buses {mix_bus}..{mix_bus + len(d['busse']) - 1}, master {mix_master}) "
          "of a strip path or any control path below it, else null. */",
          f"export function pultMixIndex{'(pfad: string): number | null' if typisiert else '(pfad)'} {{",
          "  for (let i = 0; i < pultMixIndexListe.length; i++) {",
          "    const p = pultMixIndexListe[i];",
          "    if (pfad === p || (typeof pfad === 'string' && pfad.startsWith(p + '/') && pfad.length > p.length + 1)) return i;",
          "  }", "  return null;", "}", ""]
    return z + _ts_additions(d, typisiert)


def erzeuge_ts(d: dict) -> str:
    z = ["// " + s for s in KOPF.split("\n")]
    z += ["// The regler lists carry the full suffix text including the bk/<k> token. Erasable syntax only (node type stripping).", ""]
    return "\n".join(z + _ts_wert(d, True))


def erzeuge_js(d: dict) -> str:
    z = ["// " + s for s in KOPF.split("\n")]
    z += ["// Same module as djk/contract/pult.ts, plain JS for the page.", ""]
    return "\n".join(z + _ts_wert(d, False))
