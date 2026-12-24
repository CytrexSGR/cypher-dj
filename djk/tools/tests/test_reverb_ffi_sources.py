"""The CMake glob HALL_FFI_QUELLEN (djk/core/CMakeLists.txt) names every input of libhall_ffi.a that betroffen.py counts: every .rs below
src/ of each crate of the library (nested folders too), each crate's Cargo.toml and the workspace manifest. Plain text, no build."""
import fnmatch
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import betroffen as b  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
INST = ROOT / "djk/instruments"
CMAKE = ROOT / "djk/core/CMakeLists.txt"
CALL_RX = re.compile(r"file\((GLOB(?:_RECURSE)?)\s+(HALL_FFI_\w+)\s+CONFIGURE_DEPENDS\s+([^)]*)\)")


def globs():
    """-> list of (command, pattern relative to djk/instruments) of every file(GLOB...) call that fills a HALL_FFI_ variable."""
    out = []
    for cmd, _var, body in CALL_RX.findall(CMAKE.read_text()):
        for word in body.split():
            assert word.startswith("${HALL_FFI_DIR}/"), word
            out.append((cmd, word[len("${HALL_FFI_DIR}/"):]))
    return out


def covers(cmd, pattern, rel):
    if cmd == "GLOB_RECURSE":
        d, base = pattern.rsplit("/", 1) if "/" in pattern else ("", pattern)
        return (rel.startswith(d + "/") if d else True) and fnmatch.fnmatchcase(rel.rsplit("/", 1)[-1], base)
    # a * in a plain CMake GLOB does not cross a folder; fnmatch's * does, so the folder depth must match
    return fnmatch.fnmatchcase(rel, pattern) and rel.count("/") == pattern.count("/")


def library_inputs():
    inputs = ["Cargo.toml"]
    for crate in sorted(b.hall_ffi_crates()):
        inputs.append(f"{crate}/Cargo.toml")
        inputs += sorted(str(p.relative_to(INST)) for p in (INST / crate / "src").rglob("*.rs"))
    return inputs


def test_the_cmake_glob_covers_every_library_source():
    g = globs()
    missing = [rel for rel in library_inputs() if not any(covers(c, p, rel) for c, p in g)]
    assert not missing, missing
    assert "list(APPEND HALL_FFI_QUELLEN ${HALL_FFI_MANIFESTS})" in CMAKE.read_text()


def test_the_glob_names_no_crate_outside_the_library():
    crates = b.hall_ffi_crates()
    folders = {p.split("/", 1)[0] for _c, p in globs() if "/" in p}
    assert folders <= crates, folders - crates
    assert folders == crates   # every crate of the library has its patterns


def test_manifests_are_not_globbed_recursively():
    assert not [p for c, p in globs() if c == "GLOB_RECURSE" and not p.endswith("/src/*.rs")]
