# Groove machines in the live room

Read this before the first `maschine` call. A groove machine is a pattern box that sits on a DJ place and plays by itself
from a row of stored patterns. It is not a Strudel stream (`strudel` does not reach it) and not a loop deck. The tool `box`
is the loop loader (`box laden` puts a library loop into a loop deck cell) and has nothing to do with the machines; the
saved boxes of the machines are listed by `maschine boxen`.

## What there is

- **RB-338** (`typ: "rb338"`): two units (tracks 1 and 2), each a bass synth. Knobs: `lautstaerke`, `wellenform`, `cutoff`,
  `resonanz`, `env_mod`, `decay`, `accent`, `tune` (0..1).
- **TAKT-16** (`typ: "takt16"`): 16 tracks, knobs `k1..k64`. Its 16 tracks count against the 32 Cypher Modular tracks a
  live project takes: when others already use them, `neu` answers `zu_viele_bk` and its text names what occupies the pool,
  per machine or track.
- **LOWLINE** (`typ: "lowline"`): one bass track `M<platz>.1` with knobs `k1..k31`. Besides `!` and `^` a note carries six step
  lanes written as `werte acc|slide|penv|penvd|mod|tune`, for example `werte penv 1/16 0 . 5 . 0 . . 9` (`.` = neutral); the slide
  time `k31` is derived by the machine and refused in text.
- **RAWLINE** (`typ: "rawline"`): one bass track `M<platz>.1`, the acid voice, knobs `k1..k64` except `k31`. Its step lanes
  are `acc` and `slide` only. A note takes a loop roll after its marks (`L2 L3 L4 L8 L16`), a cell its step rate on a line of
  its own: `muster 1 1bar`, `spur 1`, `schritt 1/16`, `noten bass 1/16 c1!L8 . d1^ . e1 . . .`, `werte acc 1/16 1`.
  `zufall {platz, spur, slot, seed, modus: noten|akzente|alles}` draws a pattern (RAWLINE and LOWLINE; the same seed gives the same cell),
  `mutiere {platz, spur, slot, seed, staerke?}` changes a fifth of it by default,
  `midi_hinaus` and `midi_herein` carry a cell to a `.mid` file and back (`maschine-midi` folder of the open project).
- **Free box** (`typ: "frei"`): 1 to 16 tracks, each an RB-338 voice or a Cypher Modular graph, named in order:
  `maschine {aktion: "neu", platz: 2, typ: "frei", spuren: ["rb338", "bk:takt-stimme"]}`. There is no box editor; a free
  box is made from the hand or from text.
- Each track holds 16 cells (patterns 1..16). Launching pattern r starts row r on every track at one grid point; a track
  whose slot r is empty stops. The grid is the machine's `raster` (`1/4`, `1/2`, `1`, `takt`, `4takte`, `ende`); a launch
  or stop takes `raster` for itself too.
- A machine sounds through the strip of its place (place 1..4 = A..D = `deck/1`, `deck/2`, `pad/1`, `pad/2`).

## Start one

1. `maschine stand` shows the four places: tracks (each with its sound `klang`, the Cypher Modular graph of a TAKT-16 track,
   `null` on an RB-338 track), cells, run state. Read it first.
2. `neu {platz, typ}` creates the machine. The place must be empty or hold a track, its strip must be closed and its
   deck must not play (`platz_belegt`, `kanal_offen`, `deck_laeuft`). Without an open live project: `kein_liveprojekt`. The answer
   is a short receipt (place, kind, `spuren` with their position `nr` for the later calls, `gruppe_id`), not the project.
3. Write patterns as text, all or nothing: `text {platz, text}`, for example `muster 1 1bar`, then per track
   `spur 1 1bar`, then `noten bass 1/16 c1! ~ . c1^ d#1 . . c2` (`!` accent, `^` slide, `~` tie, `.` rest) or a trigger lane
   `noten kick 36 1/16 x...x...x.o.x...`. `text {platz, muster: n}` reads pattern n back. A single cell goes in with
   `zelle {platz, spur, slot, zelle}`; `zelle: null` empties the slot.
4. `start {platz, muster: 1}` launches at the next grid point and answers `ab_beat`, `gestartet`, `gestoppt`.
5. Open the strip of the machine place yourself, as a ramp
   (`regler deck/1/fader -8 4`; a raise of more than 6 dB without a ramp is refused `nur_rampe`). After it is open: `pegel`, as for every new layer.

## Change a pattern while it plays

- A write onto a machine that plays takes effect at the next pass of that track, never in the middle of one; the answer
  says `aendert: true` until then. Edit notes as a diff: `noten {platz, spur, slot, weg: [ids], dazu: [{beat, laenge, ton, vel}]}`
  never overwrites what another writer put there.
- To move on, launch the next pattern (`start {platz, muster: 2}`) instead of rewriting the running one. A chain plays
  patterns in order: `start {platz, kette: [1, 1, 2, 3]}` (until the next `start` or `stopp`).
- `muster {platz, was: "kopieren", muster: 1, nach: 2}` copies a pattern to make a variant; `was: "leeren"` keeps the cell
  and its length, so a playing pattern goes on silently.
- A knob turned at once or as a ramp over bars: `live {platz, spur, param, wert, takte?}` (no project write, no undo step).
  `fill {platz, an: 1}` plays the fill variant until `an: 0`.

- Whole-machine settings in one undo step: `befehle {platz, befehle: [{befehl: "maschine_aendern", raster, swing 50..80, perform, laenge_steps 2..128 | null}, {befehl: "maschine_zelle_setzen", spur_id, slot, zelle}, {befehl: "maschine_noten_setzen", spur_id, slot, weg, dazu}], label?}`.
- Record a take: `aufnahme {platz, spur, an: 1}` arms a unit, `note {platz, spur, ton, vel}` plays one note through it while it runs (quantised into the playing cell, one undo step per pass), `aufnahme_zurueck` takes the newest pass back.

## Undo and the length of a pattern

Every write of the hand to a pattern is an undo step with a name (`label` where the call takes one). The human has UNDO, REDO and Ctrl+Z on the machine's page, 50 steps per cell (key: place, track, slot); knobs stay where they are, a refused write leaves no step. So a pattern you write can be taken back by them, and a bad write of yours is not a disaster, but say what you wrote.

The page offers the pattern length as a choice of 4, 8, 16 or 32 steps (RAWLINE at 1/16T: 6, 12, 24, 48). You may write any `laenge_steps`, the human then sees that length as a locked option. Stay with the offered lengths unless the odd length is the idea.

The MK2 controller pads play the focused groovebox (RAWLINE too): the focus is the human's, no tool sets it, and `geraete_lage` only reads the inputs. Before you say "play the pads", ask which machine has the focus.

## Mute a track, stop without touching the rest

- Mute one unit: `kanal {platz, ziel: <unit 1..16>, mute: true}`; `mute: false` brings it back. `ziel: "master"` is the master
  column of that machine. The same call carries `fader_db`, `pan`, `dist`, `pcf`, `komp`, `delay`. On a TAKT-16 or an old
  project the first write that needs a missing stage is a playback load: do that between phrases.
- Stop one unit: `stopp {platz, spur}` (the other unit of an RB-338 keeps playing). Stop the machine: `stopp {platz}`. Both
  stop on the grid and touch nothing else in the room: the Strudel streams, the decks and the other machines play on.
  `stille` alone silences Strudel streams only, it does not stop a machine; `stille {alles: true}` also stops running machines
  (and decks, loop decks, the transport) and lists them under `gestoppt`.
- The page's STOP key in a workbench module ends the transport and the machine of the module (place 1) together; the transport
  stop alone (`proj_transport`) does not end a machine run, it is a launcher cell.
- Stop Cypher blocks every write (`ki_gestoppt`).

## Afterwards

`maschine verlauf {platz}` reads the launch history of a place. `ins_studio {platz}` saves a copy of the machine as a
workbench module and the place keeps playing; `boxen` lists the saved boxes, `modul {slug, platz}` loads one onto an empty or track place, `werkboxen {typ: rawline}` creates the factory boxes (idempotent). `arrangement` writes a machine into an open production project, never into
the live one (`kein_produktionsprojekt`); that belongs to the production skill. Tool details: `djk/hand/AUFRUF.md`,
section "Maschinen".
