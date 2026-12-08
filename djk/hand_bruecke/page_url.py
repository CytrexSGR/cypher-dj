"""The page server the desk bridges talk to: CYPHERDJ_SEITE (a full URL) wins, else the page of CYPHERDJ_INSTANZ, else the production page.

The port rule lives in docs/interfaces/ports.json (read through djk/contract/ports.py). Without either variable every bridge keeps
talking to the production instance, as before.
"""
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "contract"))
import ports  # noqa: E402

SEITE = ports.seite_url()
