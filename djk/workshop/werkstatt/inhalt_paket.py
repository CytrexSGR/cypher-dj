"""The content package (djk/inhalt) for the workshop.

Same idea as table.py: the workshop runs with djk/workshop as the working directory, so `inhalt` is not importable by name. This loads the
package from its file, without touching sys.path, and registers it as `inhalt` so that `inhalt.zugang`, `inhalt.import_korrekturen` and the
relative imports inside the package resolve to the same modules everywhere.
"""
import importlib.util
import os
import sys
from pathlib import Path

_INIT = Path(__file__).resolve().parents[2] / "inhalt" / "__init__.py"   # djk/inhalt/__init__.py


def _lade():
    vorhanden = sys.modules.get("inhalt")
    if vorhanden is not None and os.path.realpath(getattr(vorhanden, "__file__", "") or "") == str(_INIT):
        return vorhanden
    spec = importlib.util.spec_from_file_location("inhalt", _INIT, submodule_search_locations=[str(_INIT.parent)])
    modul = importlib.util.module_from_spec(spec)
    sys.modules["inhalt"] = modul
    spec.loader.exec_module(modul)
    return modul


inhalt = _lade()


def importiere_material(material_ordner, wurzel=None):
    """Imports the lines of one material's korrekturen.jsonl that the overlay does not have yet (djk/inhalt/import_korrekturen.py)."""
    from inhalt import import_korrekturen
    return import_korrekturen.importiere_material(material_ordner, wurzel)
