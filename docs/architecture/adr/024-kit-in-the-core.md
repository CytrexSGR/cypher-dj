# ADR 024: Kit in the core (Strudel, stage 1)

Status: accepted 2026-09-27 (Cypher; Andreas: pulling 54/56 forward on his call of /write-plan).

## Context

ADR 010 fixes that generators deliver only events and that the sound comes from a host (SunVox, slice 57),
via JACK MIDI with return path, pulse and latency lead time (slice 54). That makes three L-slices before a pattern sounds.
Andreas' shared play lives in Strudel (live act 26./27.09.); word commands like "hihats" need a short path.

## Decision

`/erz/strom` gets the target form `kit:<name>`. The core plays `klang[note]` of a kit (single shots,
stereo float32, 48 kHz) at the sample of the beat into the input of a generator channel. The network loads the kit; the
core swaps the pointer in the cycle and returns the old one as an event for release (same pattern as `/k/mapping`, slice 35).

## Consequences

- Sample-exact without return path; no synthesis, no pitch: melodic material stays with slice 57.
- I3c is suspended in stage 1 (INTERFACES §4.8), because there is no listening pass for generators yet.
- Kits are kept together under `~/.config/cypherdj/kits/`; `djk/generator/kit_build.py` builds them from Strudel lists.

## Discarded

| Route | Why not | Evidence |
|---|---|---|
| Strudel in the browser as a third audio input | browser clock drives, `setPattern` without grid, the death of the page takes the sound with it | ADR 017 |
| MIDI to SunVox first | three L-slices before the first sound | ROADMAP 54, 57 |

## Sends

Status: decided 2026-12-16 (spike W0-4 of the Strudel machine plan, code read at `feat/rack` on `e4b685b30`); implemented 2026-12-17 by W2-G (see "Implemented (W2-G)" below).
This section is separate from the amendments: it answers one question, where the per-pad and per-hit `room` and `delay` of a kit stream go.

### What the code does today (verified)

1. A stream has no mixer channel. `Kern::quellen_block` (`core_sources.cpp`) fills `quell_.strom_l/r[n - 1]`, then the duck (streams 2 and 3 only, `DUCK_STROEME`)
   and the live stream compressors (`strom_stufen`) act on those buffers. They reach a mixer input only through a `strom` track of the arrangement
   (`ArrStromSenke::block`, l/r only), which is a track strip in a top group with `dj` and leads into a container strip (deck/1, deck/2, pad/1, pad/2).
2. `fx/3` and `fx/4` are the mixer send buses `fx_l_[2]` and `fx_l_[3]`. `Mixer::verarbeite` zeroes them first (`mixer.cpp:495`), the strips fill them
   (post-fader send 3/4 of the whole channel; for `fx/3` also the FX 3 insert group and the K4 diversion `arr3_route`), and `Mixer::send_rueckweg`
   (`mixer_graph.cpp:145`) runs the graph of the bus and adds its output times `fx/<n>/rueckweg` to the master sum. **Without a graph on the bus nothing is
   read: a send into it is silent.** (The K4 diversion falls back to the master sum without a graph; a send must not.)
3. A track strip has two send systems and neither fits: its send knobs go to the arrangement returns `ret/1..8` (project returns with their own Hall,
   PDC-aligned), and its `fx/3` switch (`arr_mischen_track.cpp:245-260, 329-380`) moves the whole post-fader signal of the track into the `fx/3` bus. There is no
   `fx/4` path from a track and no partial share.
4. The send of a whole container strip (one level for the whole channel, dry stream included) cannot give a level per pad or per hit.
5. Consequence: a rack send cannot be written into `fx_l_[2/3]` from stage 1 (the buses are zeroed later in the same sub-block); both options below need a
   new input on the mixer side. The plan's line "post stream insert" does not hold for a write inside `Erzeuger::block` either: duck and `strom_stufen`
   run after it and do not act on the share (see Residuals).

### Options weighed

| | (a) rack send inputs straight into the fx/3 and fx/4 buses | (b) the share rides the strom track strip into the container strip (chosen) |
|---|---|---|
| injection | new `Mixer` input added to `fx_l_[2+s]` after the zeroing | `Erzeuger` send buffers, then `ArrStromSenke`, then the fader loop of `mischen_spur`, then the container input, then the strip of the Kanalzug, then `fx_l_[2+s]` |
| track fader, pan, mute, solo | ignored | exactly the factors of the dry stream |
| group fader and mute | ignored | the product the FX 3 diversion uses |
| container fader, trim, crossfader | ignored | trim x fader x crossfader weight, like the K4 share |
| stream without a strom track, muted deck, faded-out side | the hit's room and delay keep sounding with no dry | silent with the dry |
| files and subsystems | about 5 files in 3 places (erzeuger, quellpuffer, mixer) | about 12 files in 6 places (erzeuger, quellpuffer, arr_strom_senke + `ArrSenke`, arr_mischen_spur + arrangement.h, kern, mixer + Kanalzug) |
| real-time cost | one add of two buffers per block with a send | about 6 passes of 4 x m multiply-adds per module and block with a send (about 3000 flops at m = 128, under 1 microsecond), none without |
| size of W2-G | M | L |

(c) Sending into the arrangement returns `ret/1..8` was dropped: they exist only if the project defines them, and the plan fixes `room` and `delay` to the
graphs on `fx/3` and `fx/4`. (d) Scaling an (a) send by the strip gain of the previous block was dropped: one block late, no container strip, a scalar
standing in for a per-sample course.

### Decision

**(b).** The send of a kit stream is not a send level of the stream; it is a second signal of the strom track that goes through the same strip and lands
in the return instead of the master sum. A rack send that ignores fader and mute (a) would be heard as a ghost: the deck is faded out or muted and the room
of every hit keeps playing at full level. That is wrong in a DJ studio, and the price of doing it right (L instead of M) is paid once by the developer.

Injection chain, exact (s = 0: `room` into `fx/3`, s = 1: `delay` into `fx/4`):

1. `Erzeuger::block` writes `send[s][stream]` = the voice output after the pad's sound path times the send level of the hit (pad default x hit override,
   tail codes 99 and 100), into fixed buffers of `Quellpuffer` (`send_l/r[2][QP_STROEME]`, `MIX_BLOCK` frames each, allocated in the constructor) and sets a flag
   `send_da[s][stream]`. A buffer is zeroed lazily, only when its flag was set in the previous sub-block; a stream without a send costs no memset.
2. `ArrStromSenke` gets a read accessor `send(spur, s, kanal)` that returns the buffer of the track's stream, or `nullptr` while the flag is clear.
3. `Arrangement::mischen_spur`, in the fader loop (`arr_mischen_track.cpp` after `l = bl * lin * gl * g_ms`): when the accessor is not null, the share
   `send[t] * lin * gl * g_ms` (the same four variables as the dry, same sample) is multiplied by the group chain product the FX 3 diversion uses and added into
   `dj_rack_l/r[s][dj_k - 1]`. The share does not pass the track's insert chain, DJ filter, EQ, kill, isolator, colour FX or beat FX. New members live in a small header
   (`arr_rack_send.h`), because `arrangement.h` has 959 of 1000 lines.
4. `core_signalbox.cpp` (in `Kern::audio`) zeroes the pairs with the DJ pair of a handed channel and passes them like `dj_fx3_ausgang`; `container_fuellen` weights them with
   the module weight `gm` (the same loop as the FX 3 share) and writes `Mixer::rack_send_eingang_l/r(k, s)` plus `rack_send_markiere(k, s)`.
5. `Mixer::kanal` gives the Kanalzug a second extra input pair (`KanalzugAusgang::zus2_*`, additive at the end of the struct, trim x fader per sample, as
   `zus_*` of K4). A strip with a marked share does not fall asleep (`!a3` becomes `!(a3 || rack)` in `schlaf_schritt`). `Mixer::rack_route(k, n)` multiplies by the crossfader
   weight (a strip routed to a group bus: weight 1) and adds into `fx_l_[2+s]` **only while `send_bk_[s]` is set or a graph blend is open**, else the share is dropped.

Behaviour, in numbers (pinned by `core/tests/test_generator_rack_sends.cpp`, the numbers are those of `test_mixer_fx3_lane` for the K4 share):

| what the user does | what the share does |
|---|---|
| track fader -6 dB | x0.5012, the dry's factor in the same block |
| track pan centre | x0.70711 per channel (the strip's pan law), the dry's |
| track mute, or solo on another track | fades to exactly 0 over `ARR_STUMM_BLENDE` = 480 samples, as the dry |
| group fader or mute | the product of the enclosing groups' fader and fade, as the FX 3 diversion |
| container fader -6 dB, trim +6 dB | x0.5012, x1.9953 |
| crossfader +0.5 against the strip's side, cut | x0.5, x0 |
| EQ, kill, DJ filter of the container strip | do not act on the share (they never did on the K4 share) |
| no graph on the bus of the send | silent (a graph only on the other bus: silent) |
| no strom track for the stream, or a track that does not lead into a DJ channel | share dropped, the dry is unchanged |
| a stream with no send in a block | nothing runs: the mix is bit-identical to a build without the feature |

Dry balance: the share only adds into the send buses, the dry paths are untouched, so the dry mix is bit-identical with and without sends (the 0.1 dB
criterion of W2-G holds by construction and is measured once on a test instance).

Real-time: no allocation, no lock, no syscall; all buffers exist after the constructors; the work is flat loops over `m` frames plus the flag test per stream and
strip. New real-time sources (`arr_rack_send.h` and the changed lines in existing files) are added to `core/tests/test_realtime_sources.py` by W2-G; the alloc trap case
(G8) is in the skeleton.

### Residuals (documented, not fixed here)

- **Latency.** The share is added behind the track's PDC place and is not delayed by it, so it leads the dry stream by the latency of the track chain (0 samples
  while no stage reports latency; the built-in stages are 69 to 86 samples each; a host stage up to `ARR_HOST_LAT_MAX` = 8192). For reverb and echo sends this is not audible; a
  PDC ring for the share would be a later change.
- **Duck and stream compressor.** `Erzeuger::block` writes the share before the duck and `strom_stufen`, which act on the dry buffers only. Stream 1 is not ducked; a kit
  on stream 2 or 3 would send its room undamped under the kick.
- **Stream recorder and `pegel`.** They read the dry stream buffers and do not hear the share.
- **A strip routed to a group bus** (`ziel` 1..4) sends the share into the bus-independent fx buses at weight 1; the fader of that bus does not act on it.
- **Sound of `room` and `delay`.** It is the graph on `fx/3` and `fx/4` that makes the sound; the rack UI shows its name next to the send knobs. Whether the
  studio has a graph there after a restart was not checked in this spike; without one both sends are deaf and the rack must say `kein_graph` (reason code for the
  generator's deaf list, next to `nur_strom_fx`). The built-in Hall on `fx/2` needs no graph; mapping `room` to it would be a different decision and is not taken here.

### Implemented (W2-G)

Built as decided: option (b), chain exactly as listed under "Decision". Measured and pinned by `core/tests/test_generator_rack_sends.cpp` (E1 to E5 voice half, G1 to G8 mixer half, G8 is the
alloc trap with 0 allocations), `test_quellpuffer.cpp`, `test_arr_stream_sink.cpp`, `test_arr_rack_send_track.cpp` (S1 to S7: fader -6 dB x0.5012, pan centre x0.70711, mute and solo of another track
fade to exactly 0 over 480 samples, group fader and mute, nested groups, no flag leaves the pairs untouched and the dry bit-identical, dropped shares) and `test_core_rack_send.cpp` (K1 to K4 through the
whole Kern: `room` into the input of `fx/3` at peak 0.2828 with `fx/4` at 0, `delay` into `fx/4` only, no graph gives silent buses and a master bit-identical to a run without sends, container fader -6 dB x0.5012
on share and dry). New files: `arr_rack_send.h`, `arr_rack_send.cpp`. Changed: `generator.h/.cpp`, `quellpuffer.h` (112 buffers: 48 + 2 x 2 x `QP_STROEME`), `core_sources.cpp`, `arr_types.h` (`ArrSenke::send`),
`arr_stream_sink.h/.cpp`, `arr_mischen_track.cpp`, `arrangement.h` (about 965 lines), `arr_output.cpp`, `arrangement.cpp`, `core.h`, `core_signalbox.cpp`, `core_container.cpp`, `mixer.h/.cpp`,
`dsp/kanalzug.h/.cpp` (`zus2_*`). Generator and page: `SENDS_AKTIV` is true in `generator/src/fields_table.mjs` and `ui/public/rack/rack_model.js`; the send knobs are live and name the graph of
their channel, `kein_graph` while none is loaded.

Deviation from the text above: "For the other tasks" assigned the `block()` signature and the send buffers to W2-C, but the merged W2-C only has `KitKlangweg::send_room/send_delay`. W2-G therefore built the
whole Erzeuger half: `Erzeuger::block(..., ErzSend* snd)` (`ErzSend`: `l/r[2][ERZ_STROEME]` and `da[2][ERZ_STROEME]`), the fast and the general voice path, and the sends of a voice that is fading out
(`Ausklang` carries `room` and `delay`, so a fading voice keeps its share). The lazy zero is a whole `MIX_BLOCK` pair in `Quellpuffer::leeren`. A strip with a marked share does not sleep and is not
reported silent (`stumm_`). Not run: ASan and TSan, the whole suite, a unit test of `zus2_*` in the dsp tests (they are not registered in the core build; the Kern test covers the path), a listening
test on a live instance. The residuals above stand unchanged (no PDC for the share, duck and stream compressor do not act on it, the recorder and `pegel` do not hear it, weight 1 on a group-bus target).

Fix round after review: the two send buffers of the Kern (`RackPuffer`, about 512 KB) live on the heap (`dj_rack_`, allocated once in the constructor), because inside the Kern object they overflowed the
stack of `test_kern_bremse`, which builds a Kern as a local. K5 was added to `test_core_rack_send.cpp`: a graph whose output is silent on `fx/3` with `room` 0.5 still receives the send (peak 0.2828) while
the master (the dry stream) stays bit-identical to the run without sends, so the dry balance changes by 0 dB (the acceptance asks for at most 0.1 dB). A passing graph adds its return to the master, as
intended; that is the wet share, not a change of the dry. `test_arr_live_click.cpp` read before index 0 for `von_beat` 0 (test bug, fixed). Known gap, by decision: a send is dropped without a message when the
track has no group path into a DJ channel (a stream without group, on the master, or a strip on a group bus with weight 1); the UI shows `kein_graph` for a missing graph, `taub_gruende` has no runtime state.
Still unverified: a run with a real kit on a live-like test instance and the listening check.

### For the other tasks

- W0-2 (INTERFACES §4.8): the send path is the chain above; no new OSC address; tail codes 99 and 100 keep their meaning, the core skips them until W2-C.
- W2-C: write `send[s][stream]` and the flag in `Erzeuger::block` (the signature takes the send arrays; the plan's `block()` change moves from W2-G to W2-C so the pair
  can be tested without the arrangement), and keep codes 99/100 deaf until W2-G lands.
- W2-G: size L. Files: `quellpuffer.h`, `core_sources.cpp`, `arr_stream_sink.h/.cpp` and the `ArrSenke` interface (default accessor returns `nullptr`), `arr_mischen_track.cpp`, new `arr_rack_send.h`, `arrangement.h`
  (a few lines), `arr_koerper.h` (`dj_rack_ausgang`), `core.h`, `core_signalbox.cpp`, `core_container.cpp`, `mixer.h/.cpp`, `dsp/kanalzug.h/.cpp`. Start from
  `test_generator_rack_sends.cpp`: it ends with 77 (pending) now; W2-G defines `RACK_SENDS_ERWARTET` for it in the same commit as the first API, so a missing group is red.
- If W2-G finds (b) over budget, the fallback is (a) behind a gate that passes the send only while a strom track for the stream exists in the snapshot, with the UI saying that fader
  and mute do not act on it. That is a changed decision and goes back into this section first.

## Amendment 2026-12-01: kit sound parameters, kit.json schema 2 (8E-4d)

The "no pitch" consequence above is lifted for kits: a kit sound gets static parameters in `kit.json`, and the core plays them.

**Format.** Schema 1 stays valid and byte-identical; every existing writer keeps writing it. The per-sound keys below exist only in
`"schema": 2`; a schema 1 file that uses one of them is refused by name (`halbton gibt es erst in schema 2`). Other unknown keys stay
tolerated. An older core refuses a schema 2 file as a whole (`schema ist nicht 1`): loud, never silently wrong.

| key (schema 2, all optional) | meaning | limits |
|---|---|---|
| `halbton` | semitones, varispeed: rate 2^(halbton/12) | -48..48, fractional allowed |
| `start`, `ende` | window `[start, ende)` in frames (defaults 0 and frames) | 0 <= start, start + 4 <= ende <= frames |
| `attack_ms`, `release_ms` | linear attack; release at the window end, or after the note off with `halten` | 0..2000, 0..10000 |
| `halten` | gate: the sound holds until the note off and releases then (at least 5 ms) | bool |
| `choke` | choke group: a new voice of group g fades out every voice of the same track or stream with group g, the same sound retriggered included (5 ms fade) | 0..255, 0 none |
| `tasten` | key-follow range `[lo, hi]` with lo <= note <= hi: every other note in it is an alias of the sound at (n - note) semitones | a range over another sound's note, or two overlapping ranges, are refused at load |

**Decisions (plan P3, D1 to D8).**
- D1: static per sound in kit.json; per-event overrides (begin/end as fractions of the window, semitones add, speed multiplies, attack,
  release, halten and cut override) are for live Erzeuger streams only (8E-4d T2). Without start/ende the window is the whole sound, so the
  old `floor(begin * frames)` result is unchanged.
- D2: the arrangement format does not change. Per-note sample parameters on arrangement kit tracks are deferred to **8E-4e** (the note
  passes through the MIDI stage and racks; it needs a side table and a format gate of its own). Arrangement kit tracks get every static
  parameter and pitch that follows the note through `tasten`.
- D3: the schema rule above.
- D4: the limits in the table.
- D5: rate r = 2^((halbton + key-follow + event semitones)/12) times event speed, |r| clamped to [1/16, 8], r < 0 reads backwards, speed 0
  plays nothing. Varispeed with Catmull-Rom (`warp_lies`, the interpolator of deck, launcher and warp), not the keylock stretcher. Without
  an anti-alias filter, like deck scrub and the sampler: bright sounds pitched far up alias.
- D6: linear envelope shapes (k+1)/(n+1), counted in output samples since the onset.
- D7: choke within one track or stream; Strudel `cut` uses the same numbers with that scope (superdough's is global).
- D8: real time. One shared voice reader `KitLeser` (`kit_voice.h`), inline and POD. Its fast path (rate exactly 1, no envelope, no hold)
  is the old integer loop, bit for bit; the render and kit pins guard it. A key-follow alias is an index into `klang[]` (`quelle`), never
  shared data. Note offs are queued in the arrangement kit sink only when the kit has a held sound (`Kit::hat_halten`).

## Amendment 2026-12: rack (schema 3, soft swap and the changed F11 rule, freeze, accelerate definition, gain/velocity change)

Plan: `sampleplayer/2026-12-16-plan.md` (the drum rack, a Strudel machine on kit streams). Wire side: INTERFACES section 4.8, tail codes
80 to 107 and `/erz/pad`. Code side: `djk/core/include/cypherdj/kit_param.h` is the ONE table of keys, limits and defaults; this text cites it and
never repeats a number that the header owns differently. If the two disagree, the header and its test (`core/tests/test_kit_param.cpp`) win and
this text is wrong.

**Status of this amendment:** it fixes the contract and the design that W1 to W3 build against. The core, the generator and the server do not do any
of it yet (an old core skips the tail codes and answers `/erz/pad` with `unbekannte_adresse`); where a sentence below is in the present tense it is
the target behaviour that the named task must make true and test.

### Schema 3

**Format.** Schema 1 and 2 files stay valid and byte-identical; a reader that knows schema 3 reads all three. A writer writes `"schema": 3`
**only when a schema 3 key is set** (a pad parameter, a `gruppen` entry, a humanize key, `"fassung_von"`); otherwise it keeps the lower number, so
every kit that does not use the rack stays loadable by an older core. A schema 3 key in a schema 1 or 2 file is refused by name
(`cutoff gibt es erst in schema 3`), as the schema 2 keys are in schema 1. An older core refuses a schema 3 file as a whole (`schema ist nicht 1`
or `nicht 1 oder 2`): loud, never silently wrong. Other unknown keys stay tolerated.

**Per-sound pad keys** (all optional, on a sound next to the schema 2 keys). The key name is the Strudel hap key after alias resolution, the
osc.json tail code name and the member of `KitKlangParam`, one word. Rows of `KIT_PARAM_FELDER`:

| key | code | limits (`kit_param.h`) | default | per-hit value combines |
|---|---|---|---|---|
| `pan` | 80 | 0..1 | 0.5 | overrides |
| `cutoff` | 81 | 20..20000 Hz | 20000 | overrides |
| `resonance` | 82 | 0..50 | 1 | overrides |
| `hcutoff` | 83 | 20..20000 Hz | 20 | overrides |
| `hresonance` | 84 | 0..50 | 1 | overrides |
| `bandf` | 85 | 20..20000 Hz | 1000 | overrides |
| `bandq` | 86 | 0.1..100 | 1 | overrides |
| `lpenv` | 87 | -16..16 octaves | 1 | overrides |
| `lpattack`, `lpdecay`, `lpsustain`, `lprelease` | 88 to 91 | 0..10 s, 0..10 s, 0..1, 0..10 s | 0.005, 0.14, 0, 0.1 | overrides |
| `ftype` | 92 | the strings `"12db"`, `"ladder"`, `"24db"` (a number is refused in kit.json) | `"12db"` | overrides |
| `shape` | 93 | 0..1 | 0 | overrides |
| `distort` | 94 | 0..10 | 0 | overrides |
| `crush` | 95 | 1..16 bits | 16 | overrides |
| `coarse` | 96 | 1..64 | 1 | overrides |
| `decay` | 97 | 0.001..10 s | 0.001 | overrides |
| `sustain` | 98 | 0..1 | 1 | overrides |
| `room`, `delay` | 99, 100 | 0..1 | 0 | overrides |
| `gain` | 101 | 0..4 linear (each factor, so pad gain x hit gain can reach 16) | 1 | **multiplies** |
| `accelerate` | 102 | -0.9..7 | 0 | overrides |
| `loop` | 103 | bool; **needs `halten`** (refused at load without it, because a loop with no gate never ends) | false | overrides |
| `loop_begin`, `loop_end` | 104, 105 | 0..1 of the whole sound buffer, `loop_begin < loop_end` after the clamp into the pad window | 0, 1 | overrides |
| `nudge` | 106 | -0.5..0.5 s | 0 | **adds** |

A value outside its limits is refused at load with its key name (`cutoff liegt ausserhalb 20..20000`); on the wire it is clamped (NaN is a format
error). Kit level and per sound, generator side only: `humanize_ms` (0..30) and `humanize_vel` (0..0.5), rows of `KIT_HUMANIZE_FELDER`; the core
parses and range-checks them and does not use them, the generator applies them (section "Humanize and the pattern's name", W3-B).

**Override rules.** A pad value is the default of the pad, a per-hit tail pair is the value of one hit. The per-hit value replaces the pad value
(column "overrides"), except `gain` (product) and `nudge` (sum). A pair is on the wire exactly when the Strudel hap carried the key, so an absent
pair means "the pad value applies". A pad without the key is neutral for it. **Fast path:** a voice with no pad bit set and no pair takes the old
kit player path, bit for bit (the render and kit pins guard it). Pad edits are plain `kit.json` edits (the soft reload applies them), no address.

**As built (W2-B, the loader, `kit.cpp`).** The net thread reads schema 3 into `KitKlang::param` (a `KitKlangParam`, `gesetzt` is the mask of the keys
the file carried, so a sound of a schema 1 or 2 kit has mask 0) and `Kit::gruppen` (`n_gruppen`, `gruppen_explizit`). The stream loader and the arrangement
loader share the parser. Details that the table above does not say:

- The schema check comes first: the keys of `KIT_PARAM_FELDER` and `KIT_HUMANIZE_FELDER` on a sound, and `gruppen`, `humanize_ms`, `humanize_vel` at kit
  level, are refused by name below schema 3 (`<key> gibt es erst in schema 3`). A schema 3 file accepts the schema 2 keys too. `fassung_von` is read at no
  schema (a tolerated key, as built in W1-C).
- A value outside its limits, a number where a bool is meant, a bool where a number is meant, `ftype` as a number or any string but the three names: refused
  with `<key> liegt ausserhalb <min>..<max>` / `ist keine Zahl` / `ist kein bool` and the prefix `note N (name):`. Nothing is clamped at load.
- `loop` true needs `halten` true on the same sound (`loop braucht halten`); `loop` false needs nothing. `loop_begin` and `loop_end` are clamped into the
  window `[start, ende)` (as fractions of the whole buffer) and must then be at least one frame apart; a key that the file does not carry counts as its
  table default in that check and stays at the default in the struct. Only the keys that are set are written back clamped.
- Groups: `art` is `rr`, `zufall` or `schichten`; `noten` has 2 to 32 integers, each a sound of this kit file (0..127, not an empty or key-follow note),
  each note in at most one group of the file; `schwellen` belongs to `schichten` only (an empty list is tolerated elsewhere), 1 to 7 numbers, strictly
  ascending in (0, 1), and the member count divides by the number of layers. `lade_kits` appends the groups of b with their notes moved by `KIT_NOTEN` and
  sets bit 1 of `gruppen_explizit` when b carried the key (bit 0 is the first kit). The group pick is built in W3-A (below).
- Humanize keys are range checked at kit level and per sound and not stored.

**Gain and velocity change.** Before, a kit stream's `gain` replaced the velocity (clamped to 0..1). Now `velocity` keeps its own field and the level
is pad gain x `velocity` x `gain` (as Strudel multiplies both); `.gain(1.5)` is louder instead of clamped. The one audible difference for existing
patterns is a hit with `gain` above 1 or with both fields set. The arrangement kit sink is unchanged (it has no `gain` pair).
Generator side (W2-D, done): `velocity` is its own field of the event and `gain` times `postgain` goes as code 101. Until the core of W2-C reads code 101, a kit stream's `gain` below 1 plays at full level (the old core skips the pair and the velocity no longer carries it), so W2-C must not merge after a release that ships W2-D alone.

**Accelerate definition.** `accelerate` is a control name in superdough that nothing implements (Strudel plays it silent), so the definition is
ours: `rate(t) = rate * (1 + accelerate * min(t, W) / W)`, t the time since the onset, **W the duration of the pad window** (the sound's
`[start, ende)` of `kit.json`, the whole sound when there is none, counted in frames at the kit's 48 kHz, so W is fixed per sound and does not
depend on the rate). The generator window of `/erz/fenster` is a different thing and never meant here. t is capped at W, so the factor is
linear up to the end of the pad window and then **holds its end value**, also for a sound held with `halten` or a `loop` that sounds longer than
W. The factor therefore stays between 1 and `1 + accelerate`, that is within `[0.1, 8]` over the limits -0.9..7 (it reaches exactly 8 at W for
`accelerate` 7), and together with the rate clamp `[1/16, 8]` (D5) the read position never runs backwards by accident.
It goes through the phase-continuous bend path of the voice reader (the same code as a pitch bend), not a second interpolator.

### Soft swap and the changed F11 rule

The 2026-11 kit text said the old kit is not read after a swap (F11: the swap fades out every voice with a 5 ms copy). That rule goes. A kit
stream announced again with a `kit:` target now swaps **softly** (W1-A, `generator_kit.cpp`, `kit_cache.cpp`; the tests `test_erzeuger_weich` and
`bank_erzeuger_stimmen` pin the numbers below):

- The sound data is shared: `KitKlang::geteilt` (a `shared_ptr<const vector<float>>` with the L R interleaved data of one sound; `ptr()` and `werte()`
  read it, `daten` stays for the arrangement and render kits). Only the stream loader fills it. A `KitCache` (net thread only, keyed by path, size,
  mtime in ns and the kit `gain_db`, which is applied into the data at load) holds the decoded data; a kit that did not change on disk costs a JSON parse,
  not a disk read (measured on the 120 MB techno+rec pair: 0.3 ms against 44 ms with warm page cache and 124 ms cold). The cache keeps at most
  `KIT_CACHE_MAX_BYTES` = 768 MiB of data that **no loaded Kit holds**, oldest first; what a Kit holds is never dropped, so the total can exceed the cap
  while two big kits are alive. The cap is a constant, not a setting. The arrangement and the render path do not use the cache, the mlock accounting of
  `arr_audio_cache.cpp` is untouched.
- A voice whose sound buffer (the same floats and frames) is also in the new kit **continues on the new kit**: the voice is repointed to the new `KitKlang`
  and sounds bit for bit as before, because it carries its own rate, window, gain and envelope (new pad values apply from the next onset only). A voice
  whose sound left the kit plays on from the old kit. The match is by the data buffer, not by note, so a pad that moved to another note continues too.
- The old kit is **parked** in one of `ERZ_RETIRE` = 2 slots of the stream while a voice reads it, and handed back when none does or when it has been
  parked for `ERZ_RETIRE_MAX` = 4 s; at the cap the remaining voices get the old 5 ms fade copy (F11 as a fallback, not as the rule). A third swap while
  both slots are busy gives the just retired kit back at once and fades its voices (the same fallback). A kit that comes back as the current kit
  (the same object) leaves its slot.
- `ERZ_ALT` (the old kit handed back to the net thread for freeing) is sent **only when no voice reads it**: the callback collects the kits after each
  block (`alt_frei`) and `core_sources.cpp` sends them through the event queue like `bk_frei`. The net thread frees the Kit there, so it never frees data
  under a reading voice (at most one block after the last voice ended).
- Real time: no allocation, lock or syscall in the callback. The net thread owns every `shared_ptr` reference (in the Kit objects and the cache); the callback
  holds raw pointers and never touches a reference count. `generator_kit.cpp`, `kit.h` and `kit_voice.h` are checked by `test_realtime_sources.py`;
  `test_erzeuger_weich` runs the swap, the park, the cap and the full slots under the allocation trap.

### Freeze

A project that uses a kit must keep sounding the same when the kit is edited later. **Rule (plan 2026-12-16, section 1):** a kit is edited in place.
The freeze is **lazy**: it happens **before the first edit of a kit version that a saved project names** (in `strom_kits`), not when a project starts
a stream. A kit that no saved project names is edited without any freeze, and a project that merely plays a kit makes no copy. At that first edit the
server freezes the version as a hidden global kit named `<name>-f<sha6>` (sha6 = the first six hex digits of the sha256 over the canonical kit.json
and the sound file hashes), made with hard links to the sound files (no copy of audio data) and a `kit.json` with `"fassung_von": "<name>"`; every
saved project that named the original version points at the frozen name from then on. The project stores the kit of stream 1 in its field
`strom_kits` (stream to kit name), so reopening an old project plays the frozen version. The frozen kit is hidden from `GET /kits` and from the kit
pickers; the original stays editable and the edit then lands on the original.

- Whether and how a project later repoints to the current version of an edited kit is a W1-C design question; this ADR does not promise a button for it.
- The copy-on-edit rule `<name>-2` (a copy of a kit on the first edit of a kit that a project uses; it lived in `ui/project/kit_pad.ts`
  and `kit_sound.ts`, it was not part of the 2026-12-01 amendment) **is gone** (W1-C): it made stream 1 deaf to edits. Both files now edit in place and
  call the freeze (`ui/project/kit_rendition.ts`) first.
- **As built (W1-C).** The frozen kit keeps the **schema of its source** (1 or 2) and carries `fassung_von` as a tolerated unknown key, not schema 3: the
  core and the validators accept schema 1 and 2 today, and a frozen version must stay loadable by any core. The reader that W2-B builds must accept
  `fassung_von` at every schema. The repointing covers the kit devices of the saved projects (`{art: 'intern', name: 'kit', kit}`) as well as
  `strom_kits`, so the removed copy rule loses no protection. A frozen version itself is never edited (`409 kit_eingefroren`). Undo of a pad edit is a
  per-kit stack of the previous `kit.json` (`<kit>/.verlauf`, 50 steps, dot folder: invisible to the kit hash and the core).
- **As built (W2-E).** The page server writes schema 3: `ui/project/kit_schema3.ts` mirrors the limits of `kit_param.h` (a test parses the header and
  fails on drift), `kit_storage.ts` validates them and `kitSchemaVon` decides the schema from the content. A kit is written as schema 3 only while a pad
  parameter, `gruppen` or a humanize key is set; remove the last one and it falls back to 2 (or 1), so editing the pitch of a schema 2 kit does not make it
  unreadable for a core that knows schema 2 only. The core of this branch state still refuses schema 3 (W2-B adds the reader), so a kit with a filter knob
  turned is loaded only by a core with W2-B. The click on a pad plays through `POST /rack/anspielen` (`/erz/pad`, W2-C), not through the TypeScript render.
  **Merge order: W2-E goes to main only after W2-B and W2-C**; before them a turned filter knob makes the kit unloadable for the core and the pad click silent.
  **Rest values of the knobs.** A knob rests at what the core plays for an absent key (`vorgabe` of `kit_param.h`, pinned by `rack_model.test.mjs`), so
  `lpenv` rests at 1 octave and 0 is written as a value (the filter envelope is on as soon as one F knob is set, as in superdough). `sustain` is always
  written, also at 1 and 0, because an absent sustain means full level without a `decay` and silence with one; its readout follows `decay`.
  **For W2-B:** a destructive trim and a pad swap move the pad window but not `loop_begin` / `loop_end` (fractions of the whole buffer), so the check
  `loop_begin < loop_end` after the clamp is not re-run there; the loop has no knob yet, only the API reaches it. The Python mirrors `starter/storage.py`
  `pruefe_kit` and `tools/kit_level.py` still refuse schema 3 (a schema 3 kit is reported damaged and kept, nothing is deleted).
- A frozen version made before the group rule (R3) existed records `"gruppen": []`, so the implicit round robin default never changes how an old
  project sounds.
- W1-C checks the name length and the 32 character rule of the kit name with the suffix `-f` plus six characters; a name that would be too long is
  shortened on the original part, never on the suffix.

### Groups (`gruppen`, schema 3 kit level)

`"gruppen": [ {"art": "rr" | "zufall" | "schichten", "noten": [n0, n1, ...], "schwellen": [...]} ]`. Limits (`kit_param.h`): `KIT_GRUPPEN_MAX` 128 groups,
`KIT_GRUPPE_NOTEN_MAX` 32 notes, `KIT_SCHICHTEN_MAX` 8 layers (7 thresholds, ascending in (0, 1)). Rules:

- The **head** is `noten[0]`, the note the pattern names. A note may head or belong to at most one group.
- `rr`: the members in order, one step per onset (counter per stream and group; a kit change resets it). `zufall`: random, deterministic per
  (stream, group, onset sample), so a replay of the same window picks the same members. `schichten`: the members are split **evenly** into layers
  (`n_noten` must divide by layers); the velocity picks the layer by the thresholds, and round robin runs inside the layer.
- The explicit `n` flag (code 107, `variante`): the pattern named the variant itself, the pick is off and the note plays as named. A pad hit
  (`/erz/pad`) on a member that is not the head plays that note too.
- **Default:** a kit without a `gruppen` key is treated as one implicit round robin group per bank with two variants or more. `"gruppen": []` is the explicit opt-out and keeps the old "one note, one sound" meaning.

**As built (W3-A, `kit_group.h`, `generator_kit.cpp`, `kit.cpp`).**

- The pick is the pure function `kit_gruppe_waehle` (inline, no allocation) called at the start of `kit_start`, the one place every kit voice of the
  Erzeuger starts (pattern hits and `/erz/pad`). A note that heads a group and arrives without `variante` is replaced by the picked member; the member then
  goes through the normal start, so it plays with **its own** pad defaults, window, choke group and so on. Any other note plays as named.
- The round robin counter is a `uint8_t` per stream, group and layer (`Strom::gz`, `KitGruppenZaehler`), the index of the next member inside the layer.
  It is stored **after** `kit_einsatz` accepted the hit, so a hit that plays nothing (empty window, speed 0) does not advance it, and it moves at the
  onset, never when a window is inserted: a window that is re-sent before its onset leaves the round where it was. `setze_strom` clears it whenever the
  stream gets another `Kit` object, which includes the soft reload after a pad edit (the round starts again at the head).
- `schichten`: layer = number of thresholds that are `<=` the velocity (a velocity equal to a threshold belongs to the upper layer); the layer is a run of
  `n_noten / layers` members in the order of `noten`.
- `zufall`: member = `splitmix64((stream << 48) ^ (group id << 40) ^ onset sample) mod n_noten`, with the nominal onset sample before the nudge; no state,
  so a render of the same pattern at the same positions repeats, and a pad hit at the same sample would draw the same member.
- **Implicit groups** live in `Kit::implizit` (`n_implizit`), apart from `Kit::gruppen`, so `n_gruppen` and `gruppen_explizit` still say only what the
  file said. They are made by the loader for each half of the kit (`lade_kits` moves the groups of b by `KIT_NOTEN`) whose file has no `gruppen` key, in the
  order of the head notes: a bank `<s>` is a group when the sounds `<s>:0`, `<s>:1` exist, then `<s>:2` and so on while they exist (a gap ends the list, a bank
  without `<s>:0` is no group, at most `KIT_GRUPPE_NOTEN_MAX` members), kind `rr`. That is the bank the generator reaches with `s("<s>")` (`n` 0 of the ring).
  Group ids: 0..127 the file's groups, 128..255 the implicit ones.
- The arrangement kit sink does not pick: there the note is the pad.

### Humanize and the pattern's name (generator, W3-B)

The pattern keeps control, the generator decides what the core is told (`generator/src/kit.mjs`, `humanize.mjs`, `window.mjs`):

- **A name without `n` names the head of its group.** `noteFuer` returns the head (`noten[0]`) of the group that holds variant 0 of the bank, or variant 0
  itself when it is in no group or the kit has `"gruppen": []`; so `s("hh")` reaches the core as the head note without the wire flag and the core picks the
  member. A group of the extra kit moves by 128 like its sounds. **An explicit `n`** (`.n(2)`, `"hh:2"`, also `n(0)`) names the variant itself: the generator
  sends exactly that note and the wire flag 107 (`variante`, `kit_paare.mjs`, since W2-D), so the pick is off. The test of "explicit" is the same in both places
  (a finite number).
- **Humanize** (`humanize_ms`, `humanize_vel`; kit level default, a sound's own key overrides, a sound with both at 0 is not touched; a value outside its
  limit is clamped, the core refuses such a file anyway): for every hit of a kit stream (not an instrument stream) the generator computes two offsets from a
  32 bit hash of (beat in 1e-6 steps, note, pattern number). There is no window, no clock and no random generator in it: a window sent again, a window cut at another
  beat and a kit reload give the same offsets for the same hit, a new pattern text (a new pattern number) gives new ones.
  - Time: 0 to `humanize_ms`, **never negative**, as seconds **added** to the tail pair `nudge` (code 106; it adds to the pad default and to the pattern's own
    `.nudge()`, one pair). The core has no look-ahead, a negative offset could fall into a block that has already run; a positive one waits in the voice
    (W2-C). The event's `beat` stays the pattern beat. The shift is a delay of up to `humanize_ms`, not a swing around the beat.
  - Velocity: `velocity x (1 +- humanize_vel)`, clamped to 0..1 (relative, a soft hit stays soft; velocity layers see the humanized value).
  - Under a bundle overflow the pair `nudge` is among the first to be dropped (`PRIORITAET`), so humanize goes before the sound of the hit does.

### Sends

Decided by the W0-4 spike: see the section "Sends" above (option (b), the share rides the strom track strip and the container strip into `fx/3` and `fx/4`).
`room` (99) and `delay` (100) are per-pad and per-hit send levels of the stream; they follow the track fader, pan, mute and solo, the group fader and the
container strip like the dry stream. Since W2-G the path exists and the codes sound (see "Implemented (W2-G)" in the section "Sends").

### Arrangement kit sink (W2-F)

A kit track of a project (`ArrKitSenke`, device `kit`) and stream 1 must sound the same for the same kit, otherwise freezing a kit into a project or
exporting it would change the sound. The sink therefore plays the **static pad values** of schema 3 (`KitKlang::param`) through the same building blocks as the
stream voice: `kit_einsatz`, `KitLeser` with `kit_leser_erweitern` (decay, sustain, accelerate, loop) and `KitKlangweg` (filters with filter envelope, drive, pan,
gain). Rules:

- A pad that carries a chain parameter (any key of `kit_param.h` except `room`, `delay` and `nudge`) runs the chain and reads on the general path. A pad
  without one reads on the old fast path, bit for bit as before: the render pins of existing projects and kits of schema 1 and 2 do not change.
- Velocity (`vel / 127`) multiplies at the input of the chain, together with the pad `gain` (gain x velocity, as at the stream), so a hot pad drives
  `shape`, `distort` and `crush` the same way. Without a chain parameter it stays the factor after the reader as before.
- A note off reaches the chain too (the filter envelope releases at the off, as `loslassen()` of the stream voice). A one-shot pad has no note off in the
  arrangement (no hold length is queued), so its filter envelope runs its attack and decay and then holds the sustain level.
- **Not in the sink:** per-note values (stay deferred as 8E-4e), the sends `room` and `delay` (stream only: a track strip has the `fx/3` diversion and its
  own send knobs, no per-voice send level, so the sink writes none and the pad's `room` and `delay` are silent in the arrangement), and `nudge` (the
  sequencer places every onset on its exact sample; a negative offset would have to reach back into a block that already ran). Groups (`gruppen`) and the
  implicit round robin are stream-side (W3-A) and do not apply to the sequenced arrangement, where the note is the pad.
- Cost and memory: a voice now carries a `KitKlangweg` (about 0.6 KB), so the track slots (`ArrKitSenke::sp_`) live on the heap, allocated in the constructor.
- Test: `core/tests/test_arr_kit_sink.cpp` cases o to t (sample-exact parity with the stream chain to 1e-6, held loop with filter envelope, fast path kept for
  send-only pads, pan, cutoff, gain and velocity measured, a schema 3 `kit.json` from disk, no allocation).

### Voice budget

Decided in W2-C from a bench (`core/tests/bank_generator_voices.cpp`, `--nur-stimmen`, 128 samples per block = 2666.7 us, one thread without JACK, a quiet
machine, 2000 measured blocks x 3 repetitions, release build). The budget rule of the plan: the worst case must stay below 30 % of a block (about 800 us).

| case (all voices sound the whole time) | voices | median | p99 | p99.9 | max | share of a block (median) |
|---|---|---|---|---|---|---|
| plain kit voice, rate 1 (fast path) | 32 | 5.4 us | 8.7 us | 11.3 us | 16.9 us | 0.2 % |
| rate 1 with a 10 ms release (general reader) | 32 | 22.8 us | 33.4 us | 40.5 us | 43.3 us | 0.9 % |
| full sound path (24 dB low pass with resonance and envelope, high pass, shape, distort, crush, coarse, pan, gain, decay and sustain, accelerate) | 32 | 156.9 us | 248.1 us | 283.3 us | 291.4 us | 5.9 % |
| the same | 64 | 313.9 us | 381.2 us | 483.6 us | 540.1 us | 11.8 % |

One full voice costs about 4.9 us per block (38 ns per sample), the plain fast path voice about 0.16 us. Starting 64 full voices in one block costs
337 us (median of 200 runs, max 416 us). **Decision: `ERZ_STIMMEN` is raised from 32 to 64**, `ERZ_AUSKLAENGE` (2 x) follows to 128 slots (245 KB).
64 full voices need 12 % of a block at the median and 20 % at the worst measured block, well below the 30 % line. The pad hit queue is
`ERZ_PAD_EV` = 128 entries per core (hits that arrive between two blocks), larger than the voice count; a hit beyond the queue is dropped and counted
(`Erzeuger::pad_verloren()`). A window holds at most `ERZ_FENSTER_EV` = 64 events, so a full 64 voice steal needs pad hits or more than one window.
Voice stealing takes the oldest voice (it fades out over `ERZ_AUSKLANG` frames) and is counted in `Erzeuger::gestohlen()`. The allocation trap sees no
allocation, free, lock or sleep in 2000 measured blocks of 64 full voices. The send levels `room` and `delay` (codes 99 and 100) are carried in the hit;
W2-G added the playing of them (section "Sends"), nothing in this bench changed without a send.

Behaviour fixed by W2-C in the core (the tail codes 80 to 106 follow `KIT_PARAM_FELDER[code - 80]`, 107 is the variant flag):

- The pad defaults and the per-hit pairs are merged when the voice starts: a hit value replaces the pad default, except `gain` (multiplies) and `nudge`
  (adds, clamped to +-0.5 s). A clear `gesetzt` bit means neutral. An event without pairs and a pad without parameters keep the old fast path bit for bit.
- The velocity moves into the input gain of the sound path when any parameter is set (superdough multiplies the gain by the velocity); a neutral sound
  path with the click ramps is exactly gain 1, so `velocity 0.5 x gain 2` is level 1 and `gain 2` doubles the peak (no clamp before the mixer).
- `nudge` shifts the onset in seconds: the sample of the onset is `max(sample + nudge, block start)`; an onset beyond the block waits in the voice
  (`Stimme::wart`) and starts in the block that contains it. A negative nudge can only move the onset earlier inside the current block (there is no look-ahead).
- `/erz/pad` starts one voice at the beginning of the next block with the pad defaults and the velocity; the whole window plays once, `loop` is ignored, a
  `halten` sound is released at the window end. A key on a kit stream that is the key target is the same hit (velocity / 127), the key release is ignored.
- A pad hit on a stream without a kit, or on a note without a sound, takes the hit without effect.
