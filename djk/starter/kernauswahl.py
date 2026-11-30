"""Core selection of the factory presets: per genre family and role the two best presets by measurement, and one listening phrase per family.

Input is a rendered work pack (`djk-starter werkpaket`): every kept sound has a sidecar with the checks of the sound test bench.
A preset is a candidate when it has kept sounds, no failed sound, its description names a genre of the family, and (bass, lead, keys)
its fundamental was found at the played note. Ranking: fundamental exact before line before octave fallback, tails not longer than the
role allows, a genre of the family early in the preset's genre list. The second pick differs in sub-kind or graph from the first.
Drum kits are not part of the pack (the pack renders the drum graphs through their knob grids), so each kit candidate is measured
here with one bar of its own pattern.

`python -m starter.kernauswahl --paket DIR --aus DIR` writes `kernauswahl.json` and `hoeren/<family>.wav` + `hoeren/liste.txt` into --aus.
The phrases are offline renders and a listening aid, not a mix: bar 1-2 bass, 3-4 lead, 5-6 chord or stab, 7-8 pad, the percussion
preset under all eight bars, the effect on top (impact on the first beat, riser or sweep over the last two bars). Pass A plays the
first pick of every role, pass B the second pick; the file holds A then B.
"""
from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path

import numpy as np

from . import render, werkpaket

DJK = Path(__file__).resolve().parents[1]
FABRIK = DJK / "ui" / "presets" / "factory" / "modular"

FAMILIEN = {
    "techno": ["techno", "minimal", "tech_house"],
    "house": ["house", "deep_house", "disco", "garage"],
    "trance": ["trance", "progressive"],
    "dnb": ["dnb", "breaks", "dubstep"],
    "ambient": ["ambient", "downtempo", "idm"],
}
ROLLEN = ("drumkit", "bass", "lead", "keys", "pad", "fx", "perc")
BPM = {"techno": 130, "house": 124, "trance": 138, "dnb": 172, "ambient": 90}
# the longest file of a single note a role may have in the pack, seconds (longer tails rank lower)
TAIL_S = {"bass": 4.5, "lead": 6.0, "keys": 6.5, "pad": 11.0, "fx": 11.0, "perc": 3.5}
RATE = 48000


def rolle_von(b: dict) -> str | None:
    art, unter = b.get("art"), b.get("unterart")
    if art == "drums" and unter == "kit":
        return "drumkit"
    if art == "bass":
        return "bass"
    if art == "lead":
        return "lead"
    if art == "pluck" or (art == "keys" and unter in ("chord", "stab", "electric_piano", "organ", "piano")):
        return "keys"
    if art == "pad":
        return "pad"
    if art == "fx" and unter in ("riser", "downlifter", "impact", "noise", "texture"):
        return "fx"
    if art == "percussion":
        return "perc"
    return None


def lade_presets(fabrik: Path = FABRIK) -> dict[str, dict]:
    """Factory presets of the modular instrument (baukasten graphs), by the slug the work pack uses."""
    matrix = werkpaket.lade_matrix()
    aus: dict[str, dict] = {}
    for datei in sorted(fabrik.glob("*.preset.json")):
        p = json.loads(datei.read_text(encoding="utf-8"))
        b = p.get("beschreibung")
        if not b or p.get("geraet") != "baukasten":
            continue
        slug = werkpaket.bereinige(datei.name[: -len(".preset.json")], matrix)
        aus[slug] = {"id": datei.name[: -len(".preset.json")], "slug": slug, "name": p["name"], "graph": p["graph"], "werte": p["werte"],
                     "stifte": p.get("stifte"), "beschreibung": b, "rolle": rolle_von(b)}
    return aus


def lade_messungen(paket: Path) -> tuple[dict[str, list[dict]], set[str]]:
    """Sidecars of the pack by preset slug, and the slugs with a failed sound."""
    je: dict[str, list[dict]] = {}
    for js in paket.glob("*/*.json"):
        if js.name in ("index.json", "report.json"):
            continue
        d = json.loads(js.read_text(encoding="utf-8"))
        slug = d.get("source", {}).get("preset")
        if slug:
            je.setdefault(slug, []).append(d)
    bericht = json.loads((paket / "report.json").read_text(encoding="utf-8"))
    kaputt = set()
    for f in bericht.get("failed", []):
        stamm = f["name"].split("/", 1)[1]
        kaputt.add(stamm.rsplit("_", 1)[0])
    return je, kaputt


def genre_rang(b: dict, familie: str) -> int | None:
    for i, g in enumerate(b.get("genre", [])):
        if g in FAMILIEN[familie]:
            return i
    return None


def bewerte_klaenge(p: dict, rolle: str, klaenge: list[dict]) -> dict | None:
    """Score and measurements of a preset from its pack sidecars, or None when it cannot be recommended."""
    einzel = [k for k in klaenge if k.get("kind") != "stabs"] or klaenge
    if any(not all(c["pass"] for c in k["checks"]) for k in klaenge):
        return None
    f0 = [k["measured"]["f0_match"] for k in einzel if "f0_match" in k["measured"]]
    score = 0.0
    if rolle in ("bass", "lead", "keys") and not f0:
        score -= 1.5  # the pack skips the fundamental check for detuned or noisy sounds: not verified ranks below an exact one
    if f0:
        if all(m == "exact" for m in f0):
            score += 3
        elif any(m == "octave" for m in f0):
            score -= 4
        else:
            score -= 1
    langste = max(k["length"]["file_s"] for k in einzel)
    grenze = TAIL_S[rolle]
    if langste > grenze:
        score -= 3 * (langste - grenze) / grenze
    return {"score": score, "f0": sorted(set(f0)), "file_s_max": round(langste, 2),
            "rms_dbfs": round(float(np.mean([k["measured"]["rms_dbfs"] for k in einzel])), 1),
            "decay60_ms_max": max(k["measured"].get("decay60_ms", 0) for k in einzel)}


# ------------------------------------------------------------------ drum kits


def kit_hits(familie: str) -> list[tuple[int, float, float]]:
    """One bar of the drum pattern of the family as (note, beat, velocity); 36 kick, 38 snare, 39 clap, 42 closed hat, 46 open hat, 37 rim."""
    k = [(36, b, 0.95) for b in (0, 1, 2, 3)]
    if familie in ("techno", "house", "trance"):
        h = [(39, b, 0.85) for b in (1, 3)]
        h += [(42, b + 0.5, 0.55) for b in range(4)] if familie == "techno" else [(46, b + 0.5, 0.6) for b in range(4)]
        return k + h
    if familie == "dnb":
        return [(36, 0, 0.95), (36, 2.5, 0.9), (38, 1, 0.95), (38, 3, 0.95)] + [(42, i * 0.5, 0.5) for i in range(8)]
    return [(36, 0, 0.9), (36, 2.75, 0.8), (37, 2, 0.8)] + [(42, i * 0.5 + 0.5, 0.4) for i in range(0, 8, 2)]


def preset_knobs(p: dict, graph: dict) -> dict[int, float]:
    regler = werkpaket.regler_von(graph)
    return {int(k[4:]): float(w) for k, w in p["werte"].items() if k.startswith("knob") and int(k[4:]) in regler}


def graph_pfad(name: str) -> Path:
    for o in ("instruments/modular_dsp/demos", "instruments/modular_dsp/demos/recipes"):
        f = DJK / o / f"{name}.json"
        if f.is_file():
            return f
    raise FileNotFoundError(name)


def spiele(p: dict, treffer: list[tuple[int, float, float]], dauer_s: float, gate_s: float, tmp: Path) -> np.ndarray:
    """Plays hits (note, seconds, velocity) through the preset's graph: stereo array of dauer_s seconds."""
    pfad = graph_pfad(p["graph"])
    g = werkpaket.lade_graph(pfad)
    wurzel, _ = werkpaket._wurzel_fuer(g, werkpaket.lade_matrix()["tonal"], DJK)
    wav = tmp / "stem.wav"
    render.render_hits(pfad, wav, treffer, dauer_s, gate_s, preset_knobs(p, g), stifte=p.get("stifte"), wurzel=wurzel)
    x = render.lies_wav_f32(wav)
    n = int(round(dauer_s * RATE))
    return x[:n] if len(x) >= n else np.vstack([x, np.zeros((n - len(x), 2), dtype="float32")])


def kit_messung(p: dict, familie: str) -> dict | None:
    beat = 60.0 / BPM[familie]
    with tempfile.TemporaryDirectory(prefix="kern-") as t:
        try:
            x = spiele(p, [(n, b * beat, v) for n, b, v in kit_hits(familie)], 4 * beat + 1.0, 0.3, Path(t))
        except Exception as e:  # a kit that does not render is simply not a candidate
            print(f"kit {p['id']}: {e}", file=sys.stderr)
            return None
    spitze = float(np.max(np.abs(x))) + 1e-12
    ende = float(np.max(np.abs(x[-int(0.02 * RATE):]))) + 1e-12
    if not np.isfinite(x).all() or 20 * np.log10(spitze) < -40 or 20 * np.log10(spitze) > 6 or 20 * np.log10(ende / spitze) > -60:
        return None
    return {"score": 0.0, "peak_raw_dbfs": round(20 * np.log10(spitze), 1), "rms_dbfs": round(float(20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-12)), 1)}


# ------------------------------------------------------------------ selection


def waehle(presets: dict[str, dict], je: dict, kaputt: set[str], kit_cache: dict | None = None) -> dict:
    """{family: {role: [two entries]}} (each entry: preset id, name, graph, art, unterart, genre, measured)."""
    kit_cache = {} if kit_cache is None else kit_cache
    aus: dict = {}
    for fam in FAMILIEN:
        aus[fam] = {}
        for rolle in ROLLEN:
            kand = []
            for p in presets.values():
                if p["rolle"] != rolle:
                    continue
                rang = genre_rang(p["beschreibung"], fam)
                if rang is None:
                    continue
                if rolle == "drumkit":
                    if p["graph"] not in ("drums-808", "drums-909"):
                        continue
                    m = kit_cache.get((p["id"], fam))
                    if m is None and (p["id"], fam) not in kit_cache:
                        m = kit_cache[(p["id"], fam)] = kit_messung(p, fam)
                else:
                    if p["slug"] in kaputt or p["slug"] not in je:
                        continue
                    m = bewerte_klaenge(p, rolle, je[p["slug"]])
                if m is None:
                    continue
                s = m["score"] + {0: 2.0, 1: 1.0}.get(rang, 0.5)
                kand.append((s, p["id"], p, dict(m, genre_rang=rang, score=round(s, 2))))
            kand.sort(key=lambda t: (-t[0], t[1]))
            wahl: list = []
            if kand:
                wahl.append(kand[0])
                rest = kand[1:]
                b0 = kand[0][2]["beschreibung"]
                anders = [t for t in rest if t[2]["beschreibung"]["unterart"] != b0["unterart"] or t[2]["graph"] != kand[0][2]["graph"]]
                nicht_gleich = [t for t in anders if t[2]["beschreibung"]["unterart"] != b0["unterart"]] or anders or rest
                if nicht_gleich:
                    wahl.append(nicht_gleich[0])
            aus[fam][rolle] = [{"id": p["id"], "name": p["name"], "graph": p["graph"], "art": p["beschreibung"]["art"],
                                "unterart": p["beschreibung"]["unterart"], "genre": p["beschreibung"]["genre"], "measured": m}
                               for _, _, p, m in wahl]
    return aus


# ------------------------------------------------------------------ listening phrases


def stimmen_von(p: dict) -> int:
    return int(werkpaket.lade_graph(graph_pfad(p["graph"])).get("stimmen", 1))


def bass_treffer(fam: str, beat: float) -> list[tuple[float, int, float, float]]:
    """(beat, note, gate in beats, velocity) over bars 1-2 (beats 0..8): A minor, then F."""
    aus = []
    for bar, wurzel in ((0, 33), (1, 29)):
        o = bar * 4
        if fam == "ambient":
            aus.append((o, wurzel, 3.8, 0.9))
        elif fam == "dnb":
            aus += [(o, wurzel, 1.5, 0.95), (o + 2.5, wurzel + 3, 1.2, 0.9)]
        elif fam == "trance":
            aus += [(o + b + s, wurzel, 0.2, 0.9) for b in range(4) for s in (0.25, 0.5, 0.75)]
        else:
            aus += [(o + b + 0.5, wurzel, 0.35, 0.95) for b in range(4)]
    return aus


def lead_treffer(fam: str) -> list[tuple[float, int, float, float]]:
    n1 = [69, 72, 76, 72, 79, 76, 72, 69]
    n2 = [69, 72, 76, 79, 81, 79, 76, 72]
    if fam == "ambient":
        return [(float(i), n, 0.95, 0.8) for i, n in enumerate(n1)]
    schritt = 0.5
    return [(i * schritt, n, schritt * 0.8, 0.9) for i, n in enumerate(n1 + n2)]


def akkord_treffer(fam: str, stimmen: int) -> list[tuple[float, int, float, float]]:
    akkorde = [[57, 60, 64, 67], [53, 57, 60, 64]]
    aus = []
    for bar, ak in enumerate(akkorde):
        o = bar * 4
        ak = ak[:max(1, stimmen)] if stimmen < len(ak) else ak
        if fam == "trance":
            aus += [(o + i * 0.25, ak[i % len(ak)] + 12, 0.2, 0.85) for i in range(16)]
            continue
        zeiten = {"house": [0, 1.5, 2.5], "techno": [0.5, 1.5, 2.5, 3.5], "dnb": [0, 2.75], "ambient": [0]}[fam]
        gate = 3.8 if fam == "ambient" else 0.4
        aus += [(o + z, n, gate, 0.9) for z in zeiten for n in ak]
    return aus


def pad_treffer(stimmen: int) -> list[tuple[float, int, float, float]]:
    akkorde = [[57, 60, 64], [53, 57, 60]]
    return [(bar * 4, n, 3.9, 0.85) for bar, ak in enumerate(akkorde) for n in ak[:max(1, stimmen)]]


def perc_treffer(p: dict, fam: str) -> list[tuple[float, int, float, float]]:
    unter = p["beschreibung"]["unterart"]
    muster = {"shaker": [i * 0.25 for i in range(16)], "rim": [1.5, 3.5], "conga": [0.75, 1.5, 3.5], "tom": [1.75, 3.5],
              "metallic": [0.5, 1.5, 2.5, 3.5]}.get(unter, [0.5, 1.5, 2.5, 3.5])
    return [(b * 4 + z, 60, 0.1, 0.6 if unter == "shaker" else 0.85) for b in range(8) for z in muster]


def phrase(fam: str, wahl: dict, presets: dict, index: int) -> tuple[np.ndarray, list[str]]:
    """One 8-bar pass with the pick `index` (0 or 1) of every role; returns (stereo, lines for liste.txt)."""
    beat = 60.0 / BPM[fam]
    lang = 8 * 4 * beat
    dauer = lang + 1.0
    zeilen: list[str] = []
    stems: dict[str, np.ndarray] = {}
    nach_id = {p["id"]: p for p in presets.values()}
    pegel = {"drumkit": 0.6, "perc": 0.3, "bass": 0.55, "lead": 0.4, "keys": 0.4, "pad": 0.35, "fx": 0.45}

    def pick(rolle: str):
        e = wahl[fam].get(rolle, [])
        return nach_id[e[min(index, len(e) - 1)]["id"]] if e else None

    with tempfile.TemporaryDirectory(prefix="kern-") as t:
        tmp = Path(t)

        def treffer(liste, bar0=0):
            return [(n, (bar0 * 4 + b) * beat, v) for b, n, _, v in liste]

        def gate(liste) -> float:
            return float(np.median([g for _, _, g, _ in liste])) * beat

        kit = pick("drumkit")
        if kit:
            h = [(n, (bar * 4 + b) * beat, v) for bar in range(8) for n, b, v in kit_hits(fam)]
            stems["drumkit"] = spiele(kit, h, dauer, 0.3, tmp)
            zeilen.append(f"  bars 1-8   drum kit   {kit['id']}")
        p = pick("perc")
        if p:
            tr = perc_treffer(p, fam)
            stems["perc"] = spiele(p, [(n, b * beat, v) for b, n, _, v in tr], dauer, 0.1 * beat, tmp)
            zeilen.append(f"  bars 1-8   percussion {p['id']}")
        for rolle, bar0, bars, tr_fn in (("bass", 0, "1-2", lambda p: bass_treffer(fam, beat)), ("lead", 2, "3-4", lambda p: lead_treffer(fam)),
                                         ("keys", 4, "5-6", lambda p: akkord_treffer(fam, stimmen_von(p))),
                                         ("pad", 6, "7-8", lambda p: pad_treffer(stimmen_von(p)))):
            p = pick(rolle)
            if not p:
                continue
            tr = tr_fn(p)
            stems[rolle] = spiele(p, treffer(tr, bar0), dauer, gate(tr), tmp)
            zeilen.append(f"  bars {bars:<5}  {rolle:<10} {p['id']}")
        p = pick("fx")
        if p:
            unter = p["beschreibung"]["unterart"]
            if unter == "impact":
                stems["fx"] = spiele(p, [(48, 0.0, 0.95)], dauer, 0.25 * beat, tmp)
                zeilen.append(f"  bar 1      fx         {p['id']} (impact on the first beat)")
            else:
                stems["fx"] = spiele(p, [(48, 24 * beat, 0.9)], dauer, 7.8 * beat, tmp)
                zeilen.append(f"  bars 7-8   fx         {p['id']} ({unter} over the last two bars)")
    mix = np.zeros((int(round(dauer * RATE)), 2), dtype="float32")
    for rolle, x in stems.items():
        spitze = float(np.max(np.abs(x)))
        if spitze > 1e-6:
            mix[: len(x)] += x * (pegel[rolle] / spitze)
    mix = mix[: int(round(lang * RATE))].copy()
    aus = int(0.08 * RATE)
    mix[-aus:] *= np.linspace(1.0, 0.0, aus, dtype="float32")[:, None]
    spitze = float(np.max(np.abs(mix)))
    if spitze > 0.89:
        mix *= 0.89 / spitze
    return mix, zeilen


def schreibe(aus: Path, wahl: dict, presets: dict) -> list[str]:
    ordner = aus / "hoeren"
    ordner.mkdir(parents=True, exist_ok=True)
    liste = ["Listening phrases of the core selection (offline renders, not heard yet; a listening aid, not a mix).",
             "Each file: pass A (first pick of every role) then pass B (second pick), eight bars each, over a drum loop of the family's kit.", ""]
    for fam in FAMILIEN:
        teile = []
        liste.append(f"{fam}.wav  {BPM[fam]} BPM, A minor then F")
        for i, name in enumerate(("A", "B")):
            x, z = phrase(fam, wahl, presets, i)
            teile.append(x)
            liste.append(f" pass {name} (bars {1 + i * 8}-{8 + i * 8})")
            liste += z
        werkpaket.schreibe_wav24(np.vstack(teile), ordner / f"{fam}.wav")
        liste.append("")
        print(f"{fam}: {sum(len(t) for t in teile) / RATE:.1f} s", file=sys.stderr, flush=True)
    (ordner / "liste.txt").write_text("\n".join(liste) + "\n", encoding="utf-8")
    return liste


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="kernauswahl", description=__doc__.split("\n\n")[0])
    ap.add_argument("--paket", type=Path, required=True, help="rendered work pack (djk-starter werkpaket --aus DIR)")
    ap.add_argument("--aus", type=Path, required=True, help="output folder (kernauswahl.json, hoeren/)")
    ap.add_argument("--ohne-hoeren", action="store_true", help="only select, render no listening phrases")
    a = ap.parse_args(argv)
    presets = lade_presets()
    je, kaputt = lade_messungen(a.paket)
    wahl = waehle(presets, je, kaputt)
    ids = {e["id"] for fam in wahl.values() for r in fam.values() for e in r}
    a.aus.mkdir(parents=True, exist_ok=True)
    doc = {"format": "kernauswahl/1", "pack": str(a.paket), "families": FAMILIEN, "roles": list(ROLLEN), "bpm": BPM,
           "distinct_presets": len(ids), "slots": sum(len(r) for fam in wahl.values() for r in fam.values()), "selection": wahl}
    (a.aus / "kernauswahl.json").write_text(json.dumps(doc, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{doc['slots']} slots, {doc['distinct_presets']} distinct presets", file=sys.stderr)
    if not a.ohne_hoeren:
        schreibe(a.aus, wahl, presets)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
