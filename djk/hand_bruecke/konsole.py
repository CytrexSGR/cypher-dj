# konsole.py: the console tables for the bridge modules (generated from djk/contract/pult.json) and the one path to import them.
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "contract"))
import pult_table as pult_tabelle  # noqa: E402

PLAYER_TRACKS = pult_tabelle.FENCED_LOOP_TRACKS     # the tracks of the loop player
PLAYER_CELLS = pult_tabelle.FENCED_LOOP_CELLS       # the cells of a track, and the scenes
MACHINE_PLACES = pult_tabelle.MACHINE_PLACES       # the places a groove machine can sit on (1..)
PLAYERS = pult_tabelle.PLAYERS                      # deck players (hot cues, loop, play)
# the strip paths of the places a fader can sit on (every place but the loop player's), in place order
PLACE_STRIPS = [s for n, s in zip(pult_tabelle.PLACE_NUMBERS, pult_tabelle.PLACE_STRIPS) if n not in pult_tabelle.FIXED_PLACES]
PLACE_LETTERS = "".join(c for n, c in zip(pult_tabelle.PLACE_NUMBERS, pult_tabelle.PLACE_IDS) if n not in pult_tabelle.FIXED_PLACES)
LOOP_STRIP = next(s for n, s in zip(pult_tabelle.PLACE_NUMBERS, pult_tabelle.PLACE_STRIPS) if n in pult_tabelle.FIXED_PLACES)  # the loop player
