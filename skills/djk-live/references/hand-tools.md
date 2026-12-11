# The hand: every tool in one table, and the habits around them

Read this when you need a tool that `SKILL.md` does not list, or the exact arguments, refusals and side effects of one it does. The pattern fields are in `pattern-fields.md`.

## The hand

| What | Tool |
|---|---|
| Set a pattern (from the next bar) | `strudel {strom: 1 DRUMS · 2 BASS · 3 MELODY, code}`; the streams 5, 6, 7, 9, 10 too, but they sound only through a Baukasten graph (`graph`) and need the extra generator, see `references/modular-stream.md` |
| Read patterns and AUTO | `studio` (or `lage.studio`); `status.taub` lists Strudel fields that do not sound in this studio, with its reason in `status.taub_gruende` (`kein_knopf`, `nur_kit`, `nur_instrument` or `kein_weg`; a lower bound, valid once `taub_muster` equals `nr`): do not rely on them |
| Baukasten instrument or effect | `graphen` (read) · `graph {kanal, name}` (`name: ""` takes it off): see `references/modular-stream.md` |
| Surge sound (BASS, MELODY) | `klang {gruppe: bass\|melodie, aktion: liste\|lade\|setze\|fahre\|zeige\|speichere\|hoere}`, e.g. `fahre parameter:"volume" ziel:-16 sekunden:15 von:-40` |
| Add instruments while running | `instrumente` (`melodie: surge\|fluegel`) |
| RB-338 on BASS, Cypher Modular on MELODY | `djk/start/djk-instrumente --bass rb338` / `--melodie baukasten` (swaps only that host). Their knobs go through `klang … param` / `params`; RB-338 names: `Volume`, `Square`, `Cutoff`, `Resonance`, `Env Mod`, `Decay`, `Accent` (0..1). Surge names (`a_filter1_*`) do not apply. A smooth ride: 8 steps per bar |
| Find a track | `bibliothek {text?, camelot?, bpm:"124-130"?, genre?}`, then `laden`, or `vorbereiten` (about a minute) if not yet rendered. `bestand {suche?, max?}` lists the tracks that can be loaded with their key and original BPM: read it before you pick a track for `laden` |
| Sets | `sets` · `set_zeige` · `set_lege` · `set_vorbereiten` · `weiter {set?, energie?, wahl?}` (next set track on a free closed deck) |
| Levels | `pegel {sek 1..10}`: per channel `max_db`, `median_db` |
| Several mixer moves on one bar | `regler {griffe: [{pfad, nach, takte?, ab?, form?}, ...]}` (1 to 8 moves): they land on the same bar line, so a drop of four moves costs one bar and not four. The answer has one entry per move and `gleicher_takt`; a refused move does not stop the others and the call ends as `teilweise`. Fader and trim of one container strip go in separate calls (`streifen_getrennt`) |
| Did anything change lately? | `analyse_live`: its `stillstand` answers `still: true` and one sentence when no pattern, sound (`klang`, scene load) or mixer move was seen for 8 bars at the current tempo; `stroeme` and `mischer` give the bars since each last changed. It reads the DJ streams and the mixer, not the tracks of a jam |
| Sound names of a drum kit | `kits {aktion: "zeige", name}` (or `proj_kits {name}`): the names a pattern may use, with their variants. An unknown name in a pattern is dropped silently, so look before you write |
| Silence the Strudel streams | `stille`, wait ~12 s, then `pegel`. Alone it silences only the Strudel streams (it makes no stream track for a stream that never sounded). For "stop everything" use `stille {alles: true}`: it also stops running track decks, groove machines, loop decks and the arrangement transport (SEQ decks, jam tracks), and answers `gestoppt`, `nicht_gestoppt` (with the reason) and `master_pegel`. Read `nicht_gestoppt`: a transport the human started stays running, and `transport` can appear under `gestoppt` although nothing was playing. Then check `pegel` |
| Loops | `loops` · `loopdeck {aktion stand\|laden, deck, spur?, zelle?, quelle}` · `loopdeck laden {quelle: {loop} \| {sha} \| {modul} \| {von_deck: 1..4} \| {von_seq: 1..4}}` (`von_seq` renders the SEQ deck of that place offline) · `box {box 1\|2, aktion laden, name}` (box 1/2 = loop deck 1/2; `start` and `stopp` answer `box_ersetzt`: use `loopdeck start` / `loopdeck stopp`) · `loop_nach_box` (the running deck loop into a cell) |
| Record the Strudel channels | `rec {beats 1 · 2 · 4 · 8 · 16 · 32, name, summe?}` (other lengths at 4/4: `unbekannte_beats`): DRUMS (`erz/1`) alone, or with `summe: true` DRUMS + BASS + MELODY, before trim and not the master; at any fixed tempo, refused while a tempo ramp runs or is queued. The loop appears in `loops` when the take has ended; load it with `loopdeck laden {quelle: {loop: name}}` |
| Groove machines (RB-338, TAKT-16, free box) | `maschine {aktion, platz 1..4, ...}`: read `references/groovebox.md` before the first call (start, change a pattern, mute a track, stop one machine) |
| Voice | `stimme {dateien, stil, name, kanal}` turns WAV phrases into one loop and puts the cut on `erz/5..7` or `pad/1\|2` (note n-1 = phrase n); `vox` reads and cuts the words of a vocal file (`transkript` first); `ansage {text}` shows one line over every view |
| Loop becomes a drum sound | `loop_klang {name}` → `s("rec0")` on DRUMS (reloads the kit: do it between phrases; up to 10 s) |
| A chopped break | `graphen {text: "break"}` lists the break chop devices (role drums, text "Break chops: <name>, <n> slices"), e.g. `smp-sr-brk-c-3b2c`: note n-1 = slice n, on a Baukasten stream (`graph`); the DRUMS kit is fixed at studio start, a new `sampler kit` is not heard there. A file break is cut with `sampler neu {quelle: {art: "datei", ref: "<root>/<path>"}, bpm, methode: "anschlag"}` (the `<n> bpm` in a factory file name is read when `bpm` is absent) |
| Fade a pattern layer in or out | `.rein(n)` / `.raus(n)` on the layer: n bars from the bar this pattern starts, applied per note onset (a held pad note does not fade: use a fader ramp for that); send the next pattern without the `.raus` layers |
| Automation over bars | `spur {name, fahrten:[…], ab}` · `spuren` · `spur_stopp`. A loop: `schleife_takte` 1..64 plays the moves as one pass again and again until `spur_stopp` (every move inside the pass, a ramp ends at bar n+1 at the latest, no `strom:` target); `aendern: true` changes a running loop of yours from its next pass, never inside the current one (`keine_schleife` on a spur without a loop, `nur_andreas` on his). A hand on a target, AUTO off or Stop Cypher ends your loop |
| Beat FX | `fx_zuweisung {einheit 1\|2\|3, kanal, an}`, then `fx {einheit 1\|2, art, beats, wet, an}`; `beats` 0.25 · 0.5 · 1 · 2 · 3 · 4 · 5 · 6 · 7 · 8 · 9 · 10 · 11 · 12 · 14 · 16, anything else is 400 `beats` (the page offers fewer at 4/4). Unit 3 is no `fx` unit: it is the insert on `fx/3` that carries the remix graph, see `references/studio-gotchas.md`. Never switch wet hard on or off: step it, one `fx` per quarter bar |
| Tempo | `tempo {bpm 60..200}`: a 4-beat ramp from the next bar |
| Tempo for other programs and devices | `tempo {link: true\|false}` switches Ableton Link, `tempo {clock: true\|false}` the MIDI clock output (`bpm` is optional then); `lage` shows `uhr.link {an, teilnehmer}` and `regler.clock`. The studio always leads: a tempo change made in another Link program is overwritten and never reaches the studio. `link_bruecke_fehlt` = the Link program is not running, say so instead of retrying |
| Where a deck is in its track | `lage`, field `abschnitt` of the deck: the section the playhead is in and the bars until the next change (`bis_wechsel_takte`, `danach`); only on a prepared track with sections. `pad {deck, aktion: vorschlaege}` lists the suggested cue places, `pad {deck, aktion: uebernehmen}` puts them into the free pads (set pads stay). Sections are a reading of loudness and bass share per bar, not a listening model: a continuous track can show none, and a band edge can sit a bar or two early |
| Listen behind a closed fader | `hoeren {deck}`: `vergleich.trim_vorschlag_db` is the absolute target for `deck/N/trim` (clamped to ±24); `trim_unbekannt` means no suggestion |
| Start, stop and jump a deck | `deck_start {deck, ab?, quell_beat?}` starts on the next bar by default, only on a closed deck (`ziel_ungehoert` on an open one) · `deck_stopp {deck, ab?}` stops (default: now) · `sprung {deck, ziel \| delta}` jumps to a source beat or by beats, snapped to the raster, phase kept; refused on an open deck, because that material is heard |
| Stop what you started | `abbrechen` (also stops running `klang fahre` fades) |
| Wait on the clock | `warte {takte 1..64}` (a count from now) or `warte {bis_takt N}` (until bar N begins, counted from 1 as in `lage.uhr`; a bar that has begun answers at once, `schon_da`; at most 128 bars ahead). A stopped clock ends `bis_takt` only at its deadline (`warte_frist`), so look at `lage` when it takes long |

Read `hinweise` in the answer of every `strudel` write: an empty list is clean, a `Strudel:` line means Strudel skipped
something and the pattern plays unchanged there (the usual one is arithmetic with a plain string, see `references/strudel.md`).

## Finding a sound, and reading what is already wired

**Looking for a sound: search first, then build.** Once at the start of a session that builds sounds, `bestand_karte`.
Then `klaenge` for one-shots, loops and your own recordings (`einsatz`: `sofort` plays now, `werkstatt` needs a kit
build or loading, `nur_live` is never loaded), `bibliothek` and `stoebern` for tracks, `anschluss` for tracks that fit
after the running one.

**Read what is already wired before you build.** `graphen` answers a `geladen` block beside the library: the graph already
sitting on each channel (`erz/5, 6, 7, 9, 10` among them), and `graph_plaetze` gives every place with its knobs. One session
found five voices (organ, lead, shaker, conga, guitar) loaded and ready to play: the survey costs one call and saves building
a part that is already there. Getting everything out of what you have starts with knowing what that is (`references/studio-gotchas.md`,
"Reading what the studio holds").

## What the human sees

The Strudel place has a large view that shows the editor of every stream with a state word (`PLAYING`, `SILENT`, `CHANGED`
for unsent text, `ERROR`). What you send with `strudel` shows there as `pattern <n> by <who> · since bar <m>` (the human's
own text as "you"): they see which stream you touched and when it lands. This is read from the page code, not seen on a screen.

## Steering the journey by voice

The human talks about the evening ahead of time. One sentence that asks for the next track ("next one", "a bit more energy",
"take that one next") is one `weiter` call: `energie: heben|senken` for more or less energy, `wahl` for a named track, `set`
once per evening. It needs a prepared set (`set_vorbereiten` before the evening).

- Say the `andreas` sentence of the answer back, in the studio voice if it runs. The track runs on a closed deck; never open
  the channel yourself, the human brings it in with his own hand.
- A refusal is one sentence with the way out. `kein_anschluss`: offer `wahl` or a wider `fenster`. `kein_freies_deck`: wait
  until the human takes a deck out.
- Everything else he says about the journey stays conversation, not a tool call. The stop key stays the stop.

## Mixing layer

Via `regler`, all off by default; `lage.regler` shows what deviates.
- **Sidechain:** `duck/tiefe` (dB, 0 = off, −6 to −9 is usual), `duck/release` (ms). Every `bd` in the drum pattern
  ducks bass and melody at the sample of the kick; without `bd` nothing pumps.
- **Reverb:** `<kanal>/send/2` (dB, −200 = off) on `deck/1|2` and `pad/1|2` feeds it, `fx/2/rueckweg` returns it. On a stream alias `erz/<n>` the sends mean something else: `send/1` is the hall return and `send/2` the delay return of the Strudel module, both only after `strom_send` created them (`kein_alias_ziel` before), `send/3|4` are `kein_modul_send`. Start with −12 to −6. The send is
  per channel: on `erz/1` the kick gets reverb too.
- **Glue** on the master is the human's knob. Suggest a value, do not set it.

Announce every change and ramp it (`regler … takte: 4`); never all three at once.

## Tempo for other programs and devices

Other programs and devices can follow the studio, never lead it: `tempo {link: true}` publishes tempo and bar one to every
Ableton Link program on the network, `tempo {clock: true}` sends a MIDI clock that starts a device on the next bar one. Both
are off until someone switches them on; switch them only when the human asks for it.
