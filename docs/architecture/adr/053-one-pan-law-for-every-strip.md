# ADR 053: One pan law for every strip of the arrangement, a balance with 0 dB at the centre

Status: accepted; implemented in the core and the page server. The reserve figures below are offline renders, not a live measurement; nothing was heard (see "Not verified").
Decided: before implementation, in the task for this change, after a take recorded into the loop player came back 3 dB quieter than it was recorded.
Supersedes: decision 3 of ADR 033 as far as it keeps a separate track law (`pan_gain`, equal power, -3 dB at the centre), the "pan law of the strip" row of ADR 024 and the merge, bounce and resample compensation `PAN_MITTE_DB`.

## Context

1. The arrangement had two pan laws: a track strip was equal-power panned (`cos`, `sin` of `(pan + 1) * pi / 4`, -3.01 dB per side at the centre), a group and a return strip were a balance (0 dB at the centre).
2. Every source on an arrangement track (instruments, SEQ, groove machines, Strudel streams, loops) therefore passed 3 dB under a DJ track, which has no pan law, and every pass through a track took 3 dB off again: a take recorded from a place into the loop player came back 3 dB quieter.
3. Merge, bounce and resample made up for it with +3.0103 dB on the new clip. Resample with `punkt` `pre` taps in front of fader and pan and got the same gain: its clip was 3 dB louder than its source.

## Decision

1. **One law, `balance_gain`** (`core/src/arr_mischen_intern.h`), for tracks, groups and returns: both sides 1 at the centre; towards a side the far one falls linearly to 0, the near one stays at 1. `pan_gain` is gone.
2. **No compensation left.** Merge, bounce (in place, to new track, paste) and resample (`pre` and `post`) write their clip at 0 dB.
3. **No conversion of old projects, no switch, no second law.** A project mixed under the old law plays its tracks 3 dB louder at the centre.
4. **The loudness target of the factory presets stays** (-21.4 LUFS at the instrument, `docs/presets/LAUTHEIT.md`); what changes is where it arrives in the studio.

## Consequences

- At the centre every arrangement track is 3.01 dB louder than before against the DJ decks; hard left and hard right sound as before.
- A source with L = R keeps its level on the near side and loses power on the way out: from centre to hard left or right its summed power falls by 3 dB (before: constant). This holds for the pan control, pan lanes and pan modulators.
- At a pan of 0.5 the sides are -6.02 and 0 dB (before: -8.34 and -0.69 dB).
- Post-fader sends taken from a centred track are 3.01 dB hotter; pre-fader sends and the cue taps in front of the fader are unchanged.
- Limiters, compressors and saturators behind the track strip (group, return, master chains) get 3 dB more from centred tracks. The reserve figures are below.
- Old clips made by merge, bounce or resample carry +3.0103 dB. On a centred track they play 3.01 dB louder than before, like everything else there. Against their source (old-law clips played by the new core):
  - bounce in place matches at any pan, because it rendered in front of the mixer;
  - merge, bounce to new track, paste and `post` resample of a centred source match;
  - of a panned source these keep the old pan image baked in and lie above the source: at pan 0.5 by 0.69 dB left and 2.32 dB right, hard to one side by 3.01 dB;
  - a `pre` resample clip lies 3.01 dB above the raw signal it was tapped from.
- The starter demo is set 3 dB lower on its master fader, so it sounds as before.

## Reserve

Offline renders of the drop of the starter demo (bars 21 to 28, master fader 0 dB, set limiter ceiling -1 dBTP), before and after. The stress case adds eight loop tracks at fader 0, pan centre: two four-bar takes of each of the four demo instruments, captured in front of the fader, so the same material sounds up to three times at once.

| Case | Master sum in front of the set limiter (peak) | Set limiter, largest reduction | Frames over the ceiling in front of the limiter |
| --- | --- | --- | --- |
| Four instruments, before | -3.53 dBFS | 0.00 dB | 0 % |
| Four instruments, after | -0.52 dBFS | 0.66 dB | 0.003 % |
| Eight loop tracks and four instruments, before | +5.33 dBFS | 6.47 dB | 2.6 % |
| Eight loop tracks and four instruments, after | +8.34 dBFS | 9.48 dB | 8.7 % |

The peak behind the limiter is -1.13 dBFS in both stress rows: the limiter holds the ceiling and works 3 dB harder. A set that is already full wants the track or master faders 3 dB lower.

## Not verified

- No listening session and no live measurement: levels come from the core tests and offline renders.
- Projects other than the starter demo were not checked for new limiter action or clipping.
