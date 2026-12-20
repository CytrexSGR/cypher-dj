#!/usr/bin/env python3
"""Writes a parameter fixture (tests/data/plugins_beschreibung/<name>.json) of an LV2 plugin from its .ttl, WITHOUT loading the plugin.

    python3 plugin_ttl_fixture.py <plugin.ttl> <plugin uri> <name> [--gruppen]

The fixture has the shape of the raw answers of Carla's parameter calls (get_parameter_info / _data / _ranges / _scalepoint_info), so the description code
(parameter_description.py) and the page-side describer run on it in the tests with no engine. What Carla makes of an LV2 port is written down here as rules,
NOT measured: toggled -> BOOLEAN, integer -> INTEGER, pprop:logarithmic -> LOGARITHMIC, an enumeration with scale points -> USES_SCALEPOINTS, an output control
port -> type OUTPUT, the parameter index counts the control ports in port order. A recording from a test instance (`--aufnehmen` of a later tool) replaces it.
Needs rdflib (a development tool, not part of the runtime).
"""
import json
import sys

import rdflib

LV2 = rdflib.Namespace("http://lv2plug.in/ns/lv2core#")
PPROP = rdflib.Namespace("http://lv2plug.in/ns/ext/port-props#")
UNIT = rdflib.Namespace("http://lv2plug.in/ns/extensions/units#")
UNITEN = {str(UNIT.ms): "ms", str(UNIT.pc): "%", str(UNIT.hz): "Hz", str(UNIT.db): "dB", str(UNIT.s): "s", str(UNIT.khz): "kHz", str(UNIT.semitone12TET): "semi"}
BOOLEAN, INTEGER, LOGARITHMIC, AUTOMATABLE, SCALEPOINTS = 0x1, 0x2, 0x4, 0x20, 0x200


def lies(ttl, uri, gruppen=False):
    g = rdflib.Graph()
    g.parse(ttl, format="turtle")
    plugin = rdflib.URIRef(uri)
    ports = []
    for p in g.objects(plugin, LV2.port):
        if LV2.ControlPort in set(g.objects(p, rdflib.RDF.type)):
            ports.append(p)
    ports.sort(key=lambda p: int(g.value(p, LV2["index"])))
    aus = []
    for i, p in enumerate(ports):
        typen = set(g.objects(p, rdflib.RDF.type))
        eigen = {str(x) for x in g.objects(p, LV2.portProperty)}
        punkte = sorted(((float(g.value(s, rdflib.RDF.value)), str(g.value(s, rdflib.RDFS.label))) for s in g.objects(p, LV2.scalePoint)), key=lambda t: t[0])
        ein = LV2.InputPort in typen
        hints = AUTOMATABLE if ein else 0
        if str(LV2.toggled) in eigen:
            hints |= BOOLEAN
        if str(LV2.integer) in eigen:
            hints |= INTEGER
        if str(PPROP.logarithmic) in eigen:
            hints |= LOGARITHMIC
        if str(LV2.enumeration) in eigen and punkte:
            hints |= SCALEPOINTS
        lo, hi, vor = (float(g.value(p, x)) for x in (LV2.minimum, LV2.maximum, LV2.default))
        einheit = g.value(p, UNIT.unit)
        grp = g.value(p, rdflib.URIRef("http://lv2plug.in/ns/ext/port-groups#group")) if gruppen else None
        aus.append({
            "info": {"name": str(g.value(p, LV2.name)), "symbol": str(g.value(p, LV2.symbol)), "unit": UNITEN.get(str(einheit), "") if einheit else "",
                     "comment": str(g.value(p, rdflib.RDFS.comment) or ""), "groupName": str(g.value(grp, LV2.name) or g.value(grp, LV2.symbol)) if grp else "",
                     "scalePointCount": len(punkte)},
            "data": {"type": 1 if ein else 2, "hints": hints, "index": i, "rindex": int(g.value(p, LV2["index"]))},
            "ranges": {"def": vor, "min": lo, "max": hi, "step": 1.0 if hints & INTEGER else (hi - lo) / 100, "stepSmall": (hi - lo) / 10000, "stepLarge": (hi - lo) / 10},
            "scalepoints": [{"value": v, "label": l} for v, l in punkte],
            "text": f"{vor:g}",
        })
    return aus


if __name__ == "__main__":
    ttl, uri, name = sys.argv[1:4]
    doc = {"plugin": {"format": "lv2", "pfad": uri, "name": name}, "herkunft": "derived from the .ttl by plugin_ttl_fixture.py (Carla rules written down, not recorded)",
           "parameter": lies(ttl, uri, "--gruppen" in sys.argv)}
    print(json.dumps(doc, indent=1, ensure_ascii=False))
