# CI and the gate: what to do before you push

The gate (`djk/tools/alles.sh`) runs on one runner, one job at a time. A red round costs about 30 minutes,
and many red rounds were not bugs but stale pins: a golden file or an expected count that nobody re-pinned.

## Before you push

    djk/tools/pins_follow_up.sh

It rewrites every golden file and pinned count that can be regenerated without a core build (about 30 s) and ends with a `git diff --stat` of
what changed. Read that diff: it is the behaviour change you are about to publish. Commit it with your change. Goldens that need a core build are
listed in the output with the command that rewrites them.

`djk/tools/pins_follow_up.sh --pruefen` compares only and exits 1 naming each drifted pin. CI runs it right after the export sieve, so drift
shows up in the first two minutes of a job instead of after the gate. In a gate log, failing tests whose message starts with `[pin]` are drift
(`djk/tools/ci/zeige_error.sh` prints how many); the fix is always the same command.
The Pins stage also runs the settings registry gate: a name or `kern.toml`, `leitstand.toml` or `werkstatt.toml` key that code reads without an entry in
`djk/config/einstellungen.json` (ADR 045) turns it red; `djk/tools/einstellungen_pruefen.py --fehlende` lists what is missing.

Counts that tests pin (commands, hand tools, routes) live in `djk/tests/zaehlstaende.json`; `djk/tools/zaehlstaende.mjs` computes them from the code.
The router table is pinned once, in `djk/ui/tests/support/routen_golden.json`. A new golden test honours `CYPHERDJ_PINS_SCHREIBEN=1`
(see `djk/ui/tests/support/pins.mjs`), fails with a message from `pinText(...)`, and is added to `pins_follow_up.sh`.

## File size ceiling

The export sieve step also fails a source file over 1000 lines (tests and generated files excepted). Files already over are listed with a reason in
`djk/tools/grosse_dateien.txt`; a listed file must not grow and leaves the list when it drops under 1000.

## Before every commit: `python3 djk/tools/check.py`

Runs the tests and fixed checks that the branch and the working tree touch against the merge base with origin/main, with the selection of the
quick run. `check.py FILE...` runs only those test files (a source: its tests), `--list` shows the selection, `--static` only the fixed checks,
`--core` also builds (`djk/core/build-own`) and runs the affected ctest targets; without it they are only named, like other compiled suites.
Every run is sealed by `djk/tools/test_box.sh` (own network, `/tmp` and `/dev/shm`, no sound device, controller or container daemon, the owner's
settings hidden, only the worktree writable), at most 4 boxes per call and a fixed number per machine (`MAX` in the script);
`bash djk/tools/test_box.sh CMD` boxes any other test command. Without bwrap or a systemd user manager it runs unboxed, one file at a time, and
says so; where both are there and the box cannot be built, nothing runs. At most 25 lines come out, the whole output is in
`~/.cache/cypherdj-check/`. A red file runs once more alone (green then: flaky, counts as green). Exit 0 green, 1 red, 2 usage, 3 nothing failed
but not all was tested (the `NOT RUN` lines say what). A change that reaches hundreds of page tests takes longer than one tool call.

## Core builds shared between worktrees

    djk/tools/core_build.sh [target...]      # default cypherdj-kern; folder djk/core/build, the gate's settings, nice 19

Ends with one line: seconds, ccache hits, and whether `libhall_ffi.a` came from the cache. C++ objects are shared by ccache (`base_dir` and
`hash_dir = false` in `~/.config/ccache/ccache.conf`; the gate sets both by environment), the Rust library by `djk/tools/cargo_cache.py` (what its
key covers and when it refuses to store is in its head; `~/.cache/cypherdj-cargo`, 6 GB, off in the gate's container). A test source that uses
`CYPHERDJ_DJK` is compiled again in every worktree (the define is an absolute path); one that only receives the define is still a hit.

## UI caller guard (no new agent-only routes)

Every route of the page server needs a caller in the browser UI. `djk/ui/tests/ui_aufrufer_pflicht.test.mjs` builds the router in-process, reads the path literals of
`djk/ui/public`, and finds each route's caller (method and path). A route without one needs one of three things:

- a UI caller (the right fix: build the control or the call in `djk/ui/public`);
- a `nurAgent: 'Art: Grund'` mark at its registration in `djk/ui/areas/**` (Art = Diagnose, Lesedoppel, Altpfad, Brücke or Absicht, reason of at least 20 characters;
  only for a route the page really needs no caller for); on a registration with a path list the mark covers the paths without a caller;
- a `// ui-ruft: METHOD /path` comment next to a composed call the search cannot see (a path built from parts).

`djk/tools/ui_luecken.txt` is the frozen list of the routes that had no caller when the guard came (`METHOD /path # CATEGORY # reason`). It only shrinks:
`pins_follow_up.sh` strikes a line when its route got a caller (`[pin]`), and `djk/tools/ci/ui_gaps_nur_weniger.py` (run by `sieb.sh`) fails a line that is
new against the merge base with origin/main (the commit that creates the file is exempt). The sub-routes of the prefix routes (a handler that dispatches itself)
are listed in `djk/tools/ui_unterrouten.txt`.

**On.** A route without caller, mark and line fails the test (SCHARF_VORGABE is true in the test). `CYPHERDJ_UI_SPERRE_SCHARF=0` forces report-only (the
`[ui-sperre]` lines are printed, nothing fails), `1` forces it on. Every other rule (a malformed mark or line, a line whose route is gone, a `ui-ruft` that
names no route) is always red.
Counts: `ui_luecken` and `routen_nur_agent` in `djk/tests/zaehlstaende.json`.

`pins_follow_up.sh` (so pre-push and CI stage 1) prints the `[ui-sperre]` block of a passing test run: the routes without caller, mark or line and the ways out. Read it
in the pin step of a push or a CI job; it never changes the exit code. While the guard is report-only that block is the only place where a new route without caller shows up.

**Known hole: a `ui-ruft` claim is not bound to a call.** A `// ui-ruft: METHOD /path` comment counts as a caller as soon as it names an existing route (method and path
placeholders are compared, nothing else). The guard does not check that the code next to the comment really makes that call: a stale claim (the call was removed or
moved), a claim copied to a file that never calls the route, or a claim written only to silence the guard all pass. Only the opposite case is red (a claim that names no
route, `ruftOhneRoute`). So a claim is a statement the reviewer must check: put it directly above the composed call, and name the route by its real path. A route that
only has a claim is not proven to have a caller. Closing the hole would need the test to run the page or to match the claim to a call expression in the next lines;
neither is done.

## Type check (suite `typen`)

`node djk/tools/types.mjs` (in `djk/ui`: `npm run typen`) runs tsc on `djk/ui/tsconfig.json` (the page and `djk/hand`) and compares the counts per file and error
code with the base `djk/ui/typen_basis.json`. The gate runs it as the suite `typen` (`alles_types_run.sh`): always in the full run, and in a quick run when a `.ts`,
`.js` or `.mjs` file of `djk/ui` or `djk/hand` (a test file only if it is a `.ts`), a `.ts` file of `djk/cdj` or `djk/sendung` (the page imports them), `djk/ui/tsconfig.json`,
`djk/ui/typen_basis.json` or `types.mjs` itself changed (`betroffen.py`, `typen_datei`). A new or risen count is red: the log and SUMMARY.md list each one as `<file> <TSnnnn>: a -> b`.
Fix the type, no `any` or `@ts-ignore`. When a count fell, run `node djk/tools/types.mjs --schreiben` and commit the lower base; a raised base needs a reason in the commit message.

## Pre-push hook

`.githooks/pre-push` runs the export sieve (with the size ceiling) and `djk/tools/pins_follow_up.sh --pruefen` before a branch push,
about two minutes. Enable it once per clone: `git config core.hooksPath .githooks` (all worktrees of the clone share it).

## After a red run, and stopping a job

A red quick run leaves a red marker `~/cypherdj-ci/rot/<sha>` (the basis it measured against and the base suites that failed). The next quick run of the branch
measures against the newest ancestor with a green or a red marker (`ci/gruene_basis.sh`): after a red one it runs what the branch changed since then plus
those whole suites (`alles.sh --betroffen <sha> --auch <suites>`), so a one-file fix after a red run does not run the gate again. A gate file changed since
the red run still escalates to the whole gate. The green marker of such a run is `basis=delta`, so the full job on main does not skip on it.

## Why a quick run is short (narrow selection, failed files, no idle quiet stage)

Four rules keep a quick run of a hand or page change in minutes. None of them touches the full job on main, which still selects with the wide rules.

- **Entry points close gaps.** A changed source that no test names or imports used to escalate to the whole gate (`hand_proj_clips.ts`: only `hand.ts` imports it, and
  the hand tests start `hand.ts` by path). `betroffen.py` now selects the tests that name an importer of the source by path with its extension (`'hand.ts'`).
  No test names any importer: the gap still escalates.
- **`--schmal` (quick job only).** The files below `djk/ui/areas` are imported by the three hub files (`areas/server/areas.ts`, `ui/server.ts`, `ui/server_kopf.ts`),
  and every page test starts the server, so by import every page test reaches every area. With `--schmal` a changed area source selects the tests that name it
  (word, path or file name) and the tests that import it directly or through one more source, not through the hub files. If that set is empty the wide rule decides.
  A run that narrowed writes `schmal` into its result folder, the quick job then records `basis=delta`, and the push to main runs the wide selection.
- **Failed files, not whole suites.** After a red run the red marker also holds `<sha>.dateien`: `suite<TAB>test file` for every file that failed in the first run
  (`rerun/betr/*.txt`; the quiet page packages count as `ui-ruhig`). The next run passes it as `--auch-dateien`; a suite listed there runs those files, a suite
  named in `--auch` without files (ctest, cargo, a capped rerun plan, or a file that no longer exists) runs whole.
- **No idle quiet stage.** `ruhig_pakete.sh` starts no container when `betroffen.txt` names no quiet suite (core, core-ruhig, ui-ruhig, generator-ruhig) and does not escalate.

Every rule has a must-select and a must-not-select test (`tests/test_betroffen.py`, `test_ruhig_pakete.py`, `test_gruene_basis.py`, `test_alles_pool.py`).

`djk/tools/ci/abbrechen.sh`, run on the runner host, stops a running job completely: the step's shell, `ruhig_pakete.sh` (its step runs with `always()` after a red
pool), `im_container.sh` and `alles.sh`, then every container `cdjci-<pid>`; leftovers get KILL after 5 s. It prints what it stopped and exits 1 only if something survived.

## Test instance slots (`tools/tour/slots.py`)

A test instance with a real core needs a letter. Do not look for one yourself, ask: `python3 djk/tools/tour/slots.py status` (one line per place),
`... slots.py run --who <name> -- <command>` (waits its turn, at most 30 minutes; the command gets the letter in `CYPHERDJ_TEST_INSTANZ`),
`... slots.py clean`. `tour_cli.py`, `tour/j5.py` and `laeufer.Instanz()` without a letter take the next free one by themselves, in their turn.
Handed out are b to f; a (manual checks) and g to i (page tests) only by name. A holder stops only units that carry its `CYPHERDJ_SLOT`.
Page tests that run sealed off from the machine (own `/dev/shm` and network) need no letter.

## Count probe (dispatch only)

`djk/tools/count_probe.py` grows one entity of `djk/contract/pult.json` (places, players, busses, sends, input_pairs, streams) by one member in a
disposable copy of the checkout and names every guard that fires; `djk/tools/count_probe/expect/<entity>.<stage>.txt` holds the expected names.
The workflow `count_probe.yml` in the CI workflow folder (`.<host>/workflows/`) runs it on the runner. It has no push or schedule trigger and is never part of the quick gate or the
nightly run. Dispatch it with the API of the git host (same token and base address as `full_run.sh`):

    POST /api/v1/repos/<owner>/<repo>/actions/workflows/count_probe.yml/dispatches
    {"ref": "<branch>", "inputs": {"stage": "cheap", "entities": "places players busses sends input_pairs streams"}}

`stage` is `cheap` (generators and the cheap checks, minutes for all six entities) or `all` (also a core build of the copy and the start probe
`count_probe_start`; the first build is long, one build folder is reused across the entities). The entity `target` (add it to `entities`) probes the target source of phase 3 instead of growing a member; the input `source` names the file
(default `djk/tools/count_probe/target/phase3.json`). All inputs have defaults, so `"inputs"` can be left out.
Results land in `~/cypherdj-ci/out/count_probe/<run number>/<entity>/` (`cheap.txt`, `core.txt`, `unnamed.txt`, the step logs). An entity without an
expectation file yet is reported as `NO EXPECTATION` and is not a failure; the first run records it. The job uses its own ccache volume
(`CDJ_CI_CCACHE_VOLUME=cdjci-ccache-probe`), so the gate's cache stays warm.
