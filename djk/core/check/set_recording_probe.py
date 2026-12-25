#!/usr/bin/env python3
"""Probe for cypherdj-setmitschnitt against a fake audio ring (INTERFACES §6.1), no kern needed.

A writer fills a ring file in real time with a counter signal (left = kern sample / 2^24, right = -left), then
  1. runs normally for 3 s,
  2. stalls for 2 s (more than the ring holds: the reader must report an overrun and fill the gap with silence),
  3. runs 2 s more,
  4. jumps to a new time axis (sample_minus_w changes: a kern restart),
  5. runs 2 s more, then the stop file appears.
Checks: the WAV is readable, its length is the run time without the jump pause, every recorded frame carries the value
of its own kern sample (no frame lost, doubled or shifted), the gap is silence of the right length, and the JSON names
one gap and one jump. Exit 0 = all checks passed.

Wave 28 (K2), the same scenario three more times:
  - with --segment-minuten 0.06 (3.6 s): the stall and the jump fall into segments; the concatenation of the segment files
    must pass every check above, frame for frame, as if it were one file; the file list and <name>.segmente.json must agree;
  - a clean 8 s run with 0.05 min (3 s): the files are set-01, set-02, set-03, the plain name does not exist, the
    concatenation equals the ring frames exactly;
  - a run that stays below the first cut keeps the plain name; a run with --min-frei-mb above the free space ends at once
    with the reason platte_voll.

Usage: set_recording_probe.py <path to cypherdj-setmitschnitt>
"""
import json
import mmap
import os
import resource
import signal
import struct
import subprocess
import sys
import tempfile
import time

RATE, KAN, CAP, KOPF = 48000, 4, 65536, 64
BLOCK = 256


class Ring:
    """A fake audio ring file filled by this process with the counter signal (left = kern sample / 2^24, right = -left)."""

    def __init__(self, d):
        self.pfad = os.path.join(d, "bus")
        groesse = KOPF + CAP * KAN * 4
        with open(self.pfad, "wb") as f:
            f.write(b"\0" * groesse)
        fd = os.open(self.pfad, os.O_RDWR)
        self.mm = mmap.mmap(fd, groesse)
        self.mm[0:20] = b"CDJB" + struct.pack("<IIII", 1, RATE, KAN, CAP)
        self.smw = 1000  # kern sample = w + smw
        self.w = 0
        self.kopf()

    def kopf(self):
        self.mm[32:40] = struct.pack("<Q", self.w)
        self.mm[56:64] = struct.pack("<Q", self.smw % (1 << 64))

    def schreibe(self, sekunden):
        t0 = time.monotonic()
        ziel = int(sekunden * RATE)
        geschrieben = 0
        while geschrieben < ziel:
            soll = int((time.monotonic() - t0) * RATE)
            while geschrieben < min(soll, ziel):
                n = min(BLOCK, ziel - geschrieben)
                for i in range(n):
                    s = self.w + i + self.smw
                    v = ((s % (1 << 24)) + 1) / float(1 << 24)
                    off = KOPF + ((self.w + i) % CAP) * KAN * 4
                    self.mm[off:off + 8] = struct.pack("<ff", v, -v)
                self.w += n
                geschrieben += n
                self.kopf()
            time.sleep(0.005)


def lies_wav(pfad, fehler):
    with open(pfad, "rb") as f:
        roh = f.read()
    assert roh[:4] == b"RIFF" and roh[8:12] == b"WAVE", f"{pfad}: no RIFF/WAVE"
    fmt = struct.unpack("<HHIIHH", roh[20:36])
    if fmt != (3, 2, 48000, 384000, 8, 32):
        fehler.append(f"{os.path.basename(pfad)}: fmt {fmt}")
    daten_len = struct.unpack("<I", roh[54:58])[0]
    daten = roh[58:58 + daten_len]
    if len(daten) != daten_len:
        fehler.append(f"{os.path.basename(pfad)}: data size {daten_len} but {len(daten)} bytes")
    return struct.unpack(f"<{len(daten) // 4}f", daten[:len(daten) // 4 * 4])


def lies_aufnahme(wav, fehler):
    """All samples of a recording: the plain file, or the segments listed in <name>.segmente.json joined in order.
    Returns (values, file names, the segment json or None). The files and the list must agree."""
    basis = wav[:-4]
    sj_pfad = basis + ".segmente.json"
    if not os.path.exists(sj_pfad):
        return lies_wav(wav, fehler), [os.path.basename(wav)], None
    sj = json.load(open(sj_pfad))
    if sj.get("rate") != RATE or sj.get("kanaele") != 2:
        fehler.append(f"segment list rate/kanaele {sj.get('rate')}/{sj.get('kanaele')}")
    werte = []
    start = 0
    for seg in sj["segmente"]:
        w = lies_wav(os.path.join(os.path.dirname(wav), seg["datei"]), fehler)
        if len(w) // 2 != seg["samples"]:
            fehler.append(f"{seg['datei']}: {len(w) // 2} frames in the file, {seg['samples']} in the list")
        if seg["start_sample"] != start:
            fehler.append(f"{seg['datei']}: start_sample {seg['start_sample']}, expected {start}")
        start += seg["samples"]
        werte.extend(w)
    if sj["gesamt_samples"] != start:
        fehler.append(f"gesamt_samples {sj['gesamt_samples']}, segments add up to {start}")
    return tuple(werte), [seg["datei"] for seg in sj["segmente"]], sj


def starte(prog, d, ring, extra):
    wav = os.path.join(d, "set.wav")
    stopp = os.path.join(d, "stopp")
    p = subprocess.Popen([prog, "--aus", wav, "--ring", ring.pfad, "--stopp", stopp] + extra, stderr=subprocess.PIPE, text=True)
    return p, wav, stopp


def stoerungslauf(prog, extra, erwartete_dateien):
    """The scenario of the header (stall, jump) with the recorder started with `extra`."""
    d = tempfile.mkdtemp(prefix="setmitschnitt-")
    ring = Ring(d)
    p, wav, stopp = starte(prog, d, ring, extra)
    time.sleep(0.3)
    ring.schreibe(3.0)
    # the start sidecar is there while the recording still runs (before any stop)
    try:
        start_sidecar = json.load(open(wav + ".start.json"))
    except (OSError, ValueError) as e:
        start_sidecar = None
        start_fehler = f"start sidecar not readable while recording: {e}"
    # 2. the reader stalls (SIGSTOP) for 2 s while the ring runs on: more than the ring holds, so an overrun
    p.send_signal(signal.SIGSTOP)
    ring.schreibe(2.0)
    p.send_signal(signal.SIGCONT)
    ring.schreibe(2.0)
    ring.smw += 10_000_000  # 4. new time axis
    ring.kopf()
    ring.schreibe(2.0)
    time.sleep(0.3)   # the reader takes the last frames (it reads every 20 ms)
    w_ende = ring.w
    open(stopp, "w").close()
    _, err = p.communicate(timeout=10)
    fehler = []
    if p.returncode != 0:
        fehler.append(f"return code {p.returncode}: {err}")
    werte, dateien, sj = lies_aufnahme(wav, fehler)
    if dateien != erwartete_dateien:
        fehler.append(f"files {dateien}, expected {erwartete_dateien}")
    for name in erwartete_dateien:
        if not os.path.exists(os.path.join(d, name)):
            fehler.append(f"{name} is missing")
    if len(erwartete_dateien) > 1 and os.path.exists(wav):
        fehler.append("the plain name exists although the recording was cut")
    n = len(werte) // 2
    meta = json.load(open(wav + ".json"))
    s0 = meta["s0"]
    if start_sidecar is None:
        fehler.append(start_fehler)
    elif start_sidecar.get("s0") != s0 or not isinstance(start_sidecar.get("start_unix_ns"), int):
        fehler.append(f"start sidecar {start_sidecar} does not match s0 {s0} of the end file")
    arten = [e["art"] for e in meta["ereignisse"]]
    if arten.count("luecke") != 1 or arten.count("sprung") != 1:
        fehler.append(f"events {arten}")
    if meta["frames"] != n:
        fehler.append(f"{wav}.json says {meta['frames']} frames, the files hold {n}")
    # walk the recording: before the jump, frame i carries kern sample s0 + i (or silence inside the gap)
    falsch = still = 0
    sprung_i = None
    for i in range(n):
        l, r = werte[2 * i], werte[2 * i + 1]
        if l == 0.0 and r == 0.0:
            still += 1
            continue
        s = round(l * (1 << 24)) - 1
        if sprung_i is None and s != s0 + i:
            if s >= 10_000_000:
                sprung_i = i
            else:
                falsch += 1
        if r != -l:
            falsch += 1
    # ring w is continuous over the stall (filled) and the jump (kept): the file holds exactly the frames from its first
    # w to the last w, nothing lost at the jump (review 2026-11-07: 768 to 1024 frames were lost there)
    w0 = s0 - 1000
    if n != w_ende - w0:
        fehler.append(f"{n} frames in the file, the ring wrote {w_ende - w0} since the start (lost at the jump or a cut?)")
    # after the jump the values run on frame by frame on the new axis
    if sprung_i is not None:
        for i in range(sprung_i, n):
            s_ = round(werte[2 * i] * (1 << 24)) - 1
            if s_ != round(werte[2 * sprung_i] * (1 << 24)) - 1 + (i - sprung_i):
                falsch += 1
        erstes_neu = round(werte[2 * sprung_i] * (1 << 24)) - 1
        if erstes_neu != (w0 + sprung_i) + 1000 + 10_000_000:
            fehler.append(f"first frame of the new axis carries {erstes_neu}, expected {(w0 + sprung_i) + 10_001_000}")
    if falsch:
        fehler.append(f"{falsch} frames carry a wrong value")
    luecke = [e for e in meta["ereignisse"] if e["art"] == "luecke"]
    luecke_frames = luecke[0]["frames"] if luecke else -1
    if still != luecke_frames or not (RATE <= still <= 2 * RATE + RATE // 2):
        fehler.append(f"silence {still} frames, gap noted {luecke_frames}")
    erwartet = 9 * RATE  # 3 + 2 + 2 + 2 s of real-time frames, the stalled 2 s are inside as silence
    print(json.dumps({"lauf": extra or "plain", "frames": n, "sekunden": n / RATE, "still": still, "luecke": luecke_frames,
                      "sprung_bei": sprung_i, "ereignisse": arten, "dateien": dateien, "s0": s0, "erwartet_ca": erwartet,
                      "fehler": fehler}, ensure_ascii=False))
    if abs(n - erwartet) > RATE // 2:
        fehler.append(f"length {n} frames, expected about {erwartet}")
    return fehler


def sauberer_lauf(prog, extra, sekunden, erwartete_dateien, schnitt_frames=None):
    """A clean run without stall or jump: the recording must equal the ring frame for frame."""
    d = tempfile.mkdtemp(prefix="setmitschnitt-")
    ring = Ring(d)
    p, wav, stopp = starte(prog, d, ring, extra)
    time.sleep(0.3)
    ring.schreibe(sekunden)
    time.sleep(0.3)
    w_ende = ring.w
    open(stopp, "w").close()
    _, err = p.communicate(timeout=10)
    fehler = []
    if p.returncode != 0:
        fehler.append(f"return code {p.returncode}: {err}")
    werte, dateien, sj = lies_aufnahme(wav, fehler)
    if dateien != erwartete_dateien:
        fehler.append(f"files {dateien}, expected {erwartete_dateien}")
    if len(erwartete_dateien) > 1 and os.path.exists(wav):
        fehler.append("the plain name exists although the recording was cut")
    if len(erwartete_dateien) == 1 and not os.path.exists(os.path.join(d, erwartete_dateien[0])):
        fehler.append(f"{erwartete_dateien[0]} is missing")
    meta = json.load(open(wav + ".json"))
    n = len(werte) // 2
    s0 = meta["s0"]
    if n != w_ende - (s0 - 1000):
        fehler.append(f"{n} frames recorded, the ring wrote {w_ende - (s0 - 1000)}")
    falsch = 0
    for i in range(n):
        if round(werte[2 * i] * (1 << 24)) - 1 != s0 + i or werte[2 * i + 1] != -werte[2 * i]:
            falsch += 1
    if falsch:
        fehler.append(f"{falsch} frames differ from one uninterrupted recording")
    if sj is not None and schnitt_frames is not None:
        for seg in sj["segmente"][:-1]:
            # the cut is at a block boundary: a segment is at least the limit and less than a block of the ring longer
            if not (schnitt_frames <= seg["samples"] < schnitt_frames + 4 * BLOCK):
                fehler.append(f"{seg['datei']} holds {seg['samples']} frames, limit {schnitt_frames}")
    print(json.dumps({"lauf": extra or "plain", "frames": n, "dateien": dateien,
                      "segmente": sj["segmente"] if sj else None, "fehler": fehler}, ensure_ascii=False))
    return fehler


def platte_voll(prog):
    """--min-frei-mb above anything free: the recorder ends at once and says why."""
    d = tempfile.mkdtemp(prefix="setmitschnitt-")
    ring = Ring(d)
    p, wav, stopp = starte(prog, d, ring, ["--min-frei-mb", "999999999999"])
    time.sleep(0.3)
    ring.schreibe(0.5)
    try:
        _, err = p.communicate(timeout=5)
    except subprocess.TimeoutExpired:
        p.kill()
        return ["the recorder did not stop on a full disk"]
    fehler = []
    if p.returncode != 0:
        fehler.append(f"return code {p.returncode}: {err}")
    meta = json.load(open(wav + ".json"))
    if meta["ende"] != "platte_voll":
        fehler.append(f"end reason {meta['ende']}, expected platte_voll")
    if "free" not in err:
        fehler.append(f"no clear line on stderr: {err!r}")
    print(json.dumps({"lauf": "platte_voll", "ende": meta["ende"], "fehler": fehler}))
    return fehler


def schreibfehler_lauf(prog):
    """A write that fails (here the file size limit: pwrite answers EFBIG once a file is full) costs that file, not the rest of the set: the recorder
    says so at once and goes on in the next file. The end stays 'not ok' (return code 5)."""
    grenze = 1_500_000  # bytes per file: about 4 s of float stereo
    d = tempfile.mkdtemp(prefix="setmitschnitt-")
    ring = Ring(d)

    def begrenzen():
        signal.signal(signal.SIGXFSZ, signal.SIG_IGN)
        resource.setrlimit(resource.RLIMIT_FSIZE, (grenze, grenze))

    wav = os.path.join(d, "set.wav")
    stopp = os.path.join(d, "stopp")
    p = subprocess.Popen([prog, "--aus", wav, "--ring", ring.pfad, "--stopp", stopp], stderr=subprocess.PIPE, text=True, preexec_fn=begrenzen)
    time.sleep(0.3)
    ring.schreibe(9.0)
    time.sleep(0.3)
    open(stopp, "w").close()
    _, err = p.communicate(timeout=10)
    fehler = []
    if p.returncode != 5:
        fehler.append(f"return code {p.returncode}, expected 5: {err}")
    if "WRITE ERROR" not in err:
        fehler.append(f"no WRITE ERROR line before the first 10 s line: {err!r}")
    namen = sorted(n for n in os.listdir(d) if n.endswith(".wav"))
    frames = sum((os.path.getsize(os.path.join(d, n)) - 58) // 8 for n in namen)
    if len(namen) < 2 or frames < 7 * RATE:
        fehler.append(f"after the failed write the recording did not go on: files {namen}, {frames} frames of about {9 * RATE}")
    print(json.dumps({"lauf": "write_error", "dateien": namen, "frames": frames, "fehler": fehler}))
    return fehler


def main():
    prog = sys.argv[1]
    fehler = []
    # the old scenario in one file (a short segment limit must not be needed: the default is 60 min)
    fehler += stoerungslauf(prog, [], ["set.wav"])
    # the same scenario cut every 3.6 s: the stall and the jump fall into the segments
    f2 = stoerungslauf(prog, ["--segment-minuten", "0.06"], ["set-01.wav", "set-02.wav", "set-03.wav"])
    fehler += [f"segmented: {x}" for x in f2]
    # a clean run: set-01, set-02, set-03 and the exact frames
    fehler += [f"clean: {x}" for x in sauberer_lauf(prog, ["--segment-minuten", "0.05"], 8.0,
                                                    ["set-01.wav", "set-02.wav", "set-03.wav"], schnitt_frames=3 * RATE)]
    # below the first cut: the plain name stays
    fehler += [f"below the cut: {x}" for x in sauberer_lauf(prog, ["--segment-minuten", "0.5"], 2.0, ["set.wav"])]
    fehler += [f"disk: {x}" for x in platte_voll(prog)]
    fehler += [f"write error: {x}" for x in schreibfehler_lauf(prog)]
    print("OK" if not fehler else "FAILED: " + "; ".join(fehler))
    return 0 if not fehler else 1


if __name__ == "__main__":
    sys.exit(main())
