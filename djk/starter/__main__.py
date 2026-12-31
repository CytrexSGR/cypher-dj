"""djk-starter: gives a fresh HOME something to play. Return 0 all done, 2 usage, 4 done with skipped steps."""
from __future__ import annotations

import argparse
import os
import sqlite3
import sys
from pathlib import Path

from . import storage as ablage, demo, factory_loops, graphs as graphen, kits, loops, bar_render as takt_render
from .tools import WerkzeugFehlt

DJK = Path(__file__).resolve().parents[1]
STUFEN = ("graphen", "kits", "loops", "demo", "marschbefehl", "bibliothek")   # a run without --nur
ON_REQUEST = ("loopset",)   # takes minutes, so only with --nur: a start or the first-start guide must never wait for it


def stufe_marschbefehl(instanz: str = "") -> int:
    """The second starter project and its live set (marschbefehl/); imported here because it needs numpy only when asked for."""
    from .marschbefehl import install
    return install.stage(instanz)


def stufe_loopset() -> int:
    """The loop set of the Marschbefehl starter, rendered on this machine."""
    from .marschbefehl import install
    return install.loop_set_stage()


def stufe_graphen() -> int:
    ordner = graphen.graphen_ordner()
    r = graphen.installiere_graphen(graphen.quellen_der_beispiele(DJK), ordner)
    for name in r["neu"]:
        print(f"installed {name}")
    for name in r["updated"]:
        print(f"updated {name}")
    for name in r["behalten"]:
        print(f"kept {name}")
    for name in r["uebersprungen"]:
        print(f"skipped {name}: not a valid graph name", file=sys.stderr)
    rc = 0
    try:
        for n in graphen.installiere_proben(ordner):
            print(f"installed samples/{n}")
    except WerkzeugFehlt as e:
        print(e.hinweis, file=sys.stderr)
        rc = 4
    for n in graphen.installiere_phoenix(ordner):
        print(f"installed samples/{n}")
    # the acoustic key packs (VCSL, CC0) and the recorded drum kit (CC0) are built on this machine; offline they are skipped, the rest still works
    for installiere in (graphen.installiere_vcsl, graphen.installiere_drums):
        try:
            for n in installiere(ordner):
                print(f"installed samples/{n}")
        except WerkzeugFehlt as e:
            print(e.hinweis, file=sys.stderr)
            rc = 4
    return rc


def stufe_kits() -> int:
    wurzel = ablage.kit_ordner()
    try:
        r = kits.baue_kits(wurzel)
    except WerkzeugFehlt as e:
        print(e.hinweis, file=sys.stderr)
        return 4
    for name, was in r.items():
        if was != "beschaedigt":  # the reason was printed on stderr by baue_kits
            print(f"{'installed' if was == 'neu' else 'kept'} kit {name}")
    try:  # the sounds of a new TAKT-16; a checkout with the files renders nothing
        for name in takt_render.ergaenze():
            print(f"installed drum machine kit {name}")
    except WerkzeugFehlt as e:
        print(e.hinweis, file=sys.stderr)
        return 4
    return 4 if "beschaedigt" in r.values() else 0


def stufe_loops(instanz: str = "") -> int:
    rc = 0
    # the loops of the instruments (cargo), one of every factory break (rubberband), then the factory loops (cargo): a missing tool
    # stops only its own part
    for baue in (loops.baue_loops, loops.baue_break_loops, factory_loops.baue):
        try:
            r = baue(loops.loop_ordner(instanz))
        except WerkzeugFehlt as e:
            print(e.hinweis, file=sys.stderr)
            rc = 4
            continue
        for name, was in r.items():
            if was != "beschaedigt":  # the reason was printed on stderr
                print(f"{'installed' if was == 'neu' else 'kept'} loop {name}")
        if "beschaedigt" in r.values():
            rc = 4
    return rc


def stufe_demo(instanz: str = "") -> int:
    was = demo.kopiere_demo(demo.projekt_wurzel(instanz))
    print(f"{'installed' if was == 'neu' else 'kept'} project demo")
    return 0


def stufe_bibliothek() -> int:
    """The generated sounds become a library root and the catalog is built. A catalog of another program at the target
    (on the maker's machine: the private one) is left alone, config included, and the step still counts as done."""
    from bibliothek import catalog_build as katalog_bau
    from bibliothek.config import Konfig, KonfigFehler, Wurzel, katalog_ziel, lies_konfig, schreibe_konfig
    from bibliothek.features import MerkmalCache

    klaenge = loops._wav_ordner().parent
    ziel = katalog_ziel(os.environ)
    kept = "kept the existing catalog (built by another program)"
    if katalog_bau.eigener_katalog(ziel)[0] is False:
        print(kept)
        return 0
    if not klaenge.is_dir():
        print(f"no starter sounds in {klaenge} yet: run djk-starter --nur kits --nur loops first", file=sys.stderr)
        return 4
    try:
        k = lies_konfig()
        echt = os.path.realpath(klaenge)
        if not any(os.path.realpath(w.pfad) == echt or os.path.realpath(w.pfad) in Path(echt).parents
                   for w in k.wurzeln):
            schreibe_konfig(Konfig(1, [*k.wurzeln, Wurzel(klaenge, "auto")]))
            print(f"added library folder {klaenge}")
            k = lies_konfig()
    except KonfigFehler as e:
        print(f"{e}; library step skipped", file=sys.stderr)
        return 4
    cache = MerkmalCache()
    try:
        r = katalog_bau.baue(ziel, k, cache, False, lambda n: print(f"scanned {n} files", file=sys.stderr, flush=True))
    except katalog_bau.FremderKatalog:
        print(kept)
        return 0
    except katalog_bau.WurzelFehlt as e:
        print(f"library folder missing: {e.pfad}; run djk-bibliothek bauen --ohne-fehlende or djk-bibliothek weg <folder>",
              file=sys.stderr)
        return 4
    except WerkzeugFehlt as e:
        print(e.hinweis, file=sys.stderr)
        return 4
    except katalog_bau.LeererBau as e:
        print(f"{e}; the existing catalog is kept (drive unplugged? run djk-bibliothek bauen --leer-erlaubt to empty it)",
              file=sys.stderr)
        return 4
    except katalog_bau.ZielNichtSchreibbar as e:
        print(f"{e}; set CYPHERDJ_KATALOG to a file on another file system", file=sys.stderr)
        return 4
    except (OSError, sqlite3.Error) as e:  # target folder not writable, disk full, ...: nothing was put at the target
        print(f"cannot build the catalog at {ziel}: {e}; library step skipped", file=sys.stderr)
        return 4
    finally:
        cache.schliessen()
    z = r.zeilen
    print(f"built {r.ziel}: {z['track']} track, {z['loop']} loop, {z['oneshot']} oneshot")
    return 0


# Fail closed (first start guide, 2026-12-14): a run for a test instance must never fall back to the owner's places. The stages that write into
# a place the table gives each instance its own (the graph folder, the library: sources, catalog, feature cache, home) need the instance and, for the
# library, the instance's own paths in the environment (djk/ui/paths.ts katalogUmgebung). Kits and loops are core kinds that stay shared by design
# (the core reads the one real kit folder); loops and the demo take the instance by argument. The loop set of the marschbefehl starter lies in
# a folder the table gives each instance its own: the step that writes it and the one that looks for it need the instance too.
_INSTANZ_PFLICHT = {
    "graphen": (),
    "marschbefehl": (),
    "loopset": (),
    "bibliothek": ("CYPHERDJ_KATALOG", "CYPHERDJ_BIBLIOTHEK_KONFIG", "CYPHERDJ_BIBLIOTHEK_CACHE", "CYPHERDJ_HEIM"),
}


def fehlende_instanz_umwelt(stufe: str, instanz: str, env=None) -> list[str]:
    """Names missing in `env` for `stufe` of a test instance; empty for the owner (instanz "") and for stages without a rule."""
    if instanz == "" or stufe not in _INSTANZ_PFLICHT:
        return []
    env = os.environ if env is None else env
    fehlt = [] if env.get("CYPHERDJ_INSTANZ", "") == instanz else ["CYPHERDJ_INSTANZ"]
    return fehlt + [n for n in _INSTANZ_PFLICHT[stufe] if not env.get(n)]


UMGESETZT = {"graphen": stufe_graphen, "kits": stufe_kits, "loops": stufe_loops, "demo": stufe_demo, "marschbefehl": stufe_marschbefehl,
             "loopset": stufe_loopset, "bibliothek": stufe_bibliothek}


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] == "werkpaket":  # the CC0 work pack: its own options, see werkpaket.py
        from . import werkpaket
        return werkpaket.main(argv[1:])
    if argv and argv[0] == "kernauswahl":  # the two best factory presets per genre family and role, plus listening phrases
        from . import kernauswahl
        return kernauswahl.main(argv[1:])
    p = argparse.ArgumentParser(prog="djk-starter", description="Install the starter pack into the user's folders.")
    p.add_argument("--nur", action="append", choices=STUFEN + ON_REQUEST, metavar="|".join(STUFEN + ON_REQUEST),
                   help=f"only this step (repeatable); default: all but {', '.join(ON_REQUEST)}, which takes minutes")
    p.add_argument("--instanz", default="", choices=[""] + list("abcdefghi"), metavar="a..i",
                   help="instance letter (accepted for symmetry with djk-start; the starter folders are shared; loops follow the instance)")
    p.add_argument("--pending", action="store_true", help=f"do nothing, print which of the steps on request ({', '.join(ON_REQUEST)}) is still to be done")
    a = p.parse_args(argv)
    if a.pending:
        from .marschbefehl import install
        if not fehlende_instanz_umwelt("loopset", a.instanz) and install.loop_set_missing():
            print("loopset")
        return 0
    stufen = a.nur or list(STUFEN)
    rc = 0
    for s in stufen:
        schritt = UMGESETZT.get(s)
        if schritt is None:
            print(f"step {s}: not available in this version", file=sys.stderr)
            continue
        fehlt = fehlende_instanz_umwelt(s, a.instanz)
        if fehlt:
            print(f"step {s}: refused for instance {a.instanz}: {', '.join(fehlt)} not set, so it would write into the owner's places "
                  "(start it from the page of the instance, or set them as djk/ui/paths.ts katalogUmgebung does)", file=sys.stderr)
            rc = max(rc, 4)
            continue
        rc = max(rc, schritt(a.instanz) if s in ("loops", "demo", "marschbefehl") else schritt())
    return rc


if __name__ == "__main__":
    sys.exit(main())
