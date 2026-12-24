# Test run summary

| suite | passed | failed | skipped | seconds | exit |
|---|---:|---:|---:|---:|---:|
| cdj | 507 | 0 | 14 | 202 | 0 |
| conductor | 227 | 0 | 0 | 53 | 0 |
| core-dsp | 77 | 0 | 0 | 72 | 0 |
| core-hand | 15 | 0 | 0 | 12 | 0 |
| core | 512 | 0 | 1 | 377 | 0 |
| cues | 56 | 0 | 3 | 61 | 0 |
| fallback | 2 | 0 | 0 | 1 | 0 |
| generator | 261 | 0 | 0 | 110 | 0 |
| hand-1 | 526 | 0 | 1 | 354 | 0 |
| hand-2 | 473 | 0 | 0 | 397 | 0 |
| instruments | 2716 | 0 | 60 | 767 | 0 |
| link | 5 | 0 | 0 | 22 | 0 |
| loops | 17 | 0 | 0 | 9 | 0 |
| mock_core-1 | 93 | 0 | 0 | 26 | 0 |
| mock_core-2 | 103 | 0 | 0 | 41 | 0 |
| mock_core-3 | 92 | 0 | 0 | 37 | 0 |
| player_cli | 10 | 0 | 0 | 6 | 0 |
| previewer | 2 | 0 | 0 | 2 | 0 |
| py-ablage | 12 | 0 | 0 | 1 | 0 |
| py-bibliothek | 309 | 0 | 0 | 17 | 0 |
| py-carla | 128 | 0 | 50 | 62 | 0 |
| py-contract-1 | 187 | 0 | 0 | 192 | 0 |
| py-contract-2 | 247 | 0 | 0 | 37 | 0 |
| py-generator | 30 | 0 | 1 | 21 | 0 |
| py-hand_bruecke | 419 | 0 | 0 | 16 | 0 |
| py-inhalt | 208 | 0 | 2 | 16 | 0 |
| py-key_energy | 51 | 0 | 1 | 29 | 0 |
| py-loops | 7 | 0 | 0 | 1 | 0 |
| py-quellen | 26 | 0 | 0 | 3 | 0 |
| py-sound | 141 | 0 | 1 | 57 | 0 |
| py-start | 178 | 0 | 0 | 14 | 0 |
| py-starter | 177 | 0 | 0 | 171 | 0 |
| py-structure_suggestion | 22 | 0 | 1 | 2 | 0 |
| py-testbench | 73 | 0 | 0 | 5 | 0 |
| py-third_party | 4 | 0 | 0 | 1 | 0 |
| py-tools-1 | 271 | 0 | 0 | 346 | 0 |
| py-tools-2 | 425 | 0 | 0 | 268 | 0 |
| py-tools-3 | 444 | 0 | 0 | 259 | 0 |
| py-vorbereitung | 410 | 0 | 20 | 52 | 0 |
| py-workshop | 612 | 0 | 2 | 747 | 0 |
| sendung | 331 | 0 | 0 | 208 | 0 |
| start-sh | 20 | 0 | 1 | 89 | 0 |
| tools-node | 30 | 0 | 0 | 36 | 0 |
| typen | 1 | 0 | 0 | 16 | 0 |
| ui-seite | 14321 | 0 | 27 | 589 | 0 |
| ui-seriell-a | 199 | 0 | 0 | 584 | 0 |
| ui-seriell-b | 179 | 0 | 1 | 465 | 0 |
| ui-seriell-c | 165 | 0 | 0 | 625 | 0 |
| ui-seriell-d | 182 | 0 | 0 | 528 | 0 |
| ui-seriell-e | 143 | 0 | 0 | 480 | 0 |
| ui-seriell-h | 182 | 0 | 0 | 465 | 0 |
| ui-seriell-j | 152 | 0 | 0 | 484 | 0 |
| ui-seriell-k | 178 | 0 | 0 | 511 | 0 |
| ui-seriell-l | 213 | 0 | 3 | 599 | 0 |
| ui-seriell-m | 209 | 0 | 0 | 558 | 0 |
| ui-ruhig-1 | 175 | 0 | 1 | 363 | 0 |
| ui-ruhig-2 | 137 | 0 | 2 | 349 | 0 |
| core-ruhig | 19 | 0 | 0 | 97 | 0 |
| generator-ruhig | 29 | 0 | 0 | 4 | 0 |
| ui-ruhig-3 | 178 | 0 | 0 | 237 | 0 |

Total: passed 27118, failed 0, skipped 192.

## Failing tests (gate)

### instruments
- 60 skipped tests, more than the pinned ceiling of 58 (djk/tools/skips_decke.txt)

## Flaky (failed, then passed on the rerun; the gate does not fail for them, a test that shows up in 3 runs is the next thing to fix)

none

## Quarantined failures (do not fail the gate)

none

## Skipped for load (the gate is not green while this list is not empty)

none

Result: RED, failures outside quarantine

## Selection (--betroffen)

    ESKALATION djk/ui/public/swap_ansicht.js: no test names it or imports it

Quiet stage: 2 page packages plus the core package, in parallel containers
