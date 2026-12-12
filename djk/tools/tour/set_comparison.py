"""Set to project, acceptance proof part 2: measure the folder that `set_project.py` wrote (recording, export, project, meta).

Pass marks (plan section 6): offset of the project against the recording at most 30 ms; level per section within 2 dB, median within 1 dB;
correlation of the 20 ms envelopes at least 0.85; correlation of the 1/3 octave spectrum per section at least 0.90; structure: markers,
tracks with clips, a fader lane. Output: vergleich.json and vergleich.md in the folder, exit code 1 when a mark fails.

  python3 -m tour.set_comparison <folder>
"""
import json
import math
import subprocess
import sys
from pathlib import Path

RATE = 48000
HOP_S = 0.020
VERSATZ_MAX_MS = 30.0
PEGEL_MAX_DB = 2.0
PEGEL_MEDIAN_DB = 1.0
HUELL_MIN = 0.85
SPEKTRUM_MIN = 0.90
DRITTEL = [50 * 2 ** (k / 3) for k in range(0, 25)]      # centres 50 Hz .. 12.8 kHz


def lies(pfad):
    import numpy as np
    roh = subprocess.run(["ffmpeg", "-v", "error", "-i", str(pfad), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True).stdout
    return np.nan_to_num(np.frombuffer(roh[:len(roh) // 4 * 4], dtype="<f4").astype("float64"))


def huellkurve(x, hop_s=HOP_S):
    import numpy as np
    n = int(RATE * hop_s)
    k = len(x) // n
    return np.sqrt((x[:k * n].reshape(k, n) ** 2).mean(axis=1))


def versatz_ms(a, b, max_ms=250):
    """Lag of b against a in ms (positive: b is late), from the cross correlation of the 5 ms envelopes within +-max_ms."""
    import numpy as np
    ea, eb = huellkurve(a, 0.005), huellkurve(b, 0.005)
    n = min(len(ea), len(eb))
    ea, eb = ea[:n] - ea[:n].mean(), eb[:n] - eb[:n].mean()
    c = np.fft.irfft(np.fft.rfft(ea, 2 * n) * np.conj(np.fft.rfft(eb, 2 * n)))
    m = int(max_ms / 5)
    fenster = list(range(-m, m + 1))
    werte = [c[k % (2 * n)] for k in fenster]
    return -fenster[int(np.argmax(werte))] * 5.0


def rms_db(x):
    import numpy as np
    s = float(np.sqrt((x ** 2).mean())) if len(x) else 0.0
    return 20 * math.log10(s) if s > 0 else -200.0


def drittel_db(x):
    import numpy as np
    if len(x) < 4096:
        return np.full(len(DRITTEL), -200.0)
    sp = np.abs(np.fft.rfft(x * np.hanning(len(x)))) ** 2
    f = np.fft.rfftfreq(len(x), 1 / RATE)
    aus = []
    for c in DRITTEL:
        m = (f >= c / 2 ** (1 / 6)) & (f < c * 2 ** (1 / 6))
        aus.append(10 * math.log10(sp[m].sum() + 1e-20))
    return np.array(aus)


def korrelation(a, b):
    import numpy as np
    if len(a) < 2 or a.std() == 0 or b.std() == 0:
        return 0.0
    return float(np.corrcoef(a, b)[0, 1])


def struktur(projekt, abschnitte, takte):
    """Markers, tracks with clips and a fader lane in the converted project: a list of (name, ok, text)."""
    spuren = projekt.get("spuren", [])
    klingend = [s for s in spuren if s.get("clips")]
    marker = projekt.get("marker") or projekt.get("marken") or []
    lanes = [(s.get("name"), l) for s in spuren for l in (s.get("automation") or []) if str(l.get("ziel", "")).startswith("fader")]
    clip_start = sorted({round(c.get("start_beat", 0) / 4) for s in klingend for c in s.get("clips", [])})
    return [
        ("tracks_with_clips", len(klingend) >= 2, f"{len(klingend)} tracks hold clips"),
        ("markers", len(marker) >= 3, f"{len(marker)} markers, {len(abschnitte)} sections answered"),
        ("fader_lane", len(lanes) >= 1, f"{len(lanes)} fader lanes"),
        ("clips_across_set", bool(clip_start) and clip_start[0] <= 1 and clip_start[-1] >= takte * 0.5, f"clip bars {clip_start[:8]}..{clip_start[-3:]}"),
    ]


def messe(ordner):
    import numpy as np
    ordner = Path(ordner)
    meta = json.loads((ordner / "meta.json").read_text())
    pr = meta.get("projekt") or {}
    versatz_s = float(pr.get("versatz_s", 0))
    takte = int(pr.get("takte", 0))
    abschnitte = pr.get("abschnitte") or []
    rec = lies(ordner / meta["aufnahme_datei"])
    exp = lies(ordner / meta["export_datei"])
    rec = rec[int(round(versatz_s * RATE)):]                       # the recording from project bar 1
    n = min(len(rec), len(exp), int(takte * 4 * 60.0 / meta["bpm"] * RATE))
    rec, exp = rec[:n], exp[:n]
    lag = versatz_ms(rec, exp)
    r = {"takte": takte, "dauer_s": round(n / RATE, 2), "versatz_ms": lag, "abschnitte": []}
    # the lag is removed before the level and shape comparisons, so one mark does not hide the others
    k = int(round(lag / 1000 * RATE))
    if k > 0:
        exp = exp[k:]
        rec = rec[:len(exp)]
    elif k < 0:
        rec = rec[-k:]
        exp = exp[:len(rec)]
    taktn = int(4 * 60.0 / meta["bpm"] * RATE)
    diffs, korrs = [], []
    for ab in abschnitte:
        a, b = (ab["von_takt"] - 1) * taktn, min(ab["bis_takt"], takte) * taktn
        ra, ea = rec[a:b], exp[a:b]
        if len(ra) < taktn or len(ea) < taktn:
            continue
        d = rms_db(ea) - rms_db(ra)
        c = korrelation(drittel_db(ra), drittel_db(ea))
        diffs.append(abs(d))
        korrs.append(c)
        r["abschnitte"].append({"name": ab["name"], "von_takt": ab["von_takt"], "bis_takt": ab["bis_takt"], "rec_db": round(rms_db(ra), 2),
                                "export_db": round(rms_db(ea), 2), "diff_db": round(d, 2), "spektrum_korr": round(c, 3)})
    r["pegel_max_db"] = round(max(diffs), 2) if diffs else None
    r["pegel_median_db"] = round(float(np.median(diffs)), 2) if diffs else None
    r["huellkurve_korr"] = round(korrelation(huellkurve(rec), huellkurve(exp)), 3)
    r["spektrum_min"] = round(min(korrs), 3) if korrs else None
    pj = ordner / "project.json"
    r["struktur"] = [{"name": n_, "ok": ok, "text": t_} for n_, ok, t_ in struktur(json.loads(pj.read_text()) if pj.is_file() else {}, abschnitte, takte)]
    marken = {
        "versatz": abs(lag) <= VERSATZ_MAX_MS,
        "pegel": bool(diffs) and max(diffs) <= PEGEL_MAX_DB and float(np.median(diffs)) <= PEGEL_MEDIAN_DB,
        "huellkurve": r["huellkurve_korr"] >= HUELL_MIN,
        "spektrum": bool(korrs) and min(korrs) >= SPEKTRUM_MIN,
        "struktur": all(s["ok"] for s in r["struktur"]),
    }
    r["marken"] = marken
    r["bestanden"] = all(marken.values())
    return r


def markdown(r):
    z = ["# Set to project: measured against the recording", "",
         f"{r['takte']} bars, {r['dauer_s']} s compared. Result: **{'passed' if r['bestanden'] else 'failed'}**", "",
         "| mark | value | limit | ok |", "|---|---|---|---|",
         f"| offset | {r['versatz_ms']} ms | {VERSATZ_MAX_MS} ms | {r['marken']['versatz']} |",
         f"| level per section | max {r['pegel_max_db']} dB, median {r['pegel_median_db']} dB | {PEGEL_MAX_DB} / {PEGEL_MEDIAN_DB} dB | {r['marken']['pegel']} |",
         f"| envelope correlation | {r['huellkurve_korr']} | {HUELL_MIN} | {r['marken']['huellkurve']} |",
         f"| spectrum correlation | min {r['spektrum_min']} | {SPEKTRUM_MIN} | {r['marken']['spektrum']} |",
         f"| structure | {sum(s['ok'] for s in r['struktur'])}/{len(r['struktur'])} | all | {r['marken']['struktur']} |", "",
         "| section | bars | recording dB | project dB | diff dB | spectrum corr |", "|---|---|---|---|---|---|"]
    z += [f"| {a['name']} | {a['von_takt']}-{a['bis_takt']} | {a['rec_db']} | {a['export_db']} | {a['diff_db']} | {a['spektrum_korr']} |" for a in r["abschnitte"]]
    z += ["", "Structure:"] + [f"- {s['name']}: {'ok' if s['ok'] else 'FAILED'} ({s['text']})" for s in r["struktur"]]
    return "\n".join(z) + "\n"


def main(argv=None):
    ordner = Path((argv or sys.argv[1:])[0])
    r = messe(ordner)
    (ordner / "vergleich.json").write_text(json.dumps(r, indent=1))
    (ordner / "vergleich.md").write_text(markdown(r))
    print(markdown(r))
    return 0 if r["bestanden"] else 1


if __name__ == "__main__":
    sys.exit(main())
