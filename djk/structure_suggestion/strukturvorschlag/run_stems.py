"""Bench A2 runner: S (stem presence sections) against v2 and "every 16 bars" on a fresh set.

  python3 -m strukturvorschlag.run_stems waehle   OUT.json          draw the 30 fresh tracks (seed fixed)
  python3 -m strukturvorschlag.run_stems trenne   OUT.json SCRATCH  separate stems like the studio (werkstatt.stems), keep only per-bar presence
  python3 -m strukturvorschlag.run_stems merkmale OUT.json CACHE    audio features for v2 (second process)
  python3 -m strukturvorschlag.run_stems messe    OUT.json SCRATCH CACHE
Everything runs under nice 19; the caller sets the memory cap and CPU mask.
"""
import json
import os
import socket
import sqlite3
import subprocess
import sys
import time

import numpy as np

from . import nml, measurement as messung, detector as detektor, stems_abschnitte as sa
from .run_measurement import HIER

STORE = os.path.expanduser("~/cypherdj/inhalt")
MEDIATHEK = os.environ.get("MEDIATHEK_DB", "")   # path of the media library database; the runner needs it set
WORKSHOP = os.path.join(HIER, "..", "workshop")
GEWICHTE = os.path.join(WORKSHOP, "gewichte", "BS-Rofo-SW-Fixed.ckpt")
SAAT = 20261202
N = 30
CHUNK_S = 240.0
PY = os.path.join(WORKSHOP, ".venv", "bin", "python")   # the studio venv (torch, torchaudio); read only


def lies_store(sha, name):
    with open(f"{STORE}/{sha[:2]}/{sha}/{name}.json", encoding="utf-8") as f:
        return json.load(f)


def waehle():
    samm = nml.lies_sammlung(messung.NML)
    mit = [e for e in samm if e["marken"]]
    gesehen = {e["pfad"] for e in mit if any(m["typ"] == "cue" for m in e["marken"])}
    for i, e in enumerate(mit):
        if (i % 7 == 0 and i // 7 < 120) or (i % 7 == 5 and sum(1 for j in range(i + 1) if j % 7 == 5) <= 120) or i % 7 in (1, 2, 3, 4):
            gesehen.add(e["pfad"])
    if not MEDIATHEK:
        sys.exit("MEDIATHEK_DB is not set (path of mediathek.sqlite)")
    con = sqlite3.connect(f"file:{MEDIATHEK}?mode=ro", uri=True)
    p2sha = dict(con.execute("SELECT pfad, inhalt_sha256 FROM fundort WHERE erreichbar=1 AND host=?", (socket.gethostname(),)).fetchall())
    kand = []
    for e in mit:
        sha = p2sha.get(e["pfad"])
        if e["pfad"] in gesehen or not sha or not os.path.isfile(e["pfad"]) or e["grid_ms"] is None or not e["bpm_traktor"]:
            continue
        if not os.path.isfile(f"{STORE}/{sha[:2]}/{sha}/beats.json"):
            continue
        kand.append((e["pfad"], sha))
    rng = np.random.default_rng(SAAT)
    idx = sorted(rng.choice(len(kand), size=min(N, len(kand)), replace=False))
    return {"saat": SAAT, "kandidaten": len(kand), "tracks": [{"pfad": kand[i][0], "sha": kand[i][1]} for i in idx]}


def _takte_je_track(t):
    eint = lies_store(t["sha"], "beats")["eintraege"]
    return sa.raster_aus_beats(eint)


def trenne_einen(t, scratch):
    """-> dict with seconds per stage; writes scratch/<sha16>/presence.npz and removes the audio."""
    import soundfile as sf
    d = os.path.join(scratch, t["sha"][:16])
    os.makedirs(d, exist_ok=True)
    f32 = os.path.join(d, "mix.f32")
    out = {"sha16": t["sha"][:16]}
    t0 = time.time()
    subprocess.run(["nice", "-n", "19", "ffmpeg", "-v", "error", "-y", "-i", t["pfad"], "-f", "f32le", "-ar", "48000", "-ac", "2", f32], check=True)
    n = os.path.getsize(f32) // 8
    out["dauer_s"] = n / 48000.0
    t1 = time.time()
    env = dict(os.environ, CUDA_VISIBLE_DEVICES="0", OMP_NUM_THREADS="2", PYTHONDONTWRITEBYTECODE="1",
               PYTHONPATH=os.path.abspath(WORKSHOP))
    # long tracks in chunks of CHUNK_S (a 560 s track went over the 6 GB cap in one run); the studio separates ranges the same way (--f0/--f1, 2 s margin)
    chunk = int(CHUNK_S * 48000)
    wav = {name: os.path.join(d, f"{name}.wav") for name in ("drums", "bass", "other", "vocals")}
    out["stems"] = {"chunks": []}
    with sf.SoundFile(wav["drums"], "w", 48000, 2, subtype="FLOAT") as w0, sf.SoundFile(wav["bass"], "w", 48000, 2, subtype="FLOAT") as w1, \
            sf.SoundFile(wav["other"], "w", 48000, 2, subtype="FLOAT") as w2, sf.SoundFile(wav["vocals"], "w", 48000, 2, subtype="FLOAT") as w3:
        wr = {"drums": w0, "bass": w1, "other": w2, "vocals": w3}
        for k, f0 in enumerate(range(0, n, chunk)):
            f1 = min(n, f0 + chunk)
            if n - f1 < 10 * 48000:      # do not leave a tiny tail chunk
                f1 = n
            sd = os.path.join(d, f"s{k}")
            r = subprocess.run(["nice", "-n", "19", "ionice", "-c3", PY, "-m", "werkstatt.stems", "--quelle", f32, "--f0", str(f0), "--f1", str(f1),
                                "--aus", sd, "--gewichte", GEWICHTE, "--threads", "2"],
                               cwd=os.path.abspath(WORKSHOP), env=env, capture_output=True, text=True)
            zeile = (r.stdout.strip().splitlines() or ["{}"])[-1]
            erg = json.loads(zeile) if zeile.startswith("{") else {"status": "fehler", "grund": r.stderr[-200:]}
            out["stems"]["chunks"].append({k2: erg.get(k2) for k2 in ("status", "grund", "stems", "verworfen", "rest_db", "vram_mb")})
            if erg.get("status") != "ok":
                out["stems"]["status"] = "fehler"
                out["status"] = "fehler"
                out["sep_s"] = time.time() - t1
                return out
            ns = {x: np.memmap(os.path.join(sd, f"{x}.f32"), dtype="<f4", mode="r").reshape(-1, 2) for x in erg["stems"]}
            for name in ("drums", "bass", "other", "vocals"):
                x = np.array(ns[name]) if name in ns else np.zeros((f1 - f0, 2), np.float32)
                if name == "other":
                    for z in ("guitar", "piano"):
                        if z in ns:
                            x = x + ns[z]          # guitar and piano count as other
                wr[name].write(x)
            del ns
            for g in os.listdir(sd):
                os.remove(os.path.join(sd, g))
            os.rmdir(sd)
            if f1 == n:
                break
    out["stems"]["status"] = "ok"
    out["sep_s"] = time.time() - t1
    beats, beat0 = _takte_je_track(t)
    kanten, nb = sa.takt_kanten(beats, beat0, out["dauer_s"])
    db, an = sa.praesenz(wav, kanten)
    np.savez(os.path.join(d, "presence.npz"), kanten=kanten, **{f"db_{k}": v for k, v in db.items()}, **{f"an_{k}": v for k, v in an.items()})
    out["takte"] = int(nb)
    out["status"] = "ok"
    for f in os.listdir(d):
        p = os.path.join(d, f)
        if f != "presence.npz":
            os.remove(p)
    out["gesamt_s"] = time.time() - t0
    return out


def main(argv):
    cmd = argv[1]
    os.nice(19)
    if cmd == "waehle":
        w = waehle()
        json.dump(w, open(argv[2], "w"), indent=1)
        print(len(w["tracks"]), "of", w["kandidaten"])
    elif cmd == "trenne":
        w = json.load(open(argv[2]))
        log = os.path.join(argv[3], "trenne.jsonl")
        fertig = set()
        if os.path.exists(log):
            fertig = {json.loads(l)["sha16"] for l in open(log) if l.strip()}
        grenze = float(os.environ.get("A2_BIS", "0"))     # epoch seconds, stop starting new tracks after this
        folge = 0
        for t in w["tracks"]:
            if t["sha"][:16] in fertig:
                continue
            if folge >= 3:
                print("3 failures in a row, stop"); break
            if grenze and time.time() > grenze:
                print("time cap, stop"); break
            try:
                o = trenne_einen(t, argv[3])
            except Exception as ex:   # noqa: BLE001
                o = {"sha16": t["sha"][:16], "status": "fehler", "grund": repr(ex)[:200]}
            if o.get("status") != "ok" and "gpu_belegt" in json.dumps(o):
                time.sleep(90)                                   # another job holds the GPU: wait once, then try this track again
                o = trenne_einen(t, argv[3])
            folge = 0 if o.get("status") == "ok" else folge + 1
            with open(log, "a") as f:
                f.write(json.dumps(o) + "\n")
            print(o.get("status"), o.get("dauer_s"), o.get("sep_s"), flush=True)
    elif cmd == "merkmale":
        w = json.load(open(argv[2]))
        samm = {e["pfad"]: e for e in nml.lies_sammlung(messung.NML)}
        for t in w["tracks"]:
            t0 = time.time()
            from . import run as lauf
            lauf.frame_merkmale_fuer(t["pfad"], argv[3])
            print("features", round(time.time() - t0, 1), flush=True)
    elif cmd == "messe":
        return messe(argv[2], argv[3], argv[4], argv[5] if len(argv) > 5 else None)
    return 0


def messe(tracks_json, scratch, cache, aus_json):
    w = json.load(open(tracks_json))
    samm = {e["pfad"]: e for e in nml.lies_sammlung(messung.NML)}
    v2 = detektor.profil("v2")
    soll = json.load(open(os.path.join(HIER, "berichte", "messung_v2.json")))["v2"]
    assert {k: v for k, v in v2.als_dict().items() if k in soll} == soll or print("WARNING: profil v2 differs from messung_v2.json")
    VER = ("S", "v2", "a16", "b16_S", "b16_v2")
    zeilen = {k: [] for k in VER}
    je_track, saat_zeilen = [], []
    for ti, t0 in enumerate(w["tracks"]):
        npz = os.path.join(scratch, t0["sha"][:16], "presence.npz")
        if not os.path.exists(npz):
            continue
        z = np.load(npz)
        an = {c: z[f"an_{c}"] for c in sa.SPALTEN}
        kanten = z["kanten"]
        sek = sa.abschnitte(an)
        vs_S = sa.vorschlaege_s(sek, kanten)
        t = messung.Track(samm[t0["pfad"]], cache)
        ms = t.marken()
        v, info = t.detektor(v2)
        vs_v2 = [x["sekunde"] for x in v]
        st, nu = t.r["starts"], t.r["nummern"]
        g16, g8 = messung.grenzen(st, nu, t.dauer, 16), messung.grenzen(st, nu, t.dauer, 8)
        g1 = st[(st >= 0) & (st < t.dauer)]
        rng = np.random.default_rng(SAAT * 7 + ti)
        kand = {"S": np.asarray(vs_S, float), "v2": np.asarray(vs_v2, float), "a16": g16,
                "b16_S": messung.zufall_gleich([g16, g8, g1], len(vs_S), rng),
                "b16_v2": messung.zufall_gleich([g16, g8, g1], len(vs_v2), rng)}
        reihe = []
        for k in VER:
            hm, hv = t.treffer(kand[k], ms)
            zeilen[k].append((hm, len(ms), hv, len(kand[k])))
        for sd in range(100):
            r2 = np.random.default_rng((1000 + sd) * 100003 + ti)
            b = messung.zufall_gleich([g16, g8, g1], len(vs_S), r2)
            hm, hv = t.treffer(b, ms)
            reihe.append((hm, hv, len(b)))
        saat_zeilen.append(reihe)
        # phase check: store bar one against Traktor bar one, in beats (mod 4)
        off = ((kanten[0] - t.schlag_anker) / t.beat) % 4
        je_track.append({"sha16": t0["sha"][:16], "datei": os.path.basename(t0["pfad"]), "marken": len(ms), "dauer_s": round(t.dauer, 1),
                         "takte": int(len(kanten) - 1), "S": len(vs_S), "v2": len(vs_v2), "S_treffer_marken": zeilen["S"][-1][0],
                         "S_treffer_vorschlaege": zeilen["S"][-1][2], "v2_treffer_vorschlaege": zeilen["v2"][-1][2],
                         "phase_beats": round(float(off if off <= 2 else off - 4), 2),
                         "S_abschnitte": [(s["von"], s["bis"], s["art"], "+".join(s["an"])) for s in sek],
                         "marken_takte": sorted({int(round((m - kanten[0]) / (60.0 / (t.e["bpm_traktor"]) * 4))) for m in ms})})
    aus = {"n_tracks": len(je_track), "saat": SAAT, "tracks": je_track, "kennzahlen": {}, "bootstrap": {}}
    Z = {k: np.array(v, float).reshape(-1, 4) for k, v in zeilen.items()}
    for k in VER:
        aus["kennzahlen"][k] = messung.kennzahlen(Z[k])
    for k in ("v2", "a16", "b16_S"):
        aus["bootstrap"][f"S_minus_{k}"] = messung.bootstrap(Z["S"], Z[k])
    for k in ("a16", "b16_v2"):
        aus["bootstrap"][f"v2_minus_{k}"] = messung.bootstrap(Z["v2"], Z[k])
    arr = np.array(saat_zeilen, float)
    nm = Z["S"][:, 1].sum()
    rec = arr[:, :, 0].sum(axis=0) / max(nm, 1)
    prc = arr[:, :, 1].sum(axis=0) / np.maximum(arr[:, :, 2].sum(axis=0), 1)
    d = aus["kennzahlen"]["S"]
    aus["b16_S_saaten"] = {"n": 100, "recall_mittel": float(rec.mean()), "recall_max": float(rec.max()), "praez_mittel": float(prc.mean()),
                           "praez_max": float(prc.max()), "S_recall_rang": int((rec >= d["recall"]).sum()),
                           "S_praez_rang": int((prc >= d["praezision_min"]).sum())}
    b = aus["bootstrap"]
    aus["regel"] = {
        "1_praez_S_minus_v2_ki_unten_ueber_0": b["S_minus_v2"]["praez_diff_ki95"][0] > 0,
        "2_praez_S_minus_a16_ki_unten_ueber_0": b["S_minus_a16"]["praez_diff_ki95"][0] > 0,
        "3_S_gegen_b16_gleiche_anzahl_praez_und_recall": b["S_minus_b16_S"]["praez_diff_ki95"][0] > 0 and b["S_minus_b16_S"]["recall_diff_ki95"][0] > 0}
    aus["urteil_ship"] = all(aus["regel"].values())
    if aus_json:
        json.dump(aus, open(aus_json, "w"), indent=1, default=float)
    print(json.dumps({k: aus[k] for k in ("n_tracks", "kennzahlen", "bootstrap", "b16_S_saaten", "regel", "urteil_ship")}, indent=1, default=float))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
