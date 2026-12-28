#!/usr/bin/env bash
# Old commits that tests compare against, fetched into a shallow CI checkout (run in the checkout; CI_GIT_AUTH = http.extraheader value).
# A commit that is already here is not fetched again: a depth-limited fetch of it would cut the history the merge base needs.
#   62dac099 and its parent: graphs around the Drift knob (modular_dsp/measure_null.py DRIFT_VOR)
#   c7f716220, 0d14d38c0:    graphs before the family patches (modular_dsp/tests/test_patch_familie.py)
set -euo pipefail
hole() {   # <full sha> <depth> <revision that must be readable afterwards>
  git cat-file -e "$3^{tree}" 2>/dev/null && return 0
  git ${CI_GIT_AUTH:+-c "$CI_GIT_AUTH"} fetch -q --no-tags --depth "$2" origin "$1"
  git cat-file -e "$3^{tree}"
}
hole 62dac099d1c5bb44591b222d753263da465fbb11 2 62dac099d1c5bb44591b222d753263da465fbb11^
hole c7f716220bbc3dc543adcfdd173b0289eb6e3ad1 1 c7f716220bbc3dc543adcfdd173b0289eb6e3ad1
hole 0d14d38c07ef6221c36513703844af76d197733c 1 0d14d38c07ef6221c36513703844af76d197733c
