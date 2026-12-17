"""Strudel machine, W0-2: the tail codes 80..107 of /erz/ev and the pad hit /erz/pad are in the contract (osc.json,
both generated files, INTERFACES.md and its English copy). Plan 2026-12-16, section 1 (field table) and W0-2."""
import json
import re
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parents[1]
REPO = HIER.parents[1]
sys.path.insert(0, str(HIER))
import generate_osc as erzeuge_osc  # noqa: E402
import check_osc as pruefe_osc  # noqa: E402
import contract_text as vertragstext  # noqa: E402

OSC = HIER / "osc.json"
SPALTE = {  # code -> name, exactly the table of section 1 of the plan (Strudel keys after alias resolution)
    80: "pan", 81: "cutoff", 82: "resonance", 83: "hcutoff", 84: "hresonance", 85: "bandf", 86: "bandq", 87: "lpenv",
    88: "lpattack", 89: "lpdecay", 90: "lpsustain", 91: "lprelease", 92: "ftype", 93: "shape", 94: "distort",
    95: "crush", 96: "coarse", 97: "decay", 98: "sustain", 99: "room", 100: "delay", 101: "gain", 102: "accelerate",
    103: "loop", 104: "loop_begin", 105: "loop_end", 106: "nudge", 107: "variante",
}


def codes():
    return {int(k): v for k, v in json.loads(OSC.read_text(encoding="utf-8"))["werte"]["erz_parameter"]["codes"].items()}


def test_codes_80_bis_107_stehen_im_vertrag():
    c = codes()
    assert {k: v for k, v in c.items() if 80 <= k <= 107} == SPALTE
    assert len(SPALTE) == 28


def test_alte_codes_und_bereiche_bleiben():
    c = codes()
    assert {k: c[k] for k in (0, 1, 2, 3, 4, 5, 6, 7, 8, 16, 128)} == {
        0: "begin", 1: "end", 2: "speed", 3: "halbton", 4: "cut", 5: "attack", 6: "release", 7: "halten", 8: "laenge_beats",
        16: "regler", 128: "cc"}
    # 16..79 is the regler range (knob 1..64), 128..255 the cc range: no new code lies in them; 108..111 stay reserved
    assert not [k for k in c if 17 <= k <= 79 or 129 <= k <= 255 or 108 <= k <= 111 or k > 255]
    assert len(set(c.values())) == len(c)   # every name once: the enum has no duplicate member


def test_namen_sind_cpp_und_ts_tauglich():
    for name in codes().values():
        assert re.fullmatch(r"[a-z_][a-z0-9_]*", name) and name not in erzeuge_osc.CPP_SCHLUESSELWOERTER, name


def test_pad_schlag_adresse():
    nach = {e["adresse"]: e for e in json.loads(OSC.read_text(encoding="utf-8"))["adressen"]}
    pad = nach["/erz/pad"]
    assert pad["typen"] == ",iif" and pad["richtung"] == "an_kern" and pad["abschnitt"] == "4.8"
    assert [(f["name"], f["typ"]) for f in pad["felder"]] == [("strom", "i"), ("note", "i"), ("velocity", "f")]
    assert pad["felder"][0]["bereich"] == [1, 16] and pad["felder"][1]["bereich"] == [0, 255] and pad["felder"][2]["bereich"] == [0, 1]
    assert "schwanz" not in pad
    # not a bundle member and not part of a window: it stands next to /erz/cc, not inside /erz/fenster
    assert list(nach).index("/erz/pad") == list(nach).index("/erz/cc") + 1


def test_erzeugte_dateien_tragen_codes_und_adresse():
    dateien = erzeuge_osc.erzeuge(json.loads(OSC.read_text(encoding="utf-8")))
    h, ts = dateien["osc_addresses.h"], dateien["osc_addresses.ts"]
    for code, name in SPALTE.items():
        assert f"{name} = {code}" in h and f"{name}: {code}" in ts, (code, name)
    assert 'inline constexpr Adresse erz_pad{"/erz/pad", ",iif", Richtung::an_kern, false, 3};' in h
    assert "'/erz/pad': { typen: ',iif'" in ts and "'/erz/pad': [strom: number, note: number, velocity: number];" in ts


def test_vertragstext_und_englische_kopie_nennen_beides():
    for pfad in (REPO / "docs/architecture/INTERFACES.md",
                 REPO / "docs/veroeffentlichung/englisch/docs/architecture/INTERFACES.md"):
        text = pfad.read_text(encoding="utf-8")
        assert "**Kit sound codes 80 to 107" in text, pfad
        text_codes = text.split("**Kit sound codes 80 to 107", 1)[1].split("*Combining.*", 1)[0]
        assert "`/erz/pad`" in text and "`,iif`" in text, pfad
        for code, name in SPALTE.items():
            # one table row per code (88 to 91 and 104, 105 share a row): the code in the first cell, the key in the second
            zeile = re.search(rf"^\| (?:[0-9, ]*\b){code}\b[0-9, ]* \| (.*?) \|", text_codes, flags=re.M)
            assert zeile and f"`{name}`" in zeile.group(1), (pfad.name, code, name)
        assert "108 to 111 stay reserved" in text, pfad


def test_osc_und_text_stimmen_ueberein():
    assert pruefe_osc.pruefe(vertragstext.VERTRAG, OSC, True) == []


# --- drift guard: the key table of ADR 024 (amendment 2026-12) against the one table in kit_param.h -------------------------------------

KOPF = REPO / "djk/core/include/cypherdj/kit_param.h"
ADR = REPO / "docs/architecture/adr/024-kit-in-the-core.md"
KOMBI = {"KP_UEBERSCHREIBT": "overrides", "KP_MULTIPLIZIERT": "multiplies", "KP_ADDIERT": "adds"}
ZAHL = r"-?\d+(?:\.\d+)?"


def kopf_zeilen(tabelle):
    """The rows of one `inline constexpr KitParamFeld NAME[...] = {...};` table of the header, as tuples."""
    text = KOPF.read_text(encoding="utf-8")
    block = text.split(f"{tabelle}[", 1)[1].split("\n};", 1)[0]
    zeilen = re.findall(rf'\{{"(\w+)",\s*(\d+),\s*(KP_\w+),\s*(KP_\w+),\s*({ZAHL}),\s*({ZAHL}),\s*({ZAHL})\}}', block)
    return [(k, int(c), art, kombi, float(lo), float(hi), float(vg)) for k, c, art, kombi, lo, hi, vg in zeilen]


def adr_zeilen():
    """The rows of the per-sound key table of the ADR: (keys, codes, limits cell, default cell, combine cell)."""
    text = ADR.read_text(encoding="utf-8")
    block = text.split("**Per-sound pad keys**", 1)[1].split("A value outside its limits", 1)[0]
    zeilen = []
    for z in block.splitlines():
        if not z.startswith("| `"):
            continue
        zellen = [c.strip() for c in z.strip().strip("|").split("|")]
        keys = re.findall(r"`(\w+)`", zellen[0])
        code = [int(x) for x in re.findall(r"\d+", zellen[1])]
        codes = list(range(code[0], code[1] + 1)) if " to " in zellen[1] else code
        zeilen.append((keys, codes, zellen[2], zellen[3], zellen[4]))
    return zeilen


def test_adr_tabelle_gleich_kopf_tabelle():
    kopf = {k: (c, art, kombi, lo, hi, vg) for k, c, art, kombi, lo, hi, vg in kopf_zeilen("KIT_PARAM_FELDER")}
    assert len(kopf) == 27
    gesehen = []
    for keys, codes, grenzen, vorgaben, kombi in adr_zeilen():
        assert len(keys) == len(codes), keys
        bereiche = re.findall(rf"({ZAHL})\.\.({ZAHL})", grenzen)
        werte = re.findall(ZAHL, vorgaben) if not vorgaben.startswith("`") and vorgaben not in ("false", "true") else []
        for i, (key, code) in enumerate(zip(keys, codes)):
            gesehen.append(key)
            c, art, kombi_kopf, lo, hi, vg = kopf[key]
            assert code == c, f"{key}: ADR code {code}, header {c}"
            assert KOMBI[kombi_kopf] in kombi, f"{key}: combine rule {kombi!r} vs {kombi_kopf}"
            if art != "KP_ZAHL":
                continue   # ftype (strings) and loop (bool): checked below
            b = bereiche[i] if len(bereiche) == len(keys) else bereiche[0]
            assert (float(b[0]), float(b[1])) == (lo, hi), f"{key}: ADR limits {b}, header {lo}..{hi}"
            assert len(werte) in (1, len(keys)), (key, vorgaben)
            assert float(werte[i] if len(werte) == len(keys) else werte[0]) == vg, f"{key}: ADR default {vorgaben!r}, header {vg}"
    assert gesehen == list(kopf), "the ADR table lists every key of the header, in table order"
    ftype = next(z for z in adr_zeilen() if z[0] == ["ftype"])
    assert all(s in ftype[2] for s in ('"12db"', '"ladder"', '"24db"')) and '"12db"' in ftype[3]
    loop = next(z for z in adr_zeilen() if z[0] == ["loop"])
    assert "bool" in loop[2] and loop[3] == "false" and "halten" in loop[2]


def test_adr_humanize_und_gruppengrenzen_gleich_kopf():
    text = ADR.read_text(encoding="utf-8")
    h = {k: (lo, hi, vg) for k, c, art, kombi, lo, hi, vg in kopf_zeilen("KIT_HUMANIZE_FELDER")}
    assert set(h) == {"humanize_ms", "humanize_vel"}
    for k, (lo, hi, _) in h.items():
        assert re.search(rf"`{k}` \(({ZAHL})\.\.({ZAHL})\)", text), k
        a, b = re.search(rf"`{k}` \(({ZAHL})\.\.({ZAHL})\)", text).groups()
        assert (float(a), float(b)) == (lo, hi), k
    kopf = KOPF.read_text(encoding="utf-8")
    for const, wort in (("KIT_GRUPPEN_MAX", "groups"), ("KIT_GRUPPE_NOTEN_MAX", "notes"), ("KIT_SCHICHTEN_MAX", "layers")):
        wert = int(re.search(rf"constexpr int {const} = (\d+);", kopf).group(1))
        assert re.search(rf"`{const}` {wert} {wort}", text), f"ADR names {const} {wert} {wort}"
