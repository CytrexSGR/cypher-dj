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

Counts that tests pin (commands, hand tools, routes) live in `djk/tests/zaehlstaende.json`; `djk/tools/zaehlstaende.mjs` computes them from the code.
The router table is pinned once, in `djk/ui/tests/support/routen_golden.json`. A new golden test honours `CYPHERDJ_PINS_SCHREIBEN=1`
(see `djk/ui/tests/support/pins.mjs`), fails with a message from `pinText(...)`, and is added to `pins_follow_up.sh`.

## File size ceiling

The export sieve step also fails a source file over 1000 lines (tests and generated files excepted). Files already over are listed with a reason in
`djk/tools/grosse_dateien.txt`; a listed file must not grow and leaves the list when it drops under 1000.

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
