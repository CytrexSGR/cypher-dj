# Loop decks and the session grid

Read this before the first `loopdeck`, `session`, `box` or `loop_nach_box` call. A loop deck is a launcher: four tracks of eight cells, each cell one audio loop or one one-shot. It is not a Strudel stream (`strudel` does not reach it) and not a groove machine (`maschine`). There are two decks. A deck sounds through the container strip of the place that shows it (place N is strip N: A `deck/1`, B `deck/2`, C `pad/1`, D `pad/2`), so that strip must be open, as a ramp (`nur_rampe`).

## Read first

`loopdeck stand` shows both decks with every cell (name, beats, bpm), the run state, beat and bpm; `ueberblick` counts the filled cells under `loopdecks`. `session stand` shows the same cells as columns (`L1.1` to `L2.4`) with their play state and mixer values, plus the scenes and `geparkt` (parked decks).

## Fill a cell

- `loopdeck laden {deck, spur?, zelle?, quelle}`; without `spur` and `zelle` the first empty cell takes it. `quelle` is one of `{loop: name}` (the library, see `loops`), `{sha}`, `{modul: id, stem?}`, `{von_deck: 1..4}` (the loop running on a track deck) or `{von_seq: 1..4}` (the SEQ deck of that place, rendered offline, one pass, at most 60 s).
- `rec {beats, name, quelle?}` records the streams or the master into the library first (`rec` in `SKILL.md`); `box {box 1|2, aktion: laden, name}` loads such a loop into loop deck 1 or 2, and `loop_nach_box {deck, box}` is `laden` with `von_deck`. `box start` and `box stopp` answer `box_ersetzt`: use `loopdeck start` and `loopdeck stopp`.
- `loopdeck zelle {deck, spur, zelle, name?, farbe 0..15?, art?, gain_db?, beats?, leeren?}` renames, recolours, changes kind (`loop` follows the tempo with keylock, `einmal` plays unstretched), gain or length of a cell, or empties it.
- Refusals: `deck_voll`, `audio_budget` (about 512 MiB of distinct audio in the live project), `zu_lang` (a cell is at most 60 s), `quelle_unbekannt`, `kein_loopdeck`, `zelle_laedt`, and for `von_seq` `seq_leer`, `seq_wirt`, `seq_still`, `render_fehlt`, `render_fehlgeschlagen`. Loading has no hearing rule; it changes nothing you can hear until a cell starts.

## Play

- `loopdeck start {deck, spur, zelle, versatz_beats?, raster?}` launches a cell at the next grid point and ends the cell that was playing on that track at the same point. `loopdeck szene {deck, zeile 1..8}` launches a row of one deck; every other track of that deck stops (an empty cell stops its track). `szene` and `stopp` may answer ok with `abgelehnt` listing the tracks that refused; the rest went through.
- `loopdeck raster {deck, raster}` sets the launch grid: `1/4`, `1/2`, `1`, `takt`, `4takte`. Launch on `takt` or `4takte` for anything the room should hear as a change.
- `loopdeck sprung {deck, spur, slice 1..8}` jumps inside the playing cell, a stutter or a fill (`nichts_gespielt` on a track that never played, `nur_loop` on a one-shot).
- `loopdeck stopp {deck, spur?}` stops one track or the deck. A stop counts as destructive for the rate limit (3, one back per 20 s): `references/locks-and-ramps.md`.
- Put a new layer in the way `SKILL.md` describes: start it about 12 dB under the running mix and ramp the strip or the track fader up.

## The track strip and its effect

`loopdeck spur {deck, spur, fader_db?, mute?, filter -1..1?, eq {tief, mitte, hoch}?, kill {tief, mitte, hoch}?, send {hall, delay}?, fx {1,2,3}?}` is the channel strip of one track: filter (left low-pass, right high-pass, 0 off), three EQ bands in dB (-200..6), a kill that keeps the knob value, sends in dB (-200..0; the first send creates the deck's own hall or delay return) and the beat FX assignment `fx {"1": true}` (3 sends the track into the remix bus). `loopdeck effekt {deck, spur, graph?, an?}` puts one Baukasten effect on the track (`graph: ""` removes it); `loopdeck effekte` lists the graphs that qualify. `kein_platz` means the 8 effect stages, the 5 of a chain or the 4 returns are full, `graph_unbekannt` a wrong name. Ramp these moves over bars as you do on the mixer: the strip is a real channel strip, a cut at full level is a click.

## Sets

`loopdeck set_speichern {deck, name}`, `set_laden {deck, name}` and `sets` store, restore and list the content of one deck (4 x 8 cells and the grid). Load a set into a deck that is silent; `set_unbekannt` names a wrong set.

## The session grid

`session` puts one launch grid over the columns of both decks. A scene is a row 1..8 across all columns.

- `session szene {zeile}` launches the row across all columns at one grid point; a filled cell starts, an empty slot stops its column, a hold slot (`halten: true` in `stand`) stays untouched; `laedt` and `gehalten` in the answer list the columns that were still loading or held. A scene may carry a tempo (`szene_aendern {zeile, bpm}`): launching it ramps the master tempo over one beat, so treat it as a tempo change, announce it, and expect `beschaeftigt` while a freeze runs.
- `session start {spur_id, zelle, raster?}` and `session stopp {spur_id?}` (without `spur_id`: every column) work per column; `spur_id` is the column id from `stand`.
- Scenes: `szene_neu {nach?}`, `szene_fangen {nach?}` (a new row with copies of the cells that play now), `szene_doppeln {zeile}`, `szene_aendern {zeile, name?, farbe?, bpm?, takte?}` (null removes `bpm` or `takte`), `szene_loeschen {zeile}` (no undo). `raster {raster}` sets the one launch grid of the session and both loop decks.
- The cell editor: `zelle {spur_id, zelle, transponieren?, rueckwaerts?, blende?, scheiben?, keylock?, gain_db?, beats?, ...}` (null removes a setting; `transponieren` needs `keylock`, `nur_keylock` otherwise), `huelle {spur_id, zelle, ziel: gain|filter|send.hall|send.delay, punkte: [{beat, wert, form?}]}` draws an envelope over the cell, `scheiben {spur_id, zelle, teilung: 1/16|1/8|takt|transienten}` cuts slices, `neue_zelle` renders the cell with its edits into the next free slot, `zum_sampler` writes the slices as a sampler kit (`djk-production`), `vorhoeren {spur_id, zelle, slot}` plays one slice for you only.
- Refusals: `kein_projekt`, `zelle_leer`, `spur_unbekannt`, `zeilen_voll`, `beschaeftigt`, `einmal_zu_lang` (a one-shot over 64 beats cannot be sliced), `scheiben_ungueltig`, `huelle_ungueltig`, `zellen_ungueltig`, `deck_voll`, `audio_budget`, `ki_gestoppt`.

## How to play it

Launch on the phrase, one scene or two cells per phrase, and let it run eight bars. A loop plays in the tempo of the studio and keeps its pitch; at a tempo ramp a loop cell follows, a `loop_klang` sound (stored rate) does not. The loops of the library are cut by the tools of `track-analysis`; what to put in them is in `djk-craft`.
