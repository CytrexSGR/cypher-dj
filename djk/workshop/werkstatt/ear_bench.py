"""The yardstick of the note readers: folders of (audio, label.json) pairs in, per reader notes hit, pitch class and exact pitch of the matched
ones, octave errors and false notes out. The loops come from werkstatt.ear_examples (or any folder of the same shape).

  python -m werkstatt.ear_bench DIR [--audio bass|mix] [--readers grid,onsets]

--audio bass  the clean bass channel of the loop (what a perfect separation would give)
--audio mix   the full loop, separated first (werkstatt.stems, GPU or CPU), as BEAT does with a track without stems
Readers: grid = werkstatt.bass_notes (what BEAT uses), onsets = werkstatt.midi_aus_stem.bass_x (needs essentia).
A note matches a labelled one when both start on the same sixteenth.
"""
import argparse
import json
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

from werkstatt import bass_notes
from werkstatt import drum_pattern as dp


def score(found, label):
    """Counts for one loop: found and label are lists of {step, midi}."""
    want = {n["step"]: n["midi"] for n in label}
    got = {n["step"]: n["midi"] for n in found}
    both = want.keys() & got.keys()
    exact = sum(got[s] == want[s] for s in both)
    octave = sum(got[s] != want[s] and (got[s] - want[s]) % 12 == 0 for s in both)
    return {"labelled": len(want), "read": len(got), "hit": len(both), "class": sum((got[s] - want[s]) % 12 == 0 for s in both),
            "exact": exact, "octave": octave, "false": len(got) - len(both)}


def total(rows):
    t = {k: sum(r[k] for r in rows) for k in ("labelled", "read", "hit", "class", "exact", "octave", "false")}
    t["f1"] = round(2 * t["hit"] / (t["labelled"] + t["read"]), 3) if t["labelled"] + t["read"] else None
    t["class_share"] = round(t["class"] / t["hit"], 3) if t["hit"] else None
    t["exact_share"] = round(t["exact"] / t["hit"], 3) if t["hit"] else None
    return t


def _grid(x, label, drums):
    """The whole 8 bars unfolded, so that reading and folding are not mixed up."""
    notes, state, _ = bass_notes.read(x, label["bpm"], label["bars"], against=drums)
    return notes, state


def _onsets(x, label, drums):
    from werkstatt import midi_off_stem as midi_aus_stem
    found = midi_aus_stem.bass_x(x.astype(np.float32), label["bars"] * 4)
    return [{"step": int(round(n["beat"] * 4)), "midi": n["ton"]} for n in found], "ok" if found else "none"


READERS = {"grid": _grid, "onsets": _onsets}


def stems_of(folder, audio, device, cache=None):
    """(bass, drums) mono of a loop: the clean channels, or the separated mix (kept in `cache`, separating is the slow part)."""
    def read(p):
        return sf.read(p, dtype="float32", always_2d=True)[0].mean(axis=1)
    if audio == "bass":
        return read(folder / "bass.wav"), read(folder / "drums.wav")
    if cache:
        kept = [Path(cache) / f"{folder.name}-{n}.wav" for n in ("bass", "drums")]
        if not all(p.exists() for p in kept):
            Path(cache).mkdir(parents=True, exist_ok=True)
            for p, x in zip(kept, stems_of(folder, audio, device)):
                sf.write(p, x, dp.SR, subtype="FLOAT")
        return read(kept[0]), read(kept[1])
    mix = sf.read(folder / "mix.wav", dtype="float32", always_2d=True)[0]
    n = len(mix)
    with tempfile.TemporaryDirectory(prefix="ear-bench-") as work:
        stems = dp.separate(np.tile(mix, (3, 1)), work, device)        # as a loop: context at both ends
    bass = stems["bass"][n:2 * n].mean(axis=1) if "bass" in stems else np.zeros(n, np.float32)
    return bass, stems["drums"][n:2 * n].mean(axis=1)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("dir")
    ap.add_argument("--audio", choices=("bass", "mix"), default="bass")
    ap.add_argument("--readers", default="grid,onsets")
    ap.add_argument("--device", choices=("auto", "gpu", "cpu"), default="cpu")
    ap.add_argument("--stems", help="keep the separated stems here and use them again")
    a = ap.parse_args(argv)
    rows = {r: [] for r in a.readers.split(",")}
    for folder in sorted(p.parent for p in Path(a.dir).glob("*/label.json")):
        label = json.loads((folder / "label.json").read_text())
        bass, drums = stems_of(folder, a.audio, a.device, a.stems)
        for name in rows:
            notes, state = READERS[name](bass, label, drums)
            row = score(notes, label["bass"])
            rows[name].append(row)
            line = {"loop": folder.name, "reader": name, "state": state, **row}
            if name == "grid":                                         # what BEAT would write: two bars, and its word for it
                out = bass_notes.analyse(bass, label["bpm"], label["bars"], 2, against=drums)
                cell = [n for n in label["bass"] if n["step"] < 32]
                line["pattern"] = {"state": out["bass_state"], **score(out["bass"], cell)}
            print(json.dumps(line), flush=True)
    for name, r in rows.items():
        print(json.dumps({"total": name, "audio": a.audio, **total(r)}))


if __name__ == "__main__":
    main()
