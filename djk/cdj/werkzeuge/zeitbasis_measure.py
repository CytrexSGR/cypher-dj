#!/usr/bin/env python3
"""Re-derives the time-base constant of spec 4.4: how much later the players' decode time base sits than the studio's.

Not runtime code; a measurement helper, run by hand where the reference stick and the catalog live. Never writes anything.

  python3 -I zeitbasis_measure.py --referenz <PIONEER folder> --katalog <katalog.sqlite> --inhalt <content store folder> [--max N]
  python3 -I zeitbasis_measure.py --mp3-kopf <file>          # prints the MP3 info-tag reading as JSON (the same rules as formate.ts)

Method: a track of the reference export is matched to a catalog track by file name and byte size (only unambiguous matches count). Only tracks of the
measured kind take part: MP3, constant bit rate ('Info' tag), LAME string, encoder delay 576; the kind is read from the audio file. For each
such track the phase of the reference grid (PQTZ of the .DAT file) against the studio's detected grid (beats of the content store, tracks
with a correction layer skipped) is taken as the median over the studio beats of (nearest reference beat minus studio beat), in
milliseconds. The result per sample rate is the median over tracks, in milliseconds and in samples at that rate. The reference grid is
rekordbox's own analysis, so the figure includes the analysers' own disagreement; the median over many tracks is what counts.
Nothing of the reference (titles, paths) is printed: only counts and the statistics.
Standard library only.
"""
import argparse
import importlib.util
import json
import os
import re
import sqlite3
import statistics
import sys

HIER = os.path.dirname(os.path.abspath(__file__))
ORAKEL = os.path.join(os.path.dirname(HIER), 'tests', 'orakel')


def lade(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(ORAKEL, name + '.py'))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


# ---------------------------------------------------------------- MP3 info tag (same rules as mp3Kopf in formate.ts)

def mp3_kopf(b):
    leer = dict(cbr=False, lame=False, encoder_delay=None)
    pos = 0
    if len(b) >= 10 and b[:3] == b'ID3':
        if (b[6] | b[7] | b[8] | b[9]) & 0x80:
            return leer
        pos = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]) + (10 if b[5] & 0x10 else 0)
    ende = min(len(b) - 4, pos + 8192)
    for i in range(pos, ende):
        if b[i] != 0xff or (b[i + 1] & 0xe0) != 0xe0:
            continue
        version = (b[i + 1] >> 3) & 3
        if version == 1 or ((b[i + 1] >> 1) & 3) != 1 or (b[i + 2] >> 4) == 15 or ((b[i + 2] >> 2) & 3) == 3:
            continue
        mono = ((b[i + 3] >> 6) & 3) == 3
        seite = (17 if mono else 32) if version == 3 else (9 if mono else 17)
        tag = i + 4 + (2 if (b[i + 1] & 1) == 0 else 0) + seite
        if tag + 8 > len(b):
            return leer
        name = bytes(b[tag:tag + 4])
        if name not in (b'Info', b'Xing'):
            return leer
        flags = int.from_bytes(b[tag + 4:tag + 8], 'big')
        q = tag + 8 + (4 if flags & 1 else 0) + (4 if flags & 2 else 0) + (100 if flags & 4 else 0) + (4 if flags & 8 else 0)
        aus = dict(cbr=name == b'Info', lame=False, encoder_delay=None)
        if q + 24 > len(b):
            return aus
        kennung = bytes(b[q:q + 9])
        if not re.fullmatch(rb'[\x20-\x7e]{9}', kennung):
            return aus
        aus['lame'] = kennung.startswith(b'LAME')
        aus['encoder_delay'] = (b[q + 21] << 4) | (b[q + 22] >> 4)
        return aus
    return leer


def mp3_rate(b):
    """Sample rate of the first MP3 frame (after an ID3v2 tag), or None."""
    pos = 0
    if len(b) >= 10 and b[:3] == b'ID3' and not ((b[6] | b[7] | b[8] | b[9]) & 0x80):
        pos = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]) + (10 if b[5] & 0x10 else 0)
    for i in range(pos, min(len(b) - 4, pos + 8192)):
        if b[i] == 0xff and (b[i + 1] & 0xe0) == 0xe0:
            version = (b[i + 1] >> 3) & 3
            idx = (b[i + 2] >> 2) & 3
            if version != 1 and idx != 3 and ((b[i + 1] >> 1) & 3) == 1:
                basis = (44100, 48000, 32000)[idx]
                return basis if version == 3 else basis // 2 if version == 2 else basis // 4
    return None


# ---------------------------------------------------------------- grids

def phase_ms(studio, referenz):
    """Median over studio beats of (nearest reference beat - studio beat), both lists of milliseconds, sorted; None when too few overlap."""
    if len(referenz) < 8 or len(studio) < 8:
        return None
    import bisect
    diffs = []
    lo, hi = referenz[0], referenz[-1]
    for t in studio:
        if t < lo or t > hi:
            continue
        j = bisect.bisect_left(referenz, t)
        kand = [referenz[k] for k in (j - 1, j) if 0 <= k < len(referenz)]
        diffs.append(min((r - t for r in kand), key=abs))
    return statistics.median(diffs) if len(diffs) >= 8 else None


def studio_beats(inhalt, sha):
    ordner = os.path.join(inhalt, sha[:2], sha)
    if os.path.exists(os.path.join(ordner, 'beats.korrektur.json')):
        return None
    try:
        with open(os.path.join(ordner, 'beats.json')) as f:
            e = json.load(f)['eintraege']
        return sorted(float(x['s']) * 1000.0 for x in e)
    except (OSError, ValueError, KeyError, TypeError):
        return None


def referenz_tracks(pioneer):
    pdb = lade('pdb_orakel')
    anlz = lade('anlz_orakel')
    with open(os.path.join(pioneer, 'rekordbox', 'export.pdb'), 'rb') as f:
        dok = pdb.dokument(f.read())
    for t in dok['tracks']:
        s = t['strings']
        if not s['analyse_pfad'] or not s['dateiname']:
            continue
        datei = os.path.join(pioneer, s['analyse_pfad'].lstrip('/').split('/', 1)[1]) if s['analyse_pfad'].startswith('/PIONEER/') else None
        if datei is None or not os.path.exists(datei):
            continue
        with open(datei, 'rb') as f:
            d = anlz.dokument(f.read())
        beats = [a for a in d['abschnitte'] if a['tag'] == 'PQTZ']
        if not beats:
            continue
        yield s['dateiname'], t['felder']['file_size'], sorted(float(b[2]) for b in beats[0]['felder']['beats'])


def messen(pioneer, katalog, inhalt, maximal=None):
    db = sqlite3.connect('file:%s?mode=ro&immutable=1' % katalog, uri=True)
    nach_name = {}
    for sha, pfad in db.execute("SELECT sha, pfad FROM katalog WHERE typ = 'track' AND pfad IS NOT NULL"):
        nach_name.setdefault(os.path.basename(pfad), []).append((sha, pfad))
    z = dict(referenz=0, ohne_treffer=0, mehrere_kopien=0, andere_art=0, ohne_raster=0, gemessen=0)
    je_rate = {}
    for name, groesse, ref in referenz_tracks(pioneer):
        z['referenz'] += 1
        # the same file name can exist in two folders as two different encodings: the byte size of the file tells them apart
        treffer = [(sha, pfad) for sha, pfad in nach_name.get(name, []) if os.path.exists(pfad) and os.path.getsize(pfad) == groesse]
        if len(treffer) > 1:
            z['mehrere_kopien'] += 1                 # byte-size twins: copies of one file, each analysed on its own; the track counts once
        phasen = []
        art_ok = False
        rate_t = None
        for sha, pfad in treffer:
            try:
                with open(pfad, 'rb') as f:
                    kopf = f.read(65536)
            except OSError:
                continue
            k = mp3_kopf(kopf)
            rate = mp3_rate(kopf)
            if not (k['cbr'] and k['lame'] and k['encoder_delay'] == 576 and rate):
                continue
            art_ok = True
            rate_t = rate
            st = studio_beats(inhalt, sha)
            p = phase_ms(st, ref) if st else None
            if p is not None:
                phasen.append(p)
        if not treffer:
            z['ohne_treffer'] += 1
        elif not art_ok:
            z['andere_art'] += 1
        elif not phasen:
            z['ohne_raster'] += 1
        else:
            z['gemessen'] += 1
            je_rate.setdefault(rate_t, []).append(statistics.median(phasen))
            if maximal and z['gemessen'] >= maximal:
                break
    ergebnis = dict(zaehler=z, raten={})
    for rate, werte in sorted(je_rate.items()):
        med = statistics.median(werte)
        ergebnis['raten'][str(rate)] = dict(n=len(werte), median_ms=round(med, 2), median_samples=round(med * rate / 1000.0),
                                            abw_ms=round(statistics.median(abs(w - med) for w in werte), 2))
    return ergebnis


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--referenz', default=os.environ.get('CYPHERDJ_CDJ_REFERENZ'))
    ap.add_argument('--katalog', default=os.environ.get('CYPHERDJ_KATALOG'))
    ap.add_argument('--inhalt', default=os.environ.get('CYPHERDJ_INHALT'))
    ap.add_argument('--max', type=int, default=None)
    ap.add_argument('--mp3-kopf', dest='mp3_kopf')
    a = ap.parse_args(argv)
    if a.mp3_kopf:
        with open(a.mp3_kopf, 'rb') as f:
            json.dump(mp3_kopf(f.read(65536)), sys.stdout)
        sys.stdout.write('\n')
        return 0
    if not (a.referenz and a.katalog and a.inhalt):
        sys.stderr.write('usage: zeitbasis_measure.py --referenz <PIONEER> --katalog <katalog.sqlite> --inhalt <folder>\n')
        return 2
    json.dump(messen(a.referenz, a.katalog, a.inhalt, a.max), sys.stdout, indent=1)
    sys.stdout.write('\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
