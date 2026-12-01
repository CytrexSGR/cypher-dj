"""node evaluation for pruefe_namenslisten, with an optional result cache.

The cache is off unless the caller passes a dict (the tests do; the command line and the gate checker do not). A key covers the
expression as written (`@@` not replaced), the node version and (path, bytes) of every file the expression imports, transitively.
An expression whose closure reads files itself (readFileSync, readFile(, a json import) is never cached."""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
from pathlib import Path

NICHT_CACHEN = re.compile(r"""readFileSync|readFile\(|type:\s*['"]json""")
_NODE_VERSION: str | None = None


def huelle(wurzel: Path, ausdruck: str) -> set[str]:
    """Relative paths of the files the expression imports, found by the same walk as Quelle._mit_importen (independent of its bookkeeping)."""
    gesehen: set[str] = set()

    def gehe(rel: str) -> None:
        if rel in gesehen:
            return
        gesehen.add(rel)
        pfad = wurzel / rel
        if pfad.suffix not in (".js", ".mjs", ".ts") or not pfad.is_file():
            return
        for spez in re.findall(r"""(?:from|import)\s*\(?\s*['"](\.{1,2}/[^'"]+)['"]""", pfad.read_text(encoding="utf-8")):
            gehe(Path(os.path.normpath(Path(rel).parent / spez)).as_posix())

    for rel in re.findall(r"@@/([^'\"]+)", ausdruck):
        gehe(rel)
    return gesehen


def schluessel(wurzel: Path, ausdruck: str) -> str | None:
    """Cache key of `ausdruck`, or None if it must not be cached. Call after the files were booked."""
    global _NODE_VERSION
    teile = []
    for rel in sorted(huelle(wurzel, ausdruck)):
        pfad = wurzel / rel
        teile.append((rel, pfad.read_bytes() if pfad.is_file() else b"\0missing"))
    if NICHT_CACHEN.search(ausdruck) or any(NICHT_CACHEN.search(b.decode("utf-8", "replace")) for _, b in teile):
        return None
    if _NODE_VERSION is None:
        _NODE_VERSION = subprocess.run(["node", "--version"], capture_output=True, text=True, timeout=20).stdout.strip()
    h = hashlib.sha256()
    for stueck in (ausdruck.encode(), _NODE_VERSION.encode(), *(x for t in teile for x in (t[0].encode(), t[1]))):
        h.update(len(stueck).to_bytes(8, "big") + stueck)
    return h.hexdigest()


def node_json(wurzel: Path, ausdruck: str, cache: dict | None, fehler: type[Exception]):
    """Evaluates the ES-module script in node and returns its JSON; raises `fehler` on a node or JSON failure."""
    key = schluessel(wurzel, ausdruck) if cache is not None else None
    if key is not None and key in cache:
        return json.loads(cache[key])
    r = subprocess.run(["node", "--input-type=module", "-e", ausdruck.replace("@@", wurzel.as_posix())],
                       capture_output=True, text=True, timeout=20)
    if r.returncode != 0:
        raise fehler(f"node-Auswertung fehlgeschlagen (Exit {r.returncode}): {r.stderr.strip()[:600]}")
    try:
        wert = json.loads(r.stdout)
    except ValueError as err:
        raise fehler(f"node-Auswertung lieferte kein JSON ({err}): {r.stdout.strip()[:300]}") from err
    if key is not None:
        cache[key] = r.stdout
    return wert
