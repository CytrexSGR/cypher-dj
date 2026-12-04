# Sampler and kits in production

Read this when a loop or a recording is to be cut into slices, a kit is to be built or tuned, a folder of samples or an SFZ file is to
become an instrument, or a sound is to be resynthesised. The tools are `sampler` and `kits`; their descriptions hold every argument and
every refusal. This card says which route to take and what trips an agent up.

## Pick the route

| You want | Call | Notes |
|---|---|---|
| a break as a track in the open production project | `sampler {aktion: "bk_spur", id}` | one track on the slice device of the cut, one clip, one note per slice in the original order |
| the same on a drum kit, one pad per slice | `sampler {aktion: "kit_spur", id}` | writes the kit too; the pads keep their own pitch and length |
| the slices only as a kit | `sampler {aktion: "kit", id, nummern}` | place it with a `spur_neu` of `geraet {art: "intern", name: "kit", kit}` |
| one slice as a tone that follows the keys | `sampler {aktion: "ton", id, von}` | needs an open workbench module |
| a folder of audio files as a playable instrument | `sampler {aktion: "instrument", wurzel}` | `dateien` finds the folder; `sfz_import` and `sfz_export` do the same with an SFZ file |
| a sound analysed and replayed as a frozen moment on the keys | `sampler {aktion: "phoenix", quelle}` | the answer names the device (`graph`); put it on a track with `werkbank_spur_neu` and `geraet {art: "intern", name: "bk", graph}` |

`quelle` is what can be cut: `quellen` lists library loops and the audio of modules; a sample file from `dateien` is cut with `art: "datei"`.

## Cutting

- Make the cut once with `neu` (`methode` raster, anschlag, pause or wort), read it with `lies`, then place it. `schneiden` cuts
  the same audio again under the same id and the patterns keep their slice numbers. `marke` moves, adds or removes one marker.
- Slices are numbered from 1 in every text. Slice n plays on note n - 1, and reversed on note n + 63. The `scheibe` of a kit answer counts from 0.
  Do not mix the two when you rewrite the notes.
- The notes of a slice track are plain MIDI. To change the break, read them with `proj_noten` and use the note commands of `proj_aendern`
  (move, repeat, leave out, double). `ursprung {spur_id}` writes the original order back (workbench module).
- A cut tempo that differs from the project tempo is fitted on the SPEED knob of the device when it is within a quarter and four times.
  Kit pads do not stretch: when the tempos differ the answer says the slices keep pitch and length.
- A cut that a track, a project or a module still plays cannot be deleted (`schnitt_in_gebrauch`); the refusal lists where it is used.

## Kits

- `kits {aktion: "liste"}` shows the kits and whether each is global or of the open project. The `starter` kit ships with the studio.
- Build a kit from files with `aus_dateien` (the order is the pad order, the first file becomes pad 36) or from a folder with `aus_ordner`.
  `normieren_db` brings every pad to one peak.
- A kit that a project names is never changed in place: `pad_bearbeiten` and `klang_einstellen` write a copy `<name>-2` and say so (`kopie: true`).
  Read `name` in the answer before you point a track at it.
- `klang_einstellen` sets static values of one sound in the kit (pitch, window, envelope, hold, choke group, key range `tasten`); `null`
  removes a value. These are the fields a jam kit track cannot take per note (skill `djk-jam`, `kein_kit_parameter`).
- `stimmen` writes a tuned copy `<name>-<note>` for a key: only tonal sounds move, by the smallest step that puts them on the tonic or the fifth.
  Hats, snare and clap stay. The answer lists what moved; the source kit is not changed.
- A kit track starts the sound of the note number at the exact sample. It has no parameters and cannot be automated. At most eight kit devices
  per project. In Strudel text `bd:2` is the third sound of the bank `bd`; an unknown name is refused with the kit's list.
- `vorhoeren` plays a kit on the headphone cue; with no headphones it answers `kein_kopfhoerer`.

## Instruments from files and resynthesis

- `instrument` and `sfz_import` make a generated sampler device; `spur: true` also puts it on a new note track of the open workbench module.
  An SFZ file is read in part: everything the engine does not use comes back in `ignoriert`, left-out regions in `uebersprungen`, approximations
  in `hinweise`. Read all three and tell the human what was dropped.
- `sfz_export` never overwrites a file (`ziel_vorhanden`). Importing the exported file gives the same instrument.
- `phoenix` runs an analysis of up to 120 s, one at a time (`laeuft_schon` otherwise). The new sound is SOUND 0 of the device; turning MORPH blends
  it into a factory sound. `f0_quelle` in the answer says how the root note was found; `none` means the source is unpitched.
- Stop Cypher refuses these writes (`ki_gestoppt`): stop and tell the human.
