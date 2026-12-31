"""The shipped Cypher Modular graphs and their sample files, copied into the user's graph folder."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import ablage as tabelle  # the storage table package djk/ablage (absolute import; not the sibling module starter/storage.py)

from . import storage as ablage, tools as werkzeuge
from .tools import WerkzeugFehlt

GRAPH_NAME = re.compile(r"^[a-z0-9_-]{1,32}$")  # same rule as the page server (graphs.ts:18) and the core
PROBEN = ("orchester-schlag.f32", "orchester-schlag-schichten.f32", "feder-ir.f32",
          "space-raum.f32", "space-platte.f32", "space-halle.f32", "space-kammer.f32", "space-leer.f32")


def graphen_ordner() -> Path:
    """The core's graph folder from the storage table (CYPHERDJ_BK_ORDNER, empty counts as unset; graphs.ts)."""
    return tabelle.ordner("geraete")


def quellen_der_beispiele(djk: Path) -> list[Path]:
    """Every demos/*.json and demos/recipes/*.json of baukasten_dsp except MANIFEST.json, sorted."""
    wurzel = djk / "instruments" / "modular_dsp" / "demos"
    alle = sorted(wurzel.glob("*.json")) + sorted((wurzel / "recipes").glob("*.json"))
    return [p for p in alle if p.name != "MANIFEST.json"]


def schreibe_wenn_fehlt(daten: bytes, ziel: Path) -> bool:
    """Writes `daten` to `ziel` only when nothing is there (a broken link counts as there). Temporary sibling first,
    then an atomic hard link that fails if `ziel` appeared meanwhile. Returns True when written."""
    if os.path.lexists(ziel):
        return False
    ziel.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".starter-", dir=ziel.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(daten)
        umask = os.umask(0)  # mkstemp makes 0600: a copy gets the mode any new file would get
        os.umask(umask)
        os.chmod(tmp, 0o666 & ~umask)
        try:
            os.link(tmp, ziel)
        except FileExistsError:
            return False
        except OSError:  # no hard links on this file system: rename (the check above was the guard)
            os.replace(tmp, ziel)
        return True
    finally:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass


FACTORY_HASHES = Path(__file__).with_name("factory_graphs.json")   # {"<graph>": ["<sha256>", ...]}: what the releases shipped (djk/tools/factory_graphs.py)


def installiere_graphen(quellen: list[Path], ziel: Path, earlier: dict[str, list[str]] | None = None) -> dict[str, list[str]]:
    """Copies graphs that are absent in `ziel` and brings one up to date that a release shipped and nobody changed since (`earlier`, default
    FACTORY_HASHES). Any other existing file is kept whatever it contains. Graphs of a sample pack built on this machine follow their pack
    (installiere_vcsl, installiere_drums)."""
    earlier = json.loads(FACTORY_HASHES.read_text(encoding="utf-8")) if earlier is None else earlier
    with_pack = {k for m in (VCSL_MANIFEST, DRUMS_MANIFEST) for k in json.loads(m.read_text(encoding="utf-8")) if not k.startswith("_")}
    r: dict[str, list[str]] = {"neu": [], "updated": [], "behalten": [], "uebersprungen": []}
    for q in quellen:
        name = q.stem
        if q.suffix != ".json" or q.name == "MANIFEST.json" or not GRAPH_NAME.match(name):
            r["uebersprungen"].append(name)
            continue
        daten, z = q.read_bytes(), ziel / q.name
        if schreibe_wenn_fehlt(daten, z):
            r["neu"].append(name)
        elif name not in with_pack and z.is_file() and not z.is_symlink() and z.read_bytes() != daten and _sha256(z) in earlier.get(name, ()):
            ersetze_datei(daten, z)
            r["updated"].append(name)
        else:
            r["behalten"].append(name)
    return r


def installiere_proben(ziel: Path) -> list[str]:
    """Writes the three generated sample files into <ziel>/samples when absent; returns the names written.
    The generator (a cargo example) only runs when at least one file is missing."""
    samples = ziel / "samples"
    fehlend = [n for n in PROBEN if not os.path.lexists(samples / n)]
    if not fehlend:
        return []
    programm = werkzeuge.cargo_beispiel("erzeuge_probe")
    samples.mkdir(parents=True, exist_ok=True)
    ablage.raeume_tote(samples, re.compile(r"\.proben-(\d+)-.*"))
    neu: list[str] = []
    with tempfile.TemporaryDirectory(prefix=f".proben-{os.getpid()}-", dir=samples) as tmp:
        r = subprocess.run(["nice", "-n", "10", str(programm), tmp], capture_output=True, text=True)
        if r.returncode != 0:
            raise WerkzeugFehlt("erzeuge_probe", "sample generator failed: " + (r.stderr.strip() or f"exit {r.returncode}"))
        for n in fehlend:
            quelle = Path(tmp) / n
            if quelle.is_file() and schreibe_wenn_fehlt(quelle.read_bytes(), samples / n):
                neu.append(n)
    return neu


PHOENIX_ORDNER = Path(__file__).resolve().parents[1] / "instruments" / "modular_dsp" / "phoenix"


# sha256 of every earlier factory version of the shipped Phoenix files (git history): such a file in a sample folder is replaced by the
# current one, because it was never edited by its owner (2026-12-06: the files were retuned, they had played up to 8.5 cents sharp)
PHOENIX_ALTE_FABRIK = frozenset({
    "0b2a5123bdfc4c1d3095a6ecc3cfdeca1cb54d9cef16ab4504ce753a9a25ba7a",
    "7ea9b320b1f9a89570c50bfa307a084d9f916552ea2f998f242f806824a83cbd",
    "9a85467afc03d4b6906640e576a56e50a744669d27d516cba6fb59063eb8dea0",
    "aa0e57330e45a002d88a568f67ab36ffcce57a8c524e2af0211692ada4c9a4e5",
    "ade62ceb4980493b98abdc48e8609f40260e83a37f200b8f6503431855394ae3",
    "bf771f0035c5379848088d363460c7b186c4276e45eb985362d465841270db60",
    "c14c42bd795d4ac2648b1cbc78d9f1c4f115be7ce3054b769d88d010779561fc",
    "c81a9c821fb3d79620e98b7e9889fdb33c4b186de44dfc18554ea14788feba1c",
    "f112f053f5431c921c26f0393ed549180cd84768ad661fb9bbc5f22632a72c24",
})


def installiere_phoenix(ziel: Path) -> list[str]:
    """Copies every shipped Phoenix partial file (instruments/modular_dsp/phoenix/*.phx) into <ziel>/samples when absent, and over a file
    that is an earlier factory version (PHOENIX_ALTE_FABRIK); returns the names written. Any other existing file is kept."""
    neu: list[str] = []
    for q in sorted(PHOENIX_ORDNER.glob("*.phx")):
        z = ziel / "samples" / q.name
        if z.is_file() and _sha256(z) in PHOENIX_ALTE_FABRIK:
            z.write_bytes(q.read_bytes())
            neu.append(q.name)
        elif schreibe_wenn_fehlt(q.read_bytes(), z):
            neu.append(q.name)
    return neu


VCSL_BAUER = Path(__file__).resolve().parents[1] / "instruments" / "modular_dsp" / "build_vcsl_samples.py"
VCSL_MANIFEST = VCSL_BAUER.parent / "vcsl" / "packs.json"
DRUMS_BAUER = VCSL_BAUER.parent / "build_drums_loft.py"
DRUMS_MANIFEST = VCSL_BAUER.parent / "drums-loft" / "packs.json"


def _sha256(pfad: Path) -> str:
    h = hashlib.sha256()
    with open(pfad, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def _lade_bauer(pfad: Path, was: str):
    """A pack builder as a module (loaded by path; it needs numpy, scipy and soundfile, which djk/requirements.txt lists)."""
    spec = importlib.util.spec_from_file_location(pfad.stem, pfad)
    modul = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(modul)
    except ImportError as e:
        raise WerkzeugFehlt("python", f"{was} skipped: the sample builder needs numpy, scipy and soundfile ({e}); "
                                      "install djk/requirements.txt and run djk-starter again") from e
    return modul


def lade_vcsl_bauer():
    return _lade_bauer(VCSL_BAUER, "acoustic keys")


def lade_drums_bauer():
    return _lade_bauer(DRUMS_BAUER, "recorded drum kit")


def _graph_nach(ziel: Path, graphen_quelle: Path):
    """The follow-up after a pack was built: its graph from `graphen_quelle` over the installed one, so the zone table matches."""
    def graph_nach(datei: str) -> None:
        quelle = graphen_quelle / (Path(datei).stem + ".json")
        if quelle.is_file():
            ersetze_datei(quelle.read_bytes(), ziel / quelle.name)
    return graph_nach


def installiere_vcsl(ziel: Path, manifest: Path = VCSL_MANIFEST, lader=lade_vcsl_bauer,
                     graphen_quelle: Path = VCSL_BAUER.parent / "demos") -> list[str]:
    """The acoustic key packs (VCSL, CC0) in <ziel>/samples, the folder the graphs read; returns the names built now.
    Each pack built now brings its graph (`graphen_quelle/<name>.json`) over the installed one, so the zone table matches.
    The graph follows right after its own pack is installed, so a failure at a later pack leaves no new pack beside an old graph."""
    return baue_vcsl_packs(ziel / "samples", manifest, lader, nach_pack=_graph_nach(ziel, graphen_quelle))


def installiere_drums(ziel: Path, manifest: Path = DRUMS_MANIFEST, lader=lade_drums_bauer,
                      graphen_quelle: Path = DRUMS_BAUER.parent / "demos") -> list[str]:
    """The recorded drum kit pack (CC0) in <ziel>/samples and, when built now, its graph; like installiere_vcsl."""
    return baue_drums_packs(ziel / "samples", manifest, lader, nach_pack=_graph_nach(ziel, graphen_quelle))


def ersetze_datei(daten: bytes, ziel: Path) -> None:
    """Writes `daten` over `ziel` through a temporary sibling and an atomic rename."""
    ziel.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".starter-", dir=ziel.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(daten)
        umask = os.umask(0)
        os.umask(umask)
        os.chmod(tmp, 0o666 & ~umask)
        os.replace(tmp, ziel)
    finally:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass


def baue_vcsl_packs(samples: Path, manifest: Path = VCSL_MANIFEST, lader=lade_vcsl_bauer, nach_pack=None) -> list[str]:
    """Makes sure the five acoustic key packs are in `samples` with the sha256 of packs.json; returns the names built now.
    Nothing is stored in the repository: the builder downloads the source notes (CYPHERDJ_VCSL names a local copy),
    verifies source and result and installs atomically. Nothing to do (no imports, no network) when all packs are in place.
    Raises WerkzeugFehlt (offline, missing libraries, hash mismatch); the caller skips the acoustic keys and goes on.
    `nach_pack("<name>.f32")` runs right after each pack is installed, also when a later pack then fails."""
    return _baue_packs(samples, manifest, lader, nach_pack, "vcsl", "acoustic keys")


def baue_drums_packs(samples: Path, manifest: Path = DRUMS_MANIFEST, lader=lade_drums_bauer, nach_pack=None) -> list[str]:
    """The same for the recorded drum kit (CYPHERDJ_DRUMS names a local copy of the source recordings)."""
    return _baue_packs(samples, manifest, lader, nach_pack, "drums", "recorded drum kit")


def _baue_packs(samples: Path, manifest: Path, lader, nach_pack, werkzeug: str, was: str) -> list[str]:
    soll = {k: v["sha256"] for k, v in json.loads(manifest.read_text(encoding="utf-8")).items() if not k.startswith("_")}
    if all((samples / f"{n}.f32").is_file() and _sha256(samples / f"{n}.f32") == h for n, h in soll.items()):
        return []
    bauer = lader()
    samples.mkdir(parents=True, exist_ok=True)
    try:
        r = bauer.sorge_fuer_packs(str(samples), melde=lambda t: print(t, file=sys.stderr, flush=True),
                                   nach_pack=(lambda n: nach_pack(f"{n}.f32")) if nach_pack else None)
    except bauer.BauFehler as e:
        raise WerkzeugFehlt(werkzeug, f"{was} skipped: {e}") from e
    return [f"{n}.f32" for n, was_ in r.items() if was_ == "neu"]
