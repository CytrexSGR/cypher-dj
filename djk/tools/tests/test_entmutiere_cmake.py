"""entmutiere_cmake.py: removal of the mutation programs from a CMakeLists.txt of the kern."""
import subprocess
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import entmutiere_cmake as C  # noqa: E402


def run(src):
    return C.process(src)[0]


def test_target_commands_of_a_mutation_target_go():
    src = ("add_executable(test_a tests/a.cpp)\nadd_executable(test_a_mutation tests/a.cpp)\n"
           "target_compile_definitions(test_a_mutation PRIVATE CYPHERDJ_MUTATION_X=1)\n"
           "add_test(NAME test_a COMMAND test_a)\nadd_test(NAME test_a_mutation COMMAND test_a_mutation)\n"
           "set_tests_properties(test_a_mutation PROPERTIES WILL_FAIL TRUE)\n")
    assert run(src) == "add_executable(test_a tests/a.cpp)\nadd_test(NAME test_a COMMAND test_a)\n"


def test_comment_block_directly_above_a_removed_command_goes_too():
    src = "# keep me\nadd_executable(a a.cpp)\n# error case\n# of the acceptance\nadd_executable(a_mutation a.cpp)\n"
    assert run(src) == "# keep me\nadd_executable(a a.cpp)\n"


def test_multiline_command_goes_whole():
    src = "add_executable(a a.cpp)\nadd_executable(b_mutation\n    b.cpp\n    c.cpp)\nadd_test(NAME a COMMAND a)\n"
    assert run(src) == "add_executable(a a.cpp)\nadd_test(NAME a COMMAND a)\n"


def test_helper_call_with_mutation_name_goes_and_gate_call_stays():
    src = ("function(deck_geplant_pruef name test)\n  add_test(NAME ${name} COMMAND ${name})\nendfunction()\n"
           "deck_geplant_pruef(test_pruef_gen leihe_gen)\ndeck_geplant_pruef(test_x_mutation leihe_gen)\n")
    out = run(src)
    assert "deck_geplant_pruef(test_pruef_gen leihe_gen)" in out and "test_x_mutation" not in out
    assert "function(deck_geplant_pruef" in out


def test_helper_function_without_callers_goes():
    src = "function(test_mutation name)\n  add_executable(${name} a.cpp)\nendfunction()\ntest_mutation(test_a_mutation)\nadd_executable(b b.cpp)\n"
    assert run(src) == "add_executable(b b.cpp)\n"


def test_helper_function_with_a_remaining_caller_stays():
    src = "function(test_mutation name)\n  add_executable(${name} a.cpp)\nendfunction()\ntest_mutation(test_a a.cpp)\n"
    assert run(src) == src


def test_block_with_only_bookkeeping_left_goes_with_its_header():
    src = ("if(CYPHERDJ_BUNGEE)\n  set(L a b)\n  add_executable(x_mutation x.cpp)\nendif()\n"
           "if(CYPHERDJ_BUNGEE)\n  add_executable(y y.cpp)\n  add_executable(y_mutation y.cpp)\nendif()\n")
    assert run(src) == "if(CYPHERDJ_BUNGEE)\n  add_executable(y y.cpp)\nendif()\n"


def test_foreach_list_loses_its_mutation_names_and_keeps_its_paren():
    src = "foreach(t test_a test_a_mutation\n        test_b_mutation)\n  set_tests_properties(${t} PROPERTIES TIMEOUT 5)\nendforeach()\n"
    assert run(src) == "foreach(t test_a)\n  set_tests_properties(${t} PROPERTIES TIMEOUT 5)\nendforeach()\n"


def test_set_tests_properties_name_list_loses_only_mutation_names():
    src = "set_tests_properties(test_a test_a_mutation PROPERTIES TIMEOUT 5)\nset_tests_properties(test_b_mutation PROPERTIES TIMEOUT 5)\n"
    assert run(src) == "set_tests_properties(test_a PROPERTIES TIMEOUT 5)\n"


def test_gate_helpers_go_with_every_call():
    src = "function(rack_tsan_gate name)\n  add_executable(${name} a.cpp)\nendfunction()\nrack_tsan_gate(tsan_a)\nadd_executable(b b.cpp)\n"
    assert run(src) == "add_executable(b b.cpp)\n"


def test_runs_of_blank_lines_collapse():
    src = "add_executable(a a.cpp)\n\nadd_executable(a_mutation a.cpp)\n\nadd_executable(b b.cpp)\n"
    assert run(src) == "add_executable(a a.cpp)\n\nadd_executable(b b.cpp)\n"


def test_orphans_and_leftovers_are_reported():
    src = "set(L a b)\nadd_executable(a a.cpp)\nadd_executable(a_mutation ${L})\nadd_compile_definitions(CYPHERDJ_MUTATION_RING_RELAXED=1)\n"
    out, orphans, left = C.process(src)
    assert orphans == ["L"] and left == ["add_compile_definitions(CYPHERDJ_MUTATION_RING_RELAXED=1)"]


def test_a_comment_with_parentheses_and_strings_do_not_confuse_the_parser():
    src = 'add_executable(a a.cpp)  # (x) "y\nadd_test(NAME a COMMAND sh -c "echo (a)")\nadd_executable(b_mutation b.cpp)\n'
    assert run(src) == 'add_executable(a a.cpp)  # (x) "y\nadd_test(NAME a COMMAND sh -c "echo (a)")\n'


def test_unbalanced_blocks_are_an_error():
    with pytest.raises(ValueError):
        run("if(A)\nadd_executable(a a.cpp)\n")


def test_cli_check_and_rewrite(tmp_path):
    f = tmp_path / "CMakeLists.txt"
    f.write_text("add_executable(a_mutation a.cpp)\nadd_executable(b b.cpp)\n")
    tool = str(TOOLS / "entmutiere_cmake.py")
    r = subprocess.run([sys.executable, tool, "--check", str(f)], capture_output=True, text=True)
    assert r.returncode == 1 and "a_mutation" in f.read_text()
    r = subprocess.run([sys.executable, tool, str(f)], capture_output=True, text=True)
    assert r.returncode == 0 and f.read_text() == "add_executable(b b.cpp)\n"
    r = subprocess.run([sys.executable, tool, "--check", str(f)], capture_output=True, text=True)
    assert r.returncode == 0
