# Sampler and kits in production

Read this when a loop or a recording is to be cut into slices, a kit is to be built or tuned, a folder of samples or an SFZ file is to
become an instrument, a sound is to be resynthesised, an audio clip is to be edited, a track is to be printed to audio, a MIDI file is to be imported, or material is to be found and brought in. The tools are `sampler` and `kits`, then the ones named in the sections below; their descriptions hold
every argument and every refusal (the description of `sampler` is a summary: `proj_befehl {werkzeug: "sampler"}` has the full text). This card says which route to take and what trips an agent up.

## Pick the route

| You want | Call | Notes |
|---|---|---|
| a break as a track in the open production project | `sampler {aktion: "bk_spur", id}` | `graphen {text: "break"}` lists the chop devices (`smp-*`); one track on the slice device of the cut, one clip, one note per slice in the original order, to be rebuilt with `proj_noten` and `proj_aendern` |
| the same on a drum kit, one pad per slice | `sampler {aktion: "kit_spur", id}` | writes the kit too; the pads keep their own pitch and length |
| the slices only as a kit | `sampler {aktion: "kit", id, nummern}` | place it with a `spur_neu` of `geraet {art: "intern", name: "kit", kit}` |
| one slice as a tone that follows the keys | `sampler {aktion: "ton", id, von}` | needs an open workbench module |
| a folder of audio files as a playable instrument | `sampler {aktion: "instrument", wurzel}` | `dateien` finds the folder; `sfz_import` and `sfz_export` do the same with an SFZ file |
| an audio clip trimmed, faded, normalised, reversed, stretched or pitched, the original kept | `wave {aktion: "anwenden", rev, clip_id, ops}` | one undo step; `ops` are trim, loeschen, stille, fade, gain, normalisieren, umkehren, dehnen, tonhoehe, preverb; `wave {aktion: "lies"}` first; the tool description has the rest (also kits and clips from a range) |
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
  `kits {aktion: "zeige", name}` (or `proj_kits {name}`) answers the sound names of one kit with their variants and the length of each variant: read it before you write a name in a pattern.
- Build a kit from files with `aus_dateien` (the order is the pad order, the first file becomes pad 36) or from a folder with `aus_ordner`. A kit holds up to 128 pads; several files of one bank become variants (`bd:0..n`) with a round-robin group, `rekursiv: true` reads subfolders. With `an: <kit>` instead of `name` both append to an existing kit in place (free notes only, undoable, `uebrig` lists what did not fit, `kit_voll` when nothing is free).
  `normieren_db` brings every pad to one peak.
- A kit that a project names is never changed in place: `pad_bearbeiten` and `klang_einstellen` write a copy `<name>-2` and say so (`kopie: true`).
  Read `name` in the answer before you point a track at it.
- `klang_einstellen` sets static values of one sound in the kit (pitch, window, envelope, hold, choke group, key range `tasten`); `null`
  removes a value. These are the fields a jam kit track cannot take per note (skill `djk-jam`, `kein_kit_parameter`).
- `stimmen` writes a tuned copy `<name>-<note>` for a key: only tonal sounds move, by the smallest step that puts them on the tonic or the fifth.
  Hats, snare and clap stay. The answer lists what moved; the source kit is not changed.
- A kit track starts the sound of the note number at the exact sample. It has no parameters and cannot be automated. At most eight kit devices
  per project. In Strudel text `bd:2` is the third sound of the bank `bd`; an unknown name is refused with the kit's list.
- A test instance that has no kit folder of its own is refused with `kit_ordner_fehlt` when it would write a kit (`aus_ordner`, `aus_dateien`, `stimmen`, `klang_einstellen`, `pad_bearbeiten`)
  instead of writing into the owner's kit folder: give it a folder of its own first (the environment variable `CYPHERDJ_KIT_ORDNER`).
- `vorhoeren` plays a kit on the headphone cue; with no headphones it answers `kein_kopfhoerer`.

## Rack: curating pads by numbers

`rack` is the hand on the drum rack of a kit stream (the pad grid of the studio page). One tool, seven actions:

- `zeige {strom}` reads the rack: the kit, the pads and their settings. With `pad` it also measures that pad as it is played (window, pitch, gain, kit level).
- `kit_waehlen {strom, kit}` points the stream at another kit. `pad_setzen {strom, pad, sha | pfad}` puts a sound from the library on a pad and keeps the old
  pad's pitch, gain and choke settings (not its window). `pad_einstellen {strom, pad, einstellung}` changes settings. Each of the two is one undo step; `rueckgaengig {strom, schritte}` takes steps back.
- `aehnlich {strom, pad, richtung}` looks for library one-shots near the pad and measures them all. `richtung` is one step on the numbers: `dunkler` or `heller` (spectral centroid, at least a 1.10 ratio),
  `punchiger` or `weicher` (crest factor of the first 30 ms, 2 dB), `kuerzer` or `laenger` (decay time, a 1.2 ratio). Without it the nearest come first. The answer lists the candidates with their
  `sha` and numbers, the old pad's numbers for comparison, and `geprueft` against `messbar` (what could not be decoded is counted, not hidden).
- `einpassen {strom, pad, sha, nach, tonart}` puts the candidate on the pad and levels it to the old sound by peak (`nach: "spitze"`) or short-term loudness (`nach: "lautheit"`) with one `gain` step, then measures again:
  `abweichung_db` is what is left. With `tonart` (default `projekt`; `aus` switches it off) a tonal sound is also tuned by the smallest `halbton` step. One undo step per write is listed in `rueckgaengig_schritte`.

Recipe for a hat that is too bright: `aehnlich {pad: 42, richtung: "dunkler"}`, pick a `sha` whose `zentroid_hz` is lower, `einpassen {pad: 42, sha}`, then `vorhoeren` it on the kit.
The numbers describe the sample as played; filters and envelopes of the kit are not modelled. A number is a reading, not a verdict: listen before you keep it.

## Instruments from files and resynthesis

- `instrument` and `sfz_import` make a generated sampler device; `spur: true` also puts it on a new note track of the open workbench module.
  An SFZ file is read in part: everything the engine does not use comes back in `ignoriert`, left-out regions in `uebersprungen`, approximations
  in `hinweise`. Read all three and tell the human what was dropped.
- `sfz_export` never overwrites a file (`ziel_vorhanden`). Importing the exported file gives the same instrument.
- `phoenix` runs an analysis of up to 120 s, one at a time (`laeuft_schon` otherwise). The new sound is SOUND 0 of the device; turning MORPH blends
  it into a factory sound. `f0_quelle` in the answer says how the root note was found; `none` means the source is unpitched.
- Stop Cypher refuses these writes (`ki_gestoppt`): stop and tell the human.

## Printing a track to audio

| You want | Call | Notes |
|---|---|---|
| a track, group, return or the master as audio with its chain, fader and pan in it | `proj_resample {strang_id}` | the core plays the strip once in real time and the server records what it sends on; `punkt: "pre"` takes its input before the chain; 1 to 256 beats, by default the loop range |
| one track or a group as audio without its inserts | `proj_bounce` (`an_ort`, `neue_spur`, `einfuegen`) | rendered offline. `an_ort` (audio tracks only) renders the track before its mixer, so fader and pan are not in the audio; `neue_spur` and `einfuegen` render post-fader like the merge, so the sources' fader and pan are in the audio. A source with an insert chain is refused (`merge_inserts`), one with an active plugin stage too (`host_insert_echtzeit`); `neue_spur` also refuses sources with different sends (`merge_sends`), `einfuegen` has no sends rule |
| several tracks as one audio track | `proj_zusammenfuehren {spur_ids, von_beat, bis_beat}` | offline, post-fader (the tracks' own faders and pans are in the audio); the tracks must feed the same group, carry the same sends and no inserts (`merge_inserts`); the sources are muted |
| a Baukasten instrument from a pattern as audio in one call | `proj_strom_aufnehmen {spur, strom, graph, code, takte}` | real time on stream 2 or 3; other armed tracks would be recorded too (`andere_scharf`), disarm them first |

- **Why resample.** `proj_bounce` and `proj_zusammenfuehren` render offline without inserts: a source with an insert chain is refused (`merge_inserts`), and `proj_bounce` also refuses a source with a plugin
  stage that is on (`host_insert_echtzeit`). `proj_resample` has no such refusal: the plugin stage and the inserts are part of what it records. Use it to fix a kick with its
  chain, a bus with its compressor, or a track that goes through a plugin.
- **What it leaves.** The source stays as it was and nothing is muted; the new track `<name> (resampled)` sits below the source (at the end for a group, a return and the master).
  One undo step; the WAV stays in the project folder after the undo. Mute the source yourself when the audio is to replace it.
- **Fixed in seconds.** Resample and bounce write audio that a later tempo change does not stretch. Print after the tempo is settled.
- **Refusals that matter.** `transport_laeuft` (stop it first), `resample_leer` (the strip is silent in the range: muted, empty or its Surge host not playing; no track is made), `zu_gross`
  over 256 beats (split the range), `beschaeftigt` while a freeze, export, merge, bounce or recording runs.
- `proj_aufnahme` records onto armed tracks from an internal input (`spur_aendern {arm: true, eingang}`); `aktion stopp` places the takes as one undo step. Read its description
  before you arm anything: a take replaces the clips that lie where it records.

## MIDI file as a source

`proj_midi_import {pfad, vorschau: true}` reads a `.mid` file (format 0 or 1, at most 8 MiB) and changes nothing. Read the report first: parts with notes, `polyphonie`, the file's tempo
and meter and what the import leaves out (`ignoriert`: controllers, pitch bend). Then run it without `vorschau`: one instrument track and one clip per MIDI track and channel, the
project tempo from the file, all in one undo step.

- Channel 10 goes to a kit track on the GM kit `gm`. Every other part gets the RB-338, which plays one note at a time: a part with chords loses notes (hint `midi_mono`).
  `profil: "poly"` puts the chord parts on Baukasten graphs by GM family (at most eight); `zuordnung {"<track>.<channel>": "rb338" | "kit:<name>" | "bk:<graph>" | "surge" | "keins"}`
  decides per part.
- Tempo changes inside the file are counted and not mapped; an empty project takes the first meter of the file when it is n/4, otherwise the project meter stays and the bar lines of
  the source will not line up. Check `taktart.abweichend` in the report.
- Notes are exact (ticks to beats). A clip starts on the whole beat before its first note. After the import, work on them like any clip (`proj_noten`, `proj_aendern`).

## Finding and bringing in material

- `klaenge` finds sounds before you build one (`einsatz` says whether it plays now). `tags {aktion: "suchen"}` narrows by words from its own `vokabular` (`typ:kick`, `charakter:dark`);
  use it when a text search gives too many hits. `kollektionen` reads named lists of samples and presets that the human or you made.
- `bibliothek_bauen` builds the sample catalogue (action `bauen` returns at once, `stand` shows the build, `quellen` the registered folders); `dazu {pfad}` registers a folder. Reach for it when
  a folder of the human's samples should become searchable. `import_datei {pfad}` brings one file in and catalogues it; a path outside the allowed folders is refused (`pfad_ausserhalb`).
- `module_suchen` finds saved modules and groups; `modul_einsetzen` places one into the open project as one top group (one undo step). A module with sends, inserts, takes, freezes, or host or
  rack instruments is refused (`modul_nicht_einsetzbar`); too many tracks or groups is `routing_grenze`. `modul_speichern` saves a top group, and a group inside another group is refused.
- `verwandt {item}` answers what an item was made from and where it is used. Empty lists mean nothing is known, not that nothing exists.
- `proj_dateien {}` lists the files of the open project and `fehlend` the audio that is gone. `finden {sha256}` copies a file back from the catalogue, `relink {sha256, pfad}` from a path (its
  hash must match). `aufraeumen {nur_zeigen: true}` first: it moves unused files into the project's `.papierkorb`, it deletes nothing.

## A riser that ends on the word

`riser` turns voice slices into pads of the loop player (a half of it, named by `track`). Each slice gets a swell rendered in the background and a press plays the word on the next grid point with the swell starting exactly its own length earlier,
so it ends on the word. Pre-Verb (`art verb`) is the start of the slice reversed through the hall and back, one knob `menge` from 0.5 s to 5 s; Reverse Echo (`art echo`) is repeats of the slice on a grid
(`raster`, `gefuehl`) that get quieter away from the word. A press that comes too late for the whole swell enters it mid-way and still ends on the word. `riser {aktion: "clip"}` places the same swell as a clip
in the arrangement in front of a word beat. Read `stand` for the state of every pad before you play.
