# Knobs: which knob moves the sound, per instrument

Measured per instrument with the phrase of its category (two bars at 128 BPM): every knob swept against the default and compared by
the difference D of the sound round (below 0.6 no effect, below 2 faint, below 3.75 clear, from 3.75 strong). The table below is
the catalogue of 2026-12-07: 148 instruments, 1072 knobs, 520 of them with no audible effect at the test phrase. The catalogue has
grown since (192 instruments, 79 effects), and what came later is not in the table: `drum-synth`, `lead`, `pad-jitter`, the newer
`synth-*` (golem, greif, greif2, hydra, kraken, mono, neuro, phoenix, poly, sylphe), the machine voices `lowline-stimme`,
`rawline-stimme` and `takt-stimme`, and the sampled families `tk-*`, `ton-*` and `vcsl-*`.

**An instrument that is not in the table:** read its knobs live. `graphen {name}` gives every knob with its range, default and unit;
`graph_plaetze` gives the knobs of what is loaded where, with the value now. Pick the role below, move that knob one step, and
measure the result (`hoeren` with compare, `spektrum`; skill `djk-measure`). A knob that does nothing at the test phrase can matter
at another phrase, so a silent knob is a reason to measure, not a verdict.

| Role by name | Moves | Use as a motion knob |
|---|---|---|
| Cutoff, Env Amt, Drive, Fold, Position or table, FM depth, Wobble depth, Resonance | the colour | yes: the strongest of them (`motion.md` M20) |
| Attack, Decay, Release, Sustain | the shape of the note | for articulation (`rhythm.md` R19), not as a lane |
| Detune, Tune | width and beat rate | by `sound.md` K26 and K37, not as a lane |
| Level, Mix, Room, Width | loudness and space | no: the fader and the sends do that (`mix.md`) |
| k1..k64 on a groove machine | whatever the machine's voice names there | with `maschine` `live` and `werte k<n>` lanes (`machines.md` N1) |

**Motion knob** = the strongest knob that changes the colour of the sound (not a level, room, width or tuning knob): the knob for a
step-filter or curve lane (`motion.md` M20). **No effect** = knobs that changed nothing audible in the test: do not put a lane on them.

## bass

| Instrument | Motion knob | Filter | No effect |
|---|---|---|---|
| `bass-acid` | k1 Cutoff (strong), k4 Drive (strong) | yes | k5 Delay mix |
| `bass-analog` | k1 Cutoff (strong) | yes | k3 Release |
| `bass-banddrive` | k22 Decay/Sustain (strong), k10 Cutoff (clear), k20 Air (clear) | yes | k5 Detune, k7 Bite, k9 Glide, k11 Resonance ... |
| `bass-fm` | k1 FM depth (clear), k2 Decay (clear) | no | - |
| `bass-pluck` | k1 Cutoff (strong) | yes | k5 Delay mix |
| `bass-reese` | k1 Cutoff (strong) | yes | k2 Detune |
| `bass-rolling` | k3 Env amount (clear) | yes | - |
| `bass-sub` | k3 Drive (strong) | yes | k4 Decay, k5 Release |
| `bass-wobble-mod` | none measured | yes | k3 Detune, k5 Crush bits, k7 Slow LFO speed |
| `bass-wobble` | none measured | yes | k2 Resonance, k3 Detune |
| `bassmusik` | k7 Drive (strong), k5 Growl (strong), k2 Wobble depth (clear) | yes | k3 Wobble rate, k8 Release |
| `chip-dreieck` | k1 Bits (strong) | no | k3 Vibrato, k4 Release |
| `diode-acid-bass` | k5 Drive (clear), k2 Resonance (clear), k1 Cutoff (clear) | yes | - |
| `diode-goa-linie` | k5 Drive (strong), k2 Resonance (strong), k1 Cutoff (clear) | yes | - |
| `fm-bass` | k3 Decay (clear), k4 Drive (clear), k1 Brightness (clear) | no | k2 Feedback |
| `formant-neuro-bass` | k3 Sharpness (clear), k2 Shift (clear) | yes | k1 Rate |
| `hartsync-bass` | k1 Cutoff (strong), k7 Drive (strong), k5 Zap decay (clear) | yes | k8 Release |
| `ms20-bass` | k3 Drive (strong), k4 Filter env (strong), k2 Resonance (clear) | yes | - |
| `mseg-neuro-bass` | k1 Base cutoff (strong), k2 Depth (strong) | yes | - |
| `rueckkopplung` | k3 Biss (strong), k4 Rückkopplung (strong), k2 Farbe (strong) | yes | - |
| `wavetable-reese` | k1 Cutoff (strong), k10 Warp mode (strong), k17 Phase mod (clear) | yes | k3 Detune, k6 Release, k8 Wave env attack, k9 Wave env decay ... |

## lead

| Instrument | Motion knob | Filter | No effect |
|---|---|---|---|
| `chip-puls` | k3 Sustain (strong), k2 Decay (clear), k5 Vibrato (clear) | no | k4 Release |
| `fm-lead` | k1 Brightness (strong) | no | k2 Feedback, k3 Vibrato |
| `goa-blubber-lead` | k1 Cutoff (clear), k3 Resonance (clear) | yes | k4 Rate |
| `hartsync-lead` | k1 Cutoff (strong), k7 Drive (clear) | yes | k6 Vibrato, k8 Release |
| `lead-acid` | k1 Cutoff (strong), k4 Drive (strong), k3 Cutoff LFO (clear) | yes | k5 Delay mix |
| `lead-arp` | k3 High-pass (strong), k1 Cutoff (clear), k2 Env amount (clear) | yes | - |
| `lead-fm` | k1 Index (strong), k2 Bite (clear) | yes | k4 Delay mix |
| `lead-mono` | k1 Cutoff (strong), k2 Drive (clear) | yes | k3 Release, k4 Delay mix |
| `lead-poly` | k2 Env amount (strong) | yes | k4 Delay mix |
| `lead-supersaw` | k3 Cutoff (clear) | yes | k1 Detune, k2 Width, k5 Delay mix |
| `lead-sync` | k2 Cutoff (strong) | yes | k4 Delay mix |
| `ms20-goa-lead` | k3 Drive (clear) | yes | - |
| `roehre-lead` | k2 Cutoff (strong), k1 Drive (strong) | yes | - |
| `saege-ladder` | k1 Cutoff (strong), k3 Env amount (strong), k6 Sustain (strong) | yes | k9 Filter decay, k10 Filter sustain |

## pad

| Instrument | Motion knob | Filter | No effect |
|---|---|---|---|
| `granular-pad` | k1 Position (clear), k3 Density (clear) | no | k4 Pitch jitter, k7 Release |
| `hartsync-pad` | k1 Cutoff (strong), k2 Resonance (clear) | yes | - |
| `juno-pad-dyn` | none measured | yes | k5 Release, k6 Echo mix, k7 Echo time |
| `juno-pad-echo` | k2 Resonance (clear) | yes | k5 Release, k6 Echo mix, k7 Echo time |
| `juno-pad-hall` | k2 Resonance (clear) | yes | k5 Release |
| `juno-pad` | k2 Resonance (clear) | yes | k5 Release, k6 PWM depth |
| `pad-analog` | k1 Cutoff (strong) | yes | - |
| `pad-atmosphere` | k1 Tracking (strong), k2 Ring depth (clear) | yes | k5 Delay mix |
| `pad-choir` | k2 Vowel (strong) | yes | k4 Release |
| `pad-drone` | k3 Env amount (clear) | yes | - |
| `pad-granular` | k1 Position (strong), k2 Motion (clear) | yes | - |
| `pad-strings` | k1 Cutoff (clear), k3 Env amount (clear) | yes | - |
| `sem-house-akkord` | k3 Form (clear) | no | k6 Release |
| `sem-pad` | k3 Form centre (clear) | no | k5 Sweep rate, k7 Release |
| `wavetable-chor` | k10 Warp mode (strong), k15 Phase mod (strong), k12 Stack (clear) | no | k8 Wave env attack, k9 Wave env decay, k11 Warp depth, k13 Chaos rate ... |
| `wavetable-supersaw` | k1 Cutoff (strong), k10 Warp mode (strong), k2 Resonance (clear) | yes | k8 Wave env attack, k9 Wave env decay, k11 Warp depth, k13 Chaos rate ... |

## keys

| Instrument | Motion knob | Filter | No effect |
|---|---|---|---|
| `fm-epiano` | k2 Decay (strong), k1 Brightness (clear) | no | - |
| `fm-glocke` | k1 Brightness (strong), k2 Decay (strong) | no | k3 Feedback |
| `kamm-goa-zupf` | k1 Feedback (strong), k3 Burst (strong), k2 Damping (clear) | no | - |
| `keys-bell` | k1 Index (clear), k2 Decay (clear) | no | k4 Delay mix |
| `keys-chord` | none measured | no | k3 Release, k5 Hall mix |
| `keys-electric-piano` | k1 Cutoff (strong), k3 Decay (clear), k2 Env amount (clear) | yes | - |
| `keys-mallet` | k3 Decay (strong), k1 Cutoff (clear) | yes | k2 Env amount, k5 Delay mix |
| `keys-organ` | k4 Drive (clear) | no | k2 Release |
| `keys-piano` | k2 Env amount (strong), k1 Cutoff (strong) | yes | - |
| `pluck-mallet` | k2 Env amount (clear), k1 Cutoff (clear), k3 Decay (clear) | yes | k4 Tremolo, k6 Delay mix |
| `pluck-stab` | k1 Cutoff (strong), k4 Decay (clear) | yes | k6 Delay mix |
| `pluck-string` | k3 Decay (strong) | yes | k2 Env amount, k4 Pick noise, k5 Room mix |
| `pluck-synth` | k1 Cutoff (strong), k4 Decay (strong) | yes | k6 Delay mix |
| `resonator-glocke` | k1 Material (strong), k5 Size (strong), k2 Brightness (clear) | no | - |
| `resonator-marimba` | k1 Material (strong), k5 Size (strong), k3 Strike position (strong) | no | k4 Inharmonicity |
| `resonator-metall` | k1 Material (strong), k5 Size (strong), k2 Brightness (clear) | no | k4 Inharmonicity |
| `saite-gitarre` | k3 Brightness (strong), k1 Decay (strong), k2 Damping (strong) | no | k6 Release |
| `saite-harfe` | k2 Damping (strong), k3 Brightness (strong), k1 Decay (strong) | no | k6 Release |
| `saite-karplus` | k3 Brightness (strong), k1 Decay (strong), k2 Damping (strong) | no | k5 Release |
| `saite-klavier` | k2 Damping (strong), k3 Hardness (strong), k1 Decay (strong) | no | k6 Damper |
| `saite` | k1 Helligkeit (strong), k2 Ausklang (strong) | yes | - |

## textur

| Instrument | Motion knob | Filter | No effect |
|---|---|---|---|
| `amiga` | k1 Slot (strong) | yes | k2 Start, k3 Reverse, k6 Bits |
| `falter-demo` | k1 Fold (strong), k4 Tone (strong) | yes | k3 Shape |
| `granular-drone` | k4 Freeze (strong), k5 Tone (strong) | yes | - |
| `granular-textur` | k2 Density (strong), k1 Grain size (strong), k4 Resonance (clear) | yes | k7 Release |
| `labor` | k27 Ping (strong), k13 Resonance 2 (strong), k17 Cross 2 to 1 (strong) | no | k4 Key track 1, k8 Time 1, k11 Mod time 1, k15 Key track 2 ... |
| `sampler-fairlight` | none measured | yes | k3 Detune |

## drums

| Instrument | Motion knob | Filter | No effect |
|---|---|---|---|
| `chip-rauschen` | k2 Sweep (strong), k3 Sweep time (strong), k4 Decay (strong) | no | - |
| `drums-808` | k8 Filter (strong), k7 Drive (strong), k9 Kick Pitch Time (strong) | no | k5 Snare Tune, k6 Hat Decay, k10 Kick Click, k13 Clap Decay ... |
| `drums-909` | k8 Filter (strong), k9 Kick Pitch Time (strong), k7 Drive (strong) | no | k6 Hat Decay, k10 Kick Click, k13 Clap Decay, k14 Clap Tone ... |
| `drums-clap` | k2 Env amount (clear) | yes | k3 Clap depth |
| `drums-cymbal` | k4 Drive (strong), k3 Metal (clear), k2 Decay (clear) | yes | - |
| `drums-hihat` | k2 Decay (strong) | yes | - |
| `drums-kick` | k7 Pitch decay (strong), k2 Pitch drop (strong), k5 Drive (clear) | no | - |
| `drums-snare` | k2 Snares (clear), k4 Noise decay (clear) | no | k3 Decay |
| `gated-hall-snare` | none measured | no | k1 Key gain (tail length) |
| `kick-synth` | k6 Drive (strong), k3 Pitch amount (strong), k4 Pitch decay (strong) | no | k8 Polarity |
| `metall-crash` | k1 Decay (clear), k3 Color (clear), k5 Low cut (clear) | no | - |
| `metall-hihat` | k6 Low cut (strong), k1 Closed decay (clear) | no | k2 Open decay |
| `metall-ride` | k5 Low cut (clear), k3 Color (clear), k1 Decay (clear) | no | k4 Noise |
| `percussion-conga` | k5 Key follow (strong), k3 Decay (clear) | yes | - |
| `percussion-metallic` | k5 Key follow (strong), k2 Decay (strong), k4 Drive (clear) | yes | - |
| `percussion-rim` | k5 Key follow (strong), k3 Decay (clear) | yes | k1 Cutoff, k2 Env amount |
| `percussion-shaker` | k1 Cutoff (strong), k2 Decay (clear) | yes | - |
| `percussion-tom` | k6 Key follow (strong), k3 Decay (clear) | yes | - |
| `resonator-conga` | k1 Damping (strong), k4 Tuning (clear) | no | - |

## other

| Instrument | Motion knob | Filter | No effect |
|---|---|---|---|
| `fm-glocke-hoch` | k2 Decay (strong), k5 Pitch rise (strong), k1 Brightness (strong) | no | k3 Feedback |
| `ins-grand-piano-ab80` | k6 Cutoff (strong), k4 Sustain (strong) | yes | k3 Decay, k5 Release, k7 Reso |
| `ins-limette-84c2` | k6 Cutoff (strong), k4 Sustain (strong) | yes | k3 Decay, k7 Reso |
| `ins-trombone-394b` | k4 Sustain (strong), k6 Cutoff (strong) | yes | k3 Decay, k7 Reso |
| `ins-upright-piano-knight-36df` | k6 Cutoff (strong), k4 Sustain (strong) | yes | k3 Decay, k5 Release, k7 Reso, k10 Rel smp |
| `ins-vibraphone-soft-mallet-ca84` | k6 Cutoff (strong), k4 Sustain (strong) | yes | k3 Decay, k7 Reso |
| `smp-acid-groove-1-da24` | k6 Cutoff (strong), k2 Speed (strong), k8 Crush (clear) | yes | k4 Hold, k5 Release |
| `smp-bass-05dd` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-bass-b8ad` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-clap-79f6` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-clap-8116` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-closed-hat-5796` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-closed-hat-ec3e` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-crash-55b6` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-crash-6ab0` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-cypher-fluester-38af` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-cypher-stimme-5452` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-fx-c31d` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-fx-e062` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-hit-light1-6fb3` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-kick-38f7` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-kick-9052` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-kick-ghost-19b5` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-kick-ghost-8ee8` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-komp-roh-drums-6916` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-loop-122-bpm-eliot-9c5d` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-open-hat-7f24` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-open-hat-ce26` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-perc-1-1522` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-perc-1-90e4` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-perc-2-5d6b` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-perc-2-fa58` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-perc-3-aa37` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-perc-3-e1c0` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-ride-24f7` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-ride-cf2c` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-scatty-break-174-bec8` | k6 Cutoff (strong), k2 Speed (strong) | yes | k4 Hold, k5 Release, k8 Crush |
| `smp-snare-2c74` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-snare-f96b` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-sr-brk-c-3b2c` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-stab-1619` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-stab-9d69` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-th-vox-eeda` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-tom-high-3d11` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-tom-high-9774` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-tom-low-1ad0` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-tom-low-2f76` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `smp-vde3-125-bpm-wobble-kit-954c` | none measured | yes | k1 Level, k2 Speed, k3 Pitch, k4 Hold ... |
| `space-kammer` | none measured | yes | k1 Mix, k2 Pre-delay, k3 Low cut, k4 High cut ... |
| `space-platte` | none measured | yes | k1 Mix, k2 Pre-delay, k3 Low cut, k4 High cut ... |
| `space-raum` | none measured | yes | k1 Mix, k2 Pre-delay, k3 Low cut, k4 High cut ... |
