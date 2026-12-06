#!/usr/bin/env python3
"""Build the Phoenix factory sound(s) from our own synth: no foreign audio, no network.

phoenix-a2.phx  the held A2 (110 Hz) of demos/synth-poly.json. The offline renderer of the crate (examples/render.rs, run once with
                cargo) plays A2 for 0.5 s first; the script cuts that first 0.5 s and analyses it with
                `python -m werkstatt.phoenix analyse --harmonic --f0 110 --partials 64`; the script then moves f0_ref to the pitch the
file really has (stimmung_ausgleichen), so that a key at tune centre plays the note that was asked for.
The further sounds (juno-pad, fm-epiano, hartsync-pad) are made the same way from other graphs of this repository, so a
MORPH has a partner and the presets differ in character; all are rendered by our own instruments, nothing is foreign.
Level: `python -m werkstatt.phoenix analyse` scales every file to the one factory level (werkstatt/phoenix/level.py), the same step the route
POST /sampler/phoenix goes through, so nothing is normalised here.
Output: phoenix/<name>.phx and phoenix/MANIFEST.json (sha256 and the facts of each file).

Usage: build_phoenix_samples.py [--pruefen]
  default    rebuild twice, require the same sha256 both times, write the files and the manifest
  --pruefen  rebuild once and compare with the committed manifest (exit 1 on a difference); writes nothing
  --stimmen  keep the committed files and only move their f0_ref to the pitch they really have (stimmung_ausgleichen); updates sha256,
             bytes and f0_ref in the manifest. Rebuilding is not needed for this and the sound of the files stays byte for byte

The analysis is deterministic on one machine and interpreter; a different numpy or scipy build may change low bits. Then rebuild
with this script and commit the file and the manifest together.
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile

import numpy as np
import soundfile as sf

HIER = os.path.dirname(os.path.abspath(__file__))
WERKSTATT = os.path.normpath(os.path.join(HIER, '..', '..', 'workshop'))
AUS = os.path.join(HIER, 'phoenix')
MANIFEST = os.path.join(AUS, 'MANIFEST.json')
SR = 48000
NOTE_S = 0.5      # the renderer holds the first note (A2) for 0.5 s

# name -> (demo graph, fundamental in Hz, partials, renderer knob arguments, analysis arguments)
# The juno pad needs two settings, or its file is practically silent (0 live partials, 5552 bytes):
#  - its demo Attack is 0.5 s, so the 0.5 s cut would only be the fade-in: knob 4 (Attack) = 0 gives the shortest attack (0.04 s);
#  - its Sub oscillator makes the waveform repeat at 55 Hz, an octave below the played A2: the pitch tracker needs --f0-min 50
#    to see that period (the default 60 Hz floor finds no pitch at all). f0_ref is first 110 Hz (A2 is the note that was played) and is then tuned, see stimmung_ausgleichen.
KLAENGE = {
    'phoenix-a2.phx': ('synth-poly.json', 110.0, 64, [], []),
    'phoenix-juno.phx': ('juno-pad.json', 110.0, 64, ['4=0'], ['--f0-min', '50']),
    'phoenix-epiano.phx': ('fm-epiano.json', 110.0, 64, [], []),
    'phoenix-hartsync.phx': ('hartsync-pad.json', 110.0, 64, [], []),
}
# Tuning: the source graphs detune and drift, so the analysed partials sit a few cents away from the note that was played (synth-poly:
# +8.5 ct at A2). f0_ref is therefore set to where the file sounds on average: the sound is rendered with the reference player at its own
# key (ratio 1), frozen at each of these positions, and the pitch of the note is read from the spectrum (centre of gravity of the first four harmonics, _grundton). tests/synth_phoenix.rs plays the same positions through the real voice and requires the mean to be within 1 ct.
STIMM_POSITIONEN = (0.1, 0.25, 0.4, 0.55, 0.7, 0.9)
STIMM_N = 72_000          # 1.5 s per position, the last 1 s is measured
STIMM_ANFANG = 24_000
MIN_LIVE_PARTIALS = 3.0   # a factory sound with fewer live partials on average is practically silent: the build refuses it


def sha256(daten):
    return hashlib.sha256(daten).hexdigest()


def rendere(graph, wav, knoepfe=()):
    """Runs the crate's offline renderer once with cargo (stereo 16 bit, 48 kHz)."""
    cmd = ['cargo', 'run', '--release', '--offline', '-q', '-p', 'baukasten_dsp', '--example', 'render', '--',
           os.path.join(HIER, 'demos', graph), wav, *knoepfe]
    r = subprocess.run(cmd, cwd=HIER, capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f'render failed (exit {r.returncode}): {r.stderr.strip()[-600:]}')


def _grundton(x, soll):
    """Pitch of the note in Hz: the power-weighted centre of gravity of the spectrum within +-2 % of each of the first four harmonics of
    `soll` (Hann window, 4x zero-padded FFT), every harmonic divided by its number. A chorus or detuned source makes a cluster of close
    lines instead of one; the centre of the cluster is the pitch that is heard, and unlike the strongest line it does not jump between
    the lines of the cluster when the file is shifted by a few cents. The same estimate as `grundton_hz` in tests/synth_phoenix.rs."""
    n = len(x)
    lang = 1 << int(np.ceil(np.log2(n * 4)))
    w = 0.5 - 0.5 * np.cos(2.0 * np.pi * np.arange(n) / n)
    leistung = np.abs(np.fft.rfft(x * w, lang)) ** 2
    bin_hz = SR / lang
    zaehler = nenner = 0.0
    for k in range(1, 5):
        lo, hi = int(soll * k * 0.98 / bin_hz), int(soll * k * 1.02 / bin_hz)
        f = np.arange(lo, hi + 1) * bin_hz
        q = leistung[lo:hi + 1]
        zaehler += float(np.sum(f * q)) / k
        nenner += float(np.sum(q))
    return zaehler / nenner


def stimmung_ausgleichen(phx):
    """Sets f0_ref of the written file to the pitch the file really has and returns it (Hz). A key at the new f0_ref plays the file at
    ratio 1, so a note at tune centre sounds at its own pitch, on average over the file. Only the header changes."""
    sys.path.insert(0, WERKSTATT)
    from werkstatt.phoenix import fileformat, spiel
    pf = fileformat.read(phx)
    schluessel = 2.0 * pf.f0_ref        # an octave up, the same note as the test (A3)
    cents = []
    for pos in STIMM_POSITIONEN:
        y = spiel.render(pf, [(schluessel, 0, None)], pos=pos, tempo=0.0, n=STIMM_N)
        cents.append(1200.0 * np.log2(_grundton(y[STIMM_ANFANG:], schluessel) / schluessel))
    mittel = float(np.mean(cents))
    # a sharp file (positive offset) needs a higher reference: ratio = key / f0_ref gets smaller
    pf.f0_ref = float(np.float32(pf.f0_ref * 2.0 ** (mittel / 1200.0)))
    fileformat.write(pf, phx)
    return pf.f0_ref


def analysiere(wav, f0, partials, aus, extra=()):
    cmd = [sys.executable, '-m', 'werkstatt.phoenix', 'analyse', wav, aus, '--harmonic', '--f0', f'{f0:g}',
           '--partials', str(partials), *extra]
    r = subprocess.run(cmd, cwd=WERKSTATT, capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f'analysis failed (exit {r.returncode}): {r.stderr.strip()[-600:]}')
    return json.loads(r.stdout)


def baue(name, tmp):
    graph, f0, partials, knoepfe, extra = KLAENGE[name]
    voll = os.path.join(tmp, 'render.wav')
    rendere(graph, voll, knoepfe)
    x, sr = sf.read(voll, dtype='float64')
    if sr != SR:
        raise SystemExit(f'render has {sr} Hz, {SR} expected')
    x = x[: int(NOTE_S * SR)]
    mono = x.mean(axis=1) if x.ndim == 2 else x
    schnitt = os.path.join(tmp, 'schnitt.wav')
    sf.write(schnitt, mono.astype(np.float32), SR, subtype='FLOAT')
    phx = os.path.join(tmp, name)
    info = analysiere(schnitt, f0, partials, phx, extra)
    info['f0_ref'] = stimmung_ausgleichen(phx)
    with open(phx, 'rb') as f:
        daten = f.read()
    fakten = {'sha256': sha256(daten), 'bytes': len(daten), 'source': f'demos/{graph}, first held note A2, {NOTE_S} s',
              'f0_ref': info.get('f0_ref', f0), 'f0_quelle': info.get('f0_quelle'), 'partials': info.get('partials', partials), 'frames': info.get('frames'), 'mean_live_partials': info.get('mean_live_partials')}
    if (fakten['mean_live_partials'] or 0.0) < MIN_LIVE_PARTIALS:
        raise SystemExit(f'{name}: only {fakten["mean_live_partials"]} live partials on average, the sound is practically silent')
    return daten, fakten


def stimmen():
    """Tunes the committed files in place: only the f0_ref of the header changes. Returns 0."""
    manifest = json.load(open(MANIFEST, encoding='utf-8'))
    for name in KLAENGE:
        pfad = os.path.join(AUS, name)
        f0_ref = stimmung_ausgleichen(pfad)
        with open(pfad, 'rb') as f:
            daten = f.read()
        manifest[name].update({'sha256': sha256(daten), 'bytes': len(daten), 'f0_ref': f0_ref})
        print(f'{name}: f0_ref {f0_ref:.4f} Hz')
    with open(MANIFEST, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2, sort_keys=True)
        f.write('\n')
    return 0


def main(argv):
    if '--stimmen' in argv:
        return stimmen()
    pruefen = '--pruefen' in argv
    ergebnis = {}
    for name in KLAENGE:
        with tempfile.TemporaryDirectory(prefix='phoenix-proben-') as tmp:
            daten, fakten = baue(name, tmp)
        if not pruefen:
            with tempfile.TemporaryDirectory(prefix='phoenix-proben-') as tmp:
                zweite, _ = baue(name, tmp)
            if sha256(zweite) != fakten['sha256']:
                raise SystemExit(f'{name}: a second build gives another sha256, the build is not deterministic')
            print(f'{name}: deterministic, sha256 {fakten["sha256"]}')
        ergebnis[name] = (daten, fakten)
    if pruefen:
        soll = json.load(open(MANIFEST, encoding='utf-8'))
        schlecht = [n for n, (_, f) in ergebnis.items() if soll.get(n, {}).get('sha256') != f['sha256']]
        print('differs: ' + ', '.join(schlecht) if schlecht else 'matches the manifest')
        return 1 if schlecht else 0
    os.makedirs(AUS, exist_ok=True)
    for name, (daten, _) in ergebnis.items():
        with open(os.path.join(AUS, name), 'wb') as f:
            f.write(daten)
    with open(MANIFEST, 'w', encoding='utf-8') as f:
        json.dump({n: fk for n, (_, fk) in ergebnis.items()}, f, indent=2, sort_keys=True)
        f.write('\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
