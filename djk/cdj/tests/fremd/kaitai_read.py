"""Dumps a Kaitai parse of a Device Library file as compact JSON (test helper of suite cdj, never runtime).

    python3 -I kaitai_read.py pdb  <export.pdb | exportExt.pdb>     tables, row counts, track titles
    python3 -I kaitai_read.py anlz <ANLZ0000.DAT | .EXT | .2EX>     the section chain

The parsers are generated at image build time from the crate-digger specs (separate programs, not part of this repository) into the folder
named by CYPHERDJ_KAITAI; the kaitaistruct runtime is installed in the image. Exit 0 and JSON on stdout when the whole file parses, every row
included; exit 1 and one error line on stderr otherwise. A file is `exportExt.pdb` when its name says so (like rekordcrate's guess).
"""
import json
import os
import sys

PAGE_FLAG_INDEX = 0x40


def lade(modul):
    ordner = os.environ.get("CYPHERDJ_KAITAI", "")
    if not ordner or not os.path.isdir(ordner):
        raise RuntimeError("CYPHERDJ_KAITAI does not name a folder with the generated parsers")
    sys.path.insert(0, ordner)
    return __import__(modul)


def zahl(wert):
    """An enum member or a plain int (Kaitai keeps an unknown enum value as int) as int."""
    return int(wert)


def lies_pdb(pfad):
    from kaitaistruct import KaitaiStream

    ext = os.path.basename(pfad).lower().startswith("exportext")
    parser = lade("rekordbox_pdb")
    with open(pfad, "rb") as f:
        pdb = parser.RekordboxPdb(ext, KaitaiStream(f))
        max_seiten = os.path.getsize(pfad) // pdb.len_page + 1
        tabellen, titel = [], []
        for t in pdb.tables:
            typ = zahl(t.type_ext if ext else t.type)
            letzte = t.last_page.index
            seite = t.first_page.body
            seiten = zeilen = 0
            while True:
                seiten += 1
                if seiten > max_seiten:
                    raise ValueError(f"table {typ}: the page chain does not end (loop or broken next_page)")
                if seite.page_flags & PAGE_FLAG_INDEX == 0:
                    for gruppe in seite.row_groups:
                        for zeile in gruppe.rows:
                            if not zeile.present:
                                continue
                            inhalt = zeile.body_ext if ext else zeile.body
                            zeile._fetch_instances()
                            zeilen += 1
                            if not ext and typ == zahl(parser.RekordboxPdb.PageType.tracks):
                                titel.append(inhalt.title.body.text)
                if seite.page_index == letzte:
                    break
                seite = seite.next_page.body
            tabellen.append({"typ": typ, "seiten": seiten, "zeilen": zeilen})
        return {"werkzeug": "kaitai", "art": "pdb", "ext": ext, "seiten_groesse": pdb.len_page, "tabellen": tabellen, "titel": titel}


def lies_anlz(pfad):
    parser = lade("rekordbox_anlz")
    groesse = os.path.getsize(pfad)
    anlz = parser.RekordboxAnlz.from_file(pfad)
    anlz._fetch_instances()
    if anlz.len_file != groesse:
        raise ValueError(f"PMAI says the file has {anlz.len_file} bytes, it has {groesse}")
    abschnitte = []
    for s in anlz.sections:
        tag = (zahl(s.fourcc) & 0xFFFFFFFF).to_bytes(4, "big").decode("ascii", "replace")
        abschnitte.append({"tag": tag, "kopf_laenge": s.len_header, "laenge": s.len_tag})
    return {"werkzeug": "kaitai", "art": "anlz", "abschnitte": abschnitte}


def main(argv):
    if len(argv) != 3 or argv[1] not in ("pdb", "anlz"):
        print("usage: kaitai_read.py (pdb|anlz) <file>", file=sys.stderr)
        return 2
    try:
        ergebnis = (lies_pdb if argv[1] == "pdb" else lies_anlz)(argv[2])
    except Exception as e:  # any parse error is a verdict on the file, not a crash of the helper
        print(f"{type(e).__name__}: {e}", file=sys.stderr)
        return 1
    json.dump(ergebnis, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
