"""entmutiere.py: removal of the CYPHERDJ_MUTATION_* conditionals with every switch undefined (unifdef -U semantics)."""
import subprocess
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import entmutiere as E  # noqa: E402

S = E.Switches()


def tr(src, switches=S):
    return E.transform_text(src, switches)[0]


def test_ifdef_drops_block_and_keeps_else_body():
    src = "a\n#ifdef CYPHERDJ_MUTATION_X\nm\n#else\nk\n#endif\nb\n"
    assert tr(src) == "a\nk\nb\n"


def test_ifndef_keeps_body_and_drops_else_body():
    src = "a\n#ifndef CYPHERDJ_MUTATION_X  // error case\nk\n#else\nm\n#endif\nb\n"
    assert tr(src) == "a\nk\nb\n"


def test_defined_forms_equal_ifdef_ifndef():
    assert tr("#if defined(CYPHERDJ_MUTATION_X)\nm\n#endif\n") == ""
    assert tr("#if !defined(CYPHERDJ_MUTATION_X)\nk\n#endif\n") == "k\n"
    assert tr("#if defined CYPHERDJ_MUTATION_X\nm\n#else\nk\n#endif\n") == "k\n"


def test_elif_branch_with_switch_disappears():
    src = "#if A\na\n#elif defined(CYPHERDJ_MUTATION_X)\nm\n#else\nk\n#endif\n"
    # the chain does not start with a switch: refused rather than guessed
    with pytest.raises(E.Unhandled):
        tr(src)
    src = "#ifdef CYPHERDJ_MUTATION_X\nm1\n#elif defined(CYPHERDJ_MUTATION_Y)\nm2\n#else\nk\n#endif\n"
    assert tr(src) == "k\n"


def test_elif_after_a_taken_branch_disappears():
    src = "#ifndef CYPHERDJ_MUTATION_X\nk\n#elif defined(CYPHERDJ_MUTATION_Y)\nm\n#else\nn\n#endif\n"
    assert tr(src) == "k\n"


def test_chain_restarts_with_if_at_the_first_surviving_elif():
    src = "x\n#if defined(CYPHERDJ_MUTATION_X)\nm\n#elif defined(CYPHERDJ_PROBE_Z)\np\n#else\nk\n#endif\ny\n"
    assert tr(src) == "x\n#if defined(CYPHERDJ_PROBE_Z)\np\n#else\nk\n#endif\ny\n"


def test_compound_expression_loses_only_the_switch_term():
    src = "#if defined(CYPHERDJ_TEST_A) || defined(CYPHERDJ_MUTATION_X) || !defined(CYPHERDJ_BUNGEE)\nk\n#endif\n"
    assert tr(src) == "#if defined(CYPHERDJ_TEST_A) || !defined(CYPHERDJ_BUNGEE)\nk\n#endif\n"


def test_compound_expression_decided_by_the_switch():
    assert tr("#if !defined(CYPHERDJ_MUTATION_X) && !defined(CYPHERDJ_MUTATION_Y)\nk\n#endif\n") == "k\n"
    assert tr("#if defined(CYPHERDJ_MUTATION_X) || defined(CYPHERDJ_MUTATION_Y)\nm\n#endif\n") == ""
    assert tr("#if defined(CYPHERDJ_MUTATION_X) && A\nm\n#endif\n") == ""
    assert tr("#if !defined(CYPHERDJ_MUTATION_X) || A\nk\n#endif\n") == "k\n"


def test_inner_or_keeps_its_parentheses_inside_an_and():
    src = "#if (A || defined(CYPHERDJ_MUTATION_X) || B) && C\nk\n#endif\n"
    assert tr(src) == "#if (A || B) && C\nk\n#endif\n"


def test_trailing_comment_of_a_rewritten_if_stays():
    src = "#if A || defined(CYPHERDJ_MUTATION_X)   // note\nk\n#endif\n"
    assert tr(src) == "#if A // note\nk\n#endif\n"


def test_nested_conditionals_inside_a_dropped_block_vanish_with_it():
    src = "#ifdef CYPHERDJ_MUTATION_X\n#if A\nm\n#else\nn\n#endif\n#endif\nk\n"
    assert tr(src) == "k\n"


def test_nested_switch_inside_a_kept_block():
    src = "#if A\n#ifdef CYPHERDJ_MUTATION_X\nm\n#endif\nk\n#endif\n"
    assert tr(src) == "#if A\nk\n#endif\n"


def test_other_families_and_plain_conditionals_stay():
    src = ("#ifdef CYPHERDJ_DSP_MUTATION_X\na\n#endif\n#ifdef CYPHERDJ_PRUEF_GEN\nb\n#endif\n"
           "#if defined(CYPHERDJ_BUNGEE)\nc\n#else\nd\n#endif\n")
    assert tr(src) == src


def test_kept_switch_is_left_alone():
    keep = E.Switches(["CYPHERDJ_MUTATION_RING_RELAXED"])
    src = "#ifdef CYPHERDJ_MUTATION_RING_RELAXED\nr\n#endif\n#ifdef CYPHERDJ_MUTATION_X\nm\n#endif\n"
    assert tr(src, keep) == "#ifdef CYPHERDJ_MUTATION_RING_RELAXED\nr\n#endif\n"


def test_built_in_keep_list_protects_the_variants_of_gate_targets(tmp_path):
    f = tmp_path / "m.cpp"
    f.write_text("#ifndef CYPHERDJ_MUTATION_OHNE_LIMITER\nl\n#endif\n#ifdef CYPHERDJ_MUTATION_X\nm\n#endif\n")
    r = subprocess.run([sys.executable, str(TOOLS / "entmutiere.py"), str(tmp_path)], capture_output=True, text=True)
    assert r.returncode == 0 and f.read_text() == "#ifndef CYPHERDJ_MUTATION_OHNE_LIMITER\nl\n#endif\n"


def test_comment_mentions_and_missing_final_newline_are_untouched():
    src = "// error case CYPHERDJ_MUTATION_X\nint x;"
    assert tr(src) == src


def test_second_run_changes_nothing():
    src = "#ifdef CYPHERDJ_MUTATION_X\nm\n#else\nk\n#endif\n#if A || defined(CYPHERDJ_MUTATION_Y)\nq\n#endif\n"
    once = tr(src)
    assert tr(once) == once


@pytest.mark.parametrize("src", [
    "#if !(defined(CYPHERDJ_MUTATION_X) || A)\nk\n#endif\n",
    "#if defined(CYPHERDJ_MUTATION_X) || \\\n A\nk\n#endif\n",
    "#ifdef CYPHERDJ_MUTATION_X\nm\n",
])
def test_unevaluable_input_stops_instead_of_guessing(src):
    with pytest.raises(E.Unhandled):
        tr(src)


def test_cli_rewrites_a_file_and_check_mode_only_reports(tmp_path):
    f = tmp_path / "a.cpp"
    f.write_text("#ifdef CYPHERDJ_MUTATION_X\nm\n#endif\nk\n")
    tool = str(TOOLS / "entmutiere.py")
    r = subprocess.run([sys.executable, tool, "--check", str(tmp_path)], capture_output=True, text=True)
    assert r.returncode == 1 and "a.cpp" in r.stdout and "m\n" in f.read_text()
    r = subprocess.run([sys.executable, tool, str(tmp_path)], capture_output=True, text=True)
    assert r.returncode == 0 and f.read_text() == "k\n"
    r = subprocess.run([sys.executable, tool, "--check", str(tmp_path)], capture_output=True, text=True)
    assert r.returncode == 0
