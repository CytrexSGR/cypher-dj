# Track analysis

The workshop (`djk/workshop`) reads a track once and prepares it for the set. It runs offline, at low priority, and
writes its results next to the track's version so the decks, the cue tool, the library and the PRODUCTION warp can use
them.

## What it measures

- **Loudness**: integrated LUFS, loudness range and true peak.
- **Tempo map and beat grid**: beats from `beat_this`, then `phase.py` measures the constant offset of the grid
  against the kick hits and snaps it. Tracks that cannot be measured cleanly keep the raw grid. A separate kick messer
  (`kick_meter.py`, one event per expected beat) checks warped exports against their source.
  On two tracks, Ableton Live's own warp grid sat within 1.3 ms of the kick hits, while the raw `beat_this` grid was
  11.6 and 5.2 ms late (median, spread of 10 to 20 ms beat to beat; October 2026). The offset that `phase.py` measures and
  removes is of that size. The grid after the correction has not been measured against Ableton, so no accuracy figure
  is claimed for it; the instrument itself was calibrated on synthetic kicks to a median error of 0.23 ms (header of
  `djk/workshop/werkstatt/phase.py`).
- **Bar one** (the downbeat): decided by a vote of four signals. On techno, tech house and house it matched hand-set cue points on 99 % of
  292 tracks (see [Known limits](features.md#known-limits)); for other kinds of music there is no figure. Set it by hand where it is
  wrong (Set 1.1.1 Here in the warp editor, or the grid controls on a deck); a correction by hand always wins over a measurement.
- **Sections**: the stretches where loudness or bass share fall below the track's own full level (intro, break, outro)
  and the full stretch after a long break (drop). The deck shows them and offers them as cues (the `CUES` button puts
  them into the free pads; set pads stay as they are). They are found when a track is prepared and again after a bar one
  correction; a correction by hand is kept. Measured on 30 tracks, not judged by a listener: 20 have a break and 14 a
  drop; the level test on the kick band passed 14 of 20 drop boundaries and 12 of 37 break boundaries
  (table: `messungen/2026-12-04-struktur-am-deck/S7-table.md` in the development repository).
- **Key and energy** for the whole library, with BPM filled in where it was missing. Key detection agreed with Mixed In
  Key on 76.7 % of 120 held-out tracks exactly and on 82.5 % within a neighbouring key (26 September 2026). It is weak on
  major keys: the test library is almost all minor (source: `docs/architecture/stand/tonart-energie.md` in the development
  repository, holdout A).
- **Rendering**: every track is time-stretched once to the set tempo with Rubber Band, pitch kept.
- **Stems** on request, see [production.md](production.md#stems).

## How the measuring is checked

Each step ends with a measurement against a zero point that can fail. Two lessons that shaped the code:

- Counting onsets against the nearest eighth note does not measure a grid. On a provably clean track it gave almost
  exactly what random hits give: it measured its own false hits. The phase is measured on the kick envelope instead,
  against a synthetic click comb as the zero point.
- A low band with every hit in it is not a kick detector: on real tracks it found kick and bass as two events about
  25 ms apart. The kick messer therefore asks "where does the kick of this beat start".

The skill [`skills/track-analysis/`](../skills/track-analysis/SKILL.md) carries the full procedure for an agent:
separating, finding the beats, measuring the structure, cutting loops that close sample-exact, and the traps that were
paid for along the way.
