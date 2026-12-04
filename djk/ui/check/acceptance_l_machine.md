# acceptance_l_machine.mjs: a machine live against offline

Runs once at the end of the machine offline render work (plan 2026-12-04, task 7). Not a gate, no timer. Needs a free test instance
(b, d or e; never f, never the operation) with the freshly built core, and the isolator reference `iso_ref`.

1. Start the instance with a silent sink: `djk/start/djk-start --instanz d`.
2. `flock "$CYPHERDJ_ECHTZEIT_SCHLOSS" node djk/ui/check/acceptance_l_machine.mjs --url http://127.0.0.1:51300 --bau <core build folder> --iso-ref <iso_ref>`
3. One JSON line on stdout. `"ergebnis":"bestanden"` needs `rest_db < -90`, `signal_db > -60` and the one-sample-shifted control not null.
   Exit 0 passed, 1 red, 3 invalid (a block-phase mismatch is retried up to four times on later bars).
4. `--trocken` only parses the arguments and prints the plan (no instance needed).

The launch sample T is derived from the `/uhr` events of the stream; if every attempt is invalid with a phase cause, check that derivation first.
Written without a running instance: the first run may need a fix in the live step.
