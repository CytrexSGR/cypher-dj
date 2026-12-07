"""Names and versions of the producers that write content (slice 1, task 8). One place, so a change is one edit and the tests can pin it.

C6, decided on bench M22 (archiv/vor-aufraeumen-2026-12-07:messungen/M22-inhalt/BERICHT_tonart.md, branch ara2/bank c3761eef5): key_energy 0.728/0.773 exact on holdout/reference
against 0.375/0.363 for the own chroma. Mode `offen` instead of `bestand`: it finds 89-95 % of major tracks instead of 39-53 % and loses 4-6
points only on a 99 % minor truth set. Tuning: the own spectral-peak estimator follows a +-30 ct shift (median error 8 ct); Essentia's
TuningFrequencyExtractor does not. When its R is low the reading is still written (grade stays `erkannt`) and the CLI line carries the low R
(`grund` "r_klein"): a `stimmung` entry has no confidence field in the contract, so the doubt lives in the run line, not in the entry.
Changing it bumps nothing else.
"""

# key: key_energy.tonart_signal in mode "offen" (Essentia edma plus the major rule over the votes bgate and braw), run with the interpreter of
# the key_energy environment (see adapter_key.py)
TONART_ERZEUGER = "key_energy.key"
TONART_VERSION = "offen.1"
TONART_MODUS = "offen"

# tuning: the own spectral-peak estimator werkstatt.stimmung.eigen (cents from 440 Hz and R, the sharpness of the direction)
STIMMUNG_ERZEUGER = "werkstatt.tuning.eigen"
STIMMUNG_VERSION = "1"
STIMMUNG_R_MIN = 0.1      # werkstatt.stimmung.R_MIN: below it the reading is flagged unsure

# key and tuning taken from the workshop's material.json (the fallback when the key_energy child cannot run)
MATERIAL_TONART_ERZEUGER = "werkstatt.tuning"
MATERIAL_TONART_VERSION = "1"

# tempo, beats, bars from the workshop chain; the version is the schema number the material records (see adapter_werkstatt.py)
KETTE_ERZEUGER = "werkstatt.chain"

LAUTHEIT_ERZEUGER = "werkstatt.loudness"
LAUTHEIT_VERSION = "1"

# chords: the M22 part 2 bench winner `nnls_vorlagen7` (60 templates maj/min/7/maj7/min7 + N, own NNLS step over Essentia's log spectrum, beat-synchronous,
# Viterbi p_bleib 0.2, no key prior), see inhalt/akkorde.py. Bench numbers: majmin WCSR 0.956 / sevenths 0.910 (rendered test set, truth beats), 0.937 / 0.894
# with the workshop chain's beats, 0.766 / 0.695 on GuitarSet comping. The tuning source does not matter, so the producer passes the stored `stimmung`
# cents when present and nothing otherwise. `konf` is the cosine margin of the chosen template over the best other one (-1..1); at `konf >= 0.0`
# precision on GuitarSet comping rises from 0.766 to 0.87 with 69 % of the time kept, on the rendered set from 0.956 to about 0.98 with 90 % kept.
AKKORDE_ERZEUGER = "inhalt.akkorde"
AKKORDE_VERSION = "nnls7.2"
# Harmony gate (bench M22 part 2, library check `m22_akkorde_bestand.py`): on the library's dance tracks only 44 % of the chord time is diatonic
# to the Mixed In Key key (chance 29 %) and konf does not separate the good chords there; on tracks that carry chords (the four generated major
# tracks) it is 97 %. The share of chord time diatonic to the track's OWN key separates the two: at 0.8, 31 of 136 library tracks pass and their
# chords are 76 % diatonic to the MIK key (all four major tracks pass, 0.95 and more). Below it no chords are written (grade initial, empty,
# grund `keine_harmonie`): a confident wrong chord is worse than none.
HARMONIE_SCHWELLE = 0.8
AKKORD_KONF_SCHWELLE = 0.0      # the lane threshold: below it a reader treats the chord as unsure

# sections (intro, break, drop, outro, voll) from the thin runs of the time map: werkstatt/abschnitte.py. Bump the version when the rule there
# changes, so the batch tool (werkstatt/run_abschnitte.py) recomputes every track. "3": the rule reads loudness and bass share against the
# track's own full level (no kick class, no constants); "1" and "2" were the kick-and-bass classes.
ABSCHNITTE_ERZEUGER = "werkstatt.abschnitte"
ABSCHNITTE_VERSION = "3"
