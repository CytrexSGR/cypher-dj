"""The work pack (Werkpaket): CC0 base samples rendered on the user's machine from our own instrument graphs.

No audio file lives in the repository. `werkpaket.json` describes the matrix (drum knob grids, tonal presets and notes);
this module expands it, renders every sound with the render_kit / rb_render examples, measures it with the sound test
bench (djk/testbench/klang) and keeps only the sounds that pass the gate. Every kept sound gets a sidecar JSON; the pack
folder gets index.json, report.json, LICENSE and README.md. The CC0 dedication covers the rendered output.
"""
from __future__ import annotations

import argparse
import datetime
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from . import graphs as graphen, kits, render, tools as werkzeuge
from .tools import WerkzeugFehlt

DJK = Path(__file__).resolve().parents[1]
KLANG = DJK / "testbench" / "klang"
PARALLEL = 2  # at most two renders at a time
GRUPPEN = ("drums", "bass", "lead", "pluck", "keys", "pad", "fx", "percussion", "stabs")
NOTEN_NAMEN = ("C", "Cs", "D", "Ds", "E", "F", "Fs", "G", "Gs", "A", "As", "B")
GENERATOR = "djk-starter werkpaket"


def matrix_pfad() -> Path:
    return Path(__file__).with_name("werkpaket.json")


def lade_matrix() -> dict:
    return json.loads(matrix_pfad().read_text(encoding="utf-8"))


def note_name(midi: int) -> str:
    """MIDI note as a file-name-safe name: 24 -> C1, 36 -> C2, 48 -> C3, 61 -> Cs4."""
    return f"{NOTEN_NAMEN[midi % 12]}{midi // 12 - 1}"


def bereinige(name: str, matrix: dict | None = None) -> str:
    """Names that carry a third party's model name are rewritten with the table `namen` of werkpaket.json."""
    matrix = matrix or lade_matrix()
    for muster, ersatz in matrix["namen"]:
        name = re.sub(muster, ersatz, name)
    return name


def git_stand() -> str:
    try:
        r = subprocess.run(["git", "-C", str(DJK), "rev-parse", "--short", "HEAD"], capture_output=True, text=True, timeout=10)
        return r.stdout.strip() if r.returncode == 0 and r.stdout.strip() else "unknown"
    except (OSError, subprocess.SubprocessError):
        return "unknown"


# ------------------------------------------------------------------ graphs and knobs


def lade_graph(pfad: Path) -> dict:
    return json.loads(pfad.read_text(encoding="utf-8"))


def regler_von(graph: dict) -> dict[int, dict]:
    return {int(k["nr"]): k for k in graph["knoten"] if k.get("art") == "regler"}


def knopf_wert(r: dict, k: float) -> float:
    """The value a knob node gives at travel k (0..1), as the engine computes it (centre value, linear or log halves)."""
    lo, hi, log = float(r["min"]), float(r["max"]), bool(r.get("log"))

    def teil(von: float, bis: float, t: float) -> float:
        return von * (bis / von) ** t if log else von + (bis - von) * t

    if r.get("mitte") is None:
        return teil(lo, hi, k)
    m = float(r["mitte"])
    if k == 0.5:
        return m
    if k <= 0.0:
        return lo
    if k >= 1.0:
        return hi
    return teil(lo, m, k * 2.0) if k < 0.5 else teil(m, hi, (k - 0.5) * 2.0)


def knopf_vorgabe(r: dict) -> float:
    return float(r.get("vorgabe", 0.5))


def knopf_eintrag(graph: dict, nr: int, travel: float, einheit: str | None = None, rolle: str | None = None) -> dict:
    r = regler_von(graph)[nr]
    e = {"nr": nr, "label": graph.get("regler_namen", {}).get(str(nr)), "travel": round(float(travel), 5),
         "value": round(knopf_wert(r, float(travel)), 5), "unit": einheit}
    if rolle:
        e["role"] = rolle
    return e


# ------------------------------------------------------------------ matrix expansion


@dataclass
class Klang:
    name: str  # path inside the pack without extension, e.g. drums/style-808/bd/bd_tune050_decay025
    gruppe: str  # one of GRUPPEN
    kategorie: str  # "drum" | "tonal"
    geraet: str  # "baukasten" | "rb338"
    graph: str | None  # graph name (baukasten)
    graph_pfad: Path | None
    knobs: dict[int, float]
    noten: list[int]
    gate_s: float
    dauer_s: float
    velocity: float
    quelle: dict
    werte: dict = field(default_factory=dict)  # rb338 preset values
    f0_note: int | None = None
    drum: dict | None = None  # {"style", "voice"}
    knopf_liste: list[dict] = field(default_factory=list)
    serien: list[str] = field(default_factory=list)
    beschreibung: dict = field(default_factory=dict)
    stifte: list | None = None  # the preset's pin matrix, applied by render_kit as the studio does
    wurzel: Path | None = None  # sample root of a graph with file nodes


def _pos(p: float) -> str:
    return f"{int(round(p * 100)):03d}"


def _wesentlich(knobs: dict[int, float], regler: dict[int, dict]) -> tuple:
    """Knob settings without those that equal the graph default: two sounds with the same tuple are the same sound."""
    return tuple(sorted((nr, round(v, 6)) for nr, v in knobs.items() if abs(v - knopf_vorgabe(regler[nr])) > 1e-9))


def erweitere_drums(matrix: dict, djk: Path = DJK) -> list[Klang]:
    out: list[Klang] = []
    pos = matrix["positions"]
    vel = matrix["velocity"]
    off = matrix["note_off_s"]
    for stil, sd in matrix["drums"]["styles"].items():
        graph_pfad = djk / "instruments" / "modular_dsp" / "demos" / f"{sd['graph']}.json"
        graph = lade_graph(graph_pfad)
        regler = regler_von(graph)
        for v in sd["voices"]:
            sounds: dict[tuple, Klang] = {}

            def neu(name: str, knobs: dict[int, float], infos: list[tuple[dict, float]], serie: str | None = None) -> None:
                schluessel = _wesentlich(knobs, regler)
                if schluessel in sounds:
                    if serie:
                        sounds[schluessel].serien.append(serie)
                    return
                dauer = float(v["dauer_s"])
                lang = v.get("lang")
                if lang and knobs.get(lang["knob"], knopf_vorgabe(regler[lang["knob"]])) >= lang["ab"] - 1e-9:
                    dauer = float(lang["dauer_s"])
                k = Klang(name=f"drums/{stil}/{v['voice']}/{name}", gruppe="drums", kategorie="drum", geraet="baukasten",
                          graph=sd["graph"], graph_pfad=graph_pfad, knobs=dict(knobs), noten=[int(v["note"])], gate_s=off,
                          dauer_s=dauer, velocity=vel,
                          quelle={"device": "baukasten", "graph": sd["graph"], "style": stil, "voice": v["voice"]},
                          knopf_liste=[knopf_eintrag(graph, kn["nr"], knobs[kn["nr"]], kn.get("einheit"), kn["rolle"]) for kn, _ in infos],
                          drum={"style": stil, "voice": v["voice"]}, serien=[serie] if serie else [])
                sounds[schluessel] = k

            if "grid" in v:
                a, b = v["grid"]
                for pa in pos:
                    for pb in pos:
                        neu(f"{v['voice']}_{a['rolle']}{_pos(pa)}_{b['rolle']}{_pos(pb)}", {a["nr"]: pa, b["nr"]: pb},
                            [(a, pa), (b, pb)])
            elif "line" in v:
                a = v["line"][0]
                for pa in pos:
                    neu(f"{v['voice']}_{a['rolle']}{_pos(pa)}", {a["nr"]: pa}, [(a, pa)])
            else:
                neu(v["voice"], {}, [])
            for s in v.get("series", []):
                kn = s["knob"]
                for p in pos:
                    knobs = {int(nr): w for nr, w in s["fest"].items()}
                    knobs[kn["nr"]] = p
                    infos = [({"nr": nr, "rolle": rr, "einheit": ee}, w) for nr, w in knobs.items()
                             for rr, ee in [(_rolle_von(v, nr, kn), _einheit_von(v, nr, kn))]]
                    neu(f"{v['voice']}_{s['name']}{_pos(p)}", knobs, infos, s["name"])
            out.extend(sounds.values())
    return out


def _grid_knobs(v: dict) -> list[dict]:
    return list(v.get("grid", [])) + list(v.get("line", []))


def _rolle_von(v: dict, nr: int, kn: dict) -> str:
    for g in _grid_knobs(v) + [kn]:
        if g["nr"] == nr:
            return g["rolle"]
    return f"knob{nr}"


def _einheit_von(v: dict, nr: int, kn: dict) -> str | None:
    for g in _grid_knobs(v) + [kn]:
        if g["nr"] == nr:
            return g.get("einheit")
    return None


def _worte(preset: dict) -> str:
    b = preset.get("beschreibung", {})
    teile = [preset.get("name", ""), b.get("text", ""), b.get("unterart", ""), *b.get("charakter", []), *preset.get("tags", [])]
    return " ".join(str(t) for t in teile).lower()


def _preset_graph(tonal: dict, name: str, djk: Path) -> Path | None:
    for ordner in tonal["graph_ordner"]:
        p = djk / ordner / f"{name}.json"
        if p.is_file():
            return p
    return None


def _wurzel_fuer(graph: dict, tonal: dict, djk: Path) -> tuple[Path | None, str | None]:
    """The sample root of a graph with file nodes: (root, None), (None, None) without file nodes, (None, reason) if a file is unknown.
    Roots are the folders `tonal["wurzeln"]` (shipped sample packs); generated samples are not rendered here."""
    dateien = sorted({k["datei"] for k in graph["knoten"] if k.get("datei")})
    if any(k["art"] == "paula" for k in graph["knoten"]):
        return None, "unsupported: the graph reads tracker slot files, no sample root for them"
    if not dateien:
        return None, None
    for ordner in tonal.get("wurzeln", []):
        if all((djk / ordner / d).is_file() for d in dateien):
            return djk / ordner, None
    return None, "unsupported: the graph reads sample files that no shipped sample root holds"


def _kurz(b: dict) -> dict:
    return {k: b[k] for k in ("art", "unterart", "charakter", "genre", "einsatz", "energie") if k in b}


def erweitere_tonal(matrix: dict, djk: Path = DJK) -> tuple[list[Klang], list[dict]]:
    """Returns (sounds, unsupported): `unsupported` lists sounds of the matrix this renderer cannot make, with the reason."""
    t = matrix["tonal"]
    vel = matrix["velocity"]
    out: list[Klang] = []
    nicht: list[dict] = []
    for quelle in t["quellen"]:
        for datei in sorted((djk / quelle["ordner"]).glob("*.preset.json")):
            p = json.loads(datei.read_text(encoding="utf-8"))
            b = p.get("beschreibung", {})
            art = b.get("art")
            if art in t["ueberspringe_arten"] or art not in t["arten"]:
                continue
            slug = bereinige(quelle["praefix"] + datei.name[: -len(".preset.json")], matrix)
            cfg = t["arten"][art]
            geraet = "rb338" if p.get("geraet") == "rb338" else "baukasten"
            graph = graph_pfad = None
            knobs: dict[int, float] = {}
            werte: dict = {}
            stimmen = 1
            infos: list[dict] = []
            stifte = wurzel = None
            if geraet == "baukasten":
                graph_pfad = _preset_graph(t, p["graph"], djk)
                if graph_pfad is None:
                    nicht.append({"name": f"{art}/{slug}", "gruppe": art, "grund": f"graph {p['graph']} not found"})
                    continue
                g = lade_graph(graph_pfad)
                graph = bereinige(p["graph"], matrix)
                regler = regler_von(g)
                knobs = {int(k[4:]): float(w) for k, w in p["werte"].items() if k.startswith("knob") and int(k[4:]) in regler}
                stimmen = int(g.get("stimmen", 1))
                infos = [knopf_eintrag(g, nr, w) for nr, w in sorted(knobs.items())]
                stifte = p.get("stifte")
                wurzel, warum = _wurzel_fuer(g, t, djk)
                if warum:
                    for n in cfg["noten"]:
                        nicht.append({"name": f"{art}/{slug}_{note_name(n)}", "gruppe": art, "grund": warum})
                    continue
            else:
                werte = dict(p["werte"])
                infos = [{"nr": None, "id": k, "label": k, "travel": None, "value": w, "unit": {"cutoff": "Hz", "decay": "s"}.get(k)}
                         for k, w in werte.items()]
            sperre = any(w in _worte(p) for w in t["ohne_f0_woerter"])

            def mach(name: str, gruppe: str, noten: list[int], gate: float, dauer: float, f0: bool) -> Klang:
                return Klang(name=name, gruppe=gruppe, kategorie="tonal", geraet=geraet, graph=graph, graph_pfad=graph_pfad,
                             knobs=dict(knobs), noten=noten, gate_s=gate, dauer_s=dauer, velocity=vel,
                             quelle={"device": geraet, "graph": graph, "preset": slug}, werte=dict(werte),
                             f0_note=noten[0] if (f0 and cfg["f0"] and not sperre and len(noten) == 1) else None,
                             knopf_liste=infos, beschreibung=_kurz(b), stifte=stifte, wurzel=wurzel)

            for n in cfg["noten"]:
                out.append(mach(f"{art}/{slug}_{note_name(n)}", art, [n], cfg["gate_s"], cfg["dauer_s"], True))
            ak = cfg.get("akkord")
            if ak:
                if stimmen < len(ak["noten"]) or geraet != "baukasten":
                    nicht.append({"name": f"{art}/{slug}_{ak['name']}-chord", "gruppe": art,
                                  "grund": f"unsupported: the graph has {stimmen} voice(s), a triad needs {len(ak['noten'])}"})
                else:
                    out.append(mach(f"{art}/{slug}_{ak['name']}-chord", art, list(ak["noten"]), cfg["gate_s"], cfg["dauer_s"], False))
            st = t["stab"]
            if art in st["arten"]:
                if stimmen < len(st["noten"]) or geraet != "baukasten":
                    nicht.append({"name": f"stabs/{slug}_{st['akkord_name']}-stab", "gruppe": "stabs",
                                  "grund": f"unsupported: the graph has {stimmen} voice(s), a triad needs {len(st['noten'])}"})
                else:
                    out.append(mach(f"stabs/{slug}_{st['akkord_name']}-stab", "stabs", list(st["noten"]), st["gate_s"], st["dauer_s"], False))
    return out, nicht


def erweitere(matrix: dict | None = None, nur: set[str] | None = None, djk: Path = DJK) -> tuple[list[Klang], list[dict]]:
    """The whole matrix as a sorted list of sounds plus the list of sounds that cannot be rendered. `nur`: groups to keep."""
    matrix = matrix or lade_matrix()
    drums = erweitere_drums(matrix, djk)
    tonal, nicht = erweitere_tonal(matrix, djk)
    alle = [k for k in drums + tonal if nur is None or k.gruppe in nur]
    namen = [k.name for k in alle]
    if len(set(namen)) != len(namen):
        doppelt = sorted({n for n in namen if namen.count(n) > 1})
        raise ValueError(f"duplicate sound names in the matrix: {doppelt[:5]}")
    return sorted(alle, key=lambda k: k.name), [n for n in nicht if nur is None or n["gruppe"] in nur]


# ------------------------------------------------------------------ measuring and the gate


def _bench():
    """The test bench modules (messen, pruefstand); scipy is needed."""
    try:
        if str(KLANG) not in sys.path:
            sys.path.insert(0, str(KLANG))
        import measure as messen
        import testbench as pruefstand
        return messen, pruefstand
    except ImportError as e:  # scipy missing
        raise WerkzeugFehlt("scipy", f"the work pack measures every sound and needs scipy ({e}); pip install scipy") from e


def f0_sustain(x: np.ndarray, rate: int, t0: float, t1: float, band: tuple[float, float] = (25.0, 2000.0)) -> float:
    """Fundamental of the sustained part [t0, t1] (s): harmonic product spectrum over a Blackman-Harris spectrum, parabolic
    refinement. nan when the part is silent or too short."""
    messen, _ = _bench()
    seg = np.asarray(x[int(t0 * rate):int(t1 * rate)], dtype=np.float64)
    if seg.size < int(0.1 * rate) or float(np.max(np.abs(seg))) <= 0.0:
        return float("nan")
    seg = seg - seg.mean()
    f, mag = messen._spectrum(seg, rate, 1 << 18)
    df = f[1] - f[0]
    lo, hi = int(band[0] / df), int(band[1] / df)
    harmonische = 5
    hi = min(hi, (mag.size - 1) // harmonische)
    if hi <= lo + 2:
        return float("nan")
    logm = np.log(np.maximum(mag, mag.max() * 1e-9))
    idx = np.arange(lo, hi)
    score = sum(logm[idx * h] for h in range(1, harmonische + 1))
    i = int(idx[int(np.argmax(score))])
    # a pure tone ties with its own sub-octave (the ghost at f/k sees the real peak as its k-th harmonic): take the lowest
    # multiple of the candidate that is a real line, i.e. not more than 40 dB below the strongest line
    spitze = float(mag[lo:hi * harmonische].max())
    for k in range(1, harmonische + 1):
        w = k + 2
        seg = mag[k * i - w:k * i + w + 1]
        if seg.size and float(seg.max()) >= spitze * 0.01:
            i = k * i - w + int(np.argmax(seg))
            break
    return float(f[i] + messen._parabolic(mag, i) * df)


def f0_pruefung(f: float, note: int, toleranz_ct: float) -> tuple[bool, str, float]:
    """(passed, 'exact' | 'octave' | 'off', cents against the played note). An octave above or below also passes."""
    if not math.isfinite(f) or f <= 0:
        return False, "off", float("nan")
    ct = 1200.0 * math.log2(f / (440.0 * 2.0 ** ((note - 69) / 12.0)))
    if abs(ct) <= toleranz_ct:
        return True, "exact", ct
    for versatz in (1200.0, -1200.0):
        if abs(ct - versatz) <= toleranz_ct:
            return True, "octave", ct - versatz
    return False, "off", ct


def f0_linie(x: np.ndarray, rate: int, t0: float, t1: float, note: int, toleranz_ct: float, rel_db: float) -> tuple[bool, float, float]:
    """Fallback for sounds whose strongest partial is not their fundamental (organs, filtered basses): is the played note a real
    spectral line, within +-toleranz_ct of the note or of one of the octaves up to two above or below it, and at most
    -rel_db dB below the strongest line? Returns (passed, frequency of the line, cents against that octave of the note)."""
    messen, _ = _bench()
    seg = np.asarray(x[int(t0 * rate):int(t1 * rate)], dtype=np.float64)
    if seg.size < int(0.1 * rate) or float(np.max(np.abs(seg))) <= 0.0:
        return False, float("nan"), float("nan")
    f, mag = messen._spectrum(seg - seg.mean(), rate, 1 << 18)
    spitze = float(mag.max())
    best = (False, float("nan"), float("nan"))
    for okt in (0, 1, -1, 2, -2):
        ziel = 440.0 * 2.0 ** ((note - 69) / 12.0 + okt)
        lo, hi = ziel * 2 ** (-toleranz_ct / 1200.0), ziel * 2 ** (toleranz_ct / 1200.0)
        if hi >= rate / 2 or lo <= 0:
            continue
        sel = np.where((f >= lo) & (f <= hi))[0]
        if sel.size == 0:
            continue
        i = int(sel[int(np.argmax(mag[sel]))])
        if mag[i] >= spitze * 10 ** (-rel_db / 20.0) and 0 < i < mag.size - 1 and mag[i] >= mag[i - 1] and mag[i] >= mag[i + 1]:
            fl = float(f[i] + messen._parabolic(mag, i) * (f[1] - f[0]))
            return True, fl, 1200.0 * math.log2(fl / ziel)
    return best


def _db(v: float) -> float:
    return 20.0 * math.log10(v) if v > 1e-12 else -240.0


def bewerte(roh: np.ndarray, rate: int, grenzen: dict, f0_note: int | None = None, gate_s: float = 1.0,
            drum_checks: list[dict] | None = None, drum_messung: dict | None = None) -> dict:
    """The pass/fail gate and the measured values of one raw render (array (n, 2) or (n,), not normalised).

    Returns {"ok", "gruende" (failure reasons), "measured" (values), "checks" (list of {id, target, measured, pass, ...})}."""
    messen, _ = _bench()
    checks: list[dict] = []
    gruende: list[str] = []

    def pruefe(cid: str, ziel: str, wert, ok: bool | None, einheit: str = "", **mehr) -> None:
        checks.append({"id": cid, "target": ziel, "measured": wert, "unit": einheit, "pass": ok, **mehr})
        if ok is False:
            gruende.append(f"{cid}: measured {wert}{(' ' + einheit) if einheit else ''}, target {ziel}")

    x = np.asarray(roh, dtype=np.float64)
    if not np.all(np.isfinite(x)):
        pruefe("finite", "all samples finite", "NaN/inf found", False)
        return {"ok": False, "gruende": gruende, "measured": {"peak_raw_dbfs": None}, "checks": checks}
    pruefe("finite", "all samples finite", "yes", True)
    mono = messen.to_mono(x)
    peak = float(np.max(np.abs(x))) if x.size else 0.0
    peak_db = _db(peak)
    m: dict = {"peak_raw_dbfs": round(peak_db, 2)}
    pruefe("not_silent", f"peak > {grenzen['stille_ab_dbfs']:g} dBFS", round(peak_db, 2), peak_db > grenzen["stille_ab_dbfs"], "dBFS")
    if peak_db <= grenzen["stille_ab_dbfs"]:
        return {"ok": False, "gruende": gruende, "measured": m, "checks": checks}
    dc_db = _db(abs(float(mono.mean())))
    pruefe("no_dc", f"|mean| < {grenzen['dc_max_dbfs']:g} dBFS", round(dc_db, 2), dc_db < grenzen["dc_max_dbfs"], "dBFS")
    n_end = max(1, int(rate * grenzen["ende_ms"] / 1000.0))
    ende_db = _db(float(np.max(np.abs(mono[-n_end:])))) - peak_db
    pruefe("tail_ends", f"last {grenzen['ende_ms']} ms < {grenzen['ende_max_db']:g} dB re peak", round(ende_db, 2),
           ende_db < grenzen["ende_max_db"], "dB")
    pruefe("no_clip", f"raw peak <= {grenzen['roh_spitze_max_dbfs']:g} dBFS", round(peak_db, 2),
           peak_db <= grenzen["roh_spitze_max_dbfs"], "dBFS")
    m["decay40_ms"] = _runde(messen.decay_ms(mono, -40.0, rate), 1)
    m["decay60_ms"] = _runde(messen.decay_ms(mono, -60.0, rate), 1)
    spek = np.abs(np.fft.rfft(mono)) ** 2
    fr = np.fft.rfftfreq(mono.size, 1.0 / rate)
    m["centroid_hz"] = _runde(float((fr * spek).sum() / spek.sum()) if spek.sum() > 0 else float("nan"), 1)
    if f0_note is not None:
        on = messen.onset_ms(mono, rate) / 1000.0
        t0 = on + 0.06
        t1 = on + min(gate_s, 0.86)
        f = f0_sustain(mono, rate, t0, t1)
        ok, art, ct = f0_pruefung(f, f0_note, grenzen["f0_cent"])
        if not ok:
            lok, fl, lct = f0_linie(mono, rate, t0, t1, f0_note, grenzen["f0_cent"], grenzen["f0_linie_rel_db"])
            if lok:  # the note is sounding as a real line, the blind estimate picked another partial
                f, ok, art, ct = fl, True, "line", lct
        m["f0_hz"] = _runde(f, 3)
        m["f0_cents"] = _runde(ct, 1)
        m["f0_match"] = art
        pruefe("f0", f"{note_name(f0_note)} +-{grenzen['f0_cent']:g} ct (octave allowed)", f"{m['f0_hz']} Hz ({m['f0_cents']:+} ct, {art})"
               if math.isfinite(ct) else "no fundamental found", ok)
    if drum_messung:
        m.update(drum_messung)
    for c in drum_checks or []:
        checks.append(c)
        if c["pass"] is False:
            gruende.append(f"{c['id']}: measured {c['measured']}, target {c['target']} ({c['tolerance']})")
    return {"ok": not gruende, "gruende": gruende, "measured": m, "checks": checks}


def _runde(v: float, nd: int):
    return round(float(v), nd) if v is not None and math.isfinite(v) else None


_BENCH_DATEN: dict = {}


def _bench_daten() -> tuple[dict, dict]:
    if not _BENCH_DATEN:
        _BENCH_DATEN["karte"] = json.loads((KLANG / "knopf_karte.json").read_text(encoding="utf-8"))
        _BENCH_DATEN["soll"] = json.loads((KLANG / "sollwerte.json").read_text(encoding="utf-8"))
    return _BENCH_DATEN["karte"], _BENCH_DATEN["soll"]


EINZEL_GROESSEN = ("f0_late", "decay_ms", "peak_hz", "pitch_peak_min", "pitch_back_max_ms", "pitch_tau_ms", "hf_ratio_max_db")


def passende_checks(stil: str, voice: str, knobs: dict[int, float], regler: dict[int, dict]) -> list[dict]:
    """The bench checks of sollwerte.json that this drum sound is a measurement condition of: same voice and the same knob
    positions (knobs at the graph default count as set). Only single-sound quantities; relative levels, accent gains and
    determinism need a second sound and are not part of the gate."""
    karte, soll = _bench_daten()
    dev = karte["devices"][stil]
    gewaehlt = []
    for c in soll["devices"][stil]["checks"]:
        if c["quantity"] not in EINZEL_GROESSEN or c.get("ref_condition") or c.get("reference_only") or c.get("na"):
            continue
        cond = dev["conditions"].get(c["condition"])
        if cond is None or cond["voice"] != voice or abs(cond["velocity"] - 0.9) > 1e-9:
            continue
        ck = {int(nr): float(w) for nr, w in cond["knobs"].items()}
        if any(nr not in regler for nr in ck):
            continue
        beruehrt = set(ck) | set(knobs)
        if all(abs(ck.get(nr, knopf_vorgabe(regler[nr])) - knobs.get(nr, knopf_vorgabe(regler[nr]))) < 1e-9 for nr in beruehrt):
            gewaehlt.append(c)
    return gewaehlt


def trommel_messung(k: Klang, roh: np.ndarray, rate: int) -> tuple[dict, list[dict]]:
    """(extra measured values, bench check rows) of a drum sound."""
    messen, pruefstand = _bench()
    karte, _ = _bench_daten()
    mono = messen.to_mono(roh)
    regler = regler_von(lade_graph(k.graph_pfad))
    checks = passende_checks(k.drum["style"], k.drum["voice"], k.knobs, regler)
    m = pruefstand.measure_signal(mono, rate, k.drum["voice"], karte["analysis_by_voice"])
    zeilen = pruefstand.run_checks(checks, {c["condition"]: m for c in checks})
    extra: dict = {}
    if m.get("f0_late_hz") is not None:
        extra["f0_late_hz"] = m["f0_late_hz"]
    if m.get("peaks"):
        extra["spectral_peaks_hz"] = [p[0] for p in m["peaks"]]
    if m.get("hf_ratio_db") is not None:
        extra["hf_ratio_db"] = m["hf_ratio_db"]
    if m.get("pitch"):
        extra["pitch"] = {a: b for a, b in m["pitch"].items() if a != "track"}
    rows = []
    for z in zeilen:
        st = z["status"]
        rows.append({"id": z["id"], "target": z["target"], "unit": z["unit"], "tolerance": z["tolerance"], "measured": z["measured_text"],
                     "deviation": z["deviation_text"], "primary": z.get("primary"), "status": st,
                     "pass": True if st == "PASS" else (False if st == "FAIL" else None)})
    return extra, rows


# ------------------------------------------------------------------ rendering and writing


def rendere(k: Klang, tmp: Path, vorlauf_s: float = 0.0) -> np.ndarray:
    """The raw render (n, 2): the notes start `vorlauf_s` seconds into the file (the bench measures with a 0.1 s lead-in)."""
    wav = tmp / "roh.wav"
    dauer = vorlauf_s + k.dauer_s
    if k.geraet == "rb338":
        render.render_rb(wav, [(n, vorlauf_s, k.gate_s, k.velocity) for n in k.noten], dauer, k.werte)
    else:
        render.render_hits(k.graph_pfad, wav, [(n, vorlauf_s, k.velocity) for n in k.noten], dauer, k.gate_s, k.knobs,
                           stifte=k.stifte, wurzel=k.wurzel)
    return render.lies_wav_f32(wav)


def schreibe_wav24(x: np.ndarray, pfad: Path, rate: int = 48000) -> tuple[int, int]:
    """24-bit PCM WAV; a stereo array with identical channels is stored as mono. Returns (channels, bytes)."""
    mono = bool(np.array_equal(x[:, 0], x[:, 1]))
    d = x[:, :1] if mono else x
    ch = d.shape[1]
    ints = np.clip(np.rint(d.astype(np.float64) * 8388607.0), -8388608, 8388607).astype("<i4")
    roh = ints.reshape(-1).view(np.uint8).reshape(-1, 4)[:, :3].tobytes()
    kopf = (b"RIFF" + struct.pack("<I", 36 + len(roh)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, ch, rate, rate * ch * 3, ch * 3, 24)
            + b"data" + struct.pack("<I", len(roh)))
    pfad.parent.mkdir(parents=True, exist_ok=True)
    tmp = pfad.with_name("." + pfad.name + ".tmp")
    tmp.write_bytes(kopf + roh)
    os.replace(tmp, pfad)
    return ch, len(kopf) + len(roh)


def schreibe_json(daten: dict, pfad: Path) -> None:
    pfad.parent.mkdir(parents=True, exist_ok=True)
    tmp = pfad.with_name("." + pfad.name + ".tmp")
    tmp.write_text(json.dumps(daten, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, pfad)


def sidecar(k: Klang, ergebnis: dict, matrix: dict, roh_s: float, datei_s: float, kanaele: int, gain_db: float, git: str) -> dict:
    d = {
        "name": k.name,
        "file": k.name + ".wav",
        "kind": k.gruppe,
        "category": k.kategorie,
        "source": {kk: vv for kk, vv in k.quelle.items() if vv is not None},
        "knobs": k.knopf_liste,
        "notes": [{"midi": n, "name": note_name(n)} for n in k.noten],
        "velocity": k.velocity,
        "length": {"gate_s": k.gate_s, "rendered_s": round(roh_s, 3), "file_s": round(datei_s, 3)},
        "format": {"rate": matrix["rate"], "bits": matrix["bits"], "channels": kanaele, "gain_db": round(gain_db, 2)},
        "measured": ergebnis["measured"],
        "checks": ergebnis["checks"],
        "license": matrix["license"],
        "generator": {"name": GENERATOR, "matrix_version": matrix["version"], "git": git},
    }
    if k.serien:
        d["series"] = k.serien
    if k.beschreibung:
        d["description"] = k.beschreibung
    if k.geraet == "rb338":
        d["source"]["values"] = k.werte
    return d


def verarbeite(k: Klang, aus: Path, matrix: dict, git: str) -> dict:
    """Renders, measures and (if the gate passes) writes one sound. Returns the result row of the report."""
    zeile = {"name": k.name, "gruppe": k.gruppe, "ok": False, "gruende": [], "bytes": 0}
    t0 = time.monotonic()
    try:
        with tempfile.TemporaryDirectory(prefix="werkpaket-") as tmp:
            roh = rendere(k, Path(tmp), matrix["vorlauf_s"])
        drum_messung, drum_checks = (trommel_messung(k, roh, matrix["rate"]) if k.drum else (None, None))
        erg = bewerte(roh, matrix["rate"], matrix["pruefung"], k.f0_note, k.gate_s, drum_checks, drum_messung)
    except Exception as e:  # one broken sound must not stop the run: it is reported as failed
        text = MARKEN.sub("<graph>", f"{type(e).__name__}: {e}")  # file names of graphs may carry a product word
        zeile["gruende"] = [f"render or measurement failed: {text}"]
        erg = None
    zeile["sekunden"] = round(time.monotonic() - t0, 2)
    if erg is not None:
        zeile["roh_spitze_dbfs"] = erg["measured"].get("peak_raw_dbfs")
        zeile["gruende"] = erg["gruende"]
    wav, js = aus / (k.name + ".wav"), aus / (k.name + ".json")
    if erg is None or not erg["ok"]:
        for p in (wav, js):  # a stale file of an earlier run must not stay in the pack
            p.unlink(missing_ok=True)
        return zeile
    x = kits.bearbeite(roh[int(round(matrix["vorlauf_s"] * matrix["rate"])):])  # the lead-in is cut off
    gain = 0.0
    if k.kategorie == "tonal":  # one-shots of the tonal groups are normalised to -1 dBFS (never louder than that)
        spitze = float(np.abs(x).max())
        if 0 < spitze < kits.SPITZE:
            gain = 20.0 * math.log10(kits.SPITZE / spitze)
            x = (x * np.float32(kits.SPITZE / spitze)).astype("float32")
    kanaele, groesse = schreibe_wav24(x, wav, matrix["rate"])
    erg["measured"]["peak_dbfs"] = round(_db(float(np.abs(x).max())), 2)
    erg["measured"]["rms_dbfs"] = round(_db(float(np.sqrt(np.mean(x.astype(np.float64) ** 2)))), 2)
    schreibe_json(sidecar(k, erg, matrix, roh.shape[0] / matrix["rate"] - matrix["vorlauf_s"], x.shape[0] / matrix["rate"], kanaele, gain, git), js)
    zeile.update(ok=True, bytes=groesse + js.stat().st_size)
    return zeile


# ------------------------------------------------------------------ pack files


MARKEN = re.compile(r"roland|\btr-?\d{3}\b|\btb-?\d{3}\b|moog|\bjuno\b|\bjx-?\d|\bdx-?\d|korg|ms-?20|oberheim|prophet|yamaha|\bamiga\b|sh-?101|"
                    r"cs-?80|jupiter|minimoog|mellotron|casio|akai|ableton|battery|maschine|fischer|native instruments", re.I)


def readme_text(matrix: dict, zaehler: dict, git: str) -> str:
    return f"""# Cypher DJ work pack

Base sounds for sampling and sketching, rendered from the instrument graphs of Cypher DJ and dedicated to the public domain
under CC0 1.0 (see LICENSE). The pack contains drums in two styles ("808-style", "909-style"), bass, lead, pluck, keys,
pad and fx one-shots and short minor-chord stabs. The sounds are made by our own synthesizers; they are not recordings or
copies of any commercial product, and no name of a commercial product is used in the pack.

Generated by `djk-starter werkpaket` (generator {GENERATOR}, source revision {git}).
{zaehler['kept']} sounds kept of {zaehler['rendered']} rendered.

## How it was made

No audio file is stored in the repository. `djk/starter/werkpaket.json` describes the matrix, the user's machine renders every
sound from our instrument graphs (48 kHz), and the CC0 dedication covers the rendered output.

* Drums: every voice at its knob grid. Bass drum, snare and (909-style) crash and ride at five positions (0, 0.25, 0.5,
  0.75, 1) of both knobs, toms, open hat and the 808-style cymbal at five positions of tune or decay, the other voices as
  one sound. The 909-style bass drum has a pitch-time series (knob "Kick Pitch Time", five steps) and a decay series
  (the 0.5 tune column of its grid). Velocity 0.9.
* Tonal: the factory presets of the Cypher modular synth and of the RB-338 (a 303-style acid bass voice), grouped by their
  instrument kind. bass: C1 and C2; lead, pluck, keys: C3 and C4; pad: C3 (4 s held, then the release) and a C minor
  triad; fx: C3 (4 s held); stabs: every keys, pluck and pad preset as a C minor chord, 0.25 s gate. Presets that need
  the pin matrix of the modular synth and chords on monophonic graphs are not rendered.
* Processing (same as the starter kits): silent tail cut at -90 dBFS, 5 ms fade out, peak at most -1 dBFS. Tonal sounds
  are normalised to -1 dBFS (the applied gain is in the sidecar), drums keep the level of the voice.
* Format: 24-bit PCM WAV, 48 kHz, mono when both channels are identical, else stereo.

## How it was measured

Every sound is measured with the sound test bench (`djk/testbench/klang`) and only sounds that pass are written:

* not silent (raw peak above -40 dBFS), all samples finite, no DC offset (|mean| below -50 dBFS), the tail has ended
  (the last 20 ms are below -60 dB re peak), no clipping before the limiter (raw peak at most +6 dBFS);
* tonal bass, lead, pluck and keys: the fundamental of the sustained part is within 25 cents of the played note (an
  octave above or below also passes and is recorded as "octave"; if the strongest partial is not the fundamental, the played
  note also passes as "line" when it is a real spectral line within 25 cents and at most 20 dB below the strongest one); not applied to pads, fx, stabs and presets described as noise,
  fx, detuned or supersaw;
* drums: the bench checks of the voice at the knob position (decay times, fundamentals, spectral peaks, pitch sweep,
  high-frequency share) where the bench has a target value for that position.

Each sound has a sidecar `<name>.json` with source graph or preset, knob settings (number, label, travel, value), note,
velocity, length, the measured values, every check with target and measured value, license and generator version.
`index.json` lists all sounds, `report.json` lists the sounds that were rendered but failed, with the reason.

## Folders

`drums/style-808/<voice>/`, `drums/style-909/<voice>/`, `bass/`, `lead/`, `pluck/`, `keys/`, `pad/`, `fx/`, `stabs/`.
File names carry the knob positions in percent, e.g. `bd_tune050_decay025.wav`, or the note, e.g. `bass-sub_C1.wav`.

## Acoustic instruments

Acoustic instruments are not part of this pack. For them use the Versilian Community Sample Library (Versilian Studios) (VCSL), also CC0:
https://github.com/sgossner/VCSL

## License

CC0 1.0 Universal. To the extent possible under law, the author has waived all copyright and related rights.
"""


def index_bauen(aus: Path, matrix: dict, git: str, zaehler: dict) -> dict:
    klaenge = []
    for js in sorted(aus.rglob("*.json")):
        if js.parent == aus:
            continue
        d = json.loads(js.read_text(encoding="utf-8"))
        if "file" not in d or "measured" not in d:
            continue
        klaenge.append({"name": d["name"], "file": d["file"], "kind": d["kind"], "notes": [n["name"] for n in d["notes"]],
                        "peak_dbfs": d["measured"].get("peak_dbfs"), "length_s": d["length"]["file_s"],
                        "series": d.get("series")})
    return {"name": "cypherdj-werkpaket", "license": matrix["license"], "generator": GENERATOR, "git": git,
            "generated": datetime.datetime.now().isoformat(timespec="seconds"), "counts": zaehler, "sounds": klaenge}


def schreibe_zip(aus: Path, ziel: Path) -> None:
    ziel.parent.mkdir(parents=True, exist_ok=True)
    tmp = ziel.with_name("." + ziel.name + ".tmp")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for p in sorted(aus.rglob("*")):
            if p.is_file() and not p.name.startswith("."):
                z.write(p, Path("cypherdj-werkpaket") / p.relative_to(aus))
    os.replace(tmp, ziel)


def standard_ordner() -> Path:
    daten = os.environ.get("XDG_DATA_HOME")
    basis = Path(daten) if daten else Path.home() / ".local" / "share"
    return basis / "cypherdj" / "starter" / "werkpaket"


def sorge_vcsl(log) -> None:
    """The sample root of the acoustic key graphs (instruments/modular_dsp/vcsl, not versioned) gets its packs built on this machine.
    Without them (offline, no libraries) the acoustic keys count as unsupported and everything else is rendered."""
    try:
        for n in graphen.baue_vcsl_packs(DJK / "instruments" / "modular_dsp" / "vcsl"):
            log(f"built {n}")
    except WerkzeugFehlt as e:
        log(e.hinweis)


def baue_werkpaket(aus: Path, nur: set[str] | None = None, matrix: dict | None = None, log=None) -> dict:
    """Renders the matrix (or the groups in `nur`) into `aus`; returns the report."""
    matrix = matrix or lade_matrix()
    log = log or (lambda s: print(s, file=sys.stderr, flush=True))
    sorge_vcsl(log)
    klaenge, nicht = erweitere(matrix, nur)
    git = git_stand()
    if any(k.geraet == "baukasten" for k in klaenge):
        werkzeuge.cargo_beispiel("render_kit")
    if any(k.geraet == "rb338" for k in klaenge):
        werkzeuge.cargo_beispiel("rb_render", "rb_dsp")
    _bench()
    aus.mkdir(parents=True, exist_ok=True)
    t0 = time.monotonic()
    zeilen: list[dict] = []
    with ThreadPoolExecutor(PARALLEL) as ex:
        for i, z in enumerate(ex.map(lambda k: verarbeite(k, aus, matrix, git), klaenge), 1):
            zeilen.append(z)
            if i % 25 == 0 or i == len(klaenge):
                log(f"{i}/{len(klaenge)} sounds, {sum(1 for r in zeilen if r['ok'])} kept, {time.monotonic() - t0:.0f} s")
    sekunden = time.monotonic() - t0
    je_gruppe: dict[str, dict] = {}
    for z in zeilen:
        g = je_gruppe.setdefault(z["gruppe"], {"rendered": 0, "kept": 0, "failed": 0, "unsupported": 0})
        g["rendered"] += 1
        g["kept" if z["ok"] else "failed"] += 1
    for n in nicht:
        g = je_gruppe.setdefault(n["gruppe"], {"rendered": 0, "kept": 0, "failed": 0, "unsupported": 0})
        g["unsupported"] += 1
    zaehler = {"rendered": len(zeilen), "kept": sum(1 for z in zeilen if z["ok"]), "failed": sum(1 for z in zeilen if not z["ok"]),
               "unsupported": len(nicht), "bytes": sum(z["bytes"] for z in zeilen), "render_seconds": round(sekunden, 1),
               "by_group": je_gruppe}
    bericht = {"counts": zaehler, "failed": [{"name": z["name"], "group": z["gruppe"], "reasons": z["gruende"],
                                              "raw_peak_dbfs": z.get("roh_spitze_dbfs")} for z in zeilen if not z["ok"]],
               "unsupported": nicht, "git": git}
    schreibe_json(bericht, aus / "report.json")
    schreibe_json(index_bauen(aus, matrix, git, zaehler), aus / "index.json")
    shutil.copyfile(Path(__file__).with_name("CC0-1.0.txt"), aus / "LICENSE")
    (aus / "README.md").write_text(readme_text(matrix, zaehler, git), encoding="utf-8")
    return bericht


# ------------------------------------------------------------------ hearing round


HOERPROBE_DATEIEN = (("drums-808", None), ("drums-909", None), ("bass", "bass"), ("leads", "lead"), ("keys-plucks", None),
                     ("pads", "pad"), ("stabs", "stabs"), ("fx", "fx"))


def lies_wav24(pfad: Path) -> np.ndarray:
    """A pack WAV (24-bit PCM) as float array (n, 2)."""
    roh = pfad.read_bytes()
    pos, fmt, daten = 12, None, None
    while pos + 8 <= len(roh):
        kennung, groesse = roh[pos:pos + 4], struct.unpack("<I", roh[pos + 4:pos + 8])[0]
        if kennung == b"fmt ":
            fmt = struct.unpack("<HHIIHH", roh[pos + 8:pos + 24])
        elif kennung == b"data":
            daten = roh[pos + 8:pos + 8 + groesse]
        pos += 8 + groesse + (groesse & 1)
    if fmt is None or daten is None or fmt[0] != 1 or fmt[5] != 24:
        raise ValueError(f"{pfad}: expected 24-bit PCM WAV")
    ch = fmt[1]
    b = np.frombuffer(daten[: len(daten) // (3 * ch) * 3 * ch], dtype=np.uint8).reshape(-1, 3)
    v = (b[:, 0].astype(np.int32) | (b[:, 1].astype(np.int32) << 8) | (b[:, 2].astype(np.int32) << 16))
    v = np.where(v >= 1 << 23, v - (1 << 24), v).astype(np.float64) / 8388608.0
    v = v.reshape(-1, ch)
    return np.repeat(v, 2, axis=1) if ch == 1 else v[:, :2]


def _auswahl(namen: list[str], n: int) -> list[str]:
    """n evenly spread names of a sorted list (quantile positions 1/(2n), 3/(2n), ...)."""
    if len(namen) <= n:
        return namen
    return [namen[int((2 * i + 1) * len(namen) / (2 * n))] for i in range(n)]


def hoerprobe(paket: Path, aus: Path, luecke_s: float = 0.4) -> list[str]:
    """About 40 representative kept sounds, one file per kind, with gaps; writes the files and liste.txt. Returns the list lines."""
    idx = json.loads((paket / "index.json").read_text(encoding="utf-8"))
    namen = {s["name"] for s in idx["sounds"]}
    def drums(stil: str) -> list[str]:
        out = []
        for n in sorted(namen):
            if not n.startswith(f"drums/{stil}/"):
                continue
            stamm = Path(n).name
            zahlen = re.findall(r"([a-z]+)(\d{3})(?=_|$)", stamm)
            if all(z == "050" for _, z in zahlen):  # centre of every knob, or a voice without knob grid
                out.append(n)
        return out
    def tonal(gruppe: str, note: str | None, n: int = 2) -> list[str]:
        kandidaten = [s["name"] for s in idx["sounds"] if s["kind"] == gruppe and (note is None or s["notes"] == [note])]
        return _auswahl(sorted(kandidaten), n)
    waehle = {
        "drums-808": drums("style-808"), "drums-909": drums("style-909"),
        "bass": tonal("bass", "C2"), "leads": tonal("lead", "C3"),
        "keys-plucks": tonal("keys", "C3") + tonal("pluck", "C3"), "pads": tonal("pad", "C3"),
        "stabs": tonal("stabs", None), "fx": tonal("fx", "C3"),
    }
    aus.mkdir(parents=True, exist_ok=True)
    zeilen: list[str] = []
    for datei, _ in HOERPROBE_DATEIEN:
        teile, t, zeit = [], 0.0, []
        stille = np.zeros((int(48000 * luecke_s), 2))
        for n in waehle[datei]:
            x = lies_wav24(paket / (n + ".wav"))
            zeit.append((t, n))
            teile += [x, stille]
            t += (x.shape[0] / 48000.0) + luecke_s
        if not teile:
            continue
        schreibe_wav24(np.concatenate(teile), aus / f"{datei}.wav")
        zeilen.append(f"{datei}.wav")
        zeilen += [f"  {s:7.2f} s  {n}" for s, n in zeit]
        zeilen.append("")
    (aus / "liste.txt").write_text("\n".join(zeilen) + "\n", encoding="utf-8")
    return zeilen


# ------------------------------------------------------------------ CLI


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="djk-starter werkpaket", description="Render the CC0 work pack from our instrument graphs, "
                                "measure every sound and keep the ones that pass.")
    p.add_argument("--aus", type=Path, default=None, help=f"output folder (default {standard_ordner()})")
    p.add_argument("--nur", action="append", choices=GRUPPEN, metavar="|".join(GRUPPEN), help="only this group (repeatable)")
    p.add_argument("--zip", type=Path, default=None, metavar="FILE", help="also write the folder as a zip (for a release)")
    p.add_argument("--hoerprobe", type=Path, default=None, metavar="DIR", help="build the hearing-round files from the pack in DIR")
    a = p.parse_args(argv)
    aus = a.aus or standard_ordner()
    try:
        b = baue_werkpaket(aus, set(a.nur) if a.nur else None)
        c = b["counts"]
        print(f"work pack in {aus}: {c['kept']} kept, {c['failed']} failed, {c['unsupported']} unsupported "
              f"({c['bytes'] / 1e6:.0f} MB, {c['render_seconds']:.0f} s)")
        if a.zip:
            schreibe_zip(aus, a.zip)
            print(f"zip: {a.zip}")
        if a.hoerprobe:
            hoerprobe(aus, a.hoerprobe)
            print(f"hearing round: {a.hoerprobe}")
    except WerkzeugFehlt as e:
        print(e.hinweis, file=sys.stderr)
        return 4
    return 0


if __name__ == "__main__":
    sys.exit(main())
