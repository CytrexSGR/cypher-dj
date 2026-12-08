#!/usr/bin/env python3
"""Test oracle for export.pdb / exportExt.pdb: a second, independent reader of the DeviceSQL page format.

Never runtime code. It is called from the node tests as `python3 -I pdb_orakel.py <file>` and prints one JSON document on stdout:

  { "kopf": {...}, "tabellen": [{ "typ", "leer", "erste", "letzte", "seiten": [{ "seite", "flags", "zeilen_offsets", "vorhanden", ... }] }],
    "tracks": [...], "listen": [...], ... }

`zeilen_offsets` are absolute file offsets of every allocated row slot, `vorhanden` the presence bit of each slot. Content tables (tracks,
artists, ...) are decoded only when the file has the 20 tables of export.pdb; exportExt.pdb gets the structure part only.

`--pruefe-tracks` rebuilds every track row from its parsed fields and reports whether the bytes the field map claims equal the file
(`mismatch_rows` 0 and `overlaps` 0 is the claim of the earlier work: the field map is complete and consistent).

Format facts (page layout, row index, track row field map) are measured on a reference export and written down in the plan notes;
nothing of that export is stored here. Standard library only.
"""
import json
import struct
import sys

KOPF = 0x28          # first byte of the heap of a data page
TABELLEN_ZEIGER = 0x1C
INDEX_FLAG = 0x40
EXPORT_TYPEN = list(range(0x14))

TRACK_STRINGS = [
    'isrc', 'texter', 'unbekannt_2', 'unbekannt_3', 'unbekannt_4', 'nachricht', 'track_info_veroeffentlichen', 'hotcues_laden',
    'unbekannt_5', 'unbekannt_6', 'datum_hinzu', 'erscheinungsdatum', 'mix_name', 'unbekannt_7', 'analyse_pfad', 'analyse_datum',
    'kommentar', 'titel', 'unbekannt_8', 'dateiname', 'dateipfad',
]
TRACK_SKALARE = [
    ('subtype', 0x00, '<H'), ('index_shift', 0x02, '<H'), ('bitmask', 0x04, '<I'), ('sample_rate', 0x08, '<I'),
    ('composer_id', 0x0C, '<I'), ('file_size', 0x10, '<I'), ('unknown2', 0x14, '<I'), ('unknown3', 0x18, '<H'),
    ('unknown4', 0x1A, '<H'), ('artwork_id', 0x1C, '<I'), ('key_id', 0x20, '<I'), ('original_artist_id', 0x24, '<I'),
    ('label_id', 0x28, '<I'), ('remixer_id', 0x2C, '<I'), ('bitrate', 0x30, '<I'), ('track_number', 0x34, '<I'),
    ('tempo', 0x38, '<I'), ('genre_id', 0x3C, '<I'), ('album_id', 0x40, '<I'), ('artist_id', 0x44, '<I'), ('id', 0x48, '<I'),
    ('disc_number', 0x4C, '<H'), ('play_count', 0x4E, '<H'), ('year', 0x50, '<H'), ('sample_depth', 0x52, '<H'),
    ('duration', 0x54, '<H'), ('unknown5', 0x56, '<H'), ('color_id', 0x58, '<B'), ('rating', 0x59, '<B'),
    ('file_type', 0x5A, '<H'), ('offset_magic', 0x5C, '<H'),
]
STRING_OFFSETS = 0x5E   # 21 x u16 string pointers, relative to the row start


# ---------------------------------------------------------------- file header, tables, pages

def lies_kopf(buf):
    if len(buf) < TABELLEN_ZEIGER:
        raise ValueError('file shorter than the file header')
    leer, psz, anzahl, frei, unbekannt, sequenz = struct.unpack('<IIIIII', buf[:24])
    if psz < 0x200 or psz & (psz - 1) or len(buf) % psz:
        raise ValueError('page size %d does not fit a file of %d bytes' % (psz, len(buf)))
    if TABELLEN_ZEIGER + 16 * anzahl > psz:
        raise ValueError('table pointers do not fit page 0')
    kopf = dict(erstes_wort=leer, seitengroesse=psz, tabellen=anzahl, naechste_frei=frei, unbekannt=unbekannt, sequenz=sequenz)
    zeiger = []
    for i in range(anzahl):
        typ, leer_seite, erste, letzte = struct.unpack('<IIII', buf[TABELLEN_ZEIGER + 16 * i:TABELLEN_ZEIGER + 16 * i + 16])
        zeiger.append(dict(typ=typ, leer=leer_seite, erste=erste, letzte=letzte))
    return kopf, zeiger


def seite_lesen(buf, psz, seite):
    """One page: header fields and the row slots read through the row index at the page end."""
    po = seite * psz
    pg = buf[po:po + psz]
    flags = pg[0x1B]
    gepackt = pg[0x18] | (pg[0x19] << 8) | (pg[0x1A] << 16)
    vergeben, gezaehlt = gepackt & 0x1FFF, gepackt >> 13
    aus = dict(seite=seite, flags=flags, typ=struct.unpack('<I', pg[8:12])[0], naechste=struct.unpack('<I', pg[0x0C:0x10])[0],
               vergeben=vergeben, gezaehlt=gezaehlt, frei=struct.unpack('<H', pg[0x1C:0x1E])[0],
               benutzt=struct.unpack('<H', pg[0x1E:0x20])[0], zeilen_offsets=[], vorhanden=[])
    if flags & INDEX_FLAG:
        return aus
    for i in range(vergeben):
        g, j = divmod(i, 16)
        ge = psz - 36 * (g + 1)
        maske = struct.unpack('<H', pg[ge + 32:ge + 34])[0]
        rel = struct.unpack('<H', pg[ge + 30 - 2 * j:ge + 32 - 2 * j])[0]
        aus['zeilen_offsets'].append(po + KOPF + rel)
        aus['vorhanden'].append(bool(maske & (1 << j)))
    return aus


def kette(buf, psz, erste, letzte):
    """Pages of a table in chain order; stops at `letzte`, on a loop or when a link leaves the file."""
    seiten, gesehen, p = [], set(), erste
    while 0 < p < len(buf) // psz and p not in gesehen:
        gesehen.add(p)
        s = seite_lesen(buf, psz, p)
        seiten.append(s)
        if p == letzte:
            break
        p = s['naechste']
    return seiten


def tabellen_lesen(buf):
    kopf, zeiger = lies_kopf(buf)
    psz = kopf['seitengroesse']
    tabellen = [dict(z, seiten=kette(buf, psz, z['erste'], z['letzte'])) for z in zeiger]
    return kopf, tabellen


def zeilen_von(tabelle):
    """Absolute offsets of the present rows of a table, in chain order."""
    return [o for s in tabelle['seiten'] for o, v in zip(s['zeilen_offsets'], s['vorhanden']) if v]


# ---------------------------------------------------------------- DeviceSQL strings

def devsql_string(b, off, isrc=False):
    """Returns (text, end offset, raw bytes). 0x90 is always UTF-16LE, except in the ISRC slot where the body starts with 03."""
    lk = b[off]
    if lk & 1:
        n = (lk >> 1) - 1
        return b[off + 1:off + 1 + n].decode('latin1'), off + 1 + n, bytes(b[off:off + 1 + n])
    laenge = struct.unpack('<H', b[off + 1:off + 3])[0]
    ende = off + laenge
    koerper = b[off + 4:ende]
    if lk == 0x90 and isrc and koerper[:1] == b'\x03':
        text = koerper[1:].split(b'\x00')[0].decode('latin1')
    elif lk & 0x40:
        text = koerper.decode('latin1')
    elif lk & 0x20:
        text = koerper.decode('utf-8', 'replace')
    elif lk & 0x10:
        text = koerper.decode('utf-16-le' if lk & 0x80 else 'utf-16-be', 'replace')
    else:
        text = koerper.decode('utf-8', 'replace')
    return text, ende, bytes(b[off:ende])


# ---------------------------------------------------------------- track rows

def track_parsen(b, off, ende):
    """Parses one track row; `ende` is the file offset of the row end (next row start on the page, else the page end)."""
    zeile = {}
    for name, o, code in TRACK_SKALARE:
        zeile[name] = struct.unpack(code, b[off + o:off + o + struct.calcsize(code)])[0]
    offsets = list(struct.unpack('<21H', b[off + STRING_OFFSETS:off + STRING_OFFSETS + 42]))
    strings, roh = {}, {}
    for name, o in zip(TRACK_STRINGS, offsets):
        if o == 0:
            strings[name], roh[name] = '', b''
        else:
            text, _, rb = devsql_string(b, off + o, isrc=(name == 'isrc'))
            strings[name], roh[name] = text, rb
    return dict(felder=zeile, string_offsets=offsets, strings=strings, roh=roh, start=off, ende=ende)


def track_neu_bauen(z):
    """Rebuilds the claimed bytes of a row from its fields: returns (bytes, covered mask, overlap list)."""
    n = z['ende'] - z['start']
    out, belegt, besitzer, ueberlappung = bytearray(n), bytearray(n), [None] * n, []

    def setze(o, daten, name):
        for i in range(o, min(n, o + len(daten))):
            if belegt[i]:
                ueberlappung.append((i, besitzer[i], name))
            belegt[i], besitzer[i] = 1, name
        out[o:o + len(daten)] = daten[:max(0, n - o)]

    for name, o, code in TRACK_SKALARE:
        setze(o, struct.pack(code, z['felder'][name]), name)
    setze(STRING_OFFSETS, struct.pack('<21H', *z['string_offsets']), 'string_offsets')
    for name, o in zip(TRACK_STRINGS, z['string_offsets']):
        if o and z['roh'][name]:
            setze(o, z['roh'][name], 'string:' + name)
    return bytes(out), belegt, ueberlappung


def zeilen_enden(offsets, psz):
    """Row end per row: the next row start on the same page, else the page end (sorted by offset)."""
    sortiert = sorted(offsets)
    enden = {}
    for i, o in enumerate(sortiert):
        seitenende = (o // psz + 1) * psz
        naechste = sortiert[i + 1] if i + 1 < len(sortiert) and sortiert[i + 1] < seitenende else seitenende
        enden[o] = naechste
    return enden


def tracks_lesen(buf, tabelle, psz):
    offsets = zeilen_von(tabelle)
    enden = zeilen_enden(offsets, psz)
    return [track_parsen(buf, o, enden[o]) for o in offsets]


def pruefe_tracks(buf, tabelle, psz):
    zeilen = tracks_lesen(buf, tabelle, psz)
    abweichend = ueberlappungen = unbedeckt = 0
    erste = None
    for z in zeilen:
        neu, belegt, ueberlappung = track_neu_bauen(z)
        orig = buf[z['start']:z['ende']]
        diffs = [i for i in range(len(orig)) if belegt[i] and neu[i] != orig[i]]
        ueberlappungen += len(ueberlappung)
        unbedeckt += belegt.count(0)
        if diffs:
            abweichend += 1
            if erste is None:
                erste = dict(zeilen_offset=z['start'], byte=diffs[0])
    return dict(rows=len(zeilen), mismatch_rows=abweichend, overlaps=ueberlappungen, uncovered_bytes=unbedeckt, first_bad=erste)


# ---------------------------------------------------------------- other tables

def u32(b, o):
    return struct.unpack('<I', b[o:o + 4])[0]


def u16(b, o):
    return struct.unpack('<H', b[o:o + 2])[0]


def genres(buf, tabelle):
    return [dict(id=u32(buf, o), name=devsql_string(buf, o + 4)[0]) for o in zeilen_von(tabelle)]


def labels(buf, tabelle):
    return genres(buf, tabelle)


def artwork(buf, tabelle):
    return [dict(id=u32(buf, o), pfad=devsql_string(buf, o + 4)[0]) for o in zeilen_von(tabelle)]


def schluessel(buf, tabelle):
    return [dict(id=u32(buf, o), id2=u32(buf, o + 4), name=devsql_string(buf, o + 8)[0]) for o in zeilen_von(tabelle)]


def kuenstler(buf, tabelle):
    aus = []
    for o in zeilen_von(tabelle):
        sub = u16(buf, o)
        name_off = u16(buf, o + 0x0A) if sub & 4 else buf[o + 9]
        aus.append(dict(subtype=sub, id=u32(buf, o + 4), name=devsql_string(buf, o + name_off)[0]))
    return aus


def alben(buf, tabelle):
    aus = []
    for o in zeilen_von(tabelle):
        sub = u16(buf, o)
        name_off = u16(buf, o + 0x16) if sub & 4 else buf[o + 0x15]
        aus.append(dict(subtype=sub, kuenstler_id=u32(buf, o + 8), id=u32(buf, o + 0x0C), name=devsql_string(buf, o + name_off)[0]))
    return aus


def listen(buf, baum, eintraege):
    """Playlist tree rows and their entries; the entries of a playlist in entry order."""
    knoten = []
    for o in zeilen_von(baum):
        knoten.append(dict(eltern=u32(buf, o), sort=u32(buf, o + 8), id=u32(buf, o + 0x0C), ordner=u32(buf, o + 0x10) != 0,
                           name=devsql_string(buf, o + 0x14)[0], tracks=[]))
    nach_id = {k['id']: k for k in knoten}
    posten = sorted((u32(buf, o), u32(buf, o + 4), u32(buf, o + 8)) for o in zeilen_von(eintraege))
    for _, track_id, liste in posten:
        if liste in nach_id:
            nach_id[liste]['tracks'].append(track_id)
    return knoten


# ---------------------------------------------------------------- document

def dokument(buf):
    kopf, tabellen = tabellen_lesen(buf)
    psz = kopf['seitengroesse']
    doc = dict(kopf=kopf, tabellen=tabellen)
    if [t['typ'] for t in tabellen] == EXPORT_TYPEN:
        nach = {t['typ']: t for t in tabellen}
        doc['tracks'] = [dict(felder=z['felder'], strings=z['strings'], string_offsets=z['string_offsets'], zeilen_offset=z['start'])
                         for z in tracks_lesen(buf, nach[0x00], psz)]
        doc['genres'] = genres(buf, nach[0x01])
        doc['kuenstler'] = kuenstler(buf, nach[0x02])
        doc['alben'] = alben(buf, nach[0x03])
        doc['labels'] = labels(buf, nach[0x04])
        doc['schluessel'] = schluessel(buf, nach[0x05])
        doc['listen'] = listen(buf, nach[0x07], nach[0x08])
        doc['artwork'] = artwork(buf, nach[0x0D])
    return doc


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    if len(args) != 1:
        sys.stderr.write('usage: pdb_orakel.py [--pruefe-tracks] <export.pdb>\n')
        return 2
    with open(args[0], 'rb') as f:
        buf = f.read()
    if '--pruefe-tracks' in argv:
        kopf, tabellen = tabellen_lesen(buf)
        nach = {t['typ']: t for t in tabellen}
        if 0x00 not in nach:
            sys.stderr.write('the file has no track table\n')
            return 2
        json.dump(pruefe_tracks(buf, nach[0x00], kopf['seitengroesse']), sys.stdout)
    else:
        json.dump(dokument(buf), sys.stdout)
    sys.stdout.write('\n')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
