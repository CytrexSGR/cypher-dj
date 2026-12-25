# Worked example: acid techno at 134, empty project to finished arrangement

Every call of the passes in `passes.md`, in order. One block is one tool call (`tool`, `arguments`). The ids (`s1` to `s5`,
`c1` and up, `r1`) are those of this fresh project: in yours, read them with `proj_lage` and never guess. The calls and
command lists are checked by a test against the tool schemas and the project model; the sound is not: nobody has listened.

The track: 88 bars, A minor, one acid figure that stays; the filter tells the story.

| Beat | Part | Lead | Support | Bed |
|---|---|---|---|---|
| 0 | intro | Kick | Hats | Atmo |
| 64 | acid in | Acid | Kick, Hats | |
| 128 | break | Acid | | Atmo |
| 160 | drop | Acid | Kick, Hats, Clap | |
| 288 | outro | Kick | Hats | Acid |

## Pass 1: skeleton

```json
{"tool": "proj_neu", "arguments": {"name": "Acid example 134"}}
```

```json
{"tool": "proj_kits", "arguments": {}}
```

```json
{"tool": "graphen", "arguments": {"art": "instrument", "text": "juno"}}
```

```json
{"tool": "proj_aendern", "arguments": {"label": "Tempo, key, tracks, 8 bar loop", "befehle": [
  {"befehl": "tempo_setzen", "bpm": 134},
  {"befehl": "tonart_setzen", "grundton": 9, "skala": "minor"},
  {"befehl": "spur_neu", "art": "instrument", "name": "Kick", "geraet": {"art": "intern", "name": "kit", "kit": "starter"}},
  {"befehl": "spur_neu", "art": "instrument", "name": "Hats", "geraet": {"art": "intern", "name": "kit", "kit": "starter"}},
  {"befehl": "spur_neu", "art": "instrument", "name": "Clap", "geraet": {"art": "intern", "name": "kit", "kit": "starter"}},
  {"befehl": "spur_neu", "art": "instrument", "name": "Acid", "geraet": {"art": "intern", "name": "rb338"}},
  {"befehl": "spur_neu", "art": "instrument", "name": "Atmo", "geraet": {"art": "intern", "name": "bk", "graph": "juno-pad"}},
  {"befehl": "loop_setzen", "an": true, "von_beat": 0, "bis_beat": 32}
]}}
```

```json
{"tool": "proj_lage", "arguments": {}}
```

```json
{"tool": "proj_sheet", "arguments": {"aktion": "write", "sheet": {"genre": "acid techno", "pass": 1}}}
```

Cards: G4, B7, B1, R1.

```json
{"tool": "proj_muster", "arguments": {"spur_id": "s1", "start_beat": 0, "takte": 8, "code": "s(\"bd*4\")"}}
```

```json
{"tool": "proj_muster", "arguments": {"spur_id": "s2", "start_beat": 0, "takte": 8, "code": "s(\"[~ oh]*4\")"}}
```

```json
{"tool": "proj_muster", "arguments": {"spur_id": "s4", "start_beat": 0, "takte": 8, "code": "note(\"a1 ~ a1 ~ a1 ~ c2 ~\")"}}
```

```json
{"tool": "proj_analyse", "arguments": {"urteil": true, "von_beat": 0, "bis_beat": 32}}
```

```json
{"tool": "proj_export", "arguments": {"von_beat": 0, "bis_beat": 32}}
```

```json
{"tool": "proj_transport", "arguments": {"aktion": "start", "beat": 0}}
```

First question to the human: "Does this carry on its own? What is missing or too much?" Then wait. The answer goes into the
sheet in their words:

```json
{"tool": "proj_sheet", "arguments": {"aktion": "write", "sheet": {"say": "one figure, and the filter has to talk", "pass": 2}}}
```

```json
{"tool": "proj_version_sichern", "arguments": {"name": "pass 1 skeleton"}}
```

The critic (`passes.md`) reads now and after every pass below. In a real run the `pass` number is written only after its PASS.

## Pass 2: motif and harmony

Cards: H1, H2, K11, S13. The skeleton line becomes the figure; `c1` to `c3` are the three clips of pass 1.

```json
{"tool": "proj_muster", "arguments": {"clip_id": "c3", "ueberschreiben": true, "code": "n(\"0 0 7 0 0 5 0 0 3 0 0 7 0 5 3 0\").scale(\"A1:minor\").velocity(\"1 0.65 0.65 0.7 1 0.65 0.7 0.65 0.7 1 0.65 0.7 0.65 1 0.7 0.65\").clip(\"0.5 0.5 1.2 0.5 0.5 0.5 0.5 1.2 0.5 0.5 0.5 1.2 0.5 0.5 1.2 0.5\")"}}
```

```json
{"tool": "proj_sheet", "arguments": {"aktion": "write", "sheet": {"pass": 3}}}
```

```json
{"tool": "proj_version_sichern", "arguments": {"name": "pass 2 motif"}}
```

## Pass 3: arrangement skeleton

Cards: A1, A12, A16, A8. First the table, then the arrangement.

```json
{"tool": "proj_sheet", "arguments": {"aktion": "write", "sheet": {"parts": [
  {"name": "intro", "lead": "Kick", "support": ["Hats"], "bed": ["Atmo"], "level_db": -7, "bright_db": -6},
  {"name": "acid in", "lead": "Acid", "support": ["Kick", "Hats"], "level_db": -3, "bright_db": -4},
  {"name": "break", "lead": "Acid", "bed": ["Atmo"], "level_db": -8, "bright_db": -5},
  {"name": "drop", "lead": "Acid", "support": ["Kick", "Hats", "Clap"], "level_db": 0, "bright_db": 0},
  {"name": "outro", "lead": "Kick", "support": ["Hats"], "bed": ["Acid"], "level_db": -4, "bright_db": -5}
]}}}
```

The skeleton clips go, the markers and the first parts come (at most eight `clip_aus_muster` in one list):

```json
{"tool": "proj_aendern", "arguments": {"label": "Markers, intro, acid in", "befehle": [
  {"befehl": "clip_loeschen", "clip_id": "c1"},
  {"befehl": "clip_loeschen", "clip_id": "c2"},
  {"befehl": "clip_loeschen", "clip_id": "c3"},
  {"befehl": "marker_setzen", "beat": 0, "name": "intro"},
  {"befehl": "marker_setzen", "beat": 64, "name": "acid in"},
  {"befehl": "marker_setzen", "beat": 128, "name": "break"},
  {"befehl": "marker_setzen", "beat": 160, "name": "drop"},
  {"befehl": "marker_setzen", "beat": 288, "name": "outro"},
  {"befehl": "clip_aus_muster", "spur_id": "s1", "start_beat": 0, "takte": 16, "code": "s(\"bd*4\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s2", "start_beat": 0, "takte": 16, "code": "s(\"[~ oh]*4\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s5", "start_beat": 0, "takte": 16, "code": "note(\"a3\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s1", "start_beat": 64, "takte": 16, "code": "s(\"bd*4\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s2", "start_beat": 64, "takte": 16, "code": "s(\"[~ oh]*4\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s4", "start_beat": 64, "takte": 16, "code": "n(\"0 0 7 0 0 5 0 0 3 0 0 7 0 5 3 0\").scale(\"A1:minor\").velocity(\"1 0.65 0.65 0.7 1 0.65 0.7 0.65 0.7 1 0.65 0.7 0.65 1 0.7 0.65\").clip(\"0.5 0.5 1.2 0.5 0.5 0.5 0.5 1.2 0.5 0.5 0.5 1.2 0.5 0.5 1.2 0.5\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s4", "start_beat": 128, "takte": 8, "code": "n(\"0 0 7 0 0 5 0 0 3 0 0 7 0 5 3 0\").scale(\"A1:minor\").velocity(\"1 0.65 0.65 0.7 1 0.65 0.7 0.65 0.7 1 0.65 0.7 0.65 1 0.7 0.65\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s5", "start_beat": 128, "takte": 8, "code": "note(\"a3\")"}
]}}
```

```json
{"tool": "proj_aendern", "arguments": {"label": "Drop and outro, loop over the track", "befehle": [
  {"befehl": "clip_aus_muster", "spur_id": "s1", "start_beat": 160, "takte": 32, "code": "s(\"bd*4\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s2", "start_beat": 160, "takte": 32, "code": "s(\"[hh hh oh hh]*4\").velocity(\"[0.7 0.4 0.9 0.4]*4\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s3", "start_beat": 160, "takte": 32, "code": "s(\"~ cp ~ cp\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s4", "start_beat": 160, "takte": 32, "code": "n(\"0 0 7 0 0 5 0 0 3 0 0 7 0 5 3 0\").scale(\"A1:minor\").velocity(\"1 0.65 0.65 0.7 1 0.65 0.7 0.65 0.7 1 0.65 0.7 0.65 1 0.7 0.65\").clip(\"0.5 0.5 1.2 0.5 0.5 0.5 0.5 1.2 0.5 0.5 0.5 1.2 0.5 0.5 1.2 0.5\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s1", "start_beat": 288, "takte": 16, "code": "s(\"bd*4\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s2", "start_beat": 288, "takte": 16, "code": "s(\"[~ oh]*4\")"},
  {"befehl": "clip_aus_muster", "spur_id": "s4", "start_beat": 288, "takte": 16, "code": "n(\"0 0 7 0 0 5 0 0 3 0 0 7 0 5 3 0\").scale(\"A1:minor\").velocity(\"0.6\")"},
  {"befehl": "loop_setzen", "an": false, "von_beat": 0, "bis_beat": 352}
]}}
```

```json
{"tool": "proj_sheet", "arguments": {"aktion": "check", "render": false}}
```

Only the standing leads are left in the answer: that is pass 4.

```json
{"tool": "proj_sheet", "arguments": {"aktion": "write", "sheet": {"pass": 4}}}
```

```json
{"tool": "proj_version_sichern", "arguments": {"name": "pass 3 arrangement"}}
```

## Pass 4: movement

Cards: M20, M1, M32, G4. One lane per voice; a fill before the drop.

```json
{"tool": "proj_aendern", "arguments": {"label": "The filter story and one lane per voice", "befehle": [
  {"befehl": "auto_neu", "spur_id": "s4", "ziel": "geraet.cutoff", "punkte": [
    {"beat": 64, "wert": 0.2}, {"beat": 126, "wert": 0.45}, {"beat": 128, "wert": 0.25}, {"beat": 160, "wert": 0.65}, {"beat": 160, "wert": 0.5},
    {"beat": 192, "wert": 0.7}, {"beat": 224, "wert": 0.45}, {"beat": 256, "wert": 0.75}, {"beat": 288, "wert": 0.55}, {"beat": 352, "wert": 0.2}]},
  {"befehl": "auto_neu", "spur_id": "s4", "ziel": "geraet.resonanz", "punkte": [
    {"beat": 64, "wert": 0.6}, {"beat": 128, "wert": 0.6}, {"beat": 160, "wert": 0.75}, {"beat": 288, "wert": 0.75}, {"beat": 352, "wert": 0.55}]},
  {"befehl": "auto_neu", "spur_id": "s1", "ziel": "fader", "punkte": [
    {"beat": 0, "wert": -8}, {"beat": 56, "wert": 0}, {"beat": 288, "wert": 0}, {"beat": 352, "wert": -12}]},
  {"befehl": "auto_neu", "spur_id": "s2", "ziel": "fader", "punkte": [
    {"beat": 0, "wert": -16}, {"beat": 60, "wert": -10}, {"beat": 160, "wert": -8}, {"beat": 224, "wert": -10},
    {"beat": 288, "wert": -10}, {"beat": 352, "wert": -18}]},
  {"befehl": "auto_neu", "spur_id": "s3", "ziel": "fader", "punkte": [{"beat": 160, "wert": -10}, {"beat": 288, "wert": -6}]},
  {"befehl": "auto_neu", "spur_id": "s5", "ziel": "fader", "punkte": [{"beat": 0, "wert": -18}, {"beat": 64, "wert": -12}]},
  {"befehl": "clip_aus_muster", "spur_id": "s3", "start_beat": 152, "takte": 2, "code": "s(\"<cp*4 cp*16>\")"}
]}}
```

```json
{"tool": "proj_sheet", "arguments": {"aktion": "check", "render": false}}
```

Second question to the human, the drop with 8 bars before it: "Does the drop land? Where does it drag?" Then wait.

```json
{"tool": "proj_transport", "arguments": {"aktion": "start", "beat": 128}}
```

```json
{"tool": "proj_kommentare", "arguments": {"offen_nur": true}}
```

```json
{"tool": "proj_sheet", "arguments": {"aktion": "write", "sheet": {"pass": 5}}}
```

```json
{"tool": "proj_version_sichern", "arguments": {"name": "pass 4 movement"}}
```

## Pass 5: emphasis

Cards: M21, A11, K10. The acid gets the front; the rest steps back. Then the check with the sound, which renders the whole
track (stop the transport you started first).

```json
{"tool": "proj_transport", "arguments": {"aktion": "stopp"}}
```

```json
{"tool": "proj_aendern", "arguments": {"label": "Acid in front", "befehle": [
  {"befehl": "spur_aendern", "spur_id": "s4", "fader_db": 2},
  {"befehl": "duck_durch_kick", "spur_id": "s4", "kick_id": "s1"}
]}}
```

```json
{"tool": "proj_sheet", "arguments": {"aktion": "check"}}
```

A part that is too loud or too dull is corrected on its lane or fader; then the check runs again. While the answer has
`energy_running`, call `{"aktion": "check", "auftrag_id": <that id>}`.

```json
{"tool": "proj_sheet", "arguments": {"aktion": "write", "sheet": {"pass": 6}}}
```

```json
{"tool": "proj_version_sichern", "arguments": {"name": "pass 5 emphasis"}}
```

## Pass 6: mix

Cards: X1, X6, X14, K12.

```json
{"tool": "proj_lautheit", "arguments": {"von_beat": 0, "bis_beat": 352, "ohne_master": true, "je_takte": 8}}
```

```json
{"tool": "proj_analyse", "arguments": {"urteil": true, "ohne_master": true, "von_beat": 0, "bis_beat": 352}}
```

A room for the clap, and the acid a little off centre:

```json
{"tool": "proj_aendern", "arguments": {"label": "Room return", "befehle": [
  {"befehl": "return_neu", "name": "Room"},
  {"befehl": "spur_aendern", "spur_id": "s4", "pan": 0.1}
]}}
```

```json
{"tool": "proj_aendern", "arguments": {"label": "Clap into the room", "befehle": [
  {"befehl": "send_setzen", "strang_id": "s3", "return_id": "r1", "db": -14}
]}}
```

```json
{"tool": "proj_sheet", "arguments": {"aktion": "write", "sheet": {"pass": 7, "open": ["nobody has listened yet: level of the hats against the acid"]}}}
```

```json
{"tool": "proj_version_sichern", "arguments": {"name": "pass 6 mix"}}
```

## Pass 7: master

Cards: X13, X14, X2.

```json
{"tool": "proj_aendern", "arguments": {"label": "Master gain before limiter", "befehle": [
  {"befehl": "insert_setzen", "strang_id": "master", "pos": 0, "art": "utility", "werte": {"gain": 3}},
  {"befehl": "insert_setzen", "strang_id": "master", "pos": 1, "art": "lim", "werte": {"decke": -1, "abklingen": 120}}
]}}
```

```json
{"tool": "proj_export", "arguments": {"von_beat": 0, "bis_beat": 352, "ausklang_beats": 8}}
```

Read `true_peak_dbtp`, `lufs_i` and `pm_limiter_db_p95`, change the `gain` until the done line holds.

```json
{"tool": "proj_version_sichern", "arguments": {"name": "pass 7 master"}}
```

```json
{"tool": "proj_sheet", "arguments": {"aktion": "read"}}
```
