---
name: djk-production
description: 'Use when a track is to be built or continued in the cypher-dj arrangement: "produce a track", "build me a techno loop", "add a bass line", "make the arrangement", "mix it", "master it", "export the track". Also when a project stays a loop, the mix is muddy, the loudness is off, or a change was refused with rev_veraltet, spur_unbekannt or transport_laeuft. Not for playing live with a human (djk-live) and not for cutting loops or stems out of a finished recording (track-analysis).'
---

# djk production: building a track in the arrangement

You build a track from the idea to an exported file through the MCP server **`djk-hand`**. The project belongs to the
studio's page server; you change it only with command lists, never with files. The human sees every change on the page at
once and can undo each one.

## The loop you work in

| Step | Tool |
|---|---|
| read | `proj_lage` (tracks, clips, ids, rev), `lage` (tempo, what else is playing) |
| build | `proj_aendern {label, befehle: [...]}`: one list is one undo step, all or nothing |
| play | `proj_transport {aktion: "start", beat: 0}`, then `warte {takte: 4}` |
| measure | live: `pegel`, `spektrum`, `mischung`; offline: `proj_lautheit`, `proj_analyse`, `proj_export` |
| correct | only with a named, measured fault; `proj_undo` takes one step back |
| choose | an impression with several plausible causes: `mix_runde {aktion: start \| lage \| hoeren \| waehlen \| ende}`, up to three candidates (`proj_aendern` commands) heard as places A to D, nothing written before the pick (skill `djk-craft`, `mix.md` X19) |

You do not hear. Measurements find faults (clipping, an empty band, a track 12 dB too loud, a phase problem); they do
not tell you whether the track is good. Say what you measured and leave the verdict to the human.

## Rules

1. **Ids are read, never guessed.** The server gives track ids (`s1`, `s2`, ...) and clip ids. After every `spur_neu` call
   `proj_lage` before you write clips to the new track.
2. **One list, one idea.** Give every `proj_aendern` a `label` that says what it does ("Bass line bars 1-8"). The label
   is what the human reads in the undo history.
3. **A failed command voids the whole list.** Read the reason, fix that command, send the list again. `rev_veraltet`
   means the project moved under you: read `proj_lage` again and rebuild the list on the new state.
4. **Transport and rendering exclude each other.** `proj_export`, `proj_freeze` and `proj_lautheit` need a stopped
   transport. A transport the human started is theirs: `transport_laeuft` means wait or ask, never stop it for them.
5. **Mix while you write.** Every new element comes with a level, a place in the panorama and its sends. Do not plan a
   later pass that fixes everything.
6. **Bass and kick first.** Finish the low end (kick, bass, their balance) before you add melodic or textural parts.
   Decide the key before the first note and keep every pitched part in it.
7. **New parts enter quiet.** Start a new track around -12 dB and bring it up after you measured it.

A song draft that came out of a jam (`jam {nach_produktion: true}`, skill `djk-jam`) is an ordinary project: open it with `proj_oeffnen`
and continue here; a clip that came from a pattern can be regenerated with `clip_aus_muster`.

## A first track, step by step

Preconditions: no deck is playing (`tempo_setzen` is refused with `deck_laeuft` otherwise) and Stop is not pressed.

1. `proj_neu {"name": "First idea"}` creates and opens the project.
2. `proj_kits` lists the drum kits, `graphen {art: "instrument", text: "bass"}` the modular instruments, `klaenge`
   finds one-shots and loops in the library. Kit, RB-338 and Baukasten tracks render offline as they are; a Surge track
   (`geraet: {art: "wirt", name: "surge", slot: 1}`) needs its production host: `instrumente {produktion: [1]}`.
3. `proj_aendern` with the tempo and the tracks:

```json
{"label": "Tempo and tracks", "befehle": [
  {"befehl": "tempo_setzen", "bpm": 128},
  {"befehl": "spur_neu", "art": "instrument", "name": "Drums", "geraet": {"art": "intern", "name": "kit", "kit": "starter"}},
  {"befehl": "spur_neu", "art": "instrument", "name": "Bass", "geraet": {"art": "intern", "name": "rb338"}},
  {"befehl": "spur_neu", "art": "instrument", "name": "Pad", "geraet": {"art": "intern", "name": "bk", "graph": "juno-pad"}}
]}
```

   Use a kit name from `proj_kits` and a graph name from `graphen`; an unknown name is refused.
4. `proj_lage` gives the ids of the three tracks.
5. Write the clips. The short way is a Strudel pattern per clip with `proj_muster {spur_id, start_beat, code, takte}`
   (one cycle is one bar is four beats):
   - drums: `s("bd*4, ~ cp ~ cp, hh*8")` (an unknown sound name is refused with the list of the kit's sounds)
   - bass: `note("a1 ~ a1 [~ a1] c2 ~ a1 ~")`
   - pad: `note("<[a3,c4,e4] [f3,a3,c4]>")`

   The exact way is `clip_neu` inside `proj_aendern` with a `noten` list
   (`{"beat": 0, "laenge": 0.5, "ton": 33, "vel": 100}`; `beat` counts inside the clip, `ton` is the MIDI number).
6. Set levels and the loop range in one list: `spur_aendern {spur_id, fader_db, pan}` per track and
   `loop_setzen {an: true, von_beat: 0, bis_beat: 16}`.
7. `proj_transport {"aktion": "start", "beat": 0}`, `warte {"takte": 4}`, then `pegel` and `mischung`.
8. Tell the human what plays and what you measured. Wait for their word before you build further.

## From a loop to an arrangement

A loop is not a track. Lay the clips out along the time line so that something changes every 8 or 16 bars: an intro with
few elements, a build, a break that removes the kick, a drop that brings it back with one new sound, an outro that
thins out again. Copy and move clips with the clip commands of `proj_aendern`; its tool description lists every command
with its arguments. Movement inside a part comes from automation (`proj_auto`), modulators (`mod_neu` in
`proj_aendern`) and filter rides, not from more tracks.

## Mix and master

- Groups (`gruppenspur_neu`), returns for reverb and delay (`return_neu`, `send_setzen`) and insert effects are project
  commands like the others. Read `proj_routing` before you change the routing.
- `proj_lautheit` measures the loudness per track and of the sum, offline. Use it to find the track that sits far above
  or below the others.
- `proj_analyse` compares one strip against another or against the master (band energies, overlap).
- `mischung {ziel}` gives a rough verdict on the playing master against a genre curve. It is a hint, not a grade.
- `proj_export {}` renders the loop range to a WAV file and reports `lufs_i`, `lra` and `true_peak_dbtp`. A true peak
  above -1 dBTP or a loudness far from what the human asked for is a fault you name.

## When something goes wrong

| Reason | What it means | What you do |
|---|---|---|
| `ki_gestoppt` | the human pressed Stop | stop working, tell them, wait |
| `rev_veraltet` | the project changed since you read it | `proj_lage`, rebuild the list |
| `spur_unbekannt`, `clip_unbekannt` | a wrong id | `proj_lage`, use the id it shows |
| `transport_laeuft` | the human's transport runs | wait or ask them to stop it |
| `deck_laeuft` | a deck plays, the tempo is locked | leave the tempo, or ask |
| `regler_abgelehnt` | the human holds that control | leave it alone for eight bars |
| `kit_unbekannt`, `klang_unbekannt` | a name that does not exist | read the list in the answer, pick from it |
| `muster_fehler` | the pattern does not parse | fix the line and column it names |
| `wirt_fehlt` | the Surge host of a production slot is down | `instrumente {produktion: [slot]}`, then again |
| `live_laeuft` | the live set sounds; a project switch would silence it | save, announce, `stille`, then switch (skill `djk-live`) |

After a mistake that reached the project, `proj_undo` is the clean way back. `proj_versionen` and
`proj_version_sichern` keep named states; save one before a large change.
