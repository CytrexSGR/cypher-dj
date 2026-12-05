#!/usr/bin/env python3
"""Build the five acoustic key instruments of the factory set from the Versilian Community Sample Library (Versilian Studios) (VCSL, CC0).

No audio data lives in the repository. This script fetches the few source notes it needs, resamples them to 48 kHz, trims and
fades them and writes
  * <aus>/<name>.f32     one sample pack per instrument (raw 48 kHz stereo float32, the kit format of the kern)
and, in maintainer mode (--manifest) only,
  * vcsl/SOURCES.md      the VCSL file behind every zone
  * vcsl/packs.json      per pack: frames, zones, sha256 of the built file, and every source file (VCSL repo path + sha256)
  * demos/<name>.json    the sampler graph (zone table, release envelope, tone knob)

Usage: build_vcsl_samples.py [--vcsl DIR] [--aus DIR] [--nur NAME] [--manifest]

Where the source notes come from (first hit wins):
  1. --vcsl DIR or the environment variable CYPHERDJ_VCSL: a local VCSL folder (a clone or an unpacked copy);
  2. a download of just the needed files from https://raw.githubusercontent.com/sgossner/VCSL/<VCSL_STAND>/<path> (about 310 MB
     in total) into the cache ~/.cache/cypherdj/vcsl/ (XDG_CACHE_HOME is honoured). The VCSL commit is pinned (VCSL_STAND), so upstream changes never alter a build; CYPHERDJ_VCSL_REF names another branch or commit.
Every source file is checked against the sha256 in vcsl/packs.json, every built pack too; a mismatch is an error and nothing is
installed. A pack that already exists at the target with the right sha256 is left alone (idempotent). Offline without a local
copy the script says so and exits 4; everything else of the starter still works, only the acoustic keys are missing.

The data are small on purpose: velocity-mid notes every 3 to 4 semitones, two velocity layers where the source has them
(grand piano, vibraphone), hard splits, one layer elsewhere, no round robin. The sampler
reads packs as stereo frames only, so a mono source would cost the same; the stereo of the source is kept.
VCSL: https://github.com/sgossner/VCSL (CC0 1.0).
"""
import argparse
import hashlib
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import numpy as np
import scipy
import soundfile as sf
from scipy.signal import resample_poly

HIER = os.path.dirname(os.path.abspath(__file__))
PACKS_JSON = os.path.join(HIER, 'vcsl', 'packs.json')
VCSL_STAND = 'c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e'  # the VCSL commit packs.json was built from
VCSL_URL = 'https://raw.githubusercontent.com/sgossner/VCSL/{ref}/{pfad}'
SR = 48000
NOTE = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}

# Fixed output trim (`pl`, `pr`) per pack, from `lautheit_tabelle --trim` (loudness rule, docs/presets/LAUTHEIT.md): the reference phrase
# lands on the target, lowered where the chord bound of -3 dBFS needs it (reason `akkord`); shortfalls are listed in lautheit.json.
PEGEL = {
    'vcsl-grand-piano': 0.46821,  # the one-layer value: the velocity curve is 1.0 at 127, so the chord bound (-3.0 dBFS at 127) holds as before; velocity 100 sits about 1 dB below the old pack
    'vcsl-upright-piano': 0.4130,
    'vcsl-harpsichord': 0.34332,  # 0.7 (the bright attack peaked at 0.996 on the example probe) times the tool's 0.49046
    'vcsl-pipe-organ': 0.24702,
    'vcsl-vibraphone': 0.34338,  # the one-layer value: the velocity curve is 1.0 at 127, so the chord bound (-3.0 dBFS at 127) holds as before
}

# name -> description of the instrument. `pattern` is the VCSL repo path of one note (one velocity layer / one register),
# `notes` the note names (as in the VCSL file names) to use, `laenge` the kept length in seconds, `fade` the fade-out in seconds,
# `schleife` (seconds from, seconds to) a sustain loop, or None.
INSTRUMENTE = {
    'vcsl-grand-piano': {
        'pattern': 'Chordophones/Zithers/Grand Piano, Steinway B/Sus/JHPiano_Sus_Close_{n}_{v}_rr1.wav',
        'lagen': ['vl2', 'vl4'],
        'notes': ['C2', 'E2', 'G#2', 'C3', 'E3', 'G#3', 'C4', 'E4', 'G#4', 'C5', 'E5', 'G#5', 'C6'],
        'oktave': 0, 'laenge': 1.7, 'fade': 0.5, 'schleife': None, 'release': (0.05, 2.0, 0.35),
        'regler': {1: 'Release', 2: 'Tone'},
        'quelle': 'VCSL Chordophones/Zithers/Grand Piano, Steinway B/Sus, close microphone, velocity layers 2 and 4, round robin 1'},
    'vcsl-upright-piano': {
        'pattern': 'Chordophones/Zithers/Upright Piano, Knight/Sustains/Player_vl1_rr1_{n}.wav',
        'notes': ['A1', 'C#2', 'F2', 'A2', 'C#3', 'F3', 'A3', 'C#4', 'F4', 'A4', 'C#5', 'F5', 'A5'],
        'oktave': 12, 'laenge': 1.7, 'fade': 0.5, 'schleife': None, 'release': (0.05, 2.0, 0.3),
        'regler': {1: 'Release', 2: 'Tone'},
        'quelle': 'VCSL Chordophones/Zithers/Upright Piano, Knight/Sustains, player microphones, velocity layer 1, round robin 1'},
    'vcsl-harpsichord': {
        'pattern': 'Chordophones/Zithers/Harpsichord, English/Sustains/Normal/ZuckermannKitHarpsi_Normal_Sus_{n}_rr1.wav',
        'notes': ['C2', 'E2', 'G#2', 'C3', 'E3', 'G#3', 'C4', 'E4', 'G#4', 'C5'],
        'oktave': 12, 'laenge': 1.0, 'fade': 0.25, 'schleife': None, 'release': (0.02, 1.0, 0.15),
        'regler': {1: 'Release', 2: 'Tone'},
        'quelle': 'VCSL Chordophones/Zithers/Harpsichord, English/Sustains/Normal, round robin 1'},
    'vcsl-pipe-organ': {
        'pattern': "Aerophones/Edge-blown Aerophones/Renaissance Organ/8'/RenOrgan_8foot_Room_{n}_rr1.wav",
        'notes': ['C1', 'E1', 'G#1', 'C2', 'E2', 'G#2', 'C3', 'E3', 'G#3', 'C4', 'E4', 'G#4', 'C5', 'E5'],
        'oktave': 12, 'laenge': 1.2, 'fade': 0.1, 'schleife': (0.4, 0.95), 'release': (0.04, 2.0, 0.2),
        'regler': {1: 'Release', 2: 'Tone'},
        'quelle': "VCSL Aerophones/Edge-blown Aerophones/Renaissance Organ/8', room microphone (single 8-foot flue rank), looped sustain"},
    'vcsl-vibraphone': {
        'pattern': 'Idiophones/Struck Idiophones/Vibraphone/Soft Mallets/Vibes_soft_{n}_{v}_rr1_Main.wav',
        'lagen': ['v1', 'v2'],
        # Two notes have no v1 round robin 1 in VCSL, only round robin 2.
        'ersatz': {'v1 C3': 'Idiophones/Struck Idiophones/Vibraphone/Soft Mallets/Vibes_soft_C3_v1_rr2_Main.wav',
                   'v1 E3': 'Idiophones/Struck Idiophones/Vibraphone/Soft Mallets/Vibes_soft_E3_v1_rr2_Main.wav'},
        'notes': ['F2', 'A2', 'C3', 'E3', 'G3', 'B3', 'D4', 'F4', 'A4', 'C5', 'E5'],
        'oktave': 12, 'laenge': 1.6, 'fade': 0.5, 'schleife': None, 'release': (0.05, 2.0, 0.4),
        'regler': {1: 'Release', 2: 'Tone'},
        'quelle': 'VCSL Idiophones/Struck Idiophones/Vibraphone/Soft Mallets, velocity layers 1 and 2 (round robin 1, two notes round robin 2), main microphone'},
}


class BauFehler(Exception):
    """A pack could not be built. `offline` is True when the cause is a missing network and no local VCSL copy."""

    def __init__(self, text, offline=False):
        super().__init__(text)
        self.offline = offline


def sha256_datei(pfad):
    h = hashlib.sha256()
    with open(pfad, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def cache_ordner():
    basis = os.environ.get('XDG_CACHE_HOME') or os.path.join(os.path.expanduser('~'), '.cache')
    return os.path.join(basis, 'cypherdj', 'vcsl')


def lade_manifest(pfad=PACKS_JSON):
    with open(pfad, encoding='utf-8') as f:
        return json.load(f)


def quell_pfad(d, n, v=None):
    """VCSL repo path of note `n` of instrument `d`. `v` is the layer token of a layered entry (default: the loudest); an `ersatz`
    entry '<token> <note>' replaces the path of that file."""
    if d.get('lagen'):
        v = v or d['lagen'][-1]
        if f'{v} {n}' in d.get('ersatz', {}):
            return d['ersatz'][f'{v} {n}']
    return d['pattern'].format(n=n, v=v)


def quell_pfade(d):
    """All source paths of instrument `d` in pack order: layer-major (soft first), notes in order."""
    if d.get('lagen'):
        return [quell_pfad(d, n, v) for v in d['lagen'] for n in d['notes']]
    return [quell_pfad(d, n) for n in d['notes']]


def hole_datei(pfad, erwartet, lokal=None, ref=None):
    """Local file of the VCSL repo path `pfad`: from the local copy `lokal`, else from the cache, else downloaded into the cache.
    `erwartet` is the sha256 of the source (None while the manifest is being written); a mismatch raises BauFehler."""
    if lokal:
        voll = os.path.join(lokal, pfad)
        if not os.path.isfile(voll):
            raise BauFehler(f'missing in the local VCSL copy {lokal}: {pfad}')
        if erwartet and sha256_datei(voll) != erwartet:
            raise BauFehler(f'sha256 of the local VCSL file differs from packs.json (a different VCSL version?): {pfad}')
        return voll
    voll = os.path.join(cache_ordner(), *pfad.split('/'))
    if os.path.isfile(voll) and (erwartet is None or sha256_datei(voll) == erwartet):
        return voll
    url = VCSL_URL.format(ref=ref or os.environ.get('CYPHERDJ_VCSL_REF') or VCSL_STAND, pfad=urllib.parse.quote(pfad, safe='/'))
    os.makedirs(os.path.dirname(voll), exist_ok=True)
    tmp = f'{voll}.part-{os.getpid()}'
    try:
        _herunterladen(url, tmp)
        if erwartet and sha256_datei(tmp) != erwartet:
            raise BauFehler(f'sha256 of the downloaded file differs from packs.json (VCSL changed upstream?): {pfad}')
        os.replace(tmp, voll)
    finally:
        _weg(tmp)
    return voll


def _herunterladen(url, ziel):
    """GET `url` into `ziel`: 30 s timeout per read, one retry. Network trouble raises BauFehler(offline=True)."""
    letzter = None
    for versuch in range(2):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'cypherdj-vcsl-build'})
            with urllib.request.urlopen(req, timeout=30) as r, open(ziel, 'wb') as f:
                for block in iter(lambda: r.read(1 << 20), b''):
                    f.write(block)
            return
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):   # retrying does not help
                raise BauFehler(f'download failed (HTTP {e.code}): {url}')
            letzter = BauFehler(f'download failed (HTTP {e.code}): {url}')
        except (urllib.error.URLError, OSError, TimeoutError) as e:
            letzter = BauFehler('cannot reach raw.githubusercontent.com (offline?). Give a local VCSL copy with --vcsl DIR or '
                                f'CYPHERDJ_VCSL, or run again when online: {getattr(e, "reason", e)}', offline=True)
        if versuch == 0:
            time.sleep(2)
    raise letzter


def _weg(pfad):
    try:
        os.unlink(pfad)
    except FileNotFoundError:
        pass


def nominal(n):
    m = re.fullmatch(r'([A-G])(#?)(-?\d)', n)
    return 12 * (int(m.group(3)) + 1) + NOTE[m.group(1)] + (1 if m.group(2) else 0)


def spektrum(x, n=1 << 18):
    w = np.hanning(len(x))
    s = np.abs(np.fft.rfft(x * w, n))
    return s, SR / n


def f0_nach_name(x, m_erwartet):
    """Measured fundamental near the expected note (name plus the octave shift of the instrument: VCSL names the octave
    differently per set, the shift was found by listening to the spectrum once). Fine tuning from the partials 1..4."""
    mono = x.mean(axis=1)
    on = int(np.argmax(np.abs(mono) > 0.02 * np.abs(mono).max()))
    seg = mono[on + int(0.12 * SR): on + int(0.12 * SR) + (1 << 16)]
    s, df = spektrum(seg)
    f = 440.0 * 2 ** ((m_erwartet - 69) / 12)
    ests = []
    for k in range(1, 5):
        if f * k * 1.03 > SR / 2 - 100:
            break
        lo, hi = int(f * k * 0.97 / df), int(f * k * 1.03 / df) + 1
        i = lo + int(np.argmax(s[lo:hi]))
        a, b, c = np.log(s[i - 1] + 1e-12), np.log(s[i] + 1e-12), np.log(s[i + 1] + 1e-12)
        d = 0.5 * (a - c) / (a - 2 * b + c) if (a - 2 * b + c) != 0 else 0.0
        ests.append((i + d) * df / k)
    f_mess = float(np.median(ests))
    cent = 1200 * math.log2(f_mess / f)
    if abs(cent) > 45:
        print(f'  warning: measured {cent:+.0f} ct from expected, using the expected note', file=sys.stderr)
        return float(m_erwartet), f, 0
    return 69 + 12 * math.log2(f_mess / 440.0), f_mess, 0


def lade(pfad):
    x, sr = sf.read(pfad, dtype='float64', always_2d=True)
    if x.shape[1] == 1:
        x = np.repeat(x, 2, axis=1)
    x = x[:, :2]
    if sr != SR:
        g = math.gcd(sr, SR)
        x = resample_poly(x, SR // g, sr // g, axis=0)
    return x


def _zone_ausschnitt(x, d, name, n):
    """One note cut at its onset, with the fade-out and the 2 ms fade-in (the peak is not normalised here)."""
    mono = x.mean(axis=1)
    on = int(np.argmax(np.abs(mono) > 0.01 * np.abs(mono).max()))
    a0 = max(0, on - int(0.004 * SR))
    n_fr = int(d['laenge'] * SR)
    seg = x[a0:a0 + n_fr].copy()
    if seg.shape[0] < n_fr:
        raise BauFehler(f'{name} {n}: source shorter than {d["laenge"]} s')
    nf = int(d['fade'] * SR)
    seg[-nf:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, nf)))[:, None]
    seg[:int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))[:, None]
    return seg


def _grenzen(roots):
    """Key ranges: the border lies half way between two roots. Returns [(lo, hi)] per note."""
    out = []
    for i in range(len(roots)):
        lo = 0 if i == 0 else out[i - 1][1] + 1
        hi = 127 if i == len(roots) - 1 else int(math.floor((roots[i] + roots[i + 1]) / 2))
        out.append((lo, hi))
    return out


def baue_lagen(name, d, hole):
    """Layered pack: one root and one key range per note shared by all layers, one factor per note (0.5 over the peak of the
    loudest layer) applied to every layer so the recorded level relation stays. Layer-major order, soft layer first."""
    if d['schleife']:
        raise BauFehler(f'{name}: a layered entry cannot have a sustain loop')
    lagen = d['lagen']
    n_lagen = len(lagen)
    segs = {}      # (layer index, note index) -> segment
    dateien = {}
    roots, faktoren = [], []
    for j, n in enumerate(d['notes']):
        oben = len(lagen) - 1
        pfad = hole(quell_pfad(d, n, lagen[oben]))
        x = lade(pfad)
        wurzel, _, _ = f0_nach_name(x, nominal(n) + d['oktave'])
        roots.append(wurzel)
        dateien[(oben, j)] = pfad
        segs[(oben, j)] = _zone_ausschnitt(x, d, name, n)
        faktor = 0.5 / np.abs(segs[(oben, j)]).max()
        faktoren.append(faktor)
        for i in range(oben):
            dateien[(i, j)] = hole(quell_pfad(d, n, lagen[i]))
            segs[(i, j)] = _zone_ausschnitt(lade(dateien[(i, j)]), d, name, n)
    grenzen = _grenzen(roots)
    daten, zonen, quellen = [], [], []
    pos, n_fr = 0, int(d['laenge'] * SR)
    for i, v in enumerate(lagen):
        vlo, vhi = 1 + i * 127 // n_lagen, (i + 1) * 127 // n_lagen
        for j, n in enumerate(d['notes']):
            seg = segs[(i, j)] * faktoren[j]
            if np.abs(seg).max() > 1.0:
                raise BauFehler(f'{name} {n} {v}: the layer would exceed full scale after the per-note level factor '
                                f'(peak {np.abs(seg).max():.3f}); the layers are not ordered soft to loud')
            zonen.append([pos, pos + n_fr, round(roots[j], 3), grenzen[j][0], grenzen[j][1], vlo, vhi, 1.0, 0.0, 0, 0, 0])
            daten.append(seg.astype('<f4'))
            quellen.append((f'{n} {v}', os.path.basename(dateien[(i, j)]), round(roots[j], 2), d['oktave']))
            pos += n_fr
    return np.concatenate(daten).reshape(-1), zonen, quellen


def baue(name, d, hole):
    """Builds one pack. `hole(repo_path)` returns the local file of a VCSL source note."""
    if d.get('lagen'):
        return baue_lagen(name, d, hole)
    daten, zonen, quellen = [], [], []
    pos = 0
    roots = []
    for n in d['notes']:
        pfad = hole(quell_pfad(d, n))
        x = lade(pfad)
        m_name = nominal(n)
        versatz = d['oktave']
        wurzel, f0, _ = f0_nach_name(x, m_name + versatz)
        mono = x.mean(axis=1)
        on = int(np.argmax(np.abs(mono) > 0.01 * np.abs(mono).max()))
        a0 = max(0, on - int(0.004 * SR))
        n_fr = int(d['laenge'] * SR)
        seg = x[a0:a0 + n_fr].copy()
        if seg.shape[0] < n_fr:
            raise BauFehler(f'{name} {n}: source shorter than {d["laenge"]} s')
        nf = int(d['fade'] * SR)
        seg[-nf:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, nf)))[:, None]
        seg[:int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))[:, None]
        spitze = np.abs(seg).max()
        seg *= 0.5 / spitze          # every zone peaks at -6 dBFS so the zones are about equally loud
        la = lb = 0
        if d['schleife']:
            per = SR / f0
            la = pos + int(round(d['schleife'][0] * SR))
            lb = la + int(round(round((d['schleife'][1] - d['schleife'][0]) * SR / per) * per))
            lb = min(lb, pos + n_fr - nf)
        zonen.append([pos, pos + n_fr, round(wurzel, 3), 0, 0, 1, 127, 1.0, 0.0, la, lb, 0])
        roots.append(wurzel)
        daten.append(seg.astype('<f4'))
        quellen.append((n, os.path.basename(pfad), round(wurzel, 2), versatz))
        pos += n_fr
    # key ranges: the border lies half way between two roots
    for i, z in enumerate(zonen):
        z[3] = 0 if i == 0 else zonen[i - 1][4] + 1
        z[4] = 127 if i == len(zonen) - 1 else int(math.floor((roots[i] + roots[i + 1]) / 2))
    pack = np.concatenate(daten).reshape(-1)
    return pack, zonen, quellen


def graph(name, d, zonen):
    schichten = bool(d.get('lagen'))
    flach = [float(v) if not float(v).is_integer() else int(v) for z in zonen for v in z]
    return {
        'format': 'baukasten/2', 'name': name, 'stimmen': 8,
        'regler_namen': {str(k): v for k, v in d['regler'].items()},
        'knoten': [
            {'id': 'note', 'art': 'note'},
            {'id': 'k_release', 'art': 'regler', 'nr': 1, 'min': 0.08, 'max': 2.5, 'log': 1, 'mitte': d['release'][2], 'vorgabe': 0.5},
            {'id': 'k_tone', 'art': 'regler', 'nr': 2, 'min': 1500, 'max': 18000, 'log': 1, 'vorgabe': 1.0},
            {'id': 'smp', 'art': 'sampler', 'datei': name + '.f32', 'zonen': flach, 'loop_blende': 20},
            {'id': 'env', 'art': 'adsr', 'a': 0.001, 'd': 0, 's': 1, 'r': 0.3},
            {'id': 'vl', 'art': 'mul'}, {'id': 'vr', 'art': 'mul'},
            *([{'id': 'vm1', 'art': 'add', 'b': -1}, {'id': 'vm2', 'art': 'mul', 'b': 0.5},
               {'id': 'vkurve', 'art': 'add', 'b': 1}, {'id': 'vg', 'art': 'mul'}] if schichten else []),
            {'id': 'fl', 'art': 'svf', 'pole': 2, 'reso': 0}, {'id': 'fr', 'art': 'svf', 'pole': 2, 'reso': 0},
            {'id': 'pl', 'art': 'mul', 'b': PEGEL.get(name, 1.0)}, {'id': 'pr', 'art': 'mul', 'b': PEGEL.get(name, 1.0)},
            {'id': 'aus', 'art': 'ausgang'},
        ],
        'kanten': [
            {'von': 'note.hz', 'nach': 'smp.hz'}, {'von': 'note.trig', 'nach': 'smp.trig'}, {'von': 'note.gate', 'nach': 'smp.gate'},
            {'von': 'note.vel', 'nach': 'smp.vel'},
            {'von': 'note.gate', 'nach': 'env.gate'}, {'von': 'note.trig', 'nach': 'env.trig'}, {'von': 'k_release.aus', 'nach': 'env.r'},
            {'von': 'smp.l', 'nach': 'vl.a'}, {'von': 'smp.r', 'nach': 'vr.a'},
            *([{'von': 'note.vel', 'nach': 'vm1.a'}, {'von': 'vm1.aus', 'nach': 'vm2.a'}, {'von': 'vm2.aus', 'nach': 'vkurve.a'},
               {'von': 'env.aus', 'nach': 'vg.a'}, {'von': 'vkurve.aus', 'nach': 'vg.b'},
               {'von': 'vg.aus', 'nach': 'vl.b'}, {'von': 'vg.aus', 'nach': 'vr.b'}] if schichten else
              [{'von': 'env.aus', 'nach': 'vl.b'}, {'von': 'env.aus', 'nach': 'vr.b'}]),
            {'von': 'vl.aus', 'nach': 'fl.x'}, {'von': 'vr.aus', 'nach': 'fr.x'},
            {'von': 'k_tone.aus', 'nach': 'fl.cutoff'}, {'von': 'k_tone.aus', 'nach': 'fr.cutoff'},
            {'von': 'fl.tp', 'nach': 'pl.a'}, {'von': 'fr.tp', 'nach': 'pr.a'},
            {'von': 'pl.aus', 'nach': 'aus.l'}, {'von': 'pr.aus', 'nach': 'aus.r'},
        ]}


def pack_bytes(pack):
    return np.ascontiguousarray(pack, dtype='<f4').tobytes()


def werkzeug_staende():
    return {'numpy': np.__version__, 'scipy': scipy.__version__, 'soundfile': sf.__version__}


def sorge_fuer_packs(aus, vcsl=None, nur=None, melde=None, nach_pack=None):
    """Makes sure the packs listed in packs.json exist in `aus` with the recorded sha256: builds the missing or wrong ones from the
    VCSL sources (local copy `vcsl` or CYPHERDJ_VCSL, else downloaded), verifies source and result and installs atomically.
    Returns {name: 'neu' | 'behalten'}; raises BauFehler (nothing is installed for the failing pack).
    `nach_pack(name)` is called right after each pack is installed, so a caller can follow up per pack even when a later one fails."""
    melde = melde or (lambda text: None)
    vcsl = vcsl or os.environ.get('CYPHERDJ_VCSL') or None
    manifest = lade_manifest()
    os.makedirs(aus, exist_ok=True)
    ergebnis = {}
    for name, d in INSTRUMENTE.items():
        if nur and name not in nur:
            continue
        soll = manifest.get(name) or {}
        if not soll.get('sha256') or not soll.get('sources'):
            raise BauFehler(f'packs.json has no hashes for {name}; run build_vcsl_samples.py --manifest to write them')
        ziel = os.path.join(aus, name + '.f32')
        if os.path.isfile(ziel) and sha256_datei(ziel) == soll['sha256']:
            ergebnis[name] = 'behalten'
            continue
        quell_sha = {q['path']: q['sha256'] for q in soll['sources']}
        if sorted(quell_sha) != sorted(quell_pfade(d)):
            raise BauFehler(f'packs.json lists other source files than the script for {name}; run --manifest again')
        melde(f'building {name} ({len(quell_sha)} source files)')
        pack, _, _ = baue(name, d, lambda pfad: hole_datei(pfad, quell_sha[pfad], vcsl))
        daten = pack_bytes(pack)
        ist = hashlib.sha256(daten).hexdigest()
        if ist != soll['sha256']:
            raise BauFehler(f'{name}: built pack has sha256 {ist}, packs.json expects {soll["sha256"]}. Not installed. '
                            f'The result depends on the numeric libraries (here {werkzeug_staende()}; recorded: '
                            f'{manifest.get("_werkzeuge", "not recorded")})')
        tmp = f'{ziel}.part-{os.getpid()}'
        try:
            with open(tmp, 'wb') as f:
                f.write(daten)
            os.replace(tmp, ziel)
        finally:
            _weg(tmp)
        ergebnis[name] = 'neu'
        if nach_pack:
            nach_pack(name)
    return ergebnis


def main():
    ap = argparse.ArgumentParser(description='Build the acoustic key sample packs from VCSL (CC0).')
    ap.add_argument('--vcsl', default=None, help='local VCSL folder (default: $CYPHERDJ_VCSL, else download the needed files)')
    ap.add_argument('--aus', default=os.path.join(HIER, 'vcsl'), help='target folder of the packs (default: vcsl/ next to this script, not versioned)')
    ap.add_argument('--nur', action='append', help='only this pack (repeatable)')
    ap.add_argument('--manifest', action='store_true',
                    help='maintainer mode: rebuild everything and rewrite vcsl/packs.json, vcsl/SOURCES.md and demos/*.json (no verification)')
    a = ap.parse_args()
    try:
        if not a.manifest:
            r = sorge_fuer_packs(a.aus, a.vcsl, a.nur, melde=lambda t: print(t, file=sys.stderr, flush=True))
            for name, was in r.items():
                print(f'{"built" if was == "neu" else "kept"} {name}')
            return 0
        schreibe_manifest(a)
        return 0
    except BauFehler as e:
        print(f'baue_vcsl_proben: {e}', file=sys.stderr)
        return 4 if e.offline else 1


def schreibe_manifest(a):
    vcsl = a.vcsl or os.environ.get('CYPHERDJ_VCSL') or None
    os.makedirs(a.aus, exist_ok=True)
    manifest, quellen_md, gesamt = {}, [], 0
    for name, d in INSTRUMENTE.items():
        if a.nur and name not in a.nur:
            continue
        gesehen = {}

        def hole(pfad):
            voll = hole_datei(pfad, None, vcsl)
            gesehen[pfad] = sha256_datei(voll)
            return voll
        pack, zonen, quellen = baue(name, d, hole)
        daten = pack_bytes(pack)
        with open(os.path.join(a.aus, name + '.f32'), 'wb') as f:
            f.write(daten)
        g = graph(name, d, zonen)
        with open(os.path.join(HIER, 'demos', name + '.json'), 'w') as f:
            json.dump(g, f, indent=1)
            f.write('\n')
        frames = pack.size // 2
        manifest[name] = {'frames': frames, 'bytes': pack.size * 4, 'zones': len(zonen), 'sha256': hashlib.sha256(daten).hexdigest(),
                          'sources': [{'path': p, 'sha256': gesehen[p]} for p in quell_pfade(d)]}
        gesamt += pack.size * 4
        quellen_md.append(f'## {name}\n\n{d["quelle"]}.\n\nZones: {len(zonen)}, {frames / SR:.1f} s, {pack.size * 4 / 1e6:.1f} MB. Notes of the VCSL file names '
                          f'(note name in the file, VCSL file, measured root as MIDI note, octave shift against the name):\n')
        quellen_md += [f'- {n}: `{fn}`, root {w}, shift {v:+d} octave semitones' for n, fn, w, v in quellen]
        quellen_md.append('')
        print(name, len(zonen), 'zones', frames, 'frames', round(pack.size * 4 / 1e6, 1), 'MB', [q[3] for q in quellen])
    if not a.nur:
        manifest['_werkzeuge'] = werkzeug_staende()
        with open(os.path.join(HIER, 'vcsl', 'packs.json'), 'w') as f:
            json.dump(manifest, f, indent=1)
            f.write('\n')
        with open(os.path.join(HIER, 'vcsl', 'SOURCES.md'), 'w') as f:
            f.write('# Sources of the acoustic sample packs\n\nAll packs are cut from the Versilian Community Sample Library (Versilian Studios) (VCSL), '
                    'https://github.com/sgossner/VCSL, CC0 1.0 Universal (public domain dedication). The data built from it are CC0 as well.\n'
                    'Resampled to 48 kHz, trimmed, faded and levelled per note on the loudest layer by `build_vcsl_samples.py`; one pack per instrument, '
                    'raw stereo float32 frames. The packs are not stored in the repository: `djk-starter` builds them on the '
                    'user\'s machine (download of the source notes, sha256 of every source and every pack in `packs.json`).\n\n' + '\n'.join(quellen_md))
        print('total', round(gesamt / 1e6, 1), 'MB')


if __name__ == '__main__':
    sys.exit(main())
