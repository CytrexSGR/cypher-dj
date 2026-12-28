"""betroffen.py: which suites a change touches, and when it escalates to the whole gate."""
import os
import sys
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import alles_verteilen as av  # noqa: E402
import betroffen as b  # noqa: E402

UI = os.path.join(os.path.dirname(__file__), "..", "..", "ui", "tests")


def plan(*dateien):
    return b.plane(list(dateien))


def test_cmake_header_contract_lockfile_escalate():
    for rel in ("djk/testbench/CMakeLists.txt", "djk/contract/schema/x.json", "djk/instruments/Cargo.lock",
                "djk/ui/package.json", "djk/requirements.txt", "djk/tools/alles.sh", "djk/ui/tests/serial.txt"):
        g, suites, dateien, _ = plan(rel)
        assert g and not suites and not dateien, rel


def test_one_escalating_file_wins_over_others():
    g, *_ = plan("djk/hand/hand.ts", "djk/tools/alles.sh")
    assert g


def test_a_library_crate_source_selects_core_and_instruments():
    """Every core test links libhall_ffi.a, so a source of a crate compiled into it selects core (and hand, render tests) besides instruments."""
    for rel in ("djk/instruments/eq_dsp/src/lib.rs", "djk/instruments/modular_dsp/src/programm/schritt/rawline.rs"):
        g, suites, dateien, _ = plan(rel)
        assert not g, rel
        assert {"instruments", "core", "hand"} <= suites, rel
        render = {str(t.relative_to(b.DJK / "ui")) for t in b.render_tests()}
        assert render and render <= set().union(*dateien.values()), rel


def test_a_crate_outside_the_library_selects_only_instruments():
    g, suites, dateien, _ = plan("djk/instruments/rb338/src/lib.rs")
    assert not g and suites == {"instruments"} and not dateien


def test_a_library_crate_file_outside_src_selects_only_instruments():
    for rel in ("djk/instruments/modular_dsp/tests/allpass.rs", "djk/instruments/eq_dsp/tests/alt/band.rs"):
        g, suites, dateien, _ = plan(rel)
        assert not g and suites == {"instruments"} and not dateien, rel


def test_the_workspace_manifest_and_a_library_manifest_select_core():
    for rel in ("djk/instruments/Cargo.toml", "djk/instruments/eq_dsp/Cargo.toml"):
        g, suites, _, _ = plan(rel)
        assert not g and {"instruments", "core"} <= suites, rel
    g, suites, _, _ = plan("djk/instruments/rb338/Cargo.toml")
    assert not g and suites == {"instruments"}


def test_core_source_selects_core():
    g, suites, _, _ = plan("djk/core/src/anchor.cpp")
    assert not g and "core" in suites


def test_start_files_select_start_sh():
    g, suites, _, _ = plan("djk/start/tests/check_digital_watch.sh")
    assert not g and suites == {"start-sh"}
    g, suites, _, _ = plan("djk/start/profiles.py")
    assert suites == {"start-sh", "py-start"}


def test_changed_node_test_runs_itself():
    g, suites, dateien, _ = plan("djk/hand/tests/audit_wait_langsam.test.mjs")
    assert not g and not suites
    assert dateien == {"hand": {"tests/audit_wait_langsam.test.mjs"}}


def test_changed_serial_page_test_goes_to_its_shard_only():
    serial = av.ohne_ruhig(av.lies_serial(f"{UI}/serial.txt"), f"{UI}/ruhig.txt")
    f = serial[0]
    verteilung = av.verteile(serial, av.lies_zeiten(f"{UI}/serial_zeiten.txt"), av.SHARD_BUCHSTABEN, av.lies_fest(f"{UI}/serial_instanz.txt"), av.VORLAST)
    shard = next(s for s, fs in verteilung.items() if f in fs)
    g, suites, dateien, _ = plan(f"djk/ui/tests/{f}")
    assert not g and dateien == {f"ui-seriell-{shard}": {f"tests/{f}"}}


def test_changed_parallel_page_test_goes_to_ui_seite():
    serial = set(av.lies_serial(f"{UI}/serial.txt"))
    f = next(n for n in sorted(os.listdir(UI)) if n.endswith(".test.mjs") and n not in serial)
    _, _, dateien, _ = plan(f"djk/ui/tests/{f}")
    assert dateien == {"ui-seite": {f"tests/{f}"}}


def test_whole_suite_replaces_its_file_selection():
    _, suites, dateien, _ = plan("djk/core/src/anchor.cpp", "djk/core/tests/x.py")
    assert "core" in suites and "core" not in dateien


def test_docs_select_nothing():
    g, suites, dateien, nichts = plan("docs/readme.md")
    assert not g and not suites and not dateien


def test_contract_prose_does_not_escalate_but_a_contract_file_does():
    assert not plan("djk/contract/README.md")[0]
    assert plan("djk/contract/zz_unbekannt.xyz")[0]   # no row of VERTRAG names it


def test_changed_quiet_page_test_goes_to_the_quiet_stage():
    g, suites, dateien, _ = plan("djk/ui/tests/sound_live.test.mjs")
    assert not g and dateien == {"ui-ruhig": {"tests/sound_live.test.mjs"}}
    g, suites, dateien, _ = plan("djk/generator/tests/pattern_ereignisse.test.mjs")
    assert not g and dateien == {"generator-ruhig": {"tests/pattern_ereignisse.test.mjs"}}


# ---- review fix round 1: nothing runs only for proven irrelevant paths, consumers are selected, git errors are hard ----
import subprocess  # noqa: E402

import pytest  # noqa: E402
import fast as sn  # noqa: E402

REPO_ROOT = os.path.join(os.path.dirname(__file__), "..", "..", "..")


def test_a_changed_source_that_no_test_names_escalates_instead_of_running_nothing():
    for rel in ("djk/ui/project/seq.ts", "djk/ui/public/app.js", "djk/ui/ear.ts", "djk/contract/mock_core/osc.mjs"):
        if not os.path.exists(os.path.join(REPO_ROOT, rel)):
            continue
        g, suites, dateien, nichts = plan(rel)
        assert g or suites or dateien, f"{rel}: the plan is empty ({nichts})"


def test_paths_outside_every_suite_escalate_unless_they_are_on_the_allow_list():
    for rel in ("third_party/bungee/src/x.cpp", "djk/third_party/bungee/src/x.cpp", "djk/config/kern.toml", ".github/workflows/ci.yml", ".anyhost/workflows/paket.yml", "djk/tools/ci/image/Containerfile",
                "djk/tools/ci/image/build.sh", "djk/tools/ci/im_container.sh", "djk/tools/ci/prepare.sh", "djk/tools/fast.py",
                "djk/tools/betroffen.py", "djk/tools/alles_report.py", "djk/tools/skips_decke.txt", "Makefile", "something.bin"):
        g, suites, dateien, nichts = plan(rel)
        assert g and not nichts, rel
    for rel in ("docs/zz_note_no_test_names_this.md", "zz_other_note.md", ".gitignore", ".ignore", "LICENSE"):
        g, suites, dateien, nichts = plan(rel)
        assert not g and not suites and not dateien and nichts == [rel], rel


def test_documentation_a_test_reads_selects_that_test_instead_of_nothing():
    g, suites, dateien, nichts = plan("docs/veroeffentlichung/public/README.md")
    gewaehlt = {f for fs in dateien.values() for f in fs}
    assert not g and not nichts and {"tests/ui_woerter.test.mjs", "tests/hand_presets.test.mjs"} <= gewaehlt


def test_core_change_selects_the_page_tests_that_start_the_render_and_the_hand_suite():
    g, suites, dateien, _ = plan("djk/core/src/clock.cpp")
    assert not g and {"core", "hand"} <= suites
    gewaehlt = {f for fs in dateien.values() for f in fs}
    grep = {os.path.relpath(p, os.path.join(UI, "..")) for p in (
        os.path.join(UI, n) for n in os.listdir(UI) if n.endswith(".test.mjs") and "cypherdj-render" in open(os.path.join(UI, n), errors="ignore").read()
        or n.endswith(".test.mjs") and "CYPHERDJ_RENDER" in open(os.path.join(UI, n), errors="ignore").read())}
    assert grep and grep <= gewaehlt, sorted(grep - gewaehlt)


def test_a_mock_core_change_selects_the_tests_of_other_packages_that_import_it():
    g, suites, dateien, _ = plan("djk/contract/mock_core/osc.mjs")
    assert not g
    gewaehlt = {f for fs in dateien.values() for f in fs}
    assert "tests/server_routes_inventory.test.mjs" in gewaehlt   # ui/tests/server_routes_inventory.test.mjs imports ../../contract/mock_core/osc.mjs
    assert any(k.startswith("ui-") for k in dateien)


def test_import_scan_is_transitive(tmp_path, monkeypatch):
    (tmp_path / "a.test.mjs").write_text("import { x } from './b.mjs';\n")
    (tmp_path / "b.mjs").write_text("export * from './c.ts';\n")
    (tmp_path / "c.ts").write_text("export const x = 1;\n")
    assert str(tmp_path / "c.ts") in sn.importiert_transitiv(tmp_path / "a.test.mjs")


def _repo(tmp_path):
    def g(*a):
        subprocess.run(["git", "-C", str(tmp_path), *a], check=True, capture_output=True)
    g("init", "-q"); g("config", "user.email", "t@t"); g("config", "user.name", "t")
    (tmp_path / "keep.txt").write_text("k\n"); (tmp_path / "gone.cpp").write_text("x\n"); (tmp_path / "old.py").write_text("y\n")
    g("add", "."); g("commit", "-qm", "base")
    return g


def test_deleted_and_renamed_files_stay_in_the_change_list(tmp_path, monkeypatch):
    g = _repo(tmp_path)
    monkeypatch.setattr(sn, "REPO", tmp_path)
    (tmp_path / "gone.cpp").unlink()
    g("mv", "old.py", "new.py")
    (tmp_path / "fresh.txt").write_text("f\n")
    assert sn.geaendert("HEAD") == ["fresh.txt", "gone.cpp", "new.py", "old.py"]


def test_unknown_ref_and_missing_merge_base_are_hard_errors(tmp_path, monkeypatch):
    _repo(tmp_path)
    monkeypatch.setattr(sn, "REPO", tmp_path)
    with pytest.raises(SystemExit) as e:
        sn.basis("origin/mian")
    assert "unknown ref" in str(e.value)
    with pytest.raises(SystemExit) as e:
        sn.basis(None)   # no origin/main in this repo
    assert "merge base" in str(e.value)
    assert sn.basis("HEAD")


def test_a_failing_git_diff_aborts(tmp_path, monkeypatch):
    _repo(tmp_path)
    monkeypatch.setattr(sn, "REPO", tmp_path)
    with pytest.raises(SystemExit):
        sn.geaendert("no-such-ref")


def test_a_deleted_gate_or_source_file_is_judged_by_its_path():
    g, *_ = plan("djk/tools/ci/prepare.sh")      # does not matter whether the file exists: the path decides
    assert g
    g, suites, *_ = plan("djk/core/src/geloescht_weg.cpp")
    assert not g and "core" in suites


def test_core_change_in_the_note_program_selects_the_page_test_that_starts_it():
    g, suites, dateien, _ = plan("djk/core/noten/src/render.cpp")
    gewaehlt = {f for fs in dateien.values() for f in fs}
    assert not g and "tests/proj_notes_real.test.mjs" in gewaehlt, sorted(gewaehlt)


def test_the_tap_program_counts_as_a_core_program_name():
    # tests that start the master tap must be selected after a core change, like the recorders
    assert b.KERN_PROGRAMM_RX.search("cypherdj-abgriff")
    assert b.KERN_PROGRAMM_RX.search("process.env.CYPHERDJ_ABGRIFF")
    assert not b.KERN_PROGRAMM_RX.search("cypherdj-abgleich")


def test_a_cmake_change_of_the_tap_selects_the_sendung_test_that_names_it():
    # paths.test.mjs names CYPHERDJ_ABGRIFF: a build change of the core programs (the tap's own cmake file included) must select it
    g, suites, dateien, _ = plan("djk/core/src/tools/abgriff.cmake")
    assert not g and "core" in suites
    assert "tests/paths.test.mjs" in dateien.get("sendung", set()), sorted(dateien)


def test_the_sendung_package_is_a_node_suite():
    assert b.NODE_SUITE["sendung"] == "sendung"


def _zeilen(tabelle):
    return lambda rel: tabelle.get(rel, [])


def test_an_added_serial_entry_runs_only_the_named_file_in_its_shard():
    serial = av.ohne_ruhig(av.lies_serial(f"{UI}/serial.txt"), f"{UI}/ruhig.txt")
    f = serial[-1]
    g, suites, dateien, _ = b.plane(["djk/ui/tests/serial.txt"], zeilen_fn=_zeilen({"djk/ui/tests/serial.txt": [f]}))
    assert not g and not suites
    assert [s for s in dateien if s.startswith("ui-seriell-")] and all(fs == {f"tests/{f}"} for fs in dateien.values()), dateien


def test_a_comment_change_in_a_test_list_runs_nothing():
    for rel in ("djk/ui/tests/serial.txt", "djk/ui/tests/ruhig.txt", "djk/generator/tests/ruhig.txt"):
        g, suites, dateien, _ = b.plane([rel], zeilen_fn=_zeilen({rel: ["# new explanation", ""]}))
        assert not g and not suites and not dateien, rel


def test_timing_and_pin_lists_name_the_file_in_their_second_field():
    serial = av.lies_serial(f"{UI}/serial.txt")
    f = serial[0]
    for rel, zeile in (("djk/ui/tests/serial_zeiten.txt", f"12.5 {f}"), ("djk/ui/tests/serial_instanz.txt", f"c {f}  # reason")):
        g, _, dateien, _ = b.plane([rel], zeilen_fn=_zeilen({rel: [zeile]}))
        assert not g and any(f"tests/{f}" in fs for fs in dateien.values()), rel


def test_a_removed_entry_of_a_deleted_file_names_nothing():
    rel = "djk/ui/tests/serial.txt"
    g, suites, dateien, _ = b.plane([rel], zeilen_fn=_zeilen({rel: ["gibt_es_nicht_mehr.test.mjs"]}))
    assert not g and not suites and not dateien


def test_an_unreadable_test_list_line_still_escalates():
    rel = "djk/ui/tests/serial.txt"
    for zeile in ("*.test.mjs", "some words here", "../ausbruch.test.mjs"):
        g, *_ = b.plane([rel], zeilen_fn=_zeilen({rel: [zeile]}))
        assert g, zeile


def test_the_gate_scripts_escalate_even_with_line_reading():
    for rel in ("djk/tools/alles.sh", "djk/tools/betroffen.py", "djk/tools/quarantaene.txt"):
        g, *_ = b.plane([rel], zeilen_fn=_zeilen({rel: ["x.test.mjs"]}))
        assert g, rel


# ---- step 7 of the CI plan: CMake and header of the core and the contract files no longer select the whole gate ----
def gewaehlt(dateien):
    return {f for fs in dateien.values() for f in fs}


def test_core_cmake_and_cmake_module_select_the_core_suites_and_the_programs_tests_not_the_whole_gate():
    for rel in ("djk/core/CMakeLists.txt", "djk/core/noten/CMakeLists.txt", "djk/core/tests/cost/hash_pruefen.cmake"):
        g, suites, dateien, _ = plan(rel)
        assert not g and {"core", "hand", "mock_core"} <= suites, rel
        # a page test that starts the real cypherdj-kern (not only the render) is in: the build of every program changed
        assert "tests/prelisten.test.mjs" in gewaehlt(dateien), rel
        assert "tests/proj_notes_real.test.mjs" in gewaehlt(dateien), rel


def test_cmake_outside_the_core_and_third_party_still_escalate():
    for rel in ("djk/testbench/CMakeLists.txt", "djk/tools/softcontroller/CMakeLists.txt", "third_party/x/CMakeLists.txt", "djk/third_party/y/z.cmake"):
        assert plan(rel)[0], rel


def test_core_header_selects_the_core_suites_and_the_code_outside_the_core_that_names_it():
    g, suites, dateien, _ = plan("djk/core/include/cypherdj/arr_pdc.h")
    assert not g and {"core", "hand", "mock_core"} <= suites
    # djk/starter/tests/test_demo_build.py names arr_pdc.h, djk/ui/public/production/pdc.js too (a source: the tests that name it run)
    assert "tests/test_demo_build.py" in dateien.get("py-starter", set())
    g, suites, dateien, _ = plan("djk/core/signalbox/include/cypherdj/signalbox/controls.h")
    assert not g and "core" in suites
    assert "tests/production_device_view.test.mjs" in gewaehlt(dateien)      # names controls.h


def test_a_header_nobody_outside_the_core_names_selects_only_the_core_side():
    g, suites, dateien, _ = plan("djk/core/include/cypherdj/zz_kein_leser_ausserhalb.h")
    assert not g and {"core", "hand", "mock_core"} <= suites


def test_the_gate_and_lockfiles_still_escalate_next_to_a_core_header():
    for rel in ("djk/tools/alles.sh", "djk/tools/ci/prepare.sh", ".anyhost/workflows/ci.yml", "djk/hand/package-lock.json", "djk/tools/betroffen.py"):
        g, *_ = plan("djk/core/include/cypherdj/arr_pdc.h", rel)
        assert g, rel


def test_contract_table_rows_match_the_files_they_name():
    assert b.vertrag_zeile("djk/contract/osc.json")[0] == {"py-contract", "mock_core", "link"}
    assert b.vertrag_zeile("djk/contract/schemas/defs.schema.json")[0] == {"py-contract"}
    assert b.vertrag_zeile("djk/contract/cases/noten/gruende.json")[2] == ["cases/noten"]
    assert b.vertrag_zeile("djk/contract/cases/arr_ki_stopp.json")[0] == {"py-contract", "mock_core"}
    assert b.vertrag_zeile("docs/interfaces/insert_module.json")[1][0].endswith("insert_zeilen.inc")
    assert b.vertrag_zeile("djk/contract/unbekannt.xyz") is None
    assert not b.vertrag_datei("djk/contract/tests/test_osc.py") and not b.vertrag_datei("djk/contract/mock_core/arr.mjs")
    assert not b.vertrag_datei("djk/contract/notes.md") and b.vertrag_datei("docs/interfaces/lesbare_namen.json")


def test_every_contract_file_in_the_repo_is_known_or_escalates_by_name():
    # a file of the contract folders that no row names must be a reason to escalate (never silently nothing)
    for rel in b.schnell.git("ls-files", "--", "djk/contract", "docs/interfaces").split():
        if b.vertrag_datei(rel) and b.vertrag_zeile(rel) is None and os.path.basename(rel) not in b.LOCK_NAMEN:
            assert b.eskalation(rel), rel


def test_osc_json_selects_py_contract_mock_core_core_and_the_readers_by_name():
    g, suites, dateien, _ = plan("djk/contract/osc.json")
    assert not g and {"py-contract", "mock_core", "core", "hand"} <= suites
    assert "py-contract" not in dateien and "mock_core" not in dateien       # run whole instead
    assert any(k.startswith("ui-") for k in dateien) and "conductor" in dateien


def test_a_schema_selects_py_contract_and_its_named_readers_but_not_instruments():
    g, suites, dateien, _ = plan("djk/contract/schemas/defs.schema.json")
    # defs.schema.json is also read by name by the names checker, so core (its ctest) comes with py-contract; a core source names it too
    # (core/src/box.cpp quotes the camelot pattern), and a name hit in a core source selects the core suites with the hand suite next to them
    assert not g and suites == {"py-contract", "core", "hand"}
    assert "instruments" not in dateien and "instruments" not in suites
    g, suites, _, _ = plan("djk/contract/schemas/auftrag.schema.json")
    assert not g and suites == {"py-contract"}


def test_the_noten_cases_select_py_contract_and_core_because_ctest_reads_the_folder():
    g, suites, _, _ = plan("djk/contract/cases/noten/gruende.json")
    assert not g and {"py-contract", "core"} <= suites


def test_insert_module_json_selects_what_the_generator_writes_and_its_readers():
    g, suites, dateien, _ = plan("docs/interfaces/insert_module.json")
    assert not g and {"py-contract", "mock_core", "core", "hand"} <= suites
    # generated djk/conductor/src/insert_controls.ts: the conductor tests that name or import it run
    assert "conductor" in dateien


def test_a_generator_script_selects_its_outputs_readers_too():
    g, suites, _, _ = plan("djk/contract/generate_insert.py")
    assert not g and {"py-contract", "mock_core", "core"} <= suites


def test_data_only_contract_files_select_py_contract_and_nothing_wider():
    g, suites, dateien, _ = plan("djk/contract/demos/zuordnung.json")
    assert not g and suites == {"py-contract"} and "core" not in dateien


def test_an_unknown_contract_file_and_an_unknown_interface_file_escalate():
    assert plan("djk/contract/unbekannt.xyz")[0]
    assert plan("docs/interfaces/neu_ohne_zeile.yaml")[0]


def test_a_python_test_that_names_a_page_source_importing_a_generated_file_runs():
    # insert_module.json -> generated ui/project/insert_key.ts <- imported by ui/project/model.ts <- named by starter/tests/test_demo.py
    g, _, dateien, _ = plan("docs/interfaces/insert_module.json")
    assert not g and "tests/test_demo.py" in dateien.get("py-starter", set())


def test_a_core_pin_list_selects_the_python_test_that_reads_it_by_name():
    g, suites, dateien, _ = plan("djk/core/tests/cost/hash_pins.txt", "djk/core/CMakeLists.txt")
    assert not g and "core" in suites
    assert "tests/test_cost_pins.py" in dateien.get("py-tools", set())


def test_the_data_files_of_the_contract_escalate_when_the_gate_changes_with_them():
    g, *_ = plan("djk/contract/osc.json", "djk/tools/alles_cargo.sh")
    assert g


def test_sources_read_by_name_by_the_names_checker_select_core_and_py_contract():
    # djk/ui/server.ts and the hand mapping header are read by name (q.lies) by check_name_lists.py, with no import edge to it
    for rel in ("djk/ui/server.ts", "djk/core/hand/src/names.cpp", "docs/architecture/INTERFACES.md", "djk/ui/public/curves.js"):
        g, suites, _, _ = plan(rel)
        assert g == [] and {"core", "py-contract"} <= suites, rel


def test_the_names_checker_list_is_derived_from_its_string_literals_and_covers_glob_folders():
    quellen = b.namenslisten_quellen()
    assert "djk/ui/server.ts" in quellen and "djk/contract/mock_core/contract.mjs" in quellen   # q.lies and file://@@/ import
    assert any(q == "djk/config/controller" for q in quellen)                                  # a folder read by a glob
    assert b.namenslisten_quelle("djk/config/controller/softcontroller.json")                  # anything below a folder counts
    assert not b.namenslisten_quelle("djk/ui/public/other_unread_file.js")


def test_a_new_source_literal_in_the_names_checker_counts_without_a_table_edit(tmp_path, monkeypatch):
    (tmp_path / "djk/contract").mkdir(parents=True)
    (tmp_path / "djk/contract/check_name_lists.py").write_text('x = q.lies("djk/ui/neu_quelle.ts")\ny = "not a path"\n')
    monkeypatch.setattr(b, "REPO", tmp_path)
    b._namenslisten_cache.clear()
    assert b.namenslisten_quelle("djk/ui/neu_quelle.ts") and not b.namenslisten_quelle("djk/ui/server.ts")
    b._namenslisten_cache.clear()


def test_a_source_literal_in_a_part_of_the_split_names_checker_counts_too(tmp_path, monkeypatch):
    (tmp_path / "djk/contract").mkdir(parents=True)
    (tmp_path / "djk/contract/check_name_lists.py").write_text('x = q.lies("djk/ui/server.ts")\n')
    (tmp_path / "djk/contract/check_name_lists_wz.py").write_text('x = q.lies("djk/ui/nur_im_teil.ts")\n')
    monkeypatch.setattr(b, "REPO", tmp_path)
    b._namenslisten_cache.clear()
    assert b.namenslisten_quelle("djk/ui/nur_im_teil.ts") and b.namenslisten_quelle("djk/contract/check_name_lists_wz.py")
    b._namenslisten_cache.clear()


def test_a_source_is_paired_with_the_test_that_carries_its_name():
    g, suites, dateien, nichts = plan("djk/hand/hand_jam.ts")
    assert not g, g
    assert "djk/hand/tests/hand_jam.test.mjs" in gewaehlt(dateien) or any(f.endswith("hand_jam.test.mjs") for f in gewaehlt(dateien))


def test_a_data_file_no_area_owns_selects_the_code_that_names_it_and_escalates_only_without_a_reader():
    g, suites, dateien, nichts = plan("djk/tests/zaehlstaende.json")
    assert not g, g
    assert dateien or suites
    g, suites, dateien, nichts = plan("djk/tests/zz_" + "unread" + "_data.json")
    assert g and "no suite covers this path" in g[0]
    g, suites, dateien, nichts = plan("djk/config/kern.toml")
    assert g


def test_a_data_file_of_a_python_area_and_a_helper_program_of_the_page_tests_do_not_run_the_whole_gate():
    # run 855: these two paths alone made a quick run a full one
    g, suites, dateien, _ = plan("djk/hand_bruecke/s8_leds.json")
    assert not g, g
    assert any(f.endswith("test_s8_probe.py") for f in gewaehlt(dateien)) or "py-hand_bruecke" in suites
    g, suites, dateien, _ = plan("djk/ui/tests/support/sendung_mock_sender.mjs")
    assert not g, g
    assert any("sendung" in f and f.endswith(".test.mjs") for f in gewaehlt(dateien))


def test_a_change_under_the_dsp_selects_core_dsp_next_to_the_core_suites():
    # the DSP tests exist only in the standalone build: the core suite builds the library but never runs them
    for rel in ("djk/core/dsp/src/gate.cpp", "djk/core/dsp/tests/test_gate.cpp", "djk/core/dsp/include/cypherdj/dsp/gate.h", "djk/core/dsp/CMakeLists.txt"):
        g, suites, _, _ = plan(rel)
        assert not g and {"core-dsp", "core"} <= suites, rel
    g, suites, _, _ = plan("djk/core/src/net.cpp")
    assert not g and not {"core-dsp", "previewer", "fallback"} & suites
    g, suites, _, nichts = plan("djk/core/dsp/REPORT-gate.md")
    assert not g and "core-dsp" not in suites       # a report is prose
    for rel in ("djk/contract/baender.json", "djk/contract/generate_bands.py"):
        g, suites, _, _ = plan(rel)
        assert not g and "core-dsp" in suites, rel      # the meters build their band table from it


def test_a_change_in_link_previewer_or_fallback_selects_that_suite_and_nothing_wider():
    # before: no suite covered them, so a change there ran the whole gate (or, for a python file, nothing)
    for ordner in ("link", "previewer", "fallback"):
        for rel in (f"djk/{ordner}/src/x.cpp", f"djk/{ordner}/tests/y.c", f"djk/{ordner}/CMakeLists.txt"):
            g, suites, dateien, _ = plan(rel)
            fence = rel.endswith(".cpp")   # a product source of fallback (area fallback), link or previewer (area other) is scanned by the fence
            tools = {"tests/test_one_source_check.py"} if fence else set()
            if rel.endswith("CMakeLists.txt"):
                tools = {GUARD}            # it says which tests of the program are built: the guard reads it
            assert not g and suites == {ordner} and dateien == ({"py-tools": tools} if tools else {}), rel
    g, suites, dateien, _ = plan("djk/link/tests/test_channel.py")
    assert not g and suites == {"link"} and not dateien
    # what is not a source or a test of the program keeps its old rule: measurement runs and the remote tool are no suite's input
    assert plan("djk/previewer/laeufe/20260926-a_naht/lauf.json")[0]
    assert plan("djk/previewer/vfern.py")[0]
    g, suites, _, nichts = plan("djk/link/README.md")
    assert not g and not suites


def test_core_inputs_of_the_standalone_programs_select_them():
    # link builds core/src/osc.cpp and clock.cpp and includes core/include and
    # (through osc.h) the generated osc_addresses.h; previewer and fallback include core/include
    g, suites, _, _ = plan("djk/core/include/cypherdj/ring.h")
    assert not g and {"link", "previewer", "fallback", "core"} <= suites
    for rel in ("djk/core/src/osc.cpp", "djk/core/src/clock.cpp", "djk/contract/osc.json", "djk/contract/osc_addresses.h", "djk/contract/generate_osc.py"):
        g, suites, _, _ = plan(rel)
        assert not g and "link" in suites, rel
    g, suites, _, _ = plan("djk/core/src/mixer.cpp")
    assert not g and not {"previewer", "fallback"} & suites


def test_every_path_the_link_guard_reads_selects_link():
    # kern_ohne_link greps core/src, core/include, core/CMakeLists.txt and the page for the library's name
    for rel in ("djk/core/src/core_arr.cpp", "djk/core/CMakeLists.txt", "djk/ui/areas/x.ts", "djk/core/include/cypherdj/ring.h"):
        g, suites, _, _ = plan(rel)
        assert not g and "link" in suites, rel


def test_a_change_under_the_standalone_hand_build_selects_core_hand():
    for rel in ("djk/core/hand/src/names.cpp", "djk/core/hand/tests/test_mapping.cpp", "djk/core/signalbox/include/cypherdj/signalbox/controls.h"):
        g, suites, _, _ = plan(rel)
        assert not g and "core-hand" in suites and "core" in suites, rel
    g, suites, _, _ = plan("djk/core/src/net.cpp")
    assert not g and "core-hand" not in suites


# ---- entry points: a source nobody names or imports, reached through the program the tests start by path ---------------------------------------

def test_a_tool_table_only_the_hand_program_imports_is_covered_by_the_tests_that_start_that_program():
    # MUST select: hand_proj_clips.ts is imported by hand.ts, and the hand tests start hand.ts by path ('hand.ts'): no escalation
    g, suites, dateien, _ = plan("djk/hand/hand_proj_clips.ts")
    assert not g and "hand" in dateien and dateien["hand"]


def test_an_importer_that_no_test_names_by_path_leaves_the_gap_open():
    # must NOT select: a source whose only importer no test names (with its extension, as a path) stays a gap, and the gap escalates
    fremd = lambda rels: {str(b.schnell.REPO / "djk/hand/niemand_nennt_mich_xyz.ts")}  # noqa: E731
    assert b.einstieg_tests("djk/hand/hand_proj_clips.ts", importeure_fn=fremd) == []
    assert b.einstieg_tests("djk/hand/hand_proj_clips.ts", importeure_fn=lambda rels: set()) == []


def test_the_entry_rule_leaves_a_gap_outside_the_node_areas_alone():
    # must NOT select: a python gap is no node area; the rule does not touch it
    node, py, kern, luecken = b.auswahl_einstieg(["djk/start/gibt_es_nicht_xyz.py"], basis_fn=lambda d: ({}, {}, set(), list(d)))
    assert not node and luecken == ["djk/start/gibt_es_nicht_xyz.py"]


# ---- narrow selection below djk/ui/areas (quick job only) ---------------------------------------------------------------------------------------

def _p(rel):
    return str(b.schnell.REPO / rel)


def test_narrow_selection_follows_two_import_steps_and_stops_at_the_hub_files():
    quelle = "djk/ui/areas/proj/zzqqfoo_modul.ts"
    mitte = "djk/ui/areas/proj/zzqqfoo_mitte.ts"
    ferner = "djk/ui/areas/proj/zzqqfoo_fern.ts"
    t1, t2, t3, t_nabe = (_p(f"djk/ui/tests/zzqq_{n}.test.mjs") for n in ("eins", "zwei", "drei", "nabe"))
    rueck = {
        _p(quelle): {t1, _p(mitte), _p("djk/ui/areas/server/areas.ts")},
        _p(mitte): {t2, _p(ferner)},
        _p(ferner): {t3},
        _p("djk/ui/areas/server/areas.ts"): {t_nabe},
    }
    gew = b.schmal_tests(quelle, rueck=rueck)
    names = {p.name for p in gew}
    assert "zzqq_eins.test.mjs" in names      # MUST: imports the source directly
    assert "zzqq_zwei.test.mjs" in names      # MUST: imports an importer of the source (depth 2)
    assert "zzqq_drei.test.mjs" not in names  # must NOT: three steps away
    assert "zzqq_nabe.test.mjs" not in names  # must NOT: only reachable through the hub file that assembles every area


def test_narrow_selection_adds_the_tests_that_name_the_source():
    # MUST: a test that names the source by its file name is in, even without an import chain
    gew = b.schmal_tests("djk/ui/areas/proj/jam_bar.ts", rueck={})
    assert gew and all((b.schnell.REPO / "djk/ui/tests" / p.name).is_file() for p in gew)
    assert "jam_takt" in "".join(p.read_text() for p in gew)
    # must NOT: with no name and no chain nothing is selected (the caller then falls back to the wide rule)
    assert b.schmal_tests("djk/ui/areas/proj/zzqqnirgends_xyz.ts", rueck={}) == set()


def test_narrow_selection_is_far_smaller_than_the_hub_import_selection_for_a_leaf_area_file():
    rel = "djk/ui/areas/proj/jam_bar.ts"
    assert (b.schnell.REPO / rel).is_file()
    eng = b.schmal_tests(rel)
    breit = {t for ts in b.auswahl_einstieg([rel])[0].values() for t in ts}
    assert eng and len(eng) < len(breit) / 3   # the whole point: the wide rule reaches every page test through the hub


def test_the_wide_rule_stays_the_default_and_the_narrow_one_only_applies_below_areas():
    # must NOT narrow: a file outside djk/ui/areas takes the unchanged path, whatever the narrow function does
    rel = "djk/hand/hand_proj_clips.ts"
    assert b.auswahl_schmal([rel]) == b.auswahl_einstieg([rel]) or b.auswahl_schmal([rel])[0] == b.auswahl_einstieg([rel])[0]
    assert not b.schmal_notiz


def test_narrowing_reaches_project_and_http_and_a_hub_stays_wide():
    for rel in ("djk/ui/project/pool.ts", "djk/ui/http/coupling.ts"):
        assert (b.schnell.REPO / rel).is_file()
        eng = b.schmal_tests(rel)
        breit = {t for ts in b.auswahl_einstieg([rel])[0].values() for t in ts}
        assert eng and len(eng) < len(breit) / 3
        node, *_ = b.auswahl_schmal([rel])
        assert {t for ts in node.values() for t in ts} == eng and b.schmal_notiz
    _, _, datei, _ = b.plane(["djk/ui/project/pool.ts"], auswahl_fn=b.auswahl_schmal)
    assert sum(len(v) for k, v in datei.items() if k.startswith("ui-seriell") or k == "ui-ruhig") <= 20
    # must NOT narrow: a hub (many direct importers) takes the wide rule
    hub = "djk/ui/project/model.ts"
    assert len(b.import_rueck()[str(b.schnell.REPO / hub)]) >= b.SCHMAL_WEIT_AB
    assert b.auswahl_schmal([hub])[0] == b.auswahl_einstieg([hub])[0] and not b.schmal_notiz


def test_instrument_demo_json_selects_the_instruments_suite():
    g, suites, dateien, _ = plan("djk/instruments/modular_dsp/demos/amiga.json")
    assert not g and suites == {"instruments", "py-modular_dsp"}
    g, suites, dateien, _ = plan("djk/instruments/modular_dsp/demos/recipes/x.json")
    assert not g and suites == {"instruments", "py-modular_dsp"}
    assert b.suite_von("djk/instruments/modular_dsp/Cargo.json") is None   # must NOT: only json under a demos folder


def test_a_gate_file_still_escalates_under_the_narrow_selection():
    g, *_ = b.plane(["djk/ui/areas/proj/jam_bar.ts", "djk/tools/alles.sh"], auswahl_fn=b.auswahl_schmal)
    assert g


# ---- failed files of the red run (--auch-dateien) --------------------------------------------------------------------------------------------

def test_a_failed_file_list_is_read_for_the_named_suites_only(tmp_path):
    f = tmp_path / "d"
    f.write_text("hand\ttests/audit_warte_langsam.test.mjs\nui-seite\ttests/ablage_bestand.test.mjs\n")
    got = b.lies_auch_dateien(f, {"hand"})
    assert got == {"hand": {"tests/audit_wait_langsam.test.mjs"}}   # MUST: the named suite; must NOT: ui-seite, not asked for


def test_a_failed_file_list_with_a_stale_or_odd_path_leaves_the_suite_out(tmp_path):
    f = tmp_path / "d"
    for zeile in ("hand\ttests/gibt_es_nicht.test.mjs", "hand\t/etc/passwd", "hand\t../ui/tests/ablage_bestand.test.mjs", "hand\thand.ts",
                  "hand\ttests/a.test.mjs\textra"):
        f.write_text(zeile + "\n")
        assert b.lies_auch_dateien(f, {"hand"}) == {}, zeile   # must NOT narrow: the suite runs whole
    assert b.lies_auch_dateien(tmp_path / "fehlt", {"hand"}) == {}


def test_a_python_suite_takes_python_test_files_only(tmp_path):
    f = tmp_path / "d"
    f.write_text("py-contract\ttests/test_schemas.py\n")
    assert b.lies_auch_dateien(f, {"py-contract"}) == {"py-contract": {"tests/test_schemas.py"}}   # MUST
    f.write_text("py-contract\ttests/gibt_es_nicht.test.mjs\n")
    assert b.lies_auch_dateien(f, {"py-contract"}) == {}   # must NOT


def test_main_adds_the_failed_files_to_the_selection_and_prints_them(tmp_path, monkeypatch, capsys):
    f = tmp_path / "d"
    f.write_text("hand\ttests/audit_warte_langsam.test.mjs\n")
    monkeypatch.setattr(b.schnell, "basis", lambda g: "HEAD")
    monkeypatch.setattr(b.schnell, "geaendert", lambda ref: ["djk/hand/hand_proj_clips.ts"])
    monkeypatch.setattr(b, "git_zeilen", lambda ref: None)
    assert b.main(["--auch", "hand,ui-seite", "--auch-dateien", str(f), "--ziel", str(tmp_path / "z")]) == 0
    out = capsys.readouterr().out.splitlines()
    assert any(z.startswith("DATEIEN hand ") for z in out) and "AUCHDATEIEN hand 1" in out
    assert not any(z.startswith("AUCHDATEIEN ui-seite") for z in out)   # no file list for ui-seite: alles.sh runs it whole
    assert "tests/audit_wait_langsam.test.mjs" in (tmp_path / "z" / "hand.txt").read_text().splitlines()


def test_a_failed_page_file_that_moved_to_serial_txt_runs_in_its_shard_not_in_the_parallel_suite(tmp_path, monkeypatch, capsys):
    # CI 245: reference_groove_route.test.mjs failed in ui-seite, went onto serial.txt, and the rerun put it back into ui-seite (instance h taken twice, flake)
    serial = [z for z in av.lies_serial(os.path.join(UI, "serial.txt")) if z not in av.lies_ruhig(os.path.join(UI, "ruhig.txt"))][0]
    f = tmp_path / "d"
    f.write_text(f"ui-seite\ttests/{serial}\n")
    monkeypatch.setattr(b.schnell, "basis", lambda g: "HEAD")
    monkeypatch.setattr(b.schnell, "geaendert", lambda ref: ["djk/hand/hand_proj_clips.ts"])
    monkeypatch.setattr(b, "git_zeilen", lambda ref: None)
    assert b.main(["--auch", "ui-seite", "--auch-dateien", str(f), "--ziel", str(tmp_path / "z")]) == 0
    out = capsys.readouterr().out.splitlines()
    shard = [z.split()[1] for z in out if z.startswith("AUCHDATEIEN ui-seriell-")]
    assert len(shard) == 1 and (tmp_path / "z" / f"{shard[0]}.txt").read_text().split() == [f"tests/{serial}"]
    assert "AUCHDATEIEN ui-seite 0" in out   # ui-seite has no file of its own left: alles.sh must not run it whole
    assert f"tests/{serial}" not in (tmp_path / "z" / "ui-seite.txt").read_text().split()


def test_a_test_that_reads_the_whole_folder_runs_for_a_new_file_in_it():
    # 2026-12-01: insert_schema.ts (new in djk/ui/project/) got long lines past its quick run; the line-length test reads the folder by a sibling's path
    _, _, datei, _ = plan("djk/ui/project/insert_schema.ts")
    alle = {f for fs in datei.values() for f in fs}
    assert "tests/project_fix.test.mjs" in alle


def test_folder_readers_need_readdirsync_and_a_file_of_that_folder(tmp_path):
    ui = sn.DJK / "ui"
    liest = tmp_path / "liest.test.mjs"
    liest.write_text("const d = path.dirname('project/storage.ts'); fs.readdirSync(d);\n")
    nennt_nur = tmp_path / "nennt.test.mjs"
    nennt_nur.write_text("import x from '../project/ablage.ts';\n")
    anderer = tmp_path / "anderer.test.mjs"
    anderer.write_text("fs.readdirSync(path.dirname('areas/deck/bereich.ts'));\n")
    import unittest.mock as um
    with um.patch.object(b.schnell, "wurzel_von", lambda t: ui):
        aus = b.ordner_leser(["djk/ui/project/insert_schema.ts"], tests_fn=lambda: [liest, nennt_nur, anderer])
    assert aus == {ui: {liest}}
    assert b.ordner_leser(["djk/ui/tests/project_fix.test.mjs"], tests_fn=lambda: [liest]) == {}
    assert b.ordner_leser(["djk/core/src/gibt_es_nicht.cpp"], tests_fn=lambda: [liest]) == {}


def test_ctest_listing_gives_the_ninja_targets():
    ausgabe = "Test project /x/build\n  Test  #1: test_anker\n  Test #12: test_klick\n  Test #14: test_anker\n\nTotal Tests: 3\n"
    assert sn.ziele_aus_ctest(ausgabe) == ["test_anker", "test_klick"]
    assert sn.ziele_aus_ctest("Total Tests: 0\n") == []


def test_ctest_names_map_to_targets_that_exist_in_ninja():
    ausgabe = "  Test  #1: test_arr_reload_stabil_teil1\n  Test  #2: test_arr_reload_stabil_teil2\n  Test  #3: test_klick_fassung\n  Test  #4: test_anker\n"
    # _teilK shards share the target of their stem; names without a ninja target (python or text tests) are dropped
    assert sn.ziele_aus_ctest(ausgabe, {"test_arr_reload_stabil", "test_anker"}) == ["test_anker", "test_arr_reload_stabil"]
    assert sn.ziele_aus_ctest(ausgabe, set()) == []


def test_ninja_targets_listing_is_parsed():
    assert sn.ninja_ziele("test_anker: CXX_EXECUTABLE_LINKER__test_anker\nall: phony\nfoo.o: CXX_COMPILER__x\n") == {"test_anker", "all", "foo.o"}


# ---- suite cdj (djk/cdj: TypeScript sources and tests, plus Python helpers called from the node tests) ----
def _cdj_repo(tmp_path, monkeypatch):
    """A scratch repo with a cdj package: a source a test imports, a test, and two Python helpers no test names by stem."""
    for rel, text in {
        "djk/cdj/source.ts": "export const q = 1;\n",
        "djk/cdj/tests/source.test.mjs": "import { q } from '../source.ts';\n",
        "djk/cdj/werkzeuge/zeitbasis_helfer.py": "x = 1\n",
        "djk/cdj/tests/orakel/orakel_helfer.py": "y = 2\n",
    }.items():
        (tmp_path / rel).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / rel).write_text(text)
    for a in (("init", "-q"), ("config", "user.email", "t@t"), ("config", "user.name", "t"), ("add", "."), ("commit", "-qm", "base")):
        subprocess.run(["git", "-C", str(tmp_path), *a], check=True, capture_output=True)
    monkeypatch.setattr(sn, "REPO", tmp_path)
    monkeypatch.setattr(sn, "DJK", tmp_path / "djk")
    monkeypatch.setattr(b, "REPO", tmp_path)
    monkeypatch.setattr(b, "DJK", tmp_path / "djk")
    monkeypatch.setattr(b, "ui_einordnung", lambda *a, **k: (set(), {}))


def test_a_cdj_source_that_a_test_imports_selects_the_cdj_suite_files_without_escalating(tmp_path, monkeypatch):
    _cdj_repo(tmp_path, monkeypatch)
    g, suites, dateien, nichts = plan("djk/cdj/source.ts")
    assert not g and suites == {"typen"} and not nichts      # the page's tsc reads this .ts file, too
    assert dateien == {"cdj": {"tests/source.test.mjs"}, "py-tools": {"tests/test_one_source_check.py"}}   # djk/cdj is area other


def test_a_changed_cdj_test_selects_itself(tmp_path, monkeypatch):
    _cdj_repo(tmp_path, monkeypatch)
    g, suites, dateien, nichts = plan("djk/cdj/tests/source.test.mjs")
    assert not g and not suites and not nichts
    assert dateien == {"cdj": {"tests/source.test.mjs"}}


def test_a_cdj_python_helper_selects_the_whole_cdj_suite_and_is_no_py_suite_and_no_escalation(tmp_path, monkeypatch):
    _cdj_repo(tmp_path, monkeypatch)
    assert sn.bereich("djk/cdj/werkzeuge/zeitbasis_helfer.py") == ("node", sn.DJK / "cdj")
    for rel in ("djk/cdj/werkzeuge/zeitbasis_helfer.py", "djk/cdj/tests/orakel/orakel_helfer.py"):
        g, suites, dateien, nichts = plan(rel)
        assert not g, (rel, g)
        fence = {} if "/tests/" in rel else {"py-tools": {"tests/test_one_source_check.py"}}   # a cdj product source is scanned (area other)
        assert suites == {"cdj"} and dateien == fence and not nichts, (rel, suites, dateien, nichts)


def test_the_py_exception_of_bereich_still_holds_for_other_node_packages():
    # only ui and cdj keep their .py files in the node area; a .py helper under another node package stays a pytest area file
    assert sn.bereich("djk/hand/zz_helfer.py")[0] == "py"
    assert sn.bereich("djk/ui/zz_helfer.py")[0] == "node"


def test_the_vorbereitung_package_is_a_py_suite_and_no_escalation():
    # a module selects every test file of the package that imports it (the set grows with the package, so only test_paths.py is pinned);
    # the test file itself selects only itself
    for rel, nur_es in (("djk/vorbereitung/paths.py", False), ("djk/vorbereitung/tests/test_paths.py", True)):
        g, suites, dateien, nichts = plan(rel)
        assert not g and not suites and not nichts, (rel, g, suites, nichts)
        assert set(dateien) == ({"py-vorbereitung"} if nur_es else {"py-vorbereitung", "py-tools"}), (rel, dateien)   # paths.py: area other
        assert nur_es or dateien["py-tools"] == {"tests/test_one_source_check.py"}, (rel, dateien)
        if nur_es:
            assert dateien["py-vorbereitung"] == {"tests/test_paths.py"}, (rel, dateien)
        else:
            assert "tests/test_paths.py" in dateien["py-vorbereitung"], (rel, dateien)


def test_a_page_or_hand_source_selects_the_type_check_next_to_its_tests():
    for rel in ("djk/ui/areas/quellen/area.ts", "djk/ui/ordner_einlesen.ts", "djk/hand/hand.ts", "djk/ui/public/app.js", "djk/ui/check/acceptance_b116.mjs"):
        assert b.typen_datei(rel), rel
    g, suites, dateien, _ = plan("djk/ui/areas/quellen/area.ts")
    assert not g and "typen" in suites and dateien       # the tests that name the source still run
    g, suites, _, _ = plan("djk/hand/hand.ts")
    assert not g and "typen" in suites


def test_the_tsconfig_and_the_base_select_only_the_type_check_and_do_not_escalate():
    for rel in ("djk/ui/tsconfig.json", "djk/ui/typen_basis.json"):
        g, suites, dateien, nichts = plan(rel)
        assert not g and suites == {"typen"} and not dateien and not nichts, rel
    g, suites, _, _ = plan("djk/ui/tsconfig.json", "djk/ui/typen_basis.json")
    assert not g and suites == {"typen"}


def test_the_type_check_does_not_run_for_what_tsc_cannot_see():
    # a .js or .mjs test is no input of tsc (allowJs is off), docs and other packages are none either
    for rel in ("djk/ui/tests/sources_einlesen.test.mjs", "djk/hand/tests/audit_wait_langsam.test.mjs", "djk/ui/README.md", "djk/conductor/src/x.ts",
                "djk/ui/node_modules/x/index.js", "djk/cdj/tests/orakel.test.mjs"):
        assert not b.typen_datei(rel), rel
    g, suites, _, _ = plan("djk/hand/tests/audit_wait_langsam.test.mjs")
    assert not g and "typen" not in suites
    # a .ts test is read by tsc (the project includes **/*.ts), and the .ts files of cdj and sendung are imported by the page
    for rel in ("djk/ui/tests/x.test.ts", "djk/cdj/source.ts", "djk/sendung/target.ts"):
        assert b.typen_datei(rel), rel


def test_a_change_of_the_type_check_command_runs_the_type_check_and_its_own_test():
    g, suites, dateien, _ = plan("djk/tools/types.mjs")
    assert not g and suites == {"typen"} and dateien == {"tools-node": {"tests/types.test.mjs"}, "py-tools": {"tests/test_one_source_check.py"}}


def test_the_type_check_is_part_of_the_gate_and_an_escalation_runs_it():
    import subprocess
    alle = subprocess.run(["bash", os.path.join(os.path.dirname(__file__), "..", "alles.sh"), "--liste"], capture_output=True, text=True, check=True).stdout.split()
    assert "typen" in alle
    # the gate itself escalates, and an escalation runs every suite of --liste (alles.sh: ESKALATION -> GEWAEHLT=ALLE)
    assert plan("djk/tools/alles_types_run.sh")[0]


def test_settings_registry_files_select_the_gate_tests_and_do_not_escalate():
    # the registry, its schema, the baseline, the generated files and the Pins hook are read by the settings gate test only
    for rel in ("djk/config/einstellungen.json", "djk/config/einstellungen.schema.json", "djk/config/maschinenpfade_bestand.txt",
                "djk/config/umgebung.env.beispiel", "docs/veroeffentlichung/public/SETTINGS.md", "djk/config/bausteine.json"):
        g, suites, dateien, nichts = plan(rel)
        assert not g and not suites and not nichts, rel
        fence = {"tests/test_one_source_check.py"} if rel.endswith(".schema.json") else set()   # a JSON schema below djk/ is scanned (area other)
        assert dateien == {"py-tools": {"tests/test_einstellungen_pruefen.py"} | fence}, rel
    g, suites, dateien, nichts = plan("djk/tools/pins_follow_up.sh")
    assert not g and not suites and not nichts
    assert dateien == {"py-tools": {"tests/test_einstellungen_pruefen.py", "tests/test_pins_follow_up.py", "tests/test_one_source_check.py"}}
    g, suites, dateien, _ = plan("djk/tools/einstellungen_pruefen.py")
    assert not g and "tests/test_einstellungen_pruefen.py" in dateien["py-tools"] and set(dateien) == {"py-tools"}


def test_a_start_script_change_also_selects_the_settings_gate_test():
    # the gate scans shipped code (the start scripts among it) for environment and unit names: rule 6 can turn red from a change in djk-start alone
    g, suites, dateien, _ = plan("djk/start/djk-start")
    assert not g and "start-sh" in suites
    assert "tests/test_einstellungen_pruefen.py" in dateien["py-tools"]
    g, suites, dateien, _ = plan("djk/start/README.md")      # prose of the start folder reads no names
    assert "py-tools" not in dateien or "tests/test_einstellungen_pruefen.py" not in dateien["py-tools"]


def test_settings_page_folders_select_the_page_suite():
    for rel in ("djk/ui/einstellungen/register.ts", "djk/ui/areas/einstellungen/area.ts"):
        g, suites, dateien, _ = plan(rel)
        assert not g and "ui-seite" in dateien, rel


LIBRARY_CRATES = {"reverb_ffi", "reverb_dsp", "comp_dsp", "rb_dsp", "modular_dsp", "sat_dsp", "eq_dsp", "labor_dsp", "remix_dsp"}


def test_hall_ffi_crates_follow_the_cargo_path_dependencies():
    crates = b.hall_ffi_crates()
    assert crates == LIBRARY_CRATES
    assert "rb338" not in crates   # a dev-dependency of reverb_ffi only


def test_hall_ffi_crates_are_read_from_the_manifests(tmp_path, monkeypatch):
    inst = tmp_path / "djk/instruments"
    for name, body in {
        "reverb_ffi": '[dependencies]\na = { path = "../a" }\nx = { workspace = true }\n[dev-dependencies]\nc = { path = "../c" }\n',
        "a": '[dependencies]\nb = { path = "../b" }\n',
        "b": "",
        "c": "",
    }.items():
        (inst / name).mkdir(parents=True)
        (inst / name / "Cargo.toml").write_text('[package]\nname = "' + name + '"\n' + body)
    monkeypatch.setattr(b, "REPO", tmp_path)
    b._hall_ffi_cache.clear()
    try:
        assert b.hall_ffi_crates() == {"reverb_ffi", "a", "b"}
    finally:
        b._hall_ffi_cache.clear()


def test_a_broken_manifest_fails_loudly(tmp_path, monkeypatch):
    (tmp_path / "djk/instruments/reverb_ffi").mkdir(parents=True)
    (tmp_path / "djk/instruments/reverb_ffi/Cargo.toml").write_text("[dependencies\n")
    monkeypatch.setattr(b, "REPO", tmp_path)
    b._hall_ffi_cache.clear()
    try:
        with pytest.raises(Exception):
            b.hall_ffi_crates()
    finally:
        b._hall_ffi_cache.clear()


def test_hall_ffi_input_paths():
    for rel in ("djk/instruments/eq_dsp/src/lib.rs", "djk/instruments/modular_dsp/src/programm/schritt/rawline.rs",
                "djk/instruments/reverb_ffi/Cargo.toml", "djk/instruments/Cargo.toml"):
        assert b.hall_ffi_input(rel), rel
    for rel in ("djk/instruments/rb338/src/lib.rs", "djk/instruments/modular_dsp/tests/allpass.rs",
                "djk/instruments/modular_dsp/demos/a.json", "djk/instruments/xtask/src/main.rs",
                "djk/instruments/eq_dsp/examples/x.rs", "djk/instruments/rb338/Cargo.toml", "djk/core/src/mixer.cpp"):
        assert not b.hall_ffi_input(rel), rel


def test_pult_source_feeds_every_generated_target():
    out = b.vertrag_zeile("djk/contract/pult.json")[1]
    for rel in ("djk/core/include/cypherdj/pult_zahlen.h", "djk/contract/pult_table.py", "djk/start/pult.sh",
                "djk/contract/schemas/defs.schema.json", "djk/contract/osc.json", "djk/contract/osc_addresses.h"):
        assert rel in out, rel
    assert b.vertrag_zeile("djk/contract/generate_pult.py")[1] == out


def test_pult_generator_modules_share_the_row_of_the_entry_point():
    entry = b.vertrag_zeile("djk/contract/generate_pult.py")
    for part in ("source", "tables", "cpp", "py", "ts", "schema_osc", "probe"):
        assert b.vertrag_zeile(f"djk/contract/erzeuge_pult_{part}.py") == entry, part
    assert b.vertrag_zeile("djk/contract/generate_osc.py") != entry


def test_pult_source_selects_contract_mock_and_readers_of_the_targets():
    g, suites, _, _ = plan("djk/contract/pult.json")
    assert not g and {"py-contract", "mock_core"} <= suites


# ---- one source D3 T13: the fence runs on every product change it scans

def test_a_scanned_product_source_runs_the_one_source_fence():
    for rel in ("djk/core/src/anchor.cpp", "djk/start/djk-start", "djk/tools/types.mjs", "djk/contract/streams.ts", "djk/ui/server_kopf.ts",
                "djk/generator/djk-fx", "djk/link/src/x.cpp"):
        g, suites, dateien, _ = plan(rel)
        assert not g and "tests/test_one_source_check.py" in dateien.get("py-tools", set()), rel


def test_a_test_file_or_a_file_outside_the_areas_does_not_run_the_fence():
    for rel in ("djk/hand/tests/audit_wait_langsam.test.mjs", "djk/instruments/rb338/src/lib.rs", "docs/readme.md", "djk/ui/tsconfig.json"):
        _, _, dateien, _ = plan(rel)
        assert "tests/test_one_source_check.py" not in dateien.get("py-tools", set()), rel


def test_a_fence_baseline_runs_only_the_fence_test_and_does_not_escalate():
    for rel in ("djk/tools/one_source/core.txt", "djk/tools/one_source/tests/ui.txt", "djk/tools/one_source/sites/core.txt",
                "djk/tools/one_source/other.txt"):
        g, suites, dateien, nichts = plan(rel)
        assert not g and not suites and not nichts, rel
        assert dateien == {"py-tools": {"tests/test_one_source_check.py"}}, rel


# ---- one source, closing: the reason files, the count probe and the count-word check are selected per change

def test_a_fence_reason_file_runs_only_the_fence_test_and_does_not_escalate():
    for rel in ("djk/tools/one_source/reasons/core.txt", "djk/tools/one_source/reasons/ui-public.txt"):
        g, suites, dateien, nichts = plan(rel)
        assert not g and not suites and not nichts, rel
        assert dateien == {"py-tools": {"tests/test_one_source_check.py"}}, rel


def test_a_count_probe_file_runs_the_count_probe_test_and_does_not_escalate():
    for rel in ("djk/tools/count_probe.py", "djk/tools/count_probe/tripwires.json", "djk/tools/count_probe/expect/places.cheap.txt",
                "djk/tools/count_probe/expect/streams.core.txt"):
        g, suites, dateien, nichts = plan(rel)
        assert not g and not suites and not nichts, rel
        assert "tests/test_count_probe.py" in dateien.get("py-tools", set()), rel


def test_a_count_word_check_file_runs_the_count_word_test_and_does_not_escalate():
    for rel in ("djk/tools/count_words_check.py", "djk/tools/count_words/baseline.txt"):
        g, suites, dateien, nichts = plan(rel)
        assert not g and not suites and not nichts, rel
        assert "tests/test_count_words_check.py" in dateien.get("py-tools", set()), rel


def test_a_document_of_the_count_word_set_runs_the_count_word_test():
    for rel in ("MAP.md", "djk/hand/AUFRUF.md", "docs/architecture/INTERFACES.md", "docs/veroeffentlichung/public/README.md",
                "docs/veroeffentlichung/public/docs/features.md", "docs/veroeffentlichung/public/skills/live.md"):
        g, suites, dateien, nichts = plan(rel)
        assert not g, rel
        assert "tests/test_count_words_check.py" in dateien.get("py-tools", set()), rel
        assert rel not in nichts, rel


def test_a_document_outside_the_count_word_set_does_not_run_the_count_word_test():
    for rel in ("docs/readme.md", "docs/superpowers/specs/2026-12-20-one-source.md", "djk/tools/count_probe/README.md"):
        _, _, dateien, _ = plan(rel)
        assert "tests/test_count_words_check.py" not in dateien.get("py-tools", set()), rel


def test_a_protected_preset_or_the_list_runs_the_render_guard_and_the_page_check(monkeypatch, tmp_path):
    preset = "djk/ui/presets/factory/modular/bass-acid-acid.preset.json"
    for device, slug in (("baukasten", "bass-acid-acid"), ("rb338", "bright-open")):
        (tmp_path / device).mkdir()
        (tmp_path / device / f"{slug}.json").write_text("{}\n")
    (tmp_path / ".gitkeep").write_text("")
    assert b.protected_presets(tmp_path) == {preset, "djk/ui/presets/factory/rb338/bright-open.preset.json"}
    monkeypatch.setattr(b, "protected_presets", lambda: {preset})
    entry = "djk/ui/presets/protected/baukasten/bass-acid-acid.json"
    for rel in (preset, entry, "djk/ui/presets/protected/.gitkeep"):
        g, suites, dateien, _ = plan(rel)
        assert not g and "instruments" in suites and "tests/presets_protected.test.mjs" in dateien["ui-seite"], rel
    # an entry alone does not pull in the page tests that merely have the word "protected" or the preset's name in them
    assert set(plan(entry)[2]) == {"ui-seite"} and plan(entry)[2]["ui-seite"] == {"tests/presets_protected.test.mjs"}
    assert "instruments" not in plan("djk/ui/presets/factory/modular/bass-analog-analog.preset.json")[1]
    # graphs, panels and the device register reach the guard as they are: its suite, or the whole gate
    for rel in ("djk/instruments/modular_dsp/demos/synth-mono.json", "djk/instruments/modular_dsp/demos/recipes/bass-acid.json",
                "djk/instruments/modular_dsp/paneele/synth-mono.json", "djk/instruments/modular_dsp/geraete.json"):
        g, suites, _, _ = plan(rel)
        assert g or "instruments" in suites, rel


# suites wired on 2026-12-27: modular_dsp, the loose pytest files, djk/net, and the panel tests behind a panel or its builder
def _plan(*pfade):
    import betroffen as b
    return b.plane(list(pfade))


@pytest.mark.parametrize("pfad", ["djk/instruments/modular_dsp/build_familie_presets.py", "djk/instruments/modular_dsp/build_amp.py"])
def test_a_builder_selects_the_modular_suite(pfad):
    esk, suites, _, _ = _plan(pfad)
    assert not esk and "py-modular_dsp" in suites


def test_a_panel_builder_selects_the_panel_tests():
    esk, _, dateien, _ = _plan("djk/instruments/modular_dsp/build_amp.py")
    ui = {Path(n).name for s, ns in dateien.items() if s.startswith("ui") for n in ns}
    assert not esk and "devices_vollstaendig.test.mjs" in ui and any(n.startswith("panel") for n in ui)


@pytest.mark.parametrize("pfad,panel", [("djk/instruments/modular_dsp/paneele/synth-mono.json", True), ("djk/instruments/modular_dsp/build_amp.py", True),
                                        ("djk/ui/presets/factory/modular/mono-current-deep-saw.preset.json", False)])
def test_check_names_the_tests_of_a_panel_a_builder_or_a_preset(pfad, panel):
    import check
    found = check.select([pfad]).tests
    assert "djk/instruments/modular_dsp/tests/test_familie_presets.py" in found
    assert not panel or {"djk/ui/tests/devices_vollstaendig.test.mjs", "djk/ui/tests/panel.test.mjs"} <= found


def test_a_net_file_selects_the_net_suite():
    esk, suites, dateien, _ = _plan("djk/net/model.ts")
    assert not esk and ("net" in suites or dateien.get("net"))


def test_a_loose_pytest_file_selects_its_suite():
    import betroffen as b
    erste = b.loose_tests()[0]
    esk, suites, _, _ = _plan("djk/" + erste)
    assert not esk and "py-loose" in suites


GUARD = "tests/test_every_test_has_a_suite.py"


def _waechter(*dateien):
    g, suites, by_file, _ = plan(*dateien)
    return bool(g) or any(s == "py-tools" for s in suites) or GUARD in by_file.get("py-tools", set())


def test_a_new_test_file_anywhere_runs_the_guard(monkeypatch, tmp_path):
    for rel in ("docs/test_planted_a.py", "djk/newthing/tests/test_planted_c.py", "djk/core/tests/test_planted_h.cpp",
                "djk/testbench/test_planted_b.py", "djk/workshop/sub/test_planted_p.py", "djk/start/test_planted.sh"):
        pfad = b.REPO / rel
        neu = [p for p in (pfad, *pfad.parents) if not p.exists()]
        pfad.parent.mkdir(parents=True, exist_ok=True)
        pfad.write_text("")
        try:
            assert b.waechter_noetig([rel]), rel
            assert _waechter(rel), rel
        finally:
            pfad.unlink()
            for p in neu[1:]:
                p.rmdir()


def test_an_old_test_file_does_not_run_the_guard():
    assert not b.waechter_noetig(["djk/hand/tests/audit_wait_langsam.test.mjs", "djk/hand/hand.ts"])


def test_the_lists_that_say_what_runs_select_the_guard():
    for rel in ("djk/tools/pytest_loose.txt", "djk/tools/tests/tests_without_suite.txt", "djk/core/noten/CMakeLists.txt",
                "djk/link/CMakeLists.txt"):
        assert b.waechter_noetig([rel]), rel
    assert b.waechter_noetig(["djk/sound/check/test_gone_schleuse_aufnahme.sh"]) is False   # deleted and not listed
    assert b.waechter_noetig(["docs/veroeffentlichung/tests/test_export_gone.py"]) is False


def test_a_deleted_file_with_an_exception_line_runs_the_guard(monkeypatch):
    monkeypatch.setattr(b.betroffen_suites, "ausnahme_muster", lambda: ["docs/test_gone.py"])
    assert b.waechter_noetig(["docs/test_gone.py"])
