"""Tool lookup for the starter: node, and the Rust examples of baukasten_dsp, built once per process."""
from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

DJK = Path(__file__).resolve().parents[1]
INSTRUMENTE = DJK / "instruments"
HINWEIS_CARGO = "cargo not usable: kits, loops and graph samples need the Rust toolchain (INSTALL.md section 1)"


class WerkzeugFehlt(Exception):
    """A tool a step needs is missing or does not run. `hinweis` says what to do, for stderr."""

    def __init__(self, werkzeug: str, hinweis: str):
        super().__init__(hinweis)
        self.werkzeug = werkzeug
        self.hinweis = hinweis


def node() -> str:
    """The node binary, the order of orte_node (djk/start/orte.sh): CYPHERDJ_NODE, the one the package brings (it is on no PATH), the system's."""
    own = DJK.parent / "node" / "bin" / "node"
    return os.environ.get("CYPHERDJ_NODE") or (str(own) if os.access(own, os.X_OK) else shutil.which("node") or "/usr/bin/node")


_GEBAUT: set[str] = set()  # crates whose examples were built in this process


def ziel_ordner() -> Path:
    return Path(os.environ.get("CARGO_TARGET_DIR") or INSTRUMENTE / "target")


def cargo_beispiel(name: str, paket: str = "baukasten_dsp") -> Path:
    """Path of the release example `name` of crate `paket` (default baukasten_dsp).

    The examples of a crate are built once per process: cargo is a no-op when they are current, and an
    existing binary from an older checkout would otherwise render with stale parameter ranges. Without
    a usable cargo an existing binary is still used."""
    pfad = ziel_ordner() / "release" / "examples" / name
    vorhanden = pfad.is_file() and os.access(pfad, os.X_OK)
    if paket in _GEBAUT and vorhanden:
        return pfad
    try:
        r = subprocess.run(["nice", "-n", "10", "cargo", "build", "--release", "-j6", "-p", paket,
                            "--examples"], cwd=INSTRUMENTE, capture_output=True, text=True)
    except (FileNotFoundError, OSError) as e:
        if vorhanden:
            return pfad
        raise WerkzeugFehlt("cargo", HINWEIS_CARGO) from e
    if r.returncode != 0:
        if vorhanden:
            return pfad
        ende = "\n".join((r.stderr or "").strip().splitlines()[-8:])  # cargo's own words, the end of them
        raise WerkzeugFehlt("cargo", HINWEIS_CARGO + (f"\ncargo said:\n{ende}" if ende else ""))
    _GEBAUT.add(paket)
    if not pfad.is_file():
        raise WerkzeugFehlt("cargo", HINWEIS_CARGO)
    return pfad
