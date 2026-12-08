#!/usr/bin/env python3
"""Test oracle for ANLZ files (.DAT, .EXT, .2EX): a second, independent reader, all numbers big-endian.

Never runtime code. Called from the node tests as `python3 -I anlz_orakel.py [--voll] <ANLZ file>`; prints

  { "datei_laenge", "kette_endet_am_dateiende", "abschnitte": [{ "tag", "offset", "kopf_laenge", "laenge", "kopf_woerter", "felder" }] }

Section header: tag(4), header length u32, section length u32. The step to the next section is the section length, except in PMAI
where the second field is the file size and the step is the header length (28). `kopf_woerter` is the whole header as big-endian words (u32,
or u16 when the header length is not a multiple of 4), so that a structure descriptor can tell constant from variable header words.
`--voll` adds the raw payload of the waveform sections as hex (`daten_hex`); without it only their counts are listed.

Format facts are measured on a reference export (see the plan notes); nothing of it is stored here. Standard library only.
"""
import json
import struct
import sys

BEKANNT = ['PMAI', 'PPTH', 'PVBR', 'PQTZ', 'PQT2', 'PCOB', 'PCO2', 'PSSI', 'PWAV', 'PWV2', 'PWV3', 'PWV4', 'PWV5', 'PWV6', 'PWV7', 'PWV8',
           'PWV9', 'PCQV', 'PWVC']
WELLEN = ('PWAV', 'PWV2', 'PWV3', 'PWV4', 'PWV5', 'PWV6', 'PWV7')


def u32(d, o):
    return int.from_bytes(d[o:o + 4], 'big')


def u16(d, o):
    return int.from_bytes(d[o:o + 2], 'big')


def sektionen(d):
    """[(offset, tag, header length, section length)] following the chain; returns (list, ends_at_file_end)."""
    aus, off = [], 0
    while off + 12 <= len(d):
        tag = d[off:off + 4].decode('latin1')
        kopf, laenge = u32(d, off + 4), u32(d, off + 8)
        aus.append((off, tag, kopf, laenge))
        schritt = kopf if tag == 'PMAI' else laenge
        if tag not in BEKANNT or schritt < 12 or off + schritt > len(d):
            return aus, False
        off += schritt
    return aus, off == len(d)


def kopf_woerter(d, off, kopf):
    if kopf % 4 == 0:
        return [u32(d, off + i) for i in range(0, kopf, 4)]
    return [u16(d, off + i) for i in range(0, kopf - kopf % 2, 2)]


def felder_von(d, off, tag, kopf, laenge, voll):
    f = {}
    if tag == 'PMAI':
        f.update(datei_laenge=u32(d, off + 8), wort_12=u32(d, off + 12), wort_16=u32(d, off + 16), wort_20=u32(d, off + 20),
                 wort_24=u32(d, off + 24))
    elif tag == 'PPTH':
        n = u32(d, off + 12)
        roh = d[off + 16:off + 16 + n]
        f.update(pfad_bytes=n, pfad=roh[:-2].decode('utf-16-be', 'replace'), abschluss=roh[-2:].hex())
    elif tag == 'PVBR':
        n = (laenge - kopf - 4) // 4
        f.update(wort_12=u32(d, off + 12), eintraege=[u32(d, off + 16 + 4 * i) for i in range(n)], letzter=u32(d, off + laenge - 4))
    elif tag == 'PQTZ':
        n = u32(d, off + 20)
        f.update(wort_12=u32(d, off + 12), wort_16=u32(d, off + 16), anzahl=n, nutzlast=laenge - kopf,
                 beats=[[u16(d, off + 24 + 8 * i), u16(d, off + 26 + 8 * i), u32(d, off + 28 + 8 * i)] for i in range(n)])
    elif tag == 'PQT2':
        n = u32(d, off + 40)
        f.update(anzahl=n, nutzlast=laenge - kopf, beat_erster=[u16(d, off + 24), u16(d, off + 26), u32(d, off + 28)],
                 beat_letzter=[u16(d, off + 32), u16(d, off + 34), u32(d, off + 36)],
                 eintraege=[u16(d, off + 56 + 2 * i) for i in range(n)] if off + 56 + 2 * n <= off + laenge else [])
    elif tag == 'PCOB':
        n = u16(d, off + 18)
        f.update(art=u32(d, off + 12), anzahl=n, speicher=struct.unpack('>i', d[off + 20:off + 24])[0], cues=[])
        p = off + 24
        for _ in range(n):
            f['cues'].append(dict(kennung=d[p:p + 4].decode('latin1'), hot=u32(d, p + 12), status=u32(d, p + 16), art=d[p + 28],
                                  zeit=u32(d, p + 32), schleife=u32(d, p + 36)))
            p += u32(d, p + 8)
    elif tag == 'PCO2':
        n = u16(d, off + 16)
        f.update(art=u32(d, off + 12), anzahl=n, cues=[])
        p = off + 20
        for _ in range(n):
            laenge_eintrag = u32(d, p + 8)
            f['cues'].append(dict(kennung=d[p:p + 4].decode('latin1'), hot=u32(d, p + 12), art=d[p + 16], zeit=u32(d, p + 20),
                                  schleife=u32(d, p + 24), farbe_id=d[p + 28], eintrag_laenge=laenge_eintrag))
            p += laenge_eintrag
    elif tag in ('PWAV', 'PWV2'):
        f.update(daten_laenge=u32(d, off + 12), wort_16=u32(d, off + 16), nutzlast=laenge - kopf)
        if voll:
            f['daten_hex'] = d[off + kopf:off + laenge].hex()
    elif tag in WELLEN:
        f.update(eintrag_bytes=u32(d, off + 12), eintraege=u32(d, off + 16), nutzlast=laenge - kopf)
        if voll:
            f['daten_hex'] = d[off + kopf:off + laenge].hex()
    elif tag == 'PWVC':
        f.update(wort_12=u16(d, off + 12), v1=u16(d, off + 14), v2=u16(d, off + 16), v3=u16(d, off + 18))
    return f


def dokument(d, voll=False):
    liste, am_ende = sektionen(d)
    abschnitte = []
    for off, tag, kopf, laenge in liste:
        a = dict(tag=tag, offset=off, kopf_laenge=kopf, laenge=laenge)
        if tag in BEKANNT and kopf >= 12 and off + kopf <= len(d):
            a['kopf_woerter'] = kopf_woerter(d, off, kopf)
            a['felder'] = felder_von(d, off, tag, kopf, laenge, voll)
        abschnitte.append(a)
    return dict(datei_laenge=len(d), kette_endet_am_dateiende=am_ende, abschnitte=abschnitte)


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    if len(args) != 1:
        sys.stderr.write('usage: anlz_orakel.py [--voll] <ANLZ file>\n')
        return 2
    with open(args[0], 'rb') as f:
        d = f.read()
    json.dump(dokument(d, '--voll' in argv), sys.stdout)
    sys.stdout.write('\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
