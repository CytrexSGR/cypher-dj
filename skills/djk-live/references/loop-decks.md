# The loop player and the session grid

Read this before the first `loopdeck`, `session`, `box` or `loop_nach_box` call. The loop player is a launcher that is always there, beside the places: eight tracks of eight cells, each cell one audio loop or one one-shot. It is not a Strudel stream (`strudel` does not reach it) and not a groove machine (`maschine`). It sounds through its own place L, strip `loops/1`, so that strip must be open, as a ramp (`nur_rampe`). Every action on one track names it with `track` 1 to 8.

## Read first

`loopdeck stand` shows the player with every track and cell (name, beats, bpm), the run state, beat and bpm; `ueberblick` counts the filled cells under `loopplayer`. `session stand` shows the same cells as columns (`L1` to `L8`) with their play state and mixer values, plus the scenes.

## Fill a cell

- `loopdeck laden {track?, zelle?, quelle}`; without `track` the first empty cell of the player takes it. `quelle` is one of `{loop: name}` (the library, see `loops`), `{sha}`, `{modul: id, stem?}`, `{von_deck: 1..4}` (the loop running on a track deck) or `{von_seq: 1..4}` (the SEQ deck of that place, rendered offline, one pass, at most 60 s).
- `rec {beats, name, quelle?}` records the streams or the master into the library first (`rec` in `SKILL.md`); `box {aktion: laden, name, track?, zelle?}` loads such a loop into a cell, and `loop_nach_box {deck, track?}` is `laden` with `von_deck`. `box start` and `box stopp` answer `box_ersetzt`: use `loopdeck start` and `loopdeck stopp`.
- `loopdeck zelle {track, zelle, name?, farbe 0..15?, art?, gain_db?, beats?, leeren?}` renames, recolours, changes kind (`loop` follows the tempo with keylock, `einmal` plays unstretched), gain or length of a cell, or empties it.
- Refusals: `deck_voll`, `audio_budget` (about 512 MiB of distinct audio in the live project), `zu_lang` (a cell is at most 60 s), `quelle_unbekannt`, `kein_loopdeck`, `zelle_laedt`, and for `von_seq` `seq_leer`, `seq_wirt`, `seq_still`, `render_fehlt`, `render_fehlgeschlagen`. Loading has no hearing rule; it changes nothing you can hear until a cell starts.

## Play

- `loopdeck start {track, zelle, versatz_beats?, raster?}` launches a cell at the next grid point and ends the cell that was playing on that track at the same point. `loopdeck szene {zeile 1..8}` launches a row over all tracks (an empty cell stops its track). `szene` and `stopp` may answer ok with `abgelehnt` listing the tracks that refused; the rest went through.
- `loopdeck raster {raster}` sets the launch grid: `1/4`, `1/2`, `1`, `takt`, `4takte`. Launch on `takt` or `4takte` for anything the room should hear as a change.
- `loopdeck sprung {track, slice 1..8}` jumps inside the playing cell, a stutter or a fill (`nichts_gespielt` on a track that never played, `nur_loop` on a one-shot).
- `loopdeck stopp {track?}` stops one track or, without it, all of them. A stop counts as destructive for the rate limit (3, one back per 20 s): `references/locks-and-ramps.md`.
- Put a new layer in the way `SKILL.md` describes: start it about 12 dB under the running mix and ramp the strip or the track fader up.

## The track strip and its effect

`loopdeck spur {track, fader_db?, mute?, filter -1..1?, eq {tief, mitte, hoch}?, kill {tief, mitte, hoch}?, send {hall, delay}?, fx {1,2,3}?}` is the channel strip of one track: filter (left low-pass, right high-pass, 0 off), three EQ bands in dB (-200..6), a kill that keeps the knob value, sends in dB (-200..0; the first send creates the player's hall or delay return) and the beat FX assignment `fx {"1": true}` (3 sends the track into the remix bus). `loopdeck effekt {track, graph?, an?}` puts one Baukasten effect on the track (`graph: ""` removes it); `loopdeck effekte` lists the graphs that qualify. `kein_platz` means the effect stages, the stages of a chain or the returns are full, `graph_unbekannt` a wrong name. Ramp these moves over bars as you do on the mixer: the strip is a real channel strip, a cut at full level is a click.

## Sets

`loopdeck set_speichern {name}`, `set_laden {name}` and `sets` store, restore and list the content of the player (cells and the grid). `set_laden` replaces the whole player: a track the set holds nothing for is emptied, so compare `spuren` in `sets` with `stand` first. Load a set into tracks that are silent; `set_unbekannt` names a wrong set. `set_speichern` under an existing name replaces that set (the answer says `ersetzt: true`; the old folder stays in `.papierkorb` of the set store), so look at `sets` first and take a new name unless the human means that one. A set also holds the mixer of its tracks (fader, mute, filter, EQ, kill, FX keys, sends; not the effect slots). Loading brings it back, except on a track that sounds at that moment: the answer names those in `mixer_kept`.

## The session grid

`session` puts one launch grid over the columns of the player. A scene is a row 1..8 across all columns.

- `session szene {zeile}` launches the row across all columns at one grid point; a filled cell starts, an empty slot stops its column, a hold slot (`halten: true` in `stand`) stays untouched; `laedt` and `gehalten` in the answer list the columns that were still loading or held. A scene may carry a tempo (`szene_aendern {zeile, bpm}`): launching it ramps the master tempo over one beat, so treat it as a tempo change, announce it, and expect `beschaeftigt` while a freeze runs.
- `session start {spur_id, zelle, raster?}` and `session stopp {spur_id?}` (without `spur_id`: every column) work per column; `spur_id` is the column id from `stand`.
- Scenes: `szene_neu {nach?}`, `szene_fangen {nach?}` (a new row with copies of the cells that play now), `szene_doppeln {zeile}`, `szene_aendern {zeile, name?, farbe?, bpm?, takte?}` (null removes `bpm` or `takte`), `szene_loeschen {zeile}` (no undo). `raster {raster}` sets the one launch grid of the session and the loop player.
- The cell editor: `zelle {spur_id, zelle, transponieren?, rueckwaerts?, blende?, scheiben?, keylock?, gain_db?, beats?, ...}` (null removes a setting; `transponieren` needs `keylock`, `nur_keylock` otherwise), `huelle {spur_id, zelle, ziel: gain|filter|send.hall|send.delay, punkte: [{beat, wert, form?}]}` draws an envelope over the cell, `scheiben {spur_id, zelle, teilung: 1/16|1/8|takt|transienten}` cuts slices, `neue_zelle` renders the cell with its edits into the next free slot, `zum_sampler` writes the slices as a sampler kit (`djk-production`), `vorhoeren {spur_id, zelle, slot}` plays one slice for you only.
- Refusals: `kein_projekt`, `zelle_leer`, `spur_unbekannt`, `zeilen_voll`, `beschaeftigt`, `einmal_zu_lang` (a one-shot over 64 beats cannot be sliced), `scheiben_ungueltig`, `huelle_ungueltig`, `zellen_ungueltig`, `deck_voll`, `audio_budget`, `ki_gestoppt`.

## How to play it

Launch on the phrase, one scene or two cells per phrase, and let it run eight bars. A loop plays in the tempo of the studio and keeps its pitch; at a tempo ramp a loop cell follows, a `loop_klang` sound (stored rate) does not. The loops of the library are cut by the tools of `track-analysis`; what to put in them is in `djk-craft`.
