#!/usr/bin/env python3
"""Writes the structure descriptor of a reference export (a PIONEER folder) as JSON on stdout.

    python3 -I reference_struktur.py <PIONEER folder>             writes the descriptor
    python3 -I reference_struktur.py --pruefen <PIONEER folder>   compares a fresh descriptor with tests/daten/referenz_struktur.json
                                                                 (exit 0 equal, 1 different)

The descriptor is structure only: table types and their page flags, page header constants, the track row field map, the form of every
filled table's row, the section order and header words of the ANLZ files, and the rows of the vendor constant tables. It holds no
title, path, name, date of the owner's data and no count of user rows or files. The guard `pruefe_ausgabe` refuses to emit a string that
is not hex, a fixed identifier or one of the texts of this script, so a string of the reference cannot slip into the output.

Read-only on the reference. Standard library only; the two oracle readers are loaded from tests/orakel next to this folder.
"""
import collections
import importlib.util
import json
import os
import re
import struct
import sys

HIER = os.path.dirname(os.path.abspath(__file__))
ORAKEL = os.path.join(os.path.dirname(HIER), 'tests', 'orakel')
STANDARD = os.path.join(os.path.dirname(HIER), 'tests', 'daten', 'referenz_struktur.json')

# What a table type is for, decided by the plan ("The PDB table sets"), checked against the reference below.
ART_EXPORT = {**{t: 'befuellt' for t in (0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x07, 0x08, 0x0D)},
              **{t: 'konstant' for t in (0x06, 0x10, 0x11, 0x12, 0x13)},
              **{t: 'leer' for t in (0x09, 0x0A, 0x0B, 0x0C, 0x0E, 0x0F)}}
ART_EXT = {t: 'leer' for t in range(9)}

TEXTE = {
    'zweck': 'Structure of a reference export, no user data. Rows of the constant tables are vendor content; the one history row is a template.',
    'zeiger': 'The k-th table pointer (0-based, file order) has its index page at page 2k+1 and the page 2k+2 as first data page or empty candidate.',
    'flag_regel': 'A data page has flag 0x34 when it has row slots without a present row (deleted rows), else 0x24.',
    'daten_flag': 'Flag of a data page without deleted rows.',
    'index_seite': 'Every table starts with an index page that has flag 0x64 and no rows; an empty table is that one page.',
    'ext_zeilen': 'The reference holds rows here; they are not constant between exports and are not copied (written empty, device experiment).',
    'leer_benutzer': 'The reference holds user data here; the table is written empty.',
    'zeile_vorlage': 'Row template of the live history row: slot 0, row fields below zeroed. Written once per export.',
    'zaehler_feld': 'Differs between two exports; equals the number of track rows in the reference (unverified guess).',
    'datum_feld': 'ASCII date, YYYY-MM-DD, differs between exports.',
    'unbekannt_je_db': 'Constant inside one database, different between two databases: not a format constant, the writer picks one value.',
    'pfad_regel': 'artwork path: /PIONEER/Artwork/%05d/a%d.jpg with %05d = id // 20 + 1',
    'heap_hinweis': 'String pointers are relative to the row start; the 21 strings follow in slot order.',
    'index_form': 'entry = (data page index << 3) | low bits',
    'anlz_kopf': 'Header words: u32, or u16 when the header length is not a multiple of 4. Words 0 to 2 (tag, header length, section length) omitted.',
    'anlz_pmai': 'PMAI: the second word is the file size and the step to the next section is the header length.',
    'wellen_hinweis': 'Wave section facts, measured on the reference; maxima are per byte position over all .EXT and .2EX files, numbers only.',
    'pwv3_byte': 'PWV3 byte: (whiteness << 5) | height, height 0..31, whiteness 0..7.',
    'pwv5_wort': 'PWV5 word, u16 big-endian: red bits 15..13 (low band), green 12..10 (mid), blue 9..7 (high), height 6..2, bits 1..0 unused.',
    'pwv4_spalte': 'PWV4 column, 6 bytes: b0 and b1 whiteness (formula not derived), b2 lower half band, b3 low, b4 mid, b5 high.',
    'pwv7_eintrag': 'PWV7 entry, 3 bytes in the order of baender, 7 bits used; the public text names another order, the measurement wins.',
    'pwv6_eintrag': 'PWV6 entry, 3 bytes in the order of baender, 0..127 on a different non-linear scale than PWV7.',
}
FESTE_NAMEN = re.compile(r'^[a-z][a-z0-9_]*$|^0x[0-9a-f]+$|^[0-9a-f]+$|^(export|exportExt)\.pdb$|^P[A-Z0-9]{3}(#\d)?$|^\.(DAT|EXT|2EX)$')


def lade(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(ORAKEL, name + '.py'))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def hexa(v):
    return '0x%02x' % v


# ---------------------------------------------------------------- PDB

def seitenkopf_werte(buf, tabellen, psz):
    """Distinct u16 values at 0x20..0x27 of data pages and index pages (capped), page header words that are not counters."""
    daten, index = collections.defaultdict(set), collections.defaultdict(set)
    for t in tabellen:
        for s in t['seiten']:
            po = s['seite'] * psz
            ziel = index if s['flags'] & 0x40 else daten
            for o in range(0x20, 0x28, 2):
                ziel[o].add(struct.unpack('<H', buf[po + o:po + o + 2])[0])
    def fasse(d):
        # a value that is neither small nor one of the two format constants may be a size of the owner's data: not recorded
        def klein(v):
            return len(v) <= 4 and all(x < 0x80 or x in (0x03EC, 0x1FFF) for x in v)
        return {hexa(o): ([hexa(x) if x < 256 else '0x%04x' % x for x in sorted(v)] if klein(v) else 'variabel') for o, v in sorted(d.items())}
    return {'daten': fasse(daten), 'index': fasse(index)}


def index_form(buf, psz, index, daten):
    """Form of the entries of an index page: whether it has any, what they point at, which low bits they carry. No entry values, no counts."""
    kapazitaet = (psz - 20 - 0x3C) >> 2
    po = index['seite'] * psz
    eintraege = [struct.unpack('<I', buf[po + 0x3C + 4 * i:po + 0x40 + 4 * i])[0] for i in range(kapazitaet)]
    belegt = [e for e in eintraege if e != 0x1FFFFFF8]
    seiten = {s['seite'] for s in daten}
    if not belegt:
        return {'eintraege': False}
    return {'eintraege': True, 'form': TEXTE['index_form'], 'low_bits': sorted({e & 7 for e in belegt}),
            'zeigt_auf_datenseiten': all((e >> 3) in seiten for e in belegt), 'alle_datenseiten': {e >> 3 for e in belegt} == seiten,
            'kapazitaet': kapazitaet}


def tabellen_beschreiben(buf, kopf, tabellen, art_von, ext):
    psz = kopf['seitengroesse']
    aus, regel_gilt = [], True
    zeigerregel = True
    for k, t in enumerate(tabellen):
        if t['erste'] != 2 * k + 1:
            zeigerregel = False
        daten = [s for s in t['seiten'] if not s['flags'] & 0x40]
        index = [s for s in t['seiten'] if s['flags'] & 0x40]
        zeilen = sum(s['gezaehlt'] for s in daten)
        art = art_von[t['typ']]
        for s in daten:
            if (s['flags'] == 0x34) != (s['vergeben'] != s['gezaehlt']):
                regel_gilt = False
        if len(index) != 1 or index[0]['seite'] != t['erste']:
            raise SystemExit('table %d does not open with exactly one index page' % t['typ'])
        if art == 'leer' and zeilen == 0 and (len(t['seiten']) != 1 or t['leer'] != 2 * k + 2):
            raise SystemExit('empty table %d is not the one-page form' % t['typ'])
        if art == 'konstant' and zeilen == 0:
            raise SystemExit('constant table %d has no rows' % t['typ'])
        eintrag = {'typ': t['typ'], 'art': art, 'index_flag': hexa(index[0]['flags']),
                   'daten_flags': sorted({hexa(s['flags']) for s in daten})}
        eintrag['index'] = index_form(buf, psz, index[0], daten)
        if art == 'leer' and zeilen > 0:
            eintrag['referenz_hat_zeilen'] = True
            eintrag['hinweis'] = TEXTE['ext_zeilen'] if ext else TEXTE['leer_benutzer']
            if ext:
                eintrag['referenz_zeilen'] = zeilen   # allowed by the plan: structure note for exportExt types 3 and 7 only
        aus.append(eintrag)
    return aus, regel_gilt, zeigerregel


def string_laenge(b, o):
    return (b[o] >> 1) if b[o] & 1 else struct.unpack('<H', b[o + 1:o + 3])[0]


def konstante_zeilen(buf, typ, offsets):
    """Exact row bytes (no stale heap bytes) of a constant table, as hex strings in table order."""
    aus = []
    for o in offsets:
        if typ == 0x06:
            n = 8 + string_laenge(buf, o + 8)
        elif typ == 0x10:
            n = 4 + string_laenge(buf, o + 4)
        elif typ in (0x11, 0x12):
            n = 8
        else:
            raise SystemExit('no row form for table %d' % typ)
        n = (n + 3) & ~3
        aus.append(buf[o:o + n].hex())
    return aus


def historie_vorlage(buf, o):
    """The live row of the history table with its variable fields neutralised (index shift, counter, date)."""
    zeile = bytearray(buf[o:o + 0x28])
    zeile[2:4] = b'\x00\x00'
    zeile[4:8] = b'\x00\x00\x00\x00'
    if zeile[0x0C] != 0x17 or not re.match(rb'^\d{4}-\d\d-\d\d$', bytes(zeile[0x0D:0x17])):
        raise SystemExit('history row does not have the date at 0x0d')
    zeile[0x0D:0x17] = b'0000-00-00'
    return zeile.hex()


def track_zeile(buf, orakel, nach, psz):
    tr = orakel.tracks_lesen(buf, nach[0x00], psz)
    if not tr:
        raise SystemExit('the reference has no track rows')

    def konstant(name):
        werte = {z['felder'][name] for z in tr}
        return werte.pop() if len(werte) == 1 else None

    formen = collections.defaultdict(set)
    for z in tr:
        for name, roh in z['roh'].items():
            if roh:
                formen[name].add('kurz' if roh[0] & 1 else hexa(roh[0]))
            else:
                formen[name].add('fehlt')
    reihenfolge = {tuple(sorted(range(21), key=lambda i: z['string_offsets'][i])) for z in tr}
    erste = {min(z['string_offsets']) for z in tr}
    if len(reihenfolge) != 1 or erste != {0x88}:
        raise SystemExit('track rows do not share one string order and heap start')
    slot_ok = all(z['felder']['index_shift'] % 0x20 == 0 for z in tr)
    return {
        'subtype': hexa(konstant('subtype')),
        'skalare': [{'name': n, 'offset': hexa(o), 'form': {'<B': 'u8', '<H': 'u16', '<I': 'u32'}[c]} for n, o, c in orakel.TRACK_SKALARE],
        'string_zeiger': {'offset': hexa(orakel.STRING_OFFSETS), 'anzahl': 21, 'breite': 2, 'erster_string': hexa(0x88),
                          'hinweis': TEXTE['heap_hinweis']},
        'string_slots': list(orakel.TRACK_STRINGS),
        'string_formen': {n: sorted(v) for n, v in formen.items()},
        'index_shift_regel': 'slot * 0x20' if slot_ok else 'variabel',
        'konstanten': {
            'bitmask': '0x%08x' % konstant('bitmask'),
            'offset_magic': konstant('offset_magic'), 'unknown5': konstant('unknown5'),
            'color_id': konstant('color_id'), 'disc_number': konstant('disc_number'), 'play_count': konstant('play_count'),
            'original_artist_id': konstant('original_artist_id'),
        },
        'je_datenbank_konstant': {'felder': ['unknown3', 'unknown4'], 'wert_referenz': [konstant('unknown3'), konstant('unknown4')],
                                  'hinweis': TEXTE['unbekannt_je_db']},
    }


def zeilenformen(buf, orakel, nach, psz):
    """Row forms of the filled tables, verified over every row of the reference."""
    def pruefe(typ, f):
        return all(f(o) for o in orakel.zeilen_von(nach[typ]))

    u32, u16 = orakel.u32, orakel.u16
    ok = {
        0x01: pruefe(0x01, lambda o: orakel.devsql_string(buf, o + 4)[1] > o + 4),
        0x04: pruefe(0x04, lambda o: orakel.devsql_string(buf, o + 4)[1] > o + 4),
        0x05: pruefe(0x05, lambda o: u32(buf, o) == u32(buf, o + 4)),
        0x0D: pruefe(0x0D, lambda o: orakel.devsql_string(buf, o + 4)[0] == '/PIONEER/Artwork/%05d/a%d.jpg' % (u32(buf, o) // 20 + 1, u32(buf, o))),
        0x08: pruefe(0x08, lambda o: u32(buf, o) > 0 and u32(buf, o + 4) > 0 and u32(buf, o + 8) > 0),
    }
    if not all(ok.values()):
        raise SystemExit('a row form does not hold over every row: %s' % ok)
    kuenstler_sub = sorted({hexa(u16(buf, o)) for o in orakel.zeilen_von(nach[0x02])})
    alben_sub = sorted({hexa(u16(buf, o)) for o in orakel.zeilen_von(nach[0x03])})
    baum = orakel.zeilen_von(nach[0x07])
    return {
        '0x01': {'name': 'genre', 'felder': [{'name': 'id', 'offset': '0x00', 'form': 'u32'}, {'name': 'name', 'offset': '0x04', 'form': 'string'}]},
        '0x02': {'name': 'artist', 'subtypes': kuenstler_sub,
                 'felder': [{'name': 'subtype', 'offset': '0x00', 'form': 'u16'}, {'name': 'index_shift', 'offset': '0x02', 'form': 'u16'},
                            {'name': 'id', 'offset': '0x04', 'form': 'u32'}, {'name': 'marker', 'offset': '0x08', 'form': 'u8', 'wert': 3},
                            {'name': 'name_nah', 'offset': '0x09', 'form': 'u8'},
                            {'name': 'name_fern', 'offset': '0x0a', 'form': 'u16', 'nur_wenn': 'subtype & 4'}]},
        '0x03': {'name': 'album', 'subtypes': alben_sub,
                 'felder': [{'name': 'subtype', 'offset': '0x00', 'form': 'u16'}, {'name': 'index_shift', 'offset': '0x02', 'form': 'u16'},
                            {'name': 'unbekannt', 'offset': '0x04', 'form': 'u32'}, {'name': 'artist_id', 'offset': '0x08', 'form': 'u32'},
                            {'name': 'id', 'offset': '0x0c', 'form': 'u32'}, {'name': 'unbekannt_2', 'offset': '0x10', 'form': 'u32'},
                            {'name': 'marker', 'offset': '0x14', 'form': 'u8', 'wert': 3}, {'name': 'name_nah', 'offset': '0x15', 'form': 'u8'},
                            {'name': 'name_fern', 'offset': '0x16', 'form': 'u16', 'nur_wenn': 'subtype & 4'}]},
        '0x04': {'name': 'label', 'felder': [{'name': 'id', 'offset': '0x00', 'form': 'u32'}, {'name': 'name', 'offset': '0x04', 'form': 'string'}]},
        '0x05': {'name': 'key', 'felder': [{'name': 'id', 'offset': '0x00', 'form': 'u32'}, {'name': 'id2', 'offset': '0x04', 'form': 'u32',
                                                                                           'regel': 'equals id'},
                                           {'name': 'name', 'offset': '0x08', 'form': 'string'}]},
        '0x07': {'name': 'playlist_tree',
                 'felder': [{'name': 'eltern', 'offset': '0x00', 'form': 'u32'}, {'name': 'unbekannt', 'offset': '0x04', 'form': 'u32'},
                            {'name': 'sort', 'offset': '0x08', 'form': 'u32'}, {'name': 'id', 'offset': '0x0c', 'form': 'u32'},
                            {'name': 'ordner', 'offset': '0x10', 'form': 'u32'}, {'name': 'name', 'offset': '0x14', 'form': 'string'}],
                 'wurzel_eltern': sorted({u32(buf, o) for o in baum} & {0})},
        '0x08': {'name': 'playlist_entry', 'felder': [{'name': 'eintrag', 'offset': '0x00', 'form': 'u32'},
                                                      {'name': 'track_id', 'offset': '0x04', 'form': 'u32'},
                                                      {'name': 'playlist_id', 'offset': '0x08', 'form': 'u32'}]},
        '0x0d': {'name': 'artwork', 'felder': [{'name': 'id', 'offset': '0x00', 'form': 'u32'}, {'name': 'pfad', 'offset': '0x04', 'form': 'string'}],
                 'pfad_regel': TEXTE['pfad_regel']},
    }


def schluessel_notation(buf, orakel, nach):
    namen = [orakel.devsql_string(buf, o + 8)[0] for o in orakel.zeilen_von(nach[0x05])]
    camelot = [n for n in namen if re.match(r'^\d{1,2}[AB]$', n)]
    klassisch = [n for n in namen if re.match(r'^[A-G][#b]?m?$', n)]
    if namen and 4 * len(camelot) >= 3 * len(namen):
        return 'camelot'
    if namen and 4 * len(klassisch) >= 3 * len(namen):
        return 'klassisch'
    return 'gemischt' if namen else 'keine'


def pdb_teil(pioneer):
    orakel = lade('pdb_orakel')
    ordner = os.path.join(pioneer, 'rekordbox')
    dateien = {}
    export = None
    for name, art in (('export.pdb', ART_EXPORT), ('exportExt.pdb', ART_EXT)):
        with open(os.path.join(ordner, name), 'rb') as f:
            buf = f.read()
        kopf, tabellen = orakel.tabellen_lesen(buf)
        psz = kopf['seitengroesse']
        ext = name == 'exportExt.pdb'
        for t in tabellen:
            if t['typ'] not in art:
                raise SystemExit('%s has an unexpected table type %d' % (name, t['typ']))
        beschreibung, regel_gilt, zeigerregel = tabellen_beschreiben(buf, kopf, tabellen, art, ext)
        nach = {t['typ']: t for t in tabellen}
        for b in beschreibung:
            if b['art'] == 'konstant':
                typ = b['typ']
                offs = orakel.zeilen_von(nach[typ])
                if typ == 0x13:
                    live = [o for o in offs]
                    if len(live) != 1:
                        raise SystemExit('the history table must hold exactly one live row')
                    b['zeile_vorlage'] = historie_vorlage(buf, live[0])
                    b['hinweis'] = TEXTE['zeile_vorlage']
                    b['variable_felder'] = [{'name': 'index_shift', 'offset': '0x02', 'form': 'u16', 'regel': 'slot * 0x20'},
                                            {'name': 'zaehler', 'offset': '0x04', 'form': 'u32', 'hinweis': TEXTE['zaehler_feld']},
                                            {'name': 'datum', 'offset': '0x0d', 'laenge': 10, 'hinweis': TEXTE['datum_feld']}]
                    b['zeilen'] = 1
                else:
                    zeilen = konstante_zeilen(buf, typ, offs)
                    b['zeilen'] = len(zeilen)
                    b['zeilen_hex'] = zeilen
        teil = {'kopf': {'seitengroesse': kopf['seitengroesse'], 'erstes_wort': kopf['erstes_wort'], 'unbekannt': kopf['unbekannt'],
                         'tabellen': kopf['tabellen']},
                'tabellen': beschreibung, 'zeiger_regel_gilt': zeigerregel, 'flag_regel_gilt': regel_gilt,
                'seitenkopf': seitenkopf_werte(buf, tabellen, psz)}
        dateien[name] = teil
        if not ext:
            export = (buf, nach, psz)
    buf, nach, psz = export
    return {
        'kopf': {'seitengroesse': 4096, 'tabellenzeiger_ab': hexa(0x1C), 'zeiger_bytes': 16, 'zeiger': TEXTE['zeiger'],
                 'datenseite_kopf': 40, 'index_seite': TEXTE['index_seite'], 'flag_regel': TEXTE['flag_regel'],
                 'daten_flag': '0x24', 'luecken_flag': '0x34'},
        'dateien': dateien,
        'track_zeile': track_zeile(buf, orakel, nach, psz),
        'zeilenformen': zeilenformen(buf, orakel, nach, psz),
        'schluessel_notation': schluessel_notation(buf, orakel, nach),
    }


# ---------------------------------------------------------------- ANLZ

def anlz_teil(pioneer):
    orakel = lade('anlz_orakel')
    wurzel = os.path.join(pioneer, 'USBANLZ')
    arten = {'.DAT': {}, '.EXT': {}, '.2EX': {}}
    karten = {e: collections.Counter() for e in arten}
    wvc = collections.Counter()
    for pfad, _, namen in os.walk(wurzel):
        for n in sorted(namen):
            endung = os.path.splitext(n)[1]
            if endung not in arten or not n.startswith('ANLZ0000'):
                continue
            with open(os.path.join(pfad, n), 'rb') as f:
                d = f.read()
            liste, am_ende = orakel.sektionen(d)
            if not am_ende:
                raise SystemExit('an ANLZ file does not end on its section chain')
            karten[endung][tuple(t for _, t, _, _ in liste)] += 1
            zaehler = collections.Counter()
            for off, tag, kopf, laenge in liste:
                zaehler[tag] += 1
                schluessel = '%s#%d' % (tag, zaehler[tag])
                eintrag = arten[endung].setdefault(schluessel, {'tag': tag, 'kopf_laenge': collections.Counter(), 'laenge': collections.Counter(),
                                                                'woerter': collections.defaultdict(collections.Counter)})
                eintrag['kopf_laenge'][kopf] += 1
                eintrag['laenge'][laenge] += 1
                woerter = orakel.kopf_woerter(d, off, kopf)
                breite = 4 if kopf % 4 == 0 else 2
                for i, w in enumerate(woerter):
                    if i * breite >= 12:
                        eintrag['woerter'][(i * breite, breite)][w] += 1
                if tag == 'PWVC':
                    wvc[(orakel.u16(d, off + 14), orakel.u16(d, off + 16), orakel.u16(d, off + 18))] += 1
    aus = {}
    for endung, d in arten.items():
        abschnitte = []
        for schluessel, e in d.items():
            kopf_laenge = e['kopf_laenge']
            woerter = []
            for (offset, breite), zaehler in sorted(e['woerter'].items()):
                if offset == 8 and e['tag'] == 'PMAI':
                    continue
                if len(zaehler) == 1:
                    woerter.append({'offset': hexa(offset), 'breite': breite, 'wert': '0x%0*x' % (breite * 2, next(iter(zaehler)))})
                else:
                    top = sorted(zaehler.items(), key=lambda x: (-x[1], x[0]))[0][0]
                    eintrag_w = {'offset': hexa(offset), 'breite': breite, 'variabel': True}
                    if schluessel == 'PMAI#1':   # the only variable word whose usual value is a format fact, not a size of the owner's data
                        eintrag_w['haeufigster'] = '0x%0*x' % (breite * 2, top)
                    woerter.append(eintrag_w)
            abschnitte.append({'abschnitt': schluessel, 'tag': e['tag'], 'kopf_laenge': next(iter(kopf_laenge)) if len(kopf_laenge) == 1 else 'variabel',
                               'laenge': next(iter(e['laenge'])) if len(e['laenge']) == 1 else 'variabel', 'woerter': woerter})
        reihenfolge = [list(k) for k, _ in sorted(karten[endung].items(), key=lambda x: (-x[1], x[0]))]
        aus[{'.DAT': 'dat', '.EXT': 'ext', '.2EX': 'ex2'}[endung]] = {'karten': reihenfolge, 'abschnitte': abschnitte}
    aus['hinweis'] = TEXTE['anlz_kopf']
    aus['pmai'] = TEXTE['anlz_pmai']
    haeufigster = sorted(wvc.items(), key=lambda x: (-x[1], x[0]))[0][0]
    aus['pwvc_haeufigstes_tripel'] = list(haeufigster)
    aus['wellen'] = wellen_teil(pioneer, orakel)
    return aus


def wellen_teil(pioneer, orakel):
    """The measured facts of the detail and color waveforms: layouts as script-owned text, maxima per byte position as numbers."""
    breite = {'PWV4': 6, 'PWV6': 3, 'PWV7': 3}
    maxima = {t: [0] * n for t, n in breite.items()}
    for pfad, _, namen in os.walk(os.path.join(pioneer, 'USBANLZ')):
        for n in sorted(namen):
            if os.path.splitext(n)[1] not in ('.EXT', '.2EX') or not n.startswith('ANLZ0000'):
                continue
            with open(os.path.join(pfad, n), 'rb') as f:
                d = f.read()
            liste, am_ende = orakel.sektionen(d)
            if not am_ende:
                raise SystemExit('an ANLZ file does not end on its section chain')
            for off, tag, kopf, laenge in liste:
                if tag not in breite:
                    continue
                nutz = d[off + kopf:off + laenge]
                if len(nutz) % breite[tag]:
                    raise SystemExit('a %s payload is not a whole number of entries' % tag)
                for i in range(breite[tag]):
                    maxima[tag][i] = max(maxima[tag][i], max(nutz[i::breite[tag]], default=0))
    return {'hinweis': TEXTE['wellen_hinweis'], 'baender': ['low', 'mid', 'high'], 'pwv3_byte': TEXTE['pwv3_byte'],
            'pwv5_wort': TEXTE['pwv5_wort'], 'pwv4_spalte': TEXTE['pwv4_spalte'], 'pwv7_eintrag': TEXTE['pwv7_eintrag'],
            'pwv6_eintrag': TEXTE['pwv6_eintrag'], 'maxima': {t.lower(): v for t, v in maxima.items()}}


# ---------------------------------------------------------------- document, guard, output

def pruefe_ausgabe(obj, pfad='$'):
    """Refuses any string that is not hex, a fixed identifier or a text of this script."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            if not isinstance(k, str) or not FESTE_NAMEN.match(k):
                raise SystemExit('refused key %r at %s' % (k, pfad))
            pruefe_ausgabe(v, pfad + '.' + k)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            pruefe_ausgabe(v, '%s[%d]' % (pfad, i))
    elif isinstance(obj, str):
        if obj in TEXTE.values() or FESTE_NAMEN.match(obj) or obj in ('slot * 0x20', 'subtype & 4', 'equals id') or obj.startswith('0x'):
            return
        raise SystemExit('refused string %r at %s' % (obj, pfad))


def dokument(pioneer):
    doc = {'format': 1, 'zweck': TEXTE['zweck'], 'pdb': pdb_teil(pioneer), 'anlz': anlz_teil(pioneer)}
    pruefe_ausgabe(doc)
    return doc


def ordner_finden(arg):
    for kandidat in (arg, os.path.join(arg, 'PIONEER')):
        if os.path.isfile(os.path.join(kandidat, 'rekordbox', 'export.pdb')):
            return kandidat
    raise SystemExit('no rekordbox/export.pdb under the given folder')


def dumpe(v, tiefe=0):
    """JSON with one line per leaf-only object or list, so the file stays reviewable."""
    ein = '  ' * (tiefe + 1)
    if isinstance(v, (dict, list)) and v and len(json.dumps(v)) <= 150:
        return json.dumps(v)
    if isinstance(v, dict):
        if not v:
            return '{}'
        return '{\n' + ',\n'.join('%s%s: %s' % (ein, json.dumps(k), dumpe(x, tiefe + 1)) for k, x in v.items()) + '\n' + '  ' * tiefe + '}'
    if isinstance(v, list):
        if not v:
            return '[]'
        return '[\n' + ',\n'.join(ein + dumpe(x, tiefe + 1) for x in v) + '\n' + '  ' * tiefe + ']'
    return json.dumps(v)


def main(argv):
    args = [a for a in argv if not a.startswith('--')]
    if len(args) != 1:
        sys.stderr.write('usage: reference_struktur.py [--pruefen] <PIONEER folder>\n')
        return 2
    text = dumpe(dokument(ordner_finden(args[0]))) + '\n'
    if '--pruefen' in argv:
        with open(STANDARD, encoding='utf-8') as f:
            vorhanden = f.read()
        if vorhanden == text:
            sys.stdout.write('equal\n')
            return 0
        sys.stdout.write('different\n')
        return 1
    sys.stdout.write(text)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
