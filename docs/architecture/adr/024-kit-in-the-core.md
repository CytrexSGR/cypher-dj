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
