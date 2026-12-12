# Mix and master in production: routing, loudness, export, sidechain, linear phase, limits

Read this when you route groups, returns and inserts, when you need loudness numbers you can trust (`proj_lautheit`, `proj_analyse`), when you export or hand out
files with a target, when a track is to duck under another one (the key points and how to measure a duck), when an EQ must not shift phase, or when you plan past a
limit (tracks, groups, tempo map, a meter other than 4/4). The short forms of the two recipes every mix needs, the sidechain and the level before the limiter,
stay in `SKILL.md`; the rest of the sidechain is here. The arguments of a `proj_aendern` command are in `proj_befehl {befehl}`, those of the other tools in their descriptions; this card holds the order of work and the mistakes.

## Routing and reading the mixer

- Groups (`gruppenspur_neu`), returns for reverb and delay (`return_neu`, `send_setzen`) and insert effects are project commands like the others. Read `proj_routing` before you change the routing. A group can be a member of a group (`gruppenspur_neu {mitglieder}`
  takes tracks and groups, `ziel_setzen` moves one under another; a cycle is `routing_zyklus`), so a drum bus can hold a kick bus. All groups together are 16 (`routing_grenze`). Saved groups: `references/sampler.md`.
- `proj_lage {kompakt: true}` keeps the mixer picture without insert values, knob values and pattern code, and `proj_lage {spuren: ["s2", "master"]}` reads only those
  strips; read the values of one stage with `proj_routing`.

## Loudness and analysis

- `proj_lautheit` (the first two sentences are in `SKILL.md`): `je_takte: 8` adds the curve over the whole range, one value per window of eight bars, from the same renders: ask once for the
  whole song, not once per section.
  A track the project keeps silent is listed with its reason (`ruht` for resting clips, `clip_stumm` for muted ones), not as an empty measurement.
  The per-track numbers pass through the master chain by default, a `lim` stage included. In one session, with the master pushed hard into the limiter, every loud track read near the ceiling and the
  numbers no longer followed the faders. For the balance of the tracks use `ohne_master: true` (also on `proj_analyse`): it renders without the master stages and fader, the group chains, sends and returns stay as the mix has them, and the answer says `messpunkt: "vor_master"`. Measure the balance that way, set the master level afterwards. Every answer carries `rechenzeit_s`.
- `proj_analyse` compares one strip against another or against the master (band energies, overlap).
- `proj_analyse {urteil: true}`, the rest after "name it that way": It no longer says "too quiet" for a section whose level fell by 4 dB or more
  against the one before (a break; `ungeprueft` names the bars it held back), it compares the loudest section with the intro and with the outro for the arc, `mono_tief` does not count a track's low band below -50 dB, and the resonance hint of a track strip skips the fundamental of a note that track plays. A finding for a part you left out on purpose that still comes is yours to dismiss, and say so; where a hot kick and the limiter keep intro and outro as loud as the drop,
  read the curve of `proj_lautheit {je_takte: 8}` too.
  A run costs time (one session, 64 bars, 11 tracks: `proj_lautheit` 4 to 6 minutes, `urteil` about 11, `proj_export` about 1). A call waits as long as its description says, and the run goes on if your
  client gives up first, so set a long client timeout; a second `urteil` during a run is answered `beschaeftigt`.

## Exporting and handing out

- To print a track, group or return to audio, use `proj_resample`: `proj_bounce` and `proj_zusammenfuehren` refuse a chain with inserts (`merge_inserts`). Files of the mix, every track alone and every return: `proj_export_spuren`. Both are in `references/sampler.md`.
- The MIDI of the parts as a file next to the stems and the master: `proj_export_midi {}` writes `<slug>.mid` with all parts and one file per instrument track for the loop range (or `von_beat` to `bis_beat`). It renders nothing and works with the transport running. Audio, stream and machine tracks and muted tracks are not in it, and `ausgelassen` in the answer names each one with its reason. The deterministic stages of a track's MIDI chain are applied (chord, scale, synced arp, velocity curve and fixed value, groove swing; `stufen: false` writes the clip notes as stored); the random ones (random or free arp, velocity `zufall`, `chance` below 100, groove `humanise`) are not in the file, and `nicht_angewandt` in the answer names them per track.
- `proj_export {}`, the rest: With `ziel {lufs_i, true_peak_dbtp}` read `lufs_abstand`:
  `ziel_ok` ignores the loudness distance and turns false only on the peak; `ziel_regel` says it in the answer (the distances, the tolerance used, loudness none, true peak any excess).
  Nothing enforces a master level: the set limiter ceiling (default -1 dBTP) is what the peak is compared with.
  An answer of `proj_export`, `proj_export_spuren`, `proj_export_midi`, `proj_stems` or `mix_aufnahme` with `fluechtig: true` names a file in a RAM folder of a test instance: it is gone when that instance stops, so copy it out before.

## Sidechain: the rest

The short form (two routes, the refusals `sidechain_spaet`, `sidechain_zyklus`, `sidechain_quelle`) is in `SKILL.md`. What it leaves out:

- Key sources: `deck` (numbers 1 to 4) and `erz` (number 1) key on the DJ mixer inputs and are live only; leave `punkt` out for them (the `insert_setzen` line is the route 2 example in `SKILL.md`).
- Details of route 2: (`pos` is required: 0 puts the stage first, a later stage moves back; `duck_durch_kick` appends at the end.) A stage has one key: `key` and `sc` exclude each other.
   Change the key later with `insert_param_setzen {insert_id, param: "key", wert: {...}}`; `wert: null` removes it.
- Reading the duck: the gain reduction of the stage is `ins_gr` in `lage` (key `ins/komp/<n>`, in dB, only while the project plays and the stage computes); `proj_routing` shows the settings of the stage.

### The preset and a long kick tail

The preset suits a short kick. In one project, with a kick that has a long tail, it held the bass about 17 dB down on average; a threshold about 10 dB
below the kick peak, ratio 4 and release 90 ms gave about 4 dB. One project, not a rule: after you duck, measure the bass alone (`proj_lautheit`) and
set the values from that. `proj_lautheit` renders each track through its group and the master with a keyed compressor still ducking, so the bass in that
list already includes the duck.

## Linear-phase EQ

An `eq` stage can filter without phase shift in the export: `insert_param_setzen {insert_id, param: "linear", wert: 1}` (0 goes back to minimum phase). Use it where phase matters, for example on a bus that is mixed with a parallel copy of itself. It is a render property: while the project plays (live, freeze, tap and an export that has to run in real time because of a plugin stage) the stage is the normal EQ with the same bands and no extra latency, so nothing is late; the offline render (export, bounce, stems) filters with 4096 taps, compensates its 2048 samples (42.7 ms) on every path so the file stays aligned. A linear stage is a static EQ in both modes: its dynamic bands and key are off while playing too, so the export sounds like the playback. The accuracy below about 60 Hz is limited in the render, so leave low cuts to a minimum-phase stage. Render limits, checked when you set it: at most 16 linear stages per project (`linear_voll`) and a limit on the delay the compensation holds (`pdc_zu_lang`); a refusal changes nothing. Measured only: how it sounds is not judged by a listener yet.

## Limits and other meters

- At most 128 tracks, 16 groups, 8 returns, 32 Baukasten tracks per project (rack members count), 8 kit devices and 8 rack devices; a command that would pass one is refused.
- One meter per project and, unless a tempo map is set, one tempo. A project can carry a tempo map of at most 31 entries (`proj_aendern` `tempo_karte_setzen`, `tempo_punkt`, `tempo_punkt_weg`; `proj_transport` `tempo_karte_an`/`tempo_karte_aus`; 60 to 200 BPM). `proj_midi_import` turns the tempo changes of a file into map entries (`karte_eintraege`), and freeze, resample, bounce, merge and recording run under the map and carry `karten_stempel`. Plugin instruments share the two Surge host places (a third is `slot_belegt`); plugin effects sit on `host` stages, `insert_info` gives their `max_stufen` (`references/sound-and-machines.md`).
- `taktart_setzen {taktart: [n, 4]}` (n 2 to 12) sets another meter; other denominators are refused. The ruler, the bar fields, the metronome accent, the count-in, the start quantise and the recording start follow the meter (a bar is n beats). Pattern clips stay four beats per cycle at every meter, so read a pattern clip back (`proj_noten`: `laenge_beats`, `beat_bis`) before you plan how many cycles fill a bar.
