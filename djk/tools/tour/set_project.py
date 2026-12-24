"""Set to project, acceptance proof part 1 (plan 2026-12-11-set-to-project, section 6): play a scripted set, record it, convert it, export it.

A 96 bar set at 128 BPM on a test instance: drums (Strudel stream 1, kit) and a bass (stream 5, instrument graph; the Surge streams stay out),
four pattern changes on the drums, two on the bass, a fader ride on the bass track and three announcements. The recording (REC MIX) and its journal
come from the page; POST /mitschnitt/projekt turns them into a project; the project is opened and exported over the same bars.
Everything the comparison needs lands in the output folder (`probe/` by default): the recording, its journal, the export, the project and
`meta.json`. `set_comparison.py` measures that folder. `--kurz` plays 24 bars for a smoke run.

  python3 -m tour.set_project --ausgabe <folder> [--kurz] [--instanz g]      without --instanz: the next free slot (tour/slots.py)
"""
import argparse
import json
import os
import shutil
import sys
import time
from pathlib import Path

from tour import runner as laeufer

BPM = 128
OPTIONEN = ["--strudel", "--instrumente", "--bk-stroeme", "--journal", "schlank"]
STUFEN = ["graphen", "kits"]
DRUMS = {"A": 's("bd*4, ~ hh ~ hh")', "B": 's("bd*4, hh*8, ~ sd ~ sd")', "C": 's("bd*4, [~ hh]*4, ~ sd ~ ~")'}
BASS = {"A": 'note("c2 ~ eb2 ~ g1 ~ c2 ~")', "B": 'note("c2 c2 g1 c2")'}
# (bar, what, argument): bars count from the start of the recording; the pattern lands on the next bar line after the call
SKRIPT = [
    (0, "strom", (1, "A")), (8, "bass_an", None), (8, "strom5", "A"), (16, "strom", (1, "B")), (24, "fader", -12.0), (32, "ansage", "Break"),
    (32, "stille", 1), (36, "strom", (1, "A")), (40, "strom5", "B"), (48, "strom", (1, "C")), (56, "ansage", "Drop"), (56, "strom5", "A"),
    (72, "fader", -6.0), (80, "strom", (1, "B")), (88, "ansage", "Outro"), (88, "strom", (1, "A")),
]


def takt_s():
    return 4 * 60.0 / BPM


def plan(kurz):
    if not kurz:
        return 96, SKRIPT
    return 24, [(b // 4, w, a) for b, w, a in SKRIPT if b // 4 < 24 and not (w == "ansage" and b > 56)]


def instrument_graph(t):
    a = t.ruf("GET", "/graphen")
    liste = a.j if isinstance(a.j, list) else (a.j or {}).get("graphen", []) if isinstance(a.j, dict) else []
    inst = [g for g in liste if isinstance(g, dict) and g.get("art") == "instrument"]
    for g in inst:
        if "bass" in str(g.get("name", "")):
            return g["name"]
    return inst[0]["name"] if inst else None


def ausfuehren(t, takte, skript, graph):
    """Plays the script against the wall clock from the first call; returns the bar line count the recording covers."""
    t0 = time.monotonic()
    for bar, was, arg in sorted(skript, key=lambda e: e[0]):
        warte = t0 + bar * takt_s() - time.monotonic()
        if warte > 0:
            time.sleep(warte)
        if was == "strom":
            t.ruf("POST", "/strudel", {"strom": arg[0], "text": DRUMS[arg[1]]})
        elif was == "bass_an":
            t.ruf("POST", "/graph", {"kanal": "erz/5", "name": graph})
        elif was == "strom5":
            t.ruf("POST", "/strudel", {"strom": 5, "text": BASS[arg]})
        elif was == "stille":
            t.ruf("POST", "/strudel", {"strom": 1, "text": "silence"})
        elif was == "fader":
            t.ruf("POST", "/regler", {"pfad": "erz/5/fader", "nach": arg, "ab": "jetzt", "takte": 4})
        elif was == "ansage":
            t.ruf("POST", "/ansage", {"text": arg})
    rest = t0 + takte * takt_s() - time.monotonic()
    if rest > 0:
        time.sleep(rest)


def durchlauf(t, hand, inst, aus, meta, takte, skript):
    with t.schritt("set.aufbau", "tempo and instrument graph", pflicht=True):
        t.ruf("POST", "/live/oeffnen", {})          # the live container: the streams write into it
        t.ruf("POST", "/tempo", {"bpm": BPM})
        for pfad in ("pad/1/fader", "erz/1/fader", "erz/5/fader"):   # container C (the streams) and two stream faders start closed: open them as the human would
            t.ruf("POST", "/regler", {"pfad": pfad, "nach": -6.0, "ab": "jetzt", "takte": 2}, quelle="andreas")
        time.sleep(6)
        t.warte_bis(lambda: abs(((t.ruf("GET", "/lage").j or {}).get("uhr") or {}).get("bpm", 0) - BPM) < 0.2, 30, "tempo 128")
        graph = instrument_graph(t)
        if graph is None:
            t.rot("kein_instrument_graph")
        meta["graph"] = graph
    with t.schritt("set.spielen", f"play {takte} bars while REC MIX records", pflicht=True):
        st = t.ruf("POST", "/mitschnitt/start", {"name": "setprobe"})
        meta["start"] = st.j
        ausfuehren(t, takte, skript, graph)
        sp = t.ruf("POST", "/mitschnitt/stopp", {})
        meta["stopp"] = sp.j
    with t.schritt("set.projekt", "convert the recording into a project", pflicht=True):
        r = t.ruf("POST", "/mitschnitt/projekt", {"datei": "setprobe"}, timeout=290)
        meta["projekt"] = r.j
        if not r.ok:
            t.rot("projekt_abgelehnt")
    slug = (meta.get("projekt") or {}).get("slug")
    with t.schritt("set.export", "open the project and export it over the same bars", pflicht=True):
        for strom in (1, 5):                         # Cypher may not leave a sounding live container: the set is over, silence it
            t.ruf("POST", "/strudel", {"strom": strom, "text": "silence"})
        time.sleep(5)
        o = hand.rufe("proj_oeffnen", {"slug": slug})
        if o.get("_fehler"):
            t.rot("oeffnen_fehlt", text=str(o))
        ex = {}
        for _ in range(12):
            ex = hand.rufe("proj_export", {"von_beat": 0, "bis_beat": meta["projekt"]["takte"] * 4}, 600)
            if not (ex.get("_fehler") and "audio_fehlt" in (ex.get("fehler"), ex.get("grund"))):
                break
            time.sleep(5)
        meta["export"] = ex
    with t.schritt("set.sichern", "copy recording, journal, export and project out of the instance"):
        rec = Path((meta["stopp"] or {}).get("datei") or "")
        segs = [Path(s["datei"]) for s in (meta["stopp"] or {}).get("segmente") or []]
        quelle = segs[0] if segs and segs[0].exists() else rec
        kopien = {"aufnahme": quelle, "journal": quelle.with_name("setprobe.set.jsonl"), "ende": quelle.with_name("setprobe.wav.json"),
                  "export": Path((meta["export"] or {}).get("datei") or "")}
        for name, p in kopien.items():
            if p.is_file():
                ziel = aus / (name + p.suffix if name != "journal" else "journal.set.jsonl")
                shutil.copy2(p, ziel)
                meta[name + "_datei"] = ziel.name
        pj = Path(inst.shm) / "projekte" / str(slug) / "project.json"
        if pj.is_file():
            shutil.copy2(pj, aus / "project.json")


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--ausgabe", default="probe")
    ap.add_argument("--kurz", action="store_true")
    ap.add_argument("--instanz")
    a = ap.parse_args(argv)
    laeufer.ERLAUBT = "bcdefg"              # --instanz g (the plan's letter) stays allowed; the tours' own letters stay as they are
    aus = Path(a.ausgabe)
    aus.mkdir(parents=True, exist_ok=True)
    takte, skript = plan(a.kurz)
    meta = {"takte_gespielt": takte, "bpm": BPM, "skript": skript}
    with laeufer.Instanz(a.instanz, optionen=OPTIONEN, stufen=STUFEN) as inst:
        t = laeufer.Tour("set_projekt", inst, aus, kurz=a.kurz)
        hand = laeufer.Hand(inst, tour=t)
        try:
            try:
                durchlauf(t, hand, inst, aus, meta, takte, skript)
            except laeufer.TourAbbruch:
                pass
        finally:
            hand.ende()
        (aus / "meta.json").write_text(json.dumps(meta, indent=1, default=str))
        rot = [s for s in t._schritte if s["urteil"] == "FEHL"]
        (aus / "tour.json").write_text(json.dumps(t._schritte, indent=1, default=str))
    return 1 if rot else 0


if __name__ == "__main__":
    sys.exit(main())
