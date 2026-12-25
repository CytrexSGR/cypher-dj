---
name: djk-jam
description: 'Use when a human wants to jam with you in a workbench module of the cypher-dj studio (tool jam: up to eight tracks, each an instrument that plays a pattern as notes), so that the result can later become a song: "jam with me", "give me a beat and a bass", "make a break", "drop it". Also when a write to a jam track was refused (muster_fehler, handarbeit_vorhanden, spur_voll, kein_kit_parameter, kein_knopf, kein_filter, deck_laeuft, transport_laeuft), when a change does not sound yet, when the human wants silence, or when the jam is to be saved, recorded or exported. Not for playing over running decks and streams (djk-live, tool strudel), not for building a track in the arrangement or mixing and mastering it (djk-production) and not for cutting recordings (track-analysis).'
---

# djk jam: playing in a module that can become a song

You jam through the MCP server **`djk-hand`** with one tool, **`jam`**. It works in a workbench module of STUDIO: up to eight
instrument tracks, each with its own instrument, each playing a Strudel pattern as notes. Every change lands on the next bar
line, the human sees it on the page at once and can take over any track by hand. Everything you play is written down (a log of
the take), so a jam is never lost.

Playing over running decks with the DJ streams is a different job: that is `djk-live` and the tool `strudel`. If the aim is
music that can become a song, you are here.

**First step of every session: call `ueberblick` once, before anything else.** It reads what the studio holds right now (streams,
the places and what sits in them, graphs, the loop player, returns, the stock of kits, presets and Surge patches) and changes
nothing. Then `jam {}` shows the module you play in.

**Your own notes:** read `references/own-notes.md` if it has entries; write what you learn there, not into the other files: an update keeps this file and replaces the others.

## The loop

1. **Read.** `jam {}` shows the module: tempo, loop length, transport, take and bar, per track its number, instrument, source
   (`strudel`, `hand` or `leer`), text, label and author, any change still pending, and the saved scenes. With no module it says
   so and names `neu`.
2. **One step.** One call, one change.
3. **Listen, then measure.** Let it play a few bars (`warte {takte: 2}`), then `pegel`, `spektrum` or `mischung` (skill `djk-measure`).
   You do not hear: say what you measured and leave the verdict to the human's ear.
4. **Next step.** Read `jam {}` again when the human may have touched something: the source of a track tells you whose
   hands it is in. The human's keys and knobs act on the track they selected in the workbench, so a played note or a turned knob
   is hand work you did not write: read the module again before you overwrite it (`geraete_lage` shows which controller is connected).

**Label every write.** `bezeichnung` is a few words ("bass, offbeat", "hats open up"). The human reads it on the page and it
stays in the log; without it the take cannot be read back.

**Before a bass or a second percussion layer goes in, look at the map.** `jam {schritte: true}` answers the step map of the module (what each track strikes on which of the 16 steps, low hits that land together, bars that are too dense) and changes nothing: read it, put the new part on free steps, and test the line with `jam {spur, muster, pruefen: true}`, which answers the hints and the row the track would have and writes nothing (it asks nothing of Stop Cypher either). A write answers up to three of the same findings in `hinweise` too, so when one names your track, move that part before you add the next.

## Starting

`jam {neu: "Night drive", tempo: 128}` creates and opens a module. `jam {neu: "Night drive", vorlage: "techno-130-start"}`
starts from a ready kit: drums and a bass, four bars, 130 BPM. Refusals of `neu`:

- `live_laeuft`: the live set sounds and the switch would silence the room. Say it in a message of its own and wait for a word (see `djk-live`).
- `transport_laeuft`: a transport the human started runs. Wait until it stops.
- `deck_laeuft`: a deck plays and a `vorlage` or a `tempo` was asked. With `tempo` the module already exists (the answer holds `modul_angelegt`) and only the tempo is missing: set it when the deck stops.
- `beschaeftigt`: a freeze or another switch is running. Try again in a moment.
- `zu_schnell` (429): your writes run too fast (a budget of 20, refilled at 2 per second; destructive calls have a budget of their own, 3, refilled one per 20 seconds; a stop is never held back). The answer says how long to wait.

**The start rule.** When the human names a pairing ("reggae Mozart", "<genre> <composer>"), resolve it with
`djk-craft/references/pairings.md` and say in one sentence what you took from each side. When the human gives no style at all,
do not start neutral: pick a pairing yourself that fits the time and the last thing played, say it in one sentence and start.

Add tracks one at a time:

```
jam {spur: 1, instrument: "kit:starter"}
jam {spur: 1, muster: "s(\"bd*4\")", bezeichnung: "four on the floor"}
jam {spur: 2, instrument: "rb338"}
jam {spur: 2, muster: "note(\"c2 [~ c2] eb2 g2\")", bezeichnung: "bass"}
jam {start: true}
```

Before you take the same instrument again, look at the device cards: `graphen {art: "instrument", role: "bass"}` (or a `genre`) lists each device with one line on what it is for. `graphen {name}` answers its card with the knobs to ride, settings to start from and a pattern.

Instruments are `bk:<graph>` (a Baukasten graph from `graphen`), `kit:<name>` (`proj_kits`; `proj_kits {name}` answers the sound names of that kit and their variants, so read it before you write an `s("...")` line), `rb338` and `surge:<patch>` (needs
its production host: `instrumente {produktion: [1]}`, else `wirt_fehlt`; `presets_suchen` finds patches). Track `n` is the next free number or an existing
one (then only its instrument changes); more than eight is `spur_voll` (the tool schema stops a `spur` above 8 even before). A foreign plugin instrument (tool `plugins`) is the
device of a production track, so it comes in after the draft (`nach_produktion`, skill `djk-production`).

**One groove machine may sit at place 1 of the module** (RB-338, TAKT-16, LOWLINE, RAWLINE, free; tool `maschine`). It does not count toward the eight tracks, `jam {}` does not list it, and the STOP key of the module ends its run. The machine itself is `djk-live`, `references/groovebox.md`, and `djk-production`, `references/sound-and-machines.md`.

**Voices cost processing time.** Every Baukasten graph runs in the audio callback and a polyphonic graph costs several monophonic ones. When tracks pile up, measure (`pegel`, `proj_analyse`, skill `djk-measure`) and when the studio starts to drop out, take a voice away before you add another.

**Mixer and sound belong to the module, not to the jam tool.** Faders, pan, sends, returns, inserts, modulation and automation of the tracks of a module go through `proj_aendern`: `spur_aendern {spur_id, fader_db, pan, mute, geraet}`, `send_setzen`, `return_neu`, `insert_setzen`, `master_aendern`, `mod_neu`, `auto_neu`, and for a Baukasten knob `geraet_param_setzen {spur_id, param: "k<n>", wert}`. `regler` and `klang` do not reach a module track: `regler` addresses the live strips (deck, pad, erz) and `klang` the live Surge streams. A static Baukasten lead gets its movement from a modulator, not from the pattern text: `mod_neu` with a target `geraet.k<n>` (`tiefe` -1 to 1). The knob numbers and names come from `graphen {name}`. The mix, the master and the sound hunt (`klang_runde`, `mix_runde`) are `djk-production`. `klang_runde` refuses a module that holds a machine place (`maschine_nicht_offline`).

## Reading the answer of a write

`jam {spur: n, muster: ...}` answers:

- `takt_ab`: the bar the change lands on, counted in jam bars from the start of the take. `null` with `sofort: true` means the transport stands and the change applied at once.
  Do not measure before that bar has passed; a measurement right after the call still shows the old sound.
- `periode_takte` and `loop_takte`: how long the pattern is before it repeats. The module gets this length if it was shorter.
- `naht: true`: the loop jumps at the wrap of the 32-bar module: its period does not divide 32 (3, 5, 6, 12 bars and so on), or the pattern has no period up to 16 bars and is cut at 16 bars. Whole periods of 1 to 16 bars are kept as they are; 1, 2, 4, 8 and 16 close cleanly.
  Rewrite it to a clean length if the seam is audible.
- `hinweise`: warnings Strudel logged while it evaluated the text, for example arithmetic with a plain string on a control pattern (`.add("<0 3>")`: write `.add(n("<0 3>"))`). The pattern plays unchanged where it was skipped, so read the list after every write; an empty list is clean. (On a draft the same field means something else, see "Rides come back as automation".)
- `ohne_ziel`: the Strudel fields in your text that this track does not play. Do not rely on them. `ohne_ziel_gruende` gives the reason per field and `ohne_ziel_saetze` one sentence each with the next step. Read that sentence, then take another field, another instrument, or set the value with `proj_aendern` (`geraet_param_setzen`, `send_setzen`). The reasons:
  - `kein_send`: the track has no send to a hall or delay return.
  - `kein_filter`: no filter knob on this track (a kit, or a graph without a Cutoff or Resonance knob).
  - `kein_knopf`: the instrument has no knob or CC of that name or role.
  - `kein_kit_parameter`: a per-note sample field on a kit track.
- `bereich_gesetzt`: the human set a loop region; it was left alone.
- `ruht: true` with a `hinweis`: the track rests, so the new pattern is written but stays silent until you lift the rest with `jam {spur, stumm: false}`. Without the field the track plays.

A pattern error (`muster_fehler`, also `muster_zu_gross`, `muster_zeit`) changes nothing: the old pattern keeps playing and the
answer holds the evaluation text. Fix the text and send it again. `handarbeit_vorhanden` means the human has put notes into the
track by hand: ask before you send again with `ueberschreiben: true`.

## What a track cannot do

- **No endless variation.** `?`, `degradeBy` and `sometimes` differ from bar to bar, but the clip keeps 16 bars of them and then repeats
  exactly. Write the variation out in the pattern (a longer cycle, `<a b>` alternation) or in scenes.
- **Brackets divide one bar, they do not count bars.** `note("[c2*8] [c2*8] [c2*8] [c2*16]")` is four groups inside ONE bar (the answer
  says `periode_takte: 1`). For a pattern over several bars use `.slow(n)` or `<a b c d>` and read `periode_takte` in the answer.
- **The whole dialect** (functions, sounds, fields, patterns, common mistakes): a jam pattern uses the same mini notation as the live streams, see skill `djk-live`, `references/strudel.md`.
- **Sample fields do not play on a kit track.** `begin`, `end`, `speed`, `cut`, `unit`, `attack` and `release` are not played (`chop` turns into
  `begin` and `end`), and `note` or `freq` on a kit sound without a `tasten` range is not played either: the answer says `kein_kit_parameter`.
  These fields play on the live streams only. In a module, set pitch, window, envelope and choke on the sound itself (`kits`, action
  `klang_einstellen`) or cut the sample into pads (`sampler`, skill `djk-production`). A sound with a `tasten` range plays `note` inside it; a
  note outside it is refused with `klang_ausserhalb_tasten`.
- **No tracker view.** A workbench module refuses it (`tracker_werkbank`). Rows of text come after `nach_produktion`: `tracker` works on the draft.
- **No `setcps`.** The tempo is the project's: `jam {neu: ..., tempo}` at the start, `proj_aendern` with `tempo_setzen` (60 to 200) later, refused with `deck_laeuft` while a deck plays.
- **`room` and `delay` need a send.** A workbench module has no returns of its own, so these two sound only after the track has a send to a
  hall return (`room`) or a delay return (`delay`): with none, the pattern still plays, the field is ignored and the answer says
  `kein_send` with the next step (give the track such a send with `proj_aendern`, then write the pattern again). Nothing is created for you: no
  return and no send. The value is an absolute send level (`room(0.5)` is about -6 dB, 0 is off) and it steps with the events. Delay time, feedback and
  room size are the return's own settings, not the text's: `proj_aendern`.

**Which field reaches which instrument.** The names are the Strudel control names; a Baukasten knob answers by its label.

| field | RB-338 | Baukasten graph | Surge | kit |
|---|---|---|---|---|
| `gain`, `pan` | yes | yes | yes | yes |
| `cutoff`, `resonance` | yes | if the graph has a Cutoff or Resonance knob, else `kein_filter` | yes | `kein_filter` |
| `lpenv`, `drive`, `wt`, `detune`, `wobble`, `decay`, `release` | not played | yes, if the graph has such a knob, else `kein_knopf` | yes (CC table) | not played |
| `attack`, `level`, `tune` | not played | yes, same rule | `kein_knopf` (no CC) | not played |
| `k1` to `k64` | not played | yes (value = knob position 0..1) | `kein_knopf` | not played |
| `room`, `delay` | needs a send | needs a send | needs a send | needs a send |

`kein_filter` therefore means only: no filter knob on a kit, or on a graph that has none.

## The arc: scenes

A whole section is one call with scenes, not one call per track. Build the states first, save each, then launch them.

1. Set up the tracks for the first section and let it play. **Wait until its changes have landed** (`takt_ab` has passed): a scene save reads only the project as it is applied, and a change still waiting for its bar line is not part of the scene.
   Then `jam {szene: "build", sichern: true}` saves what every track plays now.
2. Change what the next section needs (take the drums out with `stumm: true`, write a sparser bass), wait for the bar, then `jam {szene: "break", sichern: true}`.
3. Build the section after that and save it as `drop`.
4. Now play: `jam {szene: "build"}`, a few bars, `jam {szene: "break"}`, `jam {szene: "drop"}`. The answer names the bar (`takt_ab`)
   and the tracks that change. A launch is one step: after it, listen for the length of the section. One launch starts at most 8 pattern tracks.

A scene holds, per track, a pattern, notes or a rest. A track that already is in that state is not touched, and a track created
after the scene was saved keeps playing what it plays. A scene with the same name is overwritten as a whole, also when you write it with the command `jam_szene_setzen` in `proj_aendern`:
its `spuren` replaces the old map, so name every track the scene should hold. At most 16 scenes (`szenen_voll`), names of 1 to 32 characters. `jam {szene: name, loeschen: true}` removes one. A scene that does not exist is `szene_unbekannt`: read the names
from `jam {}`. The human can launch your scenes by button when the room wants it.

A section of 8 or 16 bars needs a change at its end (a new element, a fill, a track dropping out), or it is a loop and not a
song: the first complaint about a long jam is "nothing changes". A drop needs a break before it, and a break needs something to take away. `analyse_live {stillstand}` covers the DJ streams and the mixer only, not the tracks of a
module: for a jam read `jam {}` and the bar of your last write yourself.

## When the human redirects

A human who touches a track takes it: its source in `jam {}` turns `hand`, and a write of yours is refused with
`handarbeit_vorhanden`. A word of theirs ("more bass", "the hats are too much") is a direction for one element: change that one,
at the next bar, and leave everything else as it is. Never take away what is playing because they asked for one more element.

## Going back to a bar

`jam {zurueck: 9}` brings back what every track played at bar 9 of a take (the running take, else the last one; `take: n` for another), at the
next bar line, like a scene launch. It is for "that was better a minute ago". The answer is `takt_ab`, `sofort`, the tracks that change, the take and the
bar. A bar outside the take is `takt_ungueltig`; a stored text that no longer evaluates is `muster_fehler` and nothing is launched.

It brings back **what the tracks played, not the mixer**: faders, sends and knobs keep the values they have now, and so does the tempo. If the person
wants the old balance back, move the faders yourself. A track the take names but the module lacks is skipped; a module track the take never names keeps
playing. No scene is written for it, but the `stand` lines of the tracks that change are, so a draft shows what came back.

## Silence on request

When they say stop, silence comes first and words after: one call, `jam {stopp: true}`. It needs no module read before it.
When the whole room must fall silent (decks, groove machines, the loop player and Strudel streams too), `stille {alles: true}` also stops the
transport that plays the jam tracks, and answers what it stopped (`gestoppt`), what it could not (`nicht_gestoppt`, a transport the human started
stays) and `master_pegel`. With the transport stopped a write applies at once and nothing swaps; the next start plays the state as it is.
`ki_gestoppt` means the human pressed Stop Cypher: your writes are refused until they lift it (a dry run `pruefen: true` is not).

## Timing

A change lands on the next bar line, or one bar later when the evaluation is slow: the answer names the bar it really lands on.
Wait for it with `warte {takte: n}` (n bars from now, 1 to 64); do not write the same track again to "make it come". `warte {bis_takt: N}` waits until bar N of the
master clock begins, counted from 1 as `lage` counts; `takt_ab` counts jam bars from the start of the take, and the two can differ, so compare against `lage` before you feed one to the other. A bar that has begun answers at once, and a clock that does not move holds the call until its deadline (`warte_frist`). A second write to a track before the first
has landed replaces the pending one. The loop range of the module is the human's or yours through `werkbank_bereich` in `proj_aendern`; the transport of the module is `jam {start}` and `jam {stopp}`.

## The song

A jam can become a song draft: a new production project beside the module, made with one call.

**When.** After the jam, or in the middle of it for the take that is running now. `jam {takes: true}` lists the takes of the module
(`take`, `zeit`, `takte`, `wer`, `laeuft`), newest last.

**How.** One call:

```
jam {nach_produktion: true}               the last take
jam {nach_produktion: true, take: 2}      take 2 of the list
```

The answer is `{slug, name, takte}` and a `hinweis`. The module stays open and keeps playing; the draft is only created.

**What comes out.** An arrangement that runs like the take: every track plays what it played, from the bar it played it, and rests where it
rested. Every scene you launched is a marker with its name. Every clip that came from a pattern carries its text and can be regenerated in
PRODUCTION (`clip_aus_muster`), so the notes stay a pattern and not a pile of notes. From there it is an ordinary project: build it
further with `djk-production`.

**Rides come back as automation.** A fader, a send or a device knob (Baukasten tracks) that was moved while the take ran, by hand or by you,
becomes a lane of the draft at the same bars and beats. Long rides are thinned. The answer holds `hinweise`: what was thinned, dropped or not
recorded (a target that has a lane in the module is not recorded). Read it and tell the person. `room`, `delay`, `cutoff` and `resonance` from the
text play in the draft the same way as in the jam, on the same sends and knobs.

To ride a knob yourself, write `proj_aendern` with `geraet_param_setzen {spur_id, param: "k<n>", wert}`, one step at a time (your writes are
limited to about two per second, so your ride is a staircase of half-second steps). A knob changed with `spur_aendern` and the whole `geraet`
reloads the device and is not recorded as a ride. A fader ride is `spur_aendern {spur_id, fader_db}`.

**What does not carry over.** A tempo change inside the take is not carried into the draft. Pan, mute and solo
moves, and rides of RB-338 and Surge parameters or of inserts, are not recorded.

**Without a take: a scene order.** If you saved scenes, the draft can be built from them without playing a take:

```
jam {nach_produktion: true, szenen: [{szene: "intro", takte: 8}, {szene: "build", takte: 16}, {szene: "break", takte: 4}, {szene: "drop", takte: 16}]}
```

Each scene starts where the one before ended; a plain name gets `takte` bars (call level, default 8), `{szene, takte}` its own (1 to 64). Every section is a marker; the same name repeated in a row is one section. A track a scene does not name keeps its
previous state. An unknown scene name is `szene_unbekannt` with the name in `detail`.

**Do not open the draft on your own while the music plays.** Opening it with `proj_oeffnen {slug}` switches the project and silences the
jam. Say that the draft is ready, say that opening it stops the jam, and wait for a word. Then open it.

**The sound as a file.** Two ways, and they differ in what they keep.

- *Recording.* `mix_aufnahme {aktion: "start", name}` records the master mix of the whole studio to WAV (`name` matches `^[a-z0-9_-]{1,40}$`) and `stopp` ends it; `stand` reads the running one. A long recording is cut into files by itself (`segment_min` 1 to 180, default 60), and the answer of `stopp` holds `segmente` (the files; `datei` is only the start name and is not a file once the recording was cut), `luecken` and `spruenge`; both 0 is a clean take, otherwise tell the person. Use it for a jam the human wants to keep or send, in addition to the draft: the draft keeps the notes, the file keeps what was heard. Everything that sounds is on it, so start it when the room should be on the file. Refusals: `mitschnitt_laeuft` (do not start a second one), `kein_mitschnitt` (`stopp` without one); the recorder ends by itself with `platte_voll` below 2 GiB of free disk.
- *Export of the module itself.* A module can be exported without turning it into an arrangement first: `proj_export` (mix as WAV, loop range by default), `proj_export_spuren` (stems) and `proj_export_midi`, all on the open module. The mix and the stems need the transport stopped; the MIDI export runs with the transport playing. Measure it with `proj_lautheit` and `proj_analyse`, secure a state with `proj_version_sichern`. Mix, master, loudness and the delivery formats are `djk-production` and `djk-release`.

## Refusals at a glance

One line per reason: what it means, then the next step. Every refusal also names its next step in its own text; read it and do not repeat the same call.

- `kein_modul`: no module is open. Create one with `neu`.
- `spur_unbekannt`, `spur_voll`, `szene_unbekannt`, `szenen_voll`, `kein_take`, `takt_ungueltig`: read the numbers and names from `jam {}`, `jam {takes: true}`.
- `muster_fehler`: the text did not evaluate. Fix it and send it again.
- `handarbeit_vorhanden`: hand work in the track. Ask, then `ueberschreiben: true`.
- `kein_knopf`, `kein_filter`, `kein_send`, `kein_kit_parameter` (in `ohne_ziel_gruende`, not refusals): the field is ignored. Take the next step of its sentence.
- `wirt_fehlt`: the Surge host is not running. `instrumente {produktion: [1]}`.
- `ki_gestoppt`: Stop Cypher is on. Tell the person and wait.
- `live_laeuft`, `transport_laeuft`, `deck_laeuft`, `beschaeftigt`: see "Starting".
- `zu_schnell`: slow down.
- `rev_veraltet`: the project changed meanwhile. Read with `jam {}` and send again.
- `kein_werkbank`: the open project is not a module. Create one with `neu`.
- `argument_ungueltig`: one thing per call: `neu`, `spur`, `szene`, `start`, `stopp`, `takes`, `schritte`, `nach_produktion` or `zurueck`; `take` belongs to `nach_produktion` or `zurueck`, `pruefen` to a pattern write, `szenen` and `takte` to `nach_produktion`.
