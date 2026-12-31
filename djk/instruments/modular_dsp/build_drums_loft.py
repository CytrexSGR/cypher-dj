#!/usr/bin/env python3
"""Builds the recorded acoustic rock drum kit "drums-loft" from CC0 recordings (Big Rusty Drums, Karoryfer Samples): one sample
pack and one baukasten/2 graph that plays it on the general MIDI drum notes.

No audio data lives in the repository. This script fetches the few hundred source hits it needs, mixes, equalises, trims and
levels them and writes
  * <aus>/drums-loft.f32        the sample pack (raw 48 kHz stereo float32, the kit format of the kern)
and, in maintainer mode (--manifest) only,
  * drums-loft/SOURCES.md       the recordings behind the pack
  * drums-loft/packs.json       frames, zones, sha256 of the built pack and every source file (repo path + sha256)
  * demos/drums-loft.json       the graph (zone tables and mixer)
  * paneele/drums-loft.json     its front panel

Usage: build_drums_loft.py [--quellen DIR] [--aus DIR] [--manifest]

Where the recordings come from (first hit wins):
  1. --quellen DIR or the environment variable CYPHERDJ_DRUMS: a local copy of the source repository;
  2. a download of just the needed files (about 47 MB) from
     https://raw.githubusercontent.com/sfzinstruments/karoryfer.big-rusty-drums/<STAND>/<path> into the cache
     ~/.cache/cypherdj/drums-loft/ (XDG_CACHE_HOME is honoured). The commit is pinned (STAND), so upstream changes never alter a
     build; CYPHERDJ_DRUMS_REF names another branch or commit.
Every source file is checked against the sha256 in drums-loft/packs.json, the built pack too; a mismatch is an error and nothing
is installed. A pack that already exists at the target with the right sha256 is left alone. Offline without a local copy the script
says so and exits 4; everything else of the starter still works, only this drum kit is missing. --manifest needs a local copy.

Channel layout in the pack
  kick, snare, side stick, rimshot, toms:  L = close microphone(s), R = overhead pair summed to mono
                                           (the graph mixes them: Room knob = overhead share)
  hats and cymbals:                        L/R = overhead pair plus the close microphone at half level, already mixed
Zone pan stays 0 everywhere, so the stored balance reaches the graph unchanged.
"""
import argparse
import hashlib
import json
import math
import os
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import numpy as np
import scipy
import soundfile as sf
from scipy.signal import butter, lfilter, resample_poly

HIER = os.path.dirname(os.path.abspath(__file__))
ORDNER = os.path.join(HIER, "drums-loft")
PACKS_JSON = os.path.join(ORDNER, "packs.json")
STAND = "f07ce00df34a46b6b08375be56fe116cf15782bc"  # the commit packs.json was built from
URL = "https://raw.githubusercontent.com/sfzinstruments/karoryfer.big-rusty-drums/{ref}/{pfad}"
NAME = "drums-loft"
TITEL = "Loft Kit"
PACK = NAME + ".f32"
STIMMEN = 10  # an eleventh different note takes the voice that has been released longest

# ---------------------------------------------------------------- equaliser (baked into the pack, costs no CPU)
def _bq(x, b, a):
    return lfilter(np.array(b) / a[0], np.array(a) / a[0], x, axis=0)


def peak(x, sr, f, db, q=1.0):
    A = 10 ** (db / 40)
    w = 2 * math.pi * f / sr
    al = math.sin(w) / (2 * q)
    c = math.cos(w)
    return _bq(x, [1 + al * A, -2 * c, 1 - al * A], [1 + al / A, -2 * c, 1 - al / A])


def shelf_hi(x, sr, f, db):
    A = 10 ** (db / 40)
    w = 2 * math.pi * f / sr
    c, s = math.cos(w), math.sin(w)
    al = s / 2 * math.sqrt(2)
    r = 2 * math.sqrt(A) * al
    return _bq(x, [A * ((A + 1) + (A - 1) * c + r), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - r)],
               [(A + 1) - (A - 1) * c + r, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - r])


def hp(x, sr, f):
    b, a = butter(2, f / (sr / 2), "highpass")
    return lfilter(b, a, x, axis=0)


def lp(x, sr, f):
    b, a = butter(2, f / (sr / 2), "lowpass")
    return lfilter(b, a, x, axis=0)


EQ = {
    "kick": lambda x, sr: peak(peak(peak(hp(x, sr, 32), sr, 62, 3.0, 1.0), sr, 330, -4.0, 1.0), sr, 3500, 4.0, 1.0),
    "snare": lambda x, sr: peak(peak(hp(x, sr, 90), sr, 200, 2.5, 1.0), sr, 5200, 3.0, 0.8),
    "tom": lambda x, sr: peak(peak(hp(x, sr, 45), sr, 400, -4.0, 1.0), sr, 3000, 4.0, 1.0),
    "hat": lambda x, sr: shelf_hi(hp(x, sr, 350), sr, 8000, -3.0),
    "cym": lambda x, sr: lp(shelf_hi(hp(x, sr, 200), sr, 7500, -3.0), sr, 13000),
}

# ---------------------------------------------------------------- what goes into the pack
# name, source folder, close mics {mic: gain}, group (= sampler node), eq, rate of the stored data, seconds, fade seconds,
# target RMS in dB (first 150 ms, one value per instrument: loudness by velocity comes from the graph),
# velocity layers [(source layer, vel lo, vel hi)], alternating takes, notes [(MIDI note, semitones of the data)]
INST = [
    ("kick", "kick_24/kick", {"kick": 1.0}, "kick", "kick", 32000, 0.55, 0.22, -17.0,
     [(3, 1, 40), (6, 41, 70), (8, 71, 95), (11, 96, 113), (13, 114, 127)], 4, [(36, 0)]),
    ("snare", "snare_14/center", {"top": 1.0, "btm": 0.55}, "snare", "snare", 48000, 0.55, 0.22, -19.0,
     [(2, 1, 30), (4, 31, 55), (6, 56, 75), (7, 76, 95), (9, 96, 112), (10, 113, 127)], 4, [(38, 0)]),
    ("rim", "snare_14/rimshot", {"top": 1.0, "btm": 0.55}, "snare", "snare", 48000, 0.62, 0.3, -17.5,
     [(3, 1, 100), (6, 101, 127)], 4, [(40, 0)]),
    ("stick", "snare_14/sidestick", {"top": 1.0, "btm": 0.55}, "snare", "snare", 48000, 0.36, 0.14, -24.0,
     [(2, 1, 50), (3, 51, 95), (4, 96, 127)], 4, [(37, 0)]),
    ("tom22", "tom_22/center", {"cl": 1.0}, "tom", "tom", 32000, 1.5, 0.7, -19.0,
     [(2, 1, 60), (4, 61, 100), (7, 101, 127)], 3, [(41, 0)]),
    ("tom18", "tom_18/center", {"cl": 1.0}, "tom", "tom", 32000, 1.0, 0.45, -19.0,
     [(3, 1, 60), (5, 61, 100), (8, 101, 127)], 3, [(43, 0)]),
    ("tom15", "tom_15/center", {"cl": 1.0}, "tom", "tom", 32000, 1.0, 0.45, -19.0,
     [(2, 1, 60), (4, 61, 100), (7, 101, 127)], 3, [(45, 0), (47, 2.0)]),
    ("tom14", "tom_14/center", {"cl": 1.0}, "tom", "tom", 32000, 1.1, 0.5, -19.0,
     [(2, 1, 60), (4, 61, 100), (6, 101, 127)], 3, [(48, 0), (50, 2.5)]),
    ("hat_closed", "hihat_14/tc", {"cl": 0.5}, "hat", "hat", 48000, 0.36, 0.16, -30.0,
     [(2, 1, 45), (4, 46, 75), (6, 76, 105), (8, 106, 127)], 4, [(42, 0)]),
    ("hat_pedal", "hihat_14/chik", {"cl": 0.5}, "hat", "hat", 48000, 0.36, 0.16, -32.0,
     [(2, 1, 80), (4, 81, 127)], 4, [(44, 0)]),
    ("hat_open", "hihat_14/open", {"cl": 0.5}, "hat", "hat", 32000, 1.9, 1.0, -27.0,
     [(2, 1, 60), (4, 61, 100), (6, 101, 127)], 3, [(46, 0)]),
    ("crash", "crash_17/cr", {"cl": 0.5}, "cym", "cym", 32000, 3.0, 1.7, -24.0,
     [(2, 1, 60), (4, 61, 100), (5, 101, 127)], 2, [(49, 0)]),
    ("crash_b", "crash_sizzle_17/cr", {"cl": 0.5}, "cym", "cym", 32000, 2.8, 1.6, -24.0,
     [(3, 1, 90), (6, 91, 127)], 2, [(57, 0)]),
    ("ride", "ride_22/rd", {"cl": 0.5}, "cym", "cym", 32000, 2.25, 1.2, -29.0,
     [(3, 1, 60), (6, 61, 100), (9, 101, 127)], 3, [(51, 0)]),
    ("bell", "ride_22/bl", {"cl": 0.5}, "cym", "cym", 32000, 1.5, 0.75, -26.0,
     [(2, 1, 90), (4, 91, 127)], 3, [(53, 0)]),
]
STEREO_GROUPS = ("hat", "cym")
# Peak shaving baked into the pack (soft curve c*tanh(x/c), ceiling c in dBFS): the sharp stick peaks of snare and bell
# would otherwise set the level of the whole kit.
CEILING = {"snare": -4.5, "rim": -4.0, "bell": -4.0}


class BauFehler(Exception):
    """The pack could not be built. `offline` is True when the cause is a missing network and no local copy."""

    def __init__(self, text, offline=False):
        super().__init__(text)
        self.offline = offline


def sha256_datei(pfad):
    h = hashlib.sha256()
    with open(pfad, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def cache_ordner():
    basis = os.environ.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache")
    return os.path.join(basis, "cypherdj", "drums-loft")


def lade_manifest(pfad=PACKS_JSON):
    with open(pfad, encoding="utf-8") as f:
        return json.load(f)


def hole_datei(pfad, erwartet, lokal=None, ref=None):
    """Local file of the source repo path `pfad`: from the local copy `lokal`, else from the cache, else downloaded into the cache.
    `erwartet` is the sha256 of the source (None while the manifest is being written); a mismatch raises BauFehler."""
    if lokal:
        voll = os.path.join(lokal, pfad)
        if not os.path.isfile(voll):
            raise BauFehler(f"missing in the local copy {lokal}: {pfad}")
        if erwartet and sha256_datei(voll) != erwartet:
            raise BauFehler(f"sha256 of the local file differs from packs.json (a different version?): {pfad}")
        return voll
    voll = os.path.join(cache_ordner(), *pfad.split("/"))
    if os.path.isfile(voll) and (erwartet is None or sha256_datei(voll) == erwartet):
        return voll
    url = URL.format(ref=ref or os.environ.get("CYPHERDJ_DRUMS_REF") or STAND, pfad=urllib.parse.quote(pfad, safe="/"))
    os.makedirs(os.path.dirname(voll), exist_ok=True)
    tmp = f"{voll}.part-{os.getpid()}"
    try:
        _herunterladen(url, tmp)
        if erwartet and sha256_datei(tmp) != erwartet:
            raise BauFehler(f"sha256 of the downloaded file differs from packs.json (changed upstream?): {pfad}")
        os.replace(tmp, voll)
    finally:
        _weg(tmp)
    return voll


def _herunterladen(url, ziel):
    """GET `url` into `ziel`: 30 s timeout per read, one retry. Network trouble raises BauFehler(offline=True)."""
    letzter = None
    for versuch in range(2):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "cypherdj-drums-build"})
            with urllib.request.urlopen(req, timeout=30) as r, open(ziel, "wb") as f:
                for block in iter(lambda: r.read(1 << 20), b""):
                    f.write(block)
            return
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):   # retrying does not help
                raise BauFehler(f"download failed (HTTP {e.code}): {url}")
            letzter = BauFehler(f"download failed (HTTP {e.code}): {url}")
        except (urllib.error.URLError, OSError, TimeoutError) as e:
            letzter = BauFehler("cannot reach raw.githubusercontent.com (offline?). Give a local copy with --quellen DIR or "
                                f'CYPHERDJ_DRUMS, or run again when online: {getattr(e, "reason", e)}', offline=True)
        if versuch == 0:
            time.sleep(2)
    raise letzter


def _weg(pfad):
    try:
        os.unlink(pfad)
    except FileNotFoundError:
        pass


def files_of(listing, folder, mic):
    """{(velocity layer, round robin): repo path} of one microphone of one instrument."""
    out = {}
    head = f"Samples/{folder}/{mic}/"
    for p in sorted(listing):
        m = re.search(r"_vl(\d+)_rr(\d+)\.flac$", p)
        if m and p.startswith(head) and "/" not in p[len(head):]:
            out[(int(m[1]), int(m[2]))] = p
    return out


def read(path):
    x, sr = sf.read(path, always_2d=True)
    if sr != 44100:
        raise BauFehler(f"{path}: {sr} Hz instead of 44100 Hz")
    return x


def pad(x, n):
    return x[:n] if len(x) >= n else np.concatenate([x, np.zeros((n - len(x), x.shape[1]))])


def take(listing, hole, folder, mics, key, stereo):
    """One hit: [frames, 2] at 44.1 kHz, trimmed to 1 ms before the close onset."""
    close = [(read(hole(files_of(listing, folder, m)[key])), g) for m, g in mics.items()]
    oh = read(hole(files_of(listing, folder, "oh")[key]))
    n = max([len(c) for c, _ in close] + [len(oh)])
    cl = np.zeros((n, 1))
    for i, (c, g) in enumerate(close):
        m = pad(c, n).mean(axis=1, keepdims=True)
        if i:  # second snare microphone: turn it if it fights the first one (bottom head moves the other way)
            k = 4410
            a = int(np.argmax(np.abs(cl[:, 0]) > 0.05 * np.abs(cl).max()))
            if float(np.sum(cl[a:a + k, 0] * m[a:a + k, 0])) < 0:
                m = -m
        cl += g * m
    oh = pad(oh, n)
    if oh.shape[1] == 1:
        oh = np.repeat(oh, 2, axis=1)
    loud = np.maximum(np.abs(cl[:, 0]) / (np.abs(cl).max() + 1e-12), np.abs(oh).max(axis=1) / (np.abs(oh).max() + 1e-12))
    onset = int(np.argmax(loud > 0.02))
    start = max(onset - 44, 0)
    if stereo:
        y = oh + cl
    else:
        y = np.stack([cl[:, 0], oh.mean(axis=1)], axis=1)
    return y[start:]


def build_pack(listing, hole, melde=None):
    """(pack [frames, 2] float32, zone table). `listing`: repo paths to choose from; `hole(path)`: the local file of one."""
    pieces, table = [], []
    at = 0
    for (name, folder, mics, group, eq, rate, secs, fade, target, layers, takes, notes) in INST:
        stereo = group in STEREO_GROUPS
        have = sorted(files_of(listing, folder, "oh"))
        for li, (src_layer, vlo, vhi) in enumerate(layers):
            keys = [k for k in have if k[0] == src_layer][:takes]
            if len(keys) != takes:
                raise BauFehler(f"{name} layer {src_layer}: {len(keys)} takes instead of {takes}")
            hits = []
            for key in keys:
                y = take(listing, hole, folder, mics, key, stereo)
                n441 = int((secs + 0.05) * 44100)
                y = pad(y, n441)
                y = resample_poly(y, rate // 100, 441, axis=0)
                y = EQ[eq](y, rate)
                n = int(secs * rate)
                y = pad(y, n).copy()
                nf = int(fade * rate)
                y[n - nf:] *= (0.5 + 0.5 * np.cos(np.linspace(0, math.pi, nf)))[:, None]
                y[-4:] = 0.0
                y[:16] *= np.linspace(0, 1, 16)[:, None]
                hits.append(y)
            # one gain per layer (mean of its takes): takes keep their natural differences, layers only change timbre
            k = int(0.15 * rate)
            if stereo:
                power = np.mean([np.mean(h[:k] ** 2) for h in hits])
            else:
                power = np.mean([np.mean((h[:k, 0] + 0.7 * h[:k, 1]) ** 2) for h in hits])
            gain = 10 ** (target / 20) / math.sqrt(power + 1e-20)
            index = []
            for y in hits:
                data = y * gain
                if name in CEILING:
                    c = 10 ** (CEILING[name] / 20)
                    data = c * np.tanh(data / c)
                # on a 20 bit grid the pack is the same bytes with other numpy and scipy versions (they differ in the last bits of
                # the filters); adding 0.0 turns -0.0 into 0.0
                data = (np.round(data * (1 << 20)) / (1 << 20) + 0.0).astype("<f4")
                pieces.append(data)
                index.append((at, at + len(data)))
                at += len(data)
            table.append({"inst": name, "group": group, "layer": li, "source_layer": src_layer, "vel": [vlo, vhi],
                          "rate": rate, "takes": index, "notes": notes,
                          "peak_db": round(20 * math.log10(max(float(np.abs(pieces[-1 - i]).max()) for i in range(len(hits))) + 1e-12), 1)})
        if melde:
            melde(f"{name:11s} layers {len(layers)} takes {takes} -> {at * 8 / 1e6:6.2f} MB so far")
    return np.concatenate(pieces), table


def take_order(n, seed, length=13):
    """A fixed pseudo-random order of the takes 0..n-1, `length` entries: with three or more takes none twice in a row
    (also across the wrap), with two takes never three in a row. The sampler steps through the zones of a note with one
    counter per node, so with only n entries a four-hit bar would give beat one the same recording in every bar. A prime
    number of entries does not line up with bars."""
    rng = np.random.default_rng(seed)
    run = 1 if n > 2 else 2
    for _ in range(100000):
        seq = [int(i) for i in rng.integers(0, n, length)]
        wrap = seq + seq[:run]
        ok = all(len(set(wrap[i:i + run + 1])) > 1 for i in range(length))
        if ok and len(set(seq)) == n and max(map(seq.count, seq)) - min(map(seq.count, seq)) <= 2:
            return seq
    raise SystemExit(f"no take order for {n} takes")


def zone_table(table, group, seed):
    """Flat zone list of one sampler node. Zones may name the same frames more than once: that is the take order."""
    flat = []
    for li, e in enumerate(e for e in table if e["group"] == group):
        order = take_order(len(e["takes"]), seed + li)
        shift = 12 * math.log2(48000 / e["rate"])  # stored slower than 48 kHz: the root sits that much higher
        for note, semis in e["notes"]:
            root = round(note - semis + shift, 4)
            for i in order:
                a, b = e["takes"][i]
                flat += [a, b, root, note, note, e["vel"][0], e["vel"][1], 1, 0, 0, 0, 0]
    return flat


# ---------------------------------------------------------------- graph
class G:
    def __init__(self):
        self.nodes, self.edges, self.n = [], [], 0

    def node(self, nid, art, **kw):
        """Keyword values that are strings are wires ("node.port"), numbers are fixed values."""
        d = {"id": nid, "art": art}
        for k, v in kw.items():
            if isinstance(v, str) and k != "datei":
                self.edges.append({"von": v if "." in v else v + ".aus", "nach": f"{nid}.{k}"})
            else:
                d[k] = v
        self.nodes.append(d)
        return nid

    def auto(self, art, **kw):
        self.n += 1
        return self.node(f"{art[:3]}{self.n}", art, **kw)

    def mul(self, a, b):
        return self.auto("mul", a=a, b=b)

    def add(self, *args):
        keys = "abcd"
        if len(args) <= 4:
            return self.auto("add", **dict(zip(keys, args)))
        return self.add(self.add(*args[:4]), *args[4:])


KNOBS = ["Kick", "Snare", "Toms", "Hats", "Cymbals", "Tune", "Damp", "Room", "Hall", "Tone", "Crush", "Drive", "Volume",
         "Snare Drag"]
MASTER = 1.06  # fixed gain before drive and volume (default level of the kit; the stacked hit of the probe stays under 0.9)


def build_graph(table):
    g = G()
    g.node("note", "note")
    g.node("one", "konst", wert=1.0)

    def knob(nid, nr, lo, hi, default=0.5, log=0, mid=None):
        kw = dict(nr=nr, min=lo, max=hi, log=log, vorgabe=default)
        if mid is not None:
            kw["mitte"] = mid
        return g.node(nid, "regler", **kw)

    for i, nid in enumerate(("k_kick", "k_snare", "k_toms", "k_hats", "k_cym"), 1):
        knob(nid, i, 0.1, 2.5, log=1, mid=1.0)
    knob("k_tune", 6, -5.0, 5.0)
    knob("k_damp", 7, 60.0, 0.08, default=0.0, log=1)
    knob("k_room", 8, 0.0, 2.0)
    knob("k_hall", 9, 0.0, 0.9, default=0.0)
    knob("k_tone", 10, -12.0, 8.0, mid=0.0)
    knob("k_crush", 11, 0.0, 2.2, default=0.0)
    knob("k_crush_mk", 11, 1.0, 0.78, default=0.0, log=1)  # takes back the level the parallel path adds
    knob("k_drive", 12, 0.0, 1.0, default=0.0)
    knob("k_vol", 13, 0.1, 3.0, log=1, mid=1.0)
    knob("k_drag", 14, 0.0, 25.0, default=0.0)  # ms the snare hand sits behind the beat

    def sampler(nid, group, seed, **kw):
        return g.node(nid, "sampler", datei=PACK, zonen=zone_table(table, group, seed), **kw)

    hz, trig, gate, vel = "note.hz", "note.trig", "note.gate", "note.vel"

    # What kind of note a voice carries. Pad index: up to 41 -> 0, 42..46 -> 1..5, 47/48 -> 6, 49 and higher -> 7.
    g.node("nw", "notenwahl", hz=hz, n1=41, n2=42, n3=43, n4=44, n5=45, n6=46, n7=47, n8=49)

    def per_pad(nid, values):
        return g.node(nid, "wahl", wahl="nw", n=8, blende=0, norm=0, **{f"e{i + 1}": v for i, v in enumerate(values)})

    trig_h = g.mul(trig, per_pad("is_hat", [0, 1, 0, 1, 0, 1, 0, 0]))
    trig_c = g.mul(trig, per_pad("is_cym", [0, 0, 0, 0, 0, 0, 0, 1]))  # crash, ride, bell (and tom 50, which has no cymbal zone)

    # per hit random (each voice its own): pitch, level, brightness
    n_p = g.node("rnd_pitch", "sh", trig=trig)
    n_l = g.node("rnd_level", "sh", trig=trig)
    n_f = g.node("rnd_tone", "sh", trig=trig)

    # drums: tuned pitch, but the sample is chosen by the played note (raw hz on the trigger sample)
    tuned = g.node("tuned", "transponiere", hz=hz, st="k_tune", cent=g.mul(n_p, 7.0))
    hz_d = g.add(tuned, g.mul(g.add(hz, g.mul(tuned, -1.0)), trig))
    for nid, group, seed in (("kick", "kick", 11), ("snare", "snare", 23), ("tom", "tom", 37)):
        sampler(nid, group, seed, hz=hz_d, trig=trig, gate=gate, vel=vel)

    # velocity to level (latched per hit, 1 ms ramp), per hit level, damping
    vg = g.mul(vel, g.add(g.mul(vel, 0.75), 0.25))
    vg_d = g.node("vg_drum", "sh", x=vg, trig=trig, glatt=1.0)
    g.node("env", "adsr", gate="one", trig=trig, a=0.0005, d=1.0, s=0, r=0.05)
    g.edges.append({"von": "k_damp.aus", "nach": "env.d"})
    amp = g.mul(g.mul(vg_d, g.add(g.mul(n_l, 0.045), 1.0)), "env")

    late = {s: g.node(f"drag_{s}", "leitung", x=f"snare.{s}", zeit="k_drag", max=40.0) for s in "lr"}
    close = g.add(g.mul("kick.l", "k_kick"), g.mul(late["l"], "k_snare"))
    over = g.add(g.mul("kick.r", "k_kick"), g.mul(late["r"], "k_snare"))
    mid = g.add(close, g.mul(over, "k_room"))
    tom = g.mul(g.add("tom.l", g.mul("tom.r", "k_room")), "k_toms")

    # tom positions (drummer's view): high toms left, floor toms right. Pads: 41, 43, 45, 47+48, 50
    pans = [0.45, None, 0.32, None, 0.12, None, -0.2, -0.42]
    for side, fn in (("pan_l", math.cos), ("pan_r", math.sin)):
        per_pad(side, [1 if p is None else round(math.sqrt(2) * fn((p + 1) * math.pi / 4), 4) for p in pans])

    # soft hits on kick and snare are a little darker inside a layer too, and no two hits have exactly the same top end
    cut = g.mul(g.add(g.mul(g.mul(vel, vel), 15500.0), 2500.0), g.add(g.mul(n_f, 0.12), 1.0))
    f = g.node("vf", "svf", x=mid, cutoff=cut, reso=0, pole=2)
    drum = {side: g.mul(g.add(f + ".tp", g.mul(tom, pan)), amp) for side, pan in (("l", "pan_l"), ("r", "pan_r"))}

    # cymbals: two banks per voice take turns, so a crash or ride keeps ringing under the next hit
    g.nodes.append({"id": "tg_old", "art": "leitung", "zeit": 1.0, "max": 10.0})
    inv_old = g.add(g.mul("tg_old", -1.0), 1.0)
    g.node("tg", "sh", x=inv_old, trig=trig_c)
    g.edges.append({"von": "tg.aus", "nach": "tg_old.x"})
    trig_a = g.mul(trig_c, "tg")
    trig_b = g.mul(trig_c, g.add(g.mul("tg", -1.0), 1.0))
    # each bank holds the pitch of its own hit: a ringing cymbal keeps it when the voice moves on to another drum
    hz_c = g.mul(hz, g.add(g.mul(n_p, 0.004), 1.0))  # about +-7 cents per hit
    sampler("cym_a", "cym", 41, hz=g.node("hz_a", "sh", x=hz_c, trig=trig_a), trig=trig_a, gate=gate, vel=vel)
    sampler("cym_b", "cym", 53, hz=g.node("hz_b", "sh", x=hz_c, trig=trig_b), trig=trig_b, gate=gate, vel=vel)
    vg_a = g.node("vg_a", "sh", x=vg, trig=trig_a, glatt=1.0)
    vg_b = g.node("vg_b", "sh", x=vg, trig=trig_b, glatt=1.0)
    lvl_c = g.mul(g.add(g.mul(n_l, 0.05), 1.0), "k_cym")
    cym = {s: g.mul(g.add(g.mul(f"cym_a.{s}", vg_a), g.mul(f"cym_b.{s}", vg_b)), lvl_c) for s in "lr"}

    # hats: every hat note is handed to voice 0 (a sum over all voices), so one hat pass runs at a time:
    # a closed or pedal hit cuts the open hat
    ht = g.node("hat_trig", "eq", x=trig_h) + ".l"
    h_hz = g.node("hat_hzsum", "eq", x=g.mul(hz, trig_h)) + ".l"
    h_vel = g.node("hat_velsum", "eq", x=g.mul(vel, trig_h)) + ".l"
    h_hz_var = g.node("hat_rnd_pitch", "sh", trig=ht)
    hz_hold = g.node("hat_hz", "sh", x=h_hz, trig=ht)
    vel_hold = g.node("hat_vel", "sh", x=h_vel, trig=ht)
    hn_l = g.node("hat_rnd_level", "sh", trig=ht)
    sampler("hat", "hat", 67, hz=g.mul(hz_hold, g.add(g.mul(h_hz_var, 0.003), 1.0)), trig=ht, gate=ht, vel=vel_hold)
    hvg = g.node("vg_hat", "sh", x=g.mul(vel_hold, g.add(g.mul(vel_hold, 0.75), 0.25)), trig=ht, glatt=1.0)
    hamp = g.mul(g.mul(hvg, g.add(g.mul(hn_l, 0.06), 1.0)), "k_hats")
    hat = {s: g.mul(f"hat.{s}", hamp) for s in "lr"}

    # master: tone, parallel crush, drive, room, volume
    g.node("bus", "eq", l=g.add(drum["l"], cym["l"], hat["l"]), r=g.add(drum["r"], cym["r"], hat["r"]),
           t1=3, f1=4200, g1="k_tone", q1=0.707, t2=5, f2=28, q2=0.707)
    pre = {s: g.mul(f"bus.{s}", MASTER) for s in "lr"}
    g.node("crush", "komp", l=pre["l"], r=pre["r"], schwelle=-30, ratio=8, knie=6, attack=3, release=110, makeup=0)
    g.node("hall", "hall", l=pre["l"], r=pre["r"], mix=1.0, decay=0.9, groesse=28.0, pre=6.0)
    out = {}
    # drive: three-band compression with saturation behind a level match (0 passes the signal unchanged)
    g.node("drive", "dichte", l=g.mul(g.add(pre["l"], g.mul("crush.l", "k_crush")), "k_crush_mk"),
           r=g.mul(g.add(pre["r"], g.mul("crush.r", "k_crush")), "k_crush_mk"), menge="k_drive")
    for s in "lr":
        out[s] = g.mul(g.add(f"drive.{s}", g.mul(f"hall.{s}", "k_hall")), "k_vol")
    g.node("aus", "ausgang", l=out["l"], r=out["r"])

    return {"format": "baukasten/2", "name": NAME, "stimmen": STIMMEN,
            "regler_namen": {str(i): n for i, n in enumerate(KNOBS, 1)}, "knoten": g.nodes, "kanten": g.edges}


# ---------------------------------------------------------------- panel
# knob number -> (format, unit) as the page shows it
SHOWN = {1: ("percent", None), 2: ("percent", None), 3: ("percent", None), 4: ("percent", None), 5: ("percent", None), 6: ("raw", "st"),
         7: ("raw", "s"), 8: ("percent", None), 9: ("percent", None), 10: ("raw", "dB"), 11: ("percent", None), 12: ("percent", None),
         13: ("percent", None), 14: ("raw", "ms")}


def panel(graph):
    start = {}
    for n in graph["knoten"]:
        if n["art"] == "regler":
            start.setdefault(n["nr"], n.get("vorgabe", 0.5))

    def ctl(nr):
        fmt, unit = SHOWN[nr]
        c = {"id": f"c{nr}", "type": "knob", "label": KNOBS[nr - 1], "bind": {"param": f"k{nr}"}, "format": fmt, "default": start[nr]}
        if unit:
            c["unit"] = unit
        return c

    text = lambda tid, t, span: {"id": tid, "type": "label", "span": span, "text": t}
    sec = lambda sid, head, nrs, *extra, cols=4: {"id": sid, "title": head, "cols": cols, "page": "main", "controls": [ctl(i) for i in nrs] + list(extra)}
    return {"format": "cypherdj-panel/2", "geraet": {"art": "bk", "graph": NAME}, "title": TITEL, "akzent": "rot",
            "pages": [{"id": "main", "title": TITEL, "all": True}],
            "layout": {"rows": [["mix", "kit"], ["room", "output"]]},
            "sections": [
                sec("mix", "LEVELS", [1, 2, 3, 4, 5], text("t_mix", "Kick 36, side stick 37, snare 38, rimshot 40, toms 41 to 50, hats 42, 44, 46, cymbals 49, 51, 53, 57.", 3)),
                sec("kit", "DRUMS", [6, 7, 14], text("t_kit", "Snare Drag sets the snare hand behind the beat.", 1)),
                sec("room", "ROOM", [8, 9, 10]),
                sec("output", "BUS", [11, 12, 13]),
            ]}


# ---------------------------------------------------------------- build and install
def werkzeug_staende():
    return {"numpy": np.__version__, "scipy": scipy.__version__, "soundfile": sf.__version__}


def pack_bytes(pack):
    return np.ascontiguousarray(pack, dtype="<f4").tobytes()


def sorge_fuer_packs(aus, quellen=None, nur=None, melde=None, nach_pack=None):
    """Makes sure the pack listed in packs.json exists in `aus` with the recorded sha256: builds it from the recordings (local copy
    `quellen` or CYPHERDJ_DRUMS, else downloaded), verifies source and result and installs atomically.
    Returns {name: 'neu' | 'behalten'}; raises BauFehler (nothing is installed). `nach_pack(name)` is called right after the install."""
    melde = melde or (lambda text: None)
    if nur and NAME not in nur:
        return {}
    quellen = quellen or os.environ.get("CYPHERDJ_DRUMS") or None
    manifest = lade_manifest()
    soll = manifest.get(NAME) or {}
    if not soll.get("sha256") or not soll.get("sources"):
        raise BauFehler(f"packs.json has no hashes for {NAME}; run build_drums_loft.py --manifest to write them")
    os.makedirs(aus, exist_ok=True)
    ziel = os.path.join(aus, PACK)
    if os.path.isfile(ziel) and sha256_datei(ziel) == soll["sha256"]:
        return {NAME: "behalten"}
    quell_sha = {q["path"]: q["sha256"] for q in soll["sources"]}
    melde(f"building {NAME} ({len(quell_sha)} source files)")
    pack, _ = build_pack(list(quell_sha), lambda p: hole_datei(p, quell_sha[p], quellen))
    daten = pack_bytes(pack)
    ist = hashlib.sha256(daten).hexdigest()
    if ist != soll["sha256"]:
        raise BauFehler(f'{NAME}: built pack has sha256 {ist}, packs.json expects {soll["sha256"]}. Not installed. '
                        f"The result depends on the numeric libraries (here {werkzeug_staende()}; recorded: "
                        f'{manifest.get("_werkzeuge", "not recorded")})')
    tmp = f"{ziel}.part-{os.getpid()}"
    try:
        with open(tmp, "wb") as f:
            f.write(daten)
        os.replace(tmp, ziel)
    finally:
        _weg(tmp)
    if nach_pack:
        nach_pack(NAME)
    return {NAME: "neu"}


def schreibe_manifest(a):
    quellen = a.quellen or os.environ.get("CYPHERDJ_DRUMS") or None
    if not quellen:
        raise BauFehler("--manifest needs a local copy of the source repository (--quellen DIR or CYPHERDJ_DRUMS)")
    listing = [p.relative_to(quellen).as_posix() for p in sorted(pathlib.Path(quellen, "Samples").rglob("*.flac"))]
    gesehen = {}

    def hole(pfad):
        voll = hole_datei(pfad, None, quellen)
        gesehen[pfad] = sha256_datei(voll)
        return voll

    pack, table = build_pack(listing, hole, melde=print)
    daten = pack_bytes(pack)
    os.makedirs(a.aus, exist_ok=True)
    os.makedirs(ORDNER, exist_ok=True)
    with open(os.path.join(a.aus, PACK), "wb") as f:
        f.write(daten)
    g = build_graph(table)
    zeile = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(HIER, "demos", NAME + ".json"), "w") as f:
        f.write('{\n"format":"baukasten/2","name":"%s","stimmen":%d,\n"regler_namen":%s,\n' % (NAME, STIMMEN, zeile(g["regler_namen"])))
        f.write('"knoten":[\n' + ",\n".join(zeile(x) for x in g["knoten"]) + "\n],\n")
        f.write('"kanten":[\n' + ",\n".join(zeile(x) for x in g["kanten"]) + "\n]\n}\n")
    with open(os.path.join(HIER, "paneele", NAME + ".json"), "w") as f:
        f.write(json.dumps(panel(g), indent=1, ensure_ascii=False) + "\n")
    zonen = sum(len(n.get("zonen", [])) // 12 for n in g["knoten"])
    manifest = {NAME: {"frames": int(len(pack)), "bytes": len(daten), "zones": zonen, "sha256": hashlib.sha256(daten).hexdigest(),
                       "sources": [{"path": p, "sha256": gesehen[p]} for p in sorted(gesehen)]},
                "_werkzeuge": werkzeug_staende()}
    with open(PACKS_JSON, "w") as f:
        json.dump(manifest, f, indent=1)
        f.write("\n")
    with open(os.path.join(ORDNER, "SOURCES.md"), "w") as f:
        f.write("# Sources of the drum sample pack\n\n"
                "The pack is cut from Big Rusty Drums by Karoryfer Samples, https://github.com/sfzinstruments/karoryfer.big-rusty-drums "
                f"(commit {STAND}), CC0 1.0 Universal (public domain dedication). The data built from it are CC0 as well.\n"
                "Mixed from close and overhead microphones, equalised, resampled, faded and levelled by `build_drums_loft.py`; raw stereo "
                "float32 frames. The pack is not stored in the repository: `djk-starter` builds it on the user's machine (download of the "
                "source hits, sha256 of every source and of the pack in `packs.json`).\n\n"
                "| Part | Folder under Samples/ | Microphones | Velocity layers | Takes per layer |\n|---|---|---|---|---|\n")
        for (name, folder, mics, *_, layers, takes, _notes) in INST:
            f.write(f"| {name} | `{folder}` | {', '.join(list(mics) + ['oh'])} | {len(layers)} | {takes} |\n")
    print(f"pack {len(daten) / 1e6:.2f} MB, {len(pack) / 48000:.1f} s of 48k frames, {len(g['knoten'])} nodes, {zonen} zones, "
          f"{len(gesehen)} source files")


def main():
    ap = argparse.ArgumentParser(description="Build the recorded drum kit drums-loft from CC0 recordings.")
    ap.add_argument("--quellen", default=None, help="local copy of the source repository (default: $CYPHERDJ_DRUMS, else download the needed files)")
    ap.add_argument("--aus", default=ORDNER, help="target folder of the pack (default: drums-loft/ next to this script, not versioned)")
    ap.add_argument("--manifest", action="store_true",
                    help="maintainer mode: rebuild and rewrite drums-loft/packs.json, SOURCES.md, demos/ and paneele/ (no verification)")
    a = ap.parse_args()
    try:
        if a.manifest:
            schreibe_manifest(a)
        else:
            for name, was in sorge_fuer_packs(a.aus, a.quellen, melde=lambda t: print(t, file=sys.stderr, flush=True)).items():
                print(f'{"built" if was == "neu" else "kept"} {name}')
        return 0
    except BauFehler as e:
        print(f"bau_drums_loft: {e}", file=sys.stderr)
        return 4 if e.offline else 1


if __name__ == "__main__":
    sys.exit(main())
