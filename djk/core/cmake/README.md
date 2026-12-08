# Shared build of kern test programs with a flag of their own

**Status (2026-12-07):** the mutation programs are gone from the kern. They never ran in the gate or in the CI (`-E _mutation`),
and the switches they needed sat in the sources. New acceptance tests get **no** mutation targets and no `CYPHERDJ_MUTATION_*`
switch any more; the failure case is shown by the test itself (a counter-check, a seeded wrong input) or by a probe that is run
by hand. `djk/tools/entmutiere.py` and `djk/tools/entmutiere_cmake.py` did the removal; the git tag `archiv/mutationen-vor-entfernung`
keeps the state before it. Two switches of the family stay because a gate target builds them on purpose:
`CYPHERDJ_MUTATION_RING_RELAXED` (option of the TSan probe of the command ring) and `CYPHERDJ_MUTATION_OHNE_LIMITER`
(`test_mixer` and `kern_limiter_fassung_ohne`: the mixer without its master limiter).

What is left of the mechanism below: `kern_mut_exe()` (`mutation_geteilt.cmake`) builds the few test programs that carry a
compile flag of their own on top of `${KERN_QUELLEN}` (`deck_geplant_pruef`, `test_bk_attrappe`,
`test_deck_geplant_vorlage_bis_einsatz_probe`, `test_arr_warp_lader_ohne_maschine`). Before 2026-11-05 about 700 mutation programs
recompiled their whole source list each (16353 of 17175 objects of a full kern build, 46 minutes); the sharing cut that to 2317 objects.

## What happens now

- A source the flag cannot touch is compiled **once per flag signature** (include paths, definitions without the switch,
  libraries) into an OBJECT library `kmg<signature>_<path>` and linked into every target with that signature.
- A source the flag can touch is compiled by the target itself, with its real flags including `-D<switch>=1`.
- The result links the same units with the same flags as a per-target build.

## How "can touch" is decided (automatic, also for future switches)

A switch can only change the preprocessed output of a unit if its identifier occurs in the unit or in a file of its include
closure. At configure time the closure is scanned textually (`#include "..."`/`<...>`, recursive, resolved against the including
directory and an index of all project headers, every suffix match counts, `#if` is not evaluated, comments count). This is a
superset of "preprocessed output differs with and without the switch". What the scan cannot place is treated as touched, so
the target compiles the unit itself (the old way): a switch name that does not match `CYPHERDJ_[A-Za-z0-9_]+`, a
`#include "..."` without a match, a `#include MACRO` in project code. Unresolved `#include <...>` are system headers.

The configuration depends on every file the scan read (`CMAKE_CONFIGURE_DEPENDS`), so an edit to a source or to a header in
its closure re-runs CMake and re-classifies. The cost is about 4 s of configure time.

A new target with a switch needs nothing new: call `kern_mut_exe` (or `deck_geplant_pruef`). A switch used in a header is found through the closure.

## Proof

`messungen/2026-11-05-bau-schnell/aequivalenz.sh OLD_BUILD NEW_BUILD OLD_SRC NEW_SRC` takes the configured trees of the same
commit built the old way (this file and the `include(...)` removed) and the new way. For every executable target it checks the
source set, the exact compile command of every unit, and runs `g++ -E` with the old command (switch on) and the new shared
command (switch off) on every shared unit. A miss is a shared unit whose output differs.

## Switches

- `-DCYPHERDJ_MUTATION_GETEILT=OFF`: old build, every target compiles all its sources.
- ccache: if `ccache` is on the PATH, `CMakeLists.txt` uses it as compiler launcher automatically; it is never required.
