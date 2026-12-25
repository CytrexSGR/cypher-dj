"""Rust extern "C" signatures and #[repr(C)] structs of djk/instruments/reverb_ffi/src against the six C headers
djk/core/include/cypherdj/cypher_{bk,eq,hall,komp,rb,saett}_ffi.h. Plain text, no build. The linker already catches a missing symbol; this catches
what it does not: an argument or return type, an argument count and the field order of a struct passed by value."""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
RUST = ROOT / "djk/instruments/reverb_ffi/src"
KOPF = ROOT / "djk/core/include/cypherdj/cypher_"
# header name -> Rust file that implements it
PAARE = {"bk": "baukasten", "eq": "eq", "hall": "lib", "komp": "komp", "rb": "rb", "saett": "saett"}
# Rust-only poison hooks for the tests, deliberately not in any header
OHNE_KOPF = {"cypher_eq_vergifte", "cypher_saett_vergifte"}
TYP = {"u8": "uint8_t", "u32": "uint32_t", "u64": "uint64_t", "i32": "int32_t", "usize": "size_t", "f32": "float", "f64": "double",
       "()": "void"}


def ohne_kommentar(t):
    return re.sub(r"//[^\n]*", "", t)


def norm(t):
    """C or Rust-mapped type: struct prefix dropped, spaces around * dropped."""
    t = re.sub(r"\bstruct\s+", "", t.strip())
    return re.sub(r"\s*\*\s*", "*", re.sub(r"\s+", " ", t))


def rust_typ(t):
    t = t.strip()
    m = re.fullmatch(r"\*(mut|const)\s+(.+)", t)
    if m:
        return norm(("const " if m[1] == "const" else "") + rust_typ(m[2]) + "*")
    t = t.replace("c_char", "char")
    return TYP.get(t, t)


def teile(s):
    return [x.strip() for x in s.split(",") if x.strip()]


def rust_fns(text):
    """{name: ([arg types], return type)} of every `pub (unsafe) extern "C" fn`."""
    out = {}
    for m in re.finditer(r'pub (?:unsafe )?extern "C" fn (\w+)\s*\((.*?)\)\s*(?:->\s*([^{]+?))?\s*\{', ohne_kommentar(text), re.S):
        args = [rust_typ(a.split(":", 1)[1]) for a in teile(m[2])]
        out[m[1]] = (args, rust_typ(m[3] or "()"))
    return out


def rust_structs(text):
    """{name: [(field, type)]} of every `#[repr(C)]` struct."""
    out = {}
    for m in re.finditer(r"#\[repr\(C\)\]\s*(?:#\[[^\]]*\]\s*)*pub struct (\w+)\s*\{([^}]*)\}", ohne_kommentar(text)):
        out[m[1]] = [(f.split(":")[0].replace("pub", "").strip(), rust_typ(f.split(":", 1)[1])) for f in teile(m[2])]
    return out


def c_fns(text):
    out = {}
    for m in re.finditer(r"([A-Za-z_][\w \t\n*]*?)\s*\b(cypher_\w+)\s*\(([^()]*)\)\s*;", ohne_kommentar(text)):
        args = [norm(re.sub(r"\s*\b\w+$", "", a)) for a in teile(m[3])]
        out[m[2]] = (args, norm(m[1]))
    return out


def c_structs(text):
    out = {}
    for m in re.finditer(r"struct (\w+)\s*\{([^}]*)\};", ohne_kommentar(text)):
        felder = []
        for decl in m[2].split(";"):
            if decl.strip():
                typ, _, namen = decl.strip().partition(" ")
                felder += [(n.strip(), norm(typ)) for n in namen.split(",")]
        out[m[1]] = felder
    return out


def abweichungen(rust, kopf):
    """Mismatches between {pair: Rust text} and {pair: header text}; empty when they agree."""
    fehler = []
    for p in PAARE:
        rf, cf = rust_fns(rust[p]), c_fns(kopf[p])
        rf = {n: v for n, v in rf.items() if n not in OHNE_KOPF}
        for n in sorted(rf.keys() ^ cf.keys()):
            fehler.append(f"{p}: {n} only in {'Rust' if n in rf else 'header'}")
        for n in sorted(rf.keys() & cf.keys()):
            if rf[n] != cf[n]:
                fehler.append(f"{p}: {n} Rust {rf[n]} header {cf[n]}")
        rs, cs = rust_structs(rust[p]), c_structs(kopf[p])
        for n in sorted(rs.keys() & cs.keys()):
            if rs[n] != cs[n]:
                fehler.append(f"{p}: struct {n} Rust {rs[n]} header {cs[n]}")
        for n in sorted(rs.keys() - cs.keys()):
            fehler.append(f"{p}: struct {n} only in Rust")
    return fehler


def echt():
    # a Rust file and the modules in the folder of its name (baukasten.rs, baukasten/sleep.rs)
    return ({p: "\n".join(f.read_text() for f in (RUST / f"{r}.rs", *sorted((RUST / r).glob("*.rs")))) for p, r in PAARE.items()},
            {p: Path(f"{KOPF}{p}_ffi.h").read_text() for p in PAARE})


def test_rust_matches_headers():
    assert abweichungen(*echt()) == []


def test_the_scan_sees_everything():
    # a parser that finds nothing would pass the test above
    rust, kopf = echt()
    assert sum(len(rust_fns(t)) for t in rust.values()) == 91
    assert sum(len(c_fns(t)) for t in kopf.values()) == 89
    assert {n for t in rust.values() for n in rust_structs(t)} == {"CypherKompEinstellung", "CypherHallEinstellung", "CypherEqBand"}
    assert {n for t in kopf.values() for n in c_structs(t)} == {"CypherKompEinstellung", "CypherHallEinstellung", "CypherEqBand"}


def mutiert(paar, quelle, alt, neu):
    rust, kopf = echt()
    d = rust if quelle == "rust" else kopf
    assert d[paar].count(alt) == 1, alt
    d[paar] = d[paar].replace(alt, neu)
    return abweichungen(rust, kopf)


@pytest.mark.parametrize("paar,quelle,alt,neu", [
    ("komp", "rust", "kl: *const f32, kr: *const f32, n: usize", "kl: *const f32, kr: *const f32, extra: u32, n: usize"),   # extra argument
    ("komp", "rust", "pub unsafe extern \"C\" fn cypher_komp_gr_db(h: *const CypherKomp) -> f64",
     "pub unsafe extern \"C\" fn cypher_komp_gr_db(h: *const CypherKomp) -> f32"),   # return type
    ("hall", "rust", "pub unsafe extern \"C\" fn cypher_hall_block(", "pub unsafe extern \"C\" fn cypher_hall_block_neu("),   # renamed
    ("saett", "kopf", "double drive_db, double ausgang_db, double mix", "float drive_db, double ausgang_db, double mix"),   # f32 instead of f64
    ("eq", "kopf", "double freq, gain_db, q;", "double gain_db, freq, q;"),   # swapped struct fields
    ("komp", "kopf", "double schwelle_db, ratio,", "double ratio, schwelle_db,"),   # swapped struct fields
    ("bk", "kopf", "uint32_t cypher_bk_panik(const CypherBk* h);", ""),   # missing declaration
    ("rb", "kopf", "const char* id", "char* id"),   # const dropped
    ("eq", "rust", "pub an: u8,", "pub an: u32,"),   # struct field type
])
def test_mutation_is_found(paar, quelle, alt, neu):
    assert mutiert(paar, quelle, alt, neu)
