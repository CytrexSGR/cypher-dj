# Mix and master in production: routing, loudness, sidechain, linear phase, limits

Read this when you set levels and headroom, plan the buses and sends, route groups, returns and inserts, when you need loudness numbers you can trust (`proj_lautheit`, `proj_analyse`), when a track is to duck under another one (the key points and how to measure a duck), when an EQ must not shift phase, when a pre-master or stems go to someone else, or when you plan past a
limit (tracks, groups, tempo map, a meter other than 4/4). The short forms of the two recipes every mix needs, the sidechain and the level before the limiter,
stay in `SKILL.md`; the rest of the sidechain is here; export and delivery files are in skill `djk-release`. The arguments of a `proj_aendern` command are in `proj_befehl {befehl}`, those of the other tools in their descriptions; this card holds the order of work and the mistakes.

## Mix order and balance

The order of the steps is in `djk-craft`, `mix.md` X1. The books behind it, for the studio's loop of write, measure, correct:

- Drums first (the rest muted), then the kick against the bass, then the other parts in order of importance (Snoman 2025, mixing).
- Rank the sections of the track and the parts in each. Build the balance of the most important section first, starting with its most important part. For each part set its routing, polarity, high-pass and pan before you decide its fader level, and note every fader that will not stay put: that is a masking problem, to be fixed by processing or arrangement, not by another fader move (Senior 2026, balancing and the assignment after multing).
- Level balance carries more than EQ or automation; people stop half an hour too soon (Senior 2026, citing an engineer's remark on balance).
- Effects come after balance, pan, EQ and compression (Owsinski 2022, interview on building a mix).

## Levels and headroom

- A new track starts quiet (`SKILL.md`, rule 7). One engineer keeps the master bus around -10 to -12 dBFS before any processing and takes deeper busses down 6 to 8 dB on the way, which leaves room for compressors and saturation to work at sensible thresholds (Owsinski 2022, interview on setting levels). That is one habit, not a rule: measure against `pegel` and `proj_lautheit`.
- Loudness is a mastering question, not a mixing one. In one mastering client's case, bus compression added only to sound louder gave a mix that sounded loud but not better; the engineer would rather get mixes without it, because the decision is irreversible once taken without the view of the whole release (Katz 2002, dynamics).
- A file that goes to a mastering engineer is a pre-master: no compression or limiting on the master bus, 3 to 6 dB of headroom under the highest peak, not normalised, and the reverb and delay tails at the end intact (Secrets of House Music Production 2015, what a mastering house wants). In the studio switch the master `lim` stage off (`insert_an {insert_id, an: false}`, the id is in `proj_routing`), export with `proj_export` and read `true_peak_dbtp`. For a track the studio masters itself the chain in `SKILL.md`, "Level before the limiter", applies, and the delivery files are in skill `djk-release`.

## Buses and sends

- A drum bus: send kick, snare, hats and the rest of the kit to one group with a single compressor and EQ across it, so the parts act as one block; one fader then moves the whole section (Secrets of House Music Production 2015, busses; Snoman 2025, subgroups: a subgroup has all the functions of a channel, inserts and sends included). In the studio: `gruppenspur_neu {mitglieder}`, then `insert_setzen {strang_id: "<group id>"}`.
- One reverb or delay on a return, fed by many tracks through sends, saves processing power and puts the parts in the same space (Secrets of House Music Production 2015, aux busses; The MIDI Manual, 3rd ed, aux sends). An insert reverb with one wet/dry control lowers the dry signal as the wet rises and can soften transients; a send leaves the dry untouched (Snoman 2025, auxiliary buses). In the studio: `return_neu`, `send_setzen`.
- A send is taken after the track fader by default, so pulling the fader pulls the reverb with it. A send taken before the fader is for when you want to hear only the effected sound (Secrets of House Music Production 2015, aux busses): `return_aendern {return_id, pre: true}` (mute still silences it; fields: `proj_befehl {befehl: "return_aendern"}`).
- Build the groups and returns before the first fader move; reading and changing them is `proj_routing` and the next section.

## Routing and reading the mixer

- Groups, returns and inserts are in `SKILL.md`. A group can be a member of a group (`gruppenspur_neu {mitglieder}`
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

## Sidechain: the rest

The short form (two routes, the refusals `sidechain_spaet`, `sidechain_zyklus`, `sidechain_quelle`) is in `SKILL.md`. What it leaves out:

- Key sources: `deck` (numbers 1 to 4) and `erz` (number 1) key on the DJ mixer inputs and are live only; leave `punkt` out for them (the `insert_setzen` line is the route 2 example in `SKILL.md`).
- Details of route 2: (`pos` is required: 0 puts the stage first, a later stage moves back; `duck_durch_kick` appends at the end.) A stage has one key: `key` and `sc` exclude each other.
   Change the key later with `insert_param_setzen {insert_id, param: "key", wert: {...}}`; `wert: null` removes it.
- Reading the duck: the gain reduction of the stage is `ins_gr` in `lage` (key `ins/komp/<n>`, in dB, only while the project plays and the stage computes); `proj_routing` shows the settings of the stage.

### What the books give

- The book's starting values are ratio 9:1, attack 5 ms, release 200 ms. The preset `duck_durch_kick` starts elsewhere (ratio 8, attack 1 ms, release 150 ms; studio values, not the book's), so for the book values write a `komp` stage with `werte` {ratio: 9, attack: 5, release: 200} (route 2 in `SKILL.md`). Then lower the threshold until every kick reads at least 3 dB of gain reduction, and set the make-up gain so the loop is as loud as with the compressor bypassed, since louder always sounds better and misleads you (Snoman 2025, bass sidechain). A longer release gives the pump you can hear; shorter keeps it tight.
- Key the compressor from a copy of the kick that is kept just for that (a second kick track), so that the pumping stays when the audible kick leaves in a break or drop (Snoman 2025, bass sidechain). In the studio this is a track with the kick pattern and its fader pulled down, used as `kick_id`; keep it unmuted, because a muted key track gives no key (`djk-craft`, `mix.md` X7): the fader down, not the mute, is how the key track stays silent in the mix; in route 2 use `punkt: "pre"`, because `post` follows the lowered fader. Not tried in the studio.
- The effect is not only for bass: pads, leads, percussion, even delay and reverb pump this way (Margulies, Live 10 Power, sidechain).
- Ducking solves competing low frequencies between kick and bass (Margulies, Live 10 Power, sidechain); the other tool for it is arrangement, that is, bass notes that stay off the kick steps (`djk-craft`, `mix.md` X6).

### The preset and a long kick tail

The preset suits a short kick. In one project, with a kick that has a long tail, it held the bass about 17 dB down on average; a threshold about 10 dB
below the kick peak, ratio 4 and release 90 ms gave about 4 dB. One project, not a rule: after you duck, measure the bass alone (`proj_lautheit`) and
set the values from that. `proj_lautheit` renders each track through its group and the master with a keyed compressor still ducking, so the bass in that
list already includes the duck.

## Linear-phase EQ

An `eq` stage can filter without phase shift in the export: `insert_param_setzen {insert_id, param: "linear", wert: 1}` (0 goes back to minimum phase). Use it where phase matters, for example on a bus that is mixed with a parallel copy of itself. It is a render property: while the project plays (live, freeze, tap and an export that has to run in real time because of a plugin stage) the stage is the normal EQ with the same bands and no extra latency, so nothing is late; the offline render (export, bounce, stems) filters with 4096 taps, compensates its 2048 samples (42.7 ms) on every path so the file stays aligned. A linear stage is a static EQ in both modes: its dynamic bands and key are off while playing too, so the export sounds like the playback. The accuracy below about 60 Hz is limited in the render, so leave low cuts to a minimum-phase stage. Render limits, checked when you set it: at most 16 linear stages per project (`linear_voll`) and a limit on the delay the compensation holds (`pdc_zu_lang`); a refusal changes nothing. Measured only: how it sounds is not judged by a listener yet.

## Stems

Delivery files and the export calls are in skill `djk-release`; what the books say about the mix that stems come from:

- A stem is a submix of related parts (drums, percussion, bass, guitars, keys, pads, backing vocals, lead vocals, effect returns) recorded alongside the main mix; adding the stems back gives the mix (Senior 2026, mix stems). Stems let you change the mix later without a full recall, give remixers more access, and serve live shows (same source). Busses make stems easy to bounce (Secrets of House Music Production 2015, busses).
- Stems do not add back to the mix if they pass through master-bus processing. Think carefully whether alternate versions should carry the master chain; switch it off for stems, instrumentals and a cappellas (Senior 2026, mix stems).
- Plan for it while you build: put each role in its own group (see Buses and sends), name the tracks by role, and give effect returns their own file. The studio's `proj_export_spuren` writes the mix, one file per unmuted track and one per fed return, wet only; it writes no group sums, so the stems of the book are the sum of those files (`djk-release`, `references/delivery.md`).

## Limits and other meters

- At most 128 tracks, 16 groups, 8 returns, 32 Baukasten tracks per project (rack members count), 8 kit devices and 8 rack devices; a command that would pass one is refused.
- One meter per project and, unless a tempo map is set, one tempo. A project can carry a tempo map of at most 31 entries (`proj_aendern` `tempo_karte_setzen`, `tempo_punkt`, `tempo_punkt_weg`; `proj_transport` `tempo_karte_an`/`tempo_karte_aus`; 60 to 200 BPM). `proj_midi_import` turns the tempo changes of a file into map entries (`karte_eintraege`), and freeze, resample, bounce, merge and recording run under the map and carry `karten_stempel`. Plugin instruments share the two Surge host places (a third is `slot_belegt`); plugin effects sit on `host` stages, `insert_info` gives their `max_stufen` (`references/sound-and-machines.md`).
- `taktart_setzen {taktart: [n, 4]}` (n 2 to 12) sets another meter; other denominators are refused. The ruler, the bar fields, the metronome accent, the count-in, the start quantise and the recording start follow the meter (a bar is n beats). Pattern clips stay four beats per cycle at every meter, so read a pattern clip back (`proj_noten`: `laenge_beats`, `beat_bis`) before you plan how many cycles fill a bar.
