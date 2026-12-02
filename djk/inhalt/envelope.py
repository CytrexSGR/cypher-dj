"""Content model contract (slice 1, task 1; spec docs/superpowers/specs/2026-12-02-content-model-ara-design.md C3 to C5): constants, hand-written
checks and the overlay merge. Twin of djk/ui/inhalt/envelope.ts, line for line: same rules, same rule codes, same texts. The text of the contract is
djk/contract/inhalt.md, the schema djk/contract/inhalt.schema.json; the golden files in djk/contract/cases/inhalt/ are read by both tests, and the
Python test also runs every golden file through the schema (jsonschema, Draft 2020-12), so TypeScript, Python and schema cannot drift. The hand
checks carry the rules a schema cannot say (strictly increasing positions, piece entries inside the piece range, equal curve lengths, a < b).
Every check returns None or one text that starts with the rule code: `<code>: <text>` (the codes are listed in inhalt.md)."""
from __future__ import annotations

import copy
import math
import re

FORMAT = "cypherdj-inhalt/1"
KORREKTUR_FORMAT = "cypherdj-inhalt-korrektur/1"
QUELLE_FORMAT = "cypherdj-quelle/1"
ARTEN = ("noten", "tempo", "takte", "stimmung", "tonarten", "akkorde", "beats", "onsets", "lautheit", "kurve", "abschnitte", "groove")
# ARA's six content kinds carry `ara: true`; the cypher-dj extensions `ara: false` (never handed to an ARA peer)
ARA_ARTEN = frozenset(("noten", "tempo", "takte", "stimmung", "tonarten", "akkorde"))
# one value for the whole source: exactly one entry, corrected as a whole (piece `bereich` None)
EINZELWERT_ARTEN = frozenset(("stimmung", "lautheit", "kurve", "groove"))
# quarter kinds: every timed entry carries `s` (authoritative) and `viertel` (recomputed on read from the merged `tempo`)
VIERTEL_ARTEN = frozenset(("takte", "tonarten", "akkorde", "abschnitte"))
# kinds a stem inherits from its mix (C8, decision D4): same time axis and music; noten, onsets, lautheit, kurve describe the stem's own audio
GEERBTE_ARTEN = frozenset(("tempo", "beats", "takte", "tonarten", "stimmung"))
GRADE = ("initial", "erkannt", "justiert", "bestaetigt")
MAX_KURVE_FRAMES = 1048576   # 2^20
MAX_VON = 64                 # characters of a piece's `von`

_RANG = {g: i for i, g in enumerate(GRADE)}
_SHA = re.compile(r"[0-9a-f]{64}")
_ZEIT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z")


# ---- entry fields per kind (the same table as $defs/eintrag_* of the schema) ------------------------------------------------------------
def _zahl(**o): return {"t": "zahl", **o}
def _ganz(mn=None, mx=None): return {"t": "ganz", "min": mn, "max": mx}
def _feld(von, **o): return {"t": "feld", "von": von, **o}


_S, _V, _KREIS, _TEXT = _zahl(min=0), _zahl(), _ganz(-15, 15), {"t": "text"}
_INTERVALLE = _feld(_ganz(0, 255), n=12)
_KONF = _zahl(nullbar=True, optional=True)   # detector-specific confidence; may be absent (a field marked `optional` need not be present)
SPEC = {
    "noten": {"frequenz_hz": _zahl(exmin=0), "ton": _ganz(0, 127), "lautstaerke": _zahl(min=0, max=1), "start_s": _S, "anschlag_s": _S,
              "noten_dauer_s": _zahl(exmin=0), "signal_dauer_s": _S},
    "tempo": {"s": _S, "viertel": _V},
    "takte": {"zaehler": _ganz(1, 64), "nenner": {"t": "aus", "werte": (1, 2, 4, 8, 16, 32, 64)}, "s": _S, "viertel": _V},
    "stimmung": {"a4_hz": _zahl(exmin=0), "cent": _feld(_V, n=12), "grundton": _KREIS, "name": _TEXT},
    "tonarten": {"grundton": _KREIS, "intervalle": _INTERVALLE, "name": _TEXT, "s": _S, "viertel": _V, "konf": _KONF},
    "akkorde": {"grundton": _KREIS, "bass": _KREIS, "intervalle": _INTERVALLE, "name": _TEXT, "s": _S, "viertel": _V, "konf": _KONF},
    "beats": {"s": _S, "eins": {"t": "bool"}, "konf": _zahl(nullbar=True)},
    "onsets": {"s": _S, "staerke": _V},
    "lautheit": {"lufs_integriert": _zahl(nullbar=True), "true_peak_db": _zahl(nullbar=True), "lufs_je_takt": _feld(_zahl(nullbar=True))},
    "kurve": {"sr": _ganz(1), "hop": _ganz(1), "f0_ct": _feld(_V, min=1, max=MAX_KURVE_FRAMES), "konf": _feld(_V, min=1, max=MAX_KURVE_FRAMES)},
    "abschnitte": {"name": _TEXT, "von_s": _S, "bis_s": _S, "von_viertel": _V, "bis_viertel": _V},
    "groove": {"swing": _V, "versatz_ms": _feld(_V, n=16)},
}


def _text(f):
    return None if f is None else f"{f[0]}: {f[1]}"


def _ist_objekt(x): return isinstance(x, dict)
def _ist_zahl(x): return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)
def _ist_ganz(x): return _ist_zahl(x) and float(x).is_integer()


def _wert_fehler(typ, w, pfad):
    t = typ["t"]
    if t == "zahl":
        if w is None and typ.get("nullbar"):
            return None
        oder = " or null" if typ.get("nullbar") else ""
        if not _ist_zahl(w):
            return ("eintrag", f"{pfad} must be a finite number{oder}")
        if typ.get("min") is not None and w < typ["min"]:
            return ("eintrag", f"{pfad} must be at least {typ['min']}")
        if typ.get("exmin") is not None and w <= typ["exmin"]:
            return ("eintrag", f"{pfad} must be greater than {typ['exmin']}")
        if typ.get("max") is not None and w > typ["max"]:
            return ("eintrag", f"{pfad} must be at most {typ['max']}")
        return None
    if t == "ganz":
        if not _ist_ganz(w):
            return ("eintrag", f"{pfad} must be an integer")
        if typ.get("min") is not None and w < typ["min"]:
            return ("eintrag", f"{pfad} must be at least {typ['min']}")
        if typ.get("max") is not None and w > typ["max"]:
            return ("eintrag", f"{pfad} must be at most {typ['max']}")
        return None
    if t == "bool":
        return None if isinstance(w, bool) else ("eintrag", f"{pfad} must be a boolean")
    if t == "text":
        return None if isinstance(w, str) else ("eintrag", f"{pfad} must be a string")
    if t == "aus":
        return None if _ist_zahl(w) and w in typ["werte"] else ("eintrag", f"{pfad} must be one of {', '.join(str(v) for v in typ['werte'])}")
    # feld
    if not isinstance(w, list):
        return ("eintrag", f"{pfad} must be an array")
    if typ.get("n") is not None and len(w) != typ["n"]:
        return ("feldlaenge", f"{pfad} must have exactly {typ['n']} entries, not {len(w)}")
    if typ.get("min") is not None and len(w) < typ["min"]:
        return ("eintrag", f"{pfad} must have at least {typ['min']} entries")
    if typ.get("max") is not None and len(w) > typ["max"]:
        return ("feld_zu_lang", f"{pfad} must have at most {typ['max']} entries, not {len(w)}")
    for i, v in enumerate(w):
        f = _wert_fehler(typ["von"], v, f"{pfad}[{i}]")
        if f:
            return f
    return None


def position(art: str, e: dict) -> float:
    """Position of an entry on the source axis in seconds (what the merge cuts on)."""
    return e["start_s"] if art == "noten" else e["von_s"] if art == "abschnitte" else e["s"]


# grade rule of an entry: the grades its layer may carry, the rule that refuses another one, and whether the grade is mandatory
_REGEL_ERKANNT = (("initial", "erkannt"), "grad_erkannt", False)
_REGEL_STUECK = (("justiert", "bestaetigt"), "stueck_grad", False)
_REGEL_VERSCHMOLZEN = (GRADE, "eintrag", True)


def _eintrag_fehler(art, e, pfad, regel):
    if not _ist_objekt(e):
        return ("eintrag", f"{pfad} must be an object")
    spec = SPEC[art]
    for k in e:
        if k not in spec and k != "grad":
            return ("eintrag", f'{pfad}: unknown field "{k}"')
    for k, typ in spec.items():
        if k not in e and not typ.get("optional"):
            return ("eintrag", f'{pfad}: missing field "{k}"')
    erlaubt, code, verlangt = regel
    if "grad" in e:
        if not (isinstance(e["grad"], str) and e["grad"] in GRADE):
            return ("eintrag", f"{pfad}.grad must be one of {', '.join(GRADE)}")
        if e["grad"] not in erlaubt:
            return (code, f'{pfad}.grad "{e["grad"]}" is not allowed here (allowed: {", ".join(erlaubt)})')
    elif verlangt:
        return ("eintrag", f'{pfad}: missing field "grad"')
    for k, typ in spec.items():
        if k not in e:
            continue
        f = _wert_fehler(typ, e[k], f"{pfad}.{k}")
        if f:
            return f
    if art == "kurve" and len(e["f0_ct"]) != len(e["konf"]):
        return ("kurve_laenge", f"{pfad}: f0_ct and konf must have the same length")
    if art == "abschnitte" and not e["bis_s"] > e["von_s"]:
        return ("abschnitt_spanne", f"{pfad}: bis_s must be greater than von_s")
    return None


def _liste_fehler(art, liste, pfad, regel):
    """Entries one by one, then the order: positions strictly increasing."""
    for i, e in enumerate(liste):
        f = _eintrag_fehler(art, e, f"{pfad}[{i}]", regel)
        if f:
            return f
    if art not in EINZELWERT_ARTEN:
        for i in range(1, len(liste)):
            if not position(art, liste[i]) > position(art, liste[i - 1]):
                return ("reihenfolge", f"{pfad}[{i}]: positions must be strictly increasing")
    return None


def _schluessel_fehler(x, pflicht, frei, pfad):
    for k in x:
        if k not in pflicht and k not in frei:
            return ("eigenschaft", f'{pfad}unknown property "{k}"')
    for k in pflicht:
        if k not in x:
            return ("eigenschaft", f'{pfad}missing property "{k}"')
    return None


def _bereich_gueltig(b):
    return isinstance(b, list) and len(b) == 2 and _ist_zahl(b[0]) and _ist_zahl(b[1]) and b[0] >= 0 and b[0] < b[1]


def _art_von(x):
    return isinstance(x, str) and x in ARTEN


def _umschlag_fehler(x, verschmolzen):
    if not _ist_objekt(x):
        return ("form", "the envelope must be an object")
    if x.get("format") != FORMAT:
        return ("format", f'format must be "{FORMAT}"')
    if not _art_von(x.get("art")):
        return ("art_unbekannt", f'unknown kind "{x.get("art")}"')
    art = x["art"]
    if not verschmolzen and "geerbt" in x:
        return ("geerbt_gespeichert", "geerbt exists only in a merged answer and is never stored in a file")
    f0 = _schluessel_fehler(x, ("format", "art", "quelle_sha", "ara", "erzeuger", "grad", "erzeugt", "eintraege"),
                            ("bereich", "korrigiert", "geerbt") if verschmolzen else ("bereich",), "")
    if f0:
        return f0
    if not (isinstance(x["quelle_sha"], str) and _SHA.fullmatch(x["quelle_sha"])):
        return ("quelle_sha", "quelle_sha must be 64 lower-case hex characters")
    if x["ara"] is not (art in ARA_ARTEN):
        return ("ara_flag", f"ara must be {'true' if art in ARA_ARTEN else 'false'} for kind {art}")
    ez = x["erzeuger"]
    if (not _ist_objekt(ez) or _schluessel_fehler(ez, ("name", "version"), (), "") or not isinstance(ez["name"], str) or not ez["name"]
            or not isinstance(ez["version"], str) or not ez["version"]):
        return ("erzeuger", "erzeuger must be {name, version} with two non-empty strings")
    if not (isinstance(x["grad"], str) and x["grad"] in GRADE):
        return ("grad", f"grad must be one of {', '.join(GRADE)}")
    if not verschmolzen and x["grad"] not in _REGEL_ERKANNT[0]:
        return ("grad_erkannt", "a detected layer carries only the grades initial and erkannt")
    if not (isinstance(x["erzeugt"], str) and _ZEIT.fullmatch(x["erzeugt"])):
        return ("erzeugt", "erzeugt must be ISO 8601 UTC like 2026-12-02T08:00:00Z")
    if verschmolzen and "korrigiert" in x and not (_ist_ganz(x["korrigiert"]) and x["korrigiert"] >= 0):
        return ("korrigiert", "korrigiert must be an integer of at least 0")
    if "geerbt" in x and not (isinstance(x["geerbt"], str) and _SHA.fullmatch(x["geerbt"])):
        return ("geerbt", "geerbt must be 64 lower-case hex characters")
    if "bereich" in x and not _bereich_gueltig(x["bereich"]):
        return ("bereich", "bereich must be [a_s, b_s] with 0 <= a_s < b_s")
    if not isinstance(x["eintraege"], list):
        return ("eintraege", "eintraege must be an array")
    n = len(x["eintraege"])
    if verschmolzen:
        if art in EINZELWERT_ARTEN and n > 1:
            return ("einzelwert_anzahl", f"kind {art} holds one value, not {n}")
    elif x["grad"] == "initial":
        if n != 0:
            return ("initial_nicht_leer", "grade initial means nothing was found: eintraege must be empty")
    elif art == "tempo" and n < 2:
        return ("tempo_zu_kurz", "tempo needs at least two entries")
    elif art in EINZELWERT_ARTEN and n != 1:
        return ("einzelwert_anzahl", f"kind {art} holds exactly one value, not {n}")
    elif n == 0:
        return ("erkannt_leer", "grade erkannt needs entries (grade initial with an empty list says nothing was found)")
    return _liste_fehler(art, x["eintraege"], "eintraege", _REGEL_VERSCHMOLZEN if verschmolzen else _REGEL_ERKANNT)


def pruefe_umschlag(x):
    """A detected layer (`<art>.json`): None when valid, else `<code>: <text>`."""
    return _text(_umschlag_fehler(x, False))


def pruefe_verschmolzen(x):
    """The merged answer of a read: every grade allowed, every entry carries its grade, `korrigiert` allowed."""
    return _text(_umschlag_fehler(x, True))


def _stueck_fehler(art, s, pfad):
    if not _ist_objekt(s):
        return ("form", f"{pfad} must be an object")
    f0 = _schluessel_fehler(s, ("bereich", "achse", "grad", "von", "zeit", "eintraege"), (), f"{pfad}: ")
    if f0:
        return f0
    if s["achse"] != "s":
        return ("achse", f'{pfad}.achse must be "s" (corrections are tied to source seconds)')
    if s["grad"] not in ("justiert", "bestaetigt"):
        return ("stueck_grad", f"{pfad}.grad must be justiert or bestaetigt")
    if not isinstance(s["von"], str) or len(s["von"]) < 1 or len(s["von"]) > MAX_VON:
        return ("von", f"{pfad}.von must be a string of 1 to {MAX_VON} characters")
    if not (isinstance(s["zeit"], str) and _ZEIT.fullmatch(s["zeit"])):
        return ("zeit", f"{pfad}.zeit must be ISO 8601 UTC like 2026-12-02T08:00:00Z")
    einzel = art in EINZELWERT_ARTEN
    if einzel:
        if s["bereich"] is not None:
            return ("bereich_einzelwert", f"{pfad}.bereich must be null for the single-value kind {art}")
    elif not _bereich_gueltig(s["bereich"]):
        return ("bereich", f"{pfad}.bereich must be [von_s, bis_s] with 0 <= von_s < bis_s")
    if not isinstance(s["eintraege"], list):
        return ("eintraege", f"{pfad}.eintraege must be an array")
    if einzel and len(s["eintraege"]) != 1:
        return ("einzelwert_anzahl", f"{pfad}: kind {art} holds exactly one value, not {len(s['eintraege'])}")
    f1 = _liste_fehler(art, s["eintraege"], f"{pfad}.eintraege", _REGEL_STUECK)
    if f1:
        return f1
    if not einzel:
        von, bis = s["bereich"]
        for i, e in enumerate(s["eintraege"]):
            p = position(art, e)
            if not (von <= p < bis):
                return ("stueck_ausserhalb", f"{pfad}.eintraege[{i}]: position {p} lies outside [{von}, {bis})")
    return None


def pruefe_stueck(art, s):
    """One correction piece of kind `art` (the door of the correction path checks a piece before it is written)."""
    return _text(_stueck_fehler(art, s, "stueck")) if _art_von(art) else "art_unbekannt: unknown kind"


def pruefe_korrektur(x):
    """A correction overlay (`<art>.korrektur.json`)."""
    if not _ist_objekt(x):
        return "form: the overlay must be an object"
    if x.get("format") != KORREKTUR_FORMAT:
        return f'format: format must be "{KORREKTUR_FORMAT}"'
    if not _art_von(x.get("art")):
        return f'art_unbekannt: unknown kind "{x.get("art")}"'
    f0 = _schluessel_fehler(x, ("format", "art", "quelle_sha", "stuecke"), (), "")
    if f0:
        return _text(f0)
    if not (isinstance(x["quelle_sha"], str) and _SHA.fullmatch(x["quelle_sha"])):
        return "quelle_sha: quelle_sha must be 64 lower-case hex characters"
    if not isinstance(x["stuecke"], list):
        return "stuecke: stuecke must be an array"
    for i, s in enumerate(x["stuecke"]):
        f = _stueck_fehler(x["art"], s, f"stuecke[{i}]")
        if f:
            return _text(f)
    return None


ABGELEITET_ARTEN = ("stem",)   # slice 2: only stems link back to their mix
MAX_ABGELEITET_NAME = 32


def pruefe_abgeleitet(x):
    """The `abgeleitet_von` link of a source record: None or {sha, art: "stem", name?}."""
    if x is None:
        return None
    if not _ist_objekt(x):
        return "abgeleitet_von: abgeleitet_von must be null or an object {sha, art, name?}"
    f0 = _schluessel_fehler(x, ("sha", "art"), ("name",), "abgeleitet_von ")
    if f0:
        return _text(("abgeleitet_von", f0[1]))
    if not (isinstance(x["sha"], str) and _SHA.fullmatch(x["sha"])):
        return "abgeleitet_von: abgeleitet_von.sha must be 64 lower-case hex characters"
    if x["art"] not in ABGELEITET_ARTEN:
        return f"abgeleitet_von: abgeleitet_von.art must be one of {', '.join(ABGELEITET_ARTEN)}"
    if "name" in x and not (isinstance(x["name"], str) and 1 <= len(x["name"]) <= MAX_ABGELEITET_NAME):
        return f"abgeleitet_von: abgeleitet_von.name must be a string of 1 to {MAX_ABGELEITET_NAME} characters"
    return None


def pruefe_quelle(x):
    """The source record (`quelle.json`)."""
    if not _ist_objekt(x):
        return "form: the source record must be an object"
    if x.get("format") != QUELLE_FORMAT:
        return f'format: format must be "{QUELLE_FORMAT}"'
    f0 = _schluessel_fehler(x, ("format", "sha", "frames", "sr", "kanaele", "erster_pfad", "gesehen", "abgeleitet_von"), (), "")
    if f0:
        return _text(f0)
    if not (isinstance(x["sha"], str) and _SHA.fullmatch(x["sha"])):
        return "quelle_sha: sha must be 64 lower-case hex characters"
    for k, mn in (("frames", 0), ("sr", 1), ("kanaele", 1)):
        if not _ist_ganz(x[k]) or x[k] < mn:
            return f"quelle_feld: {k} must be an integer of at least {mn}"
    if not isinstance(x["erster_pfad"], str):
        return "quelle_feld: erster_pfad must be a string"
    if not (isinstance(x["gesehen"], str) and _ZEIT.fullmatch(x["gesehen"])):
        return "zeit: gesehen must be ISO 8601 UTC like 2026-12-02T08:00:00Z"
    return pruefe_abgeleitet(x["abgeleitet_von"])


def achse_von(art):
    """The axis a correction range of this kind is written on: always 's'; single-value kinds have no range (None)."""
    return None if art in EINZELWERT_ARTEN else "s"


def niedrigster_grad(g):
    """The lowest grade of a non-empty list (initial < erkannt < justiert < bestaetigt)."""
    g = list(g)
    if not g:
        raise ValueError("niedrigster_grad needs at least one grade")
    return min(g, key=lambda x: _RANG[x])


def verschmelze(erkannt, korrektur):
    """The read: detected entries (each gets its own grade or the object's), then each piece in file order cuts [von, bis) out of the list and inserts its
    entries with the piece's grade (the later piece wins in an overlap; a single-value piece replaces everything); sorted by position (stable). The grade is
    the lowest of the entries (of the pieces when no entry is left, else of the detected object); `erzeuger` and `erzeugt` are the detected layer's,
    `korrigiert` the number of pieces. Without a detected layer the producer is {korrektur, 1} and `erzeugt` that of the last piece. Nothing known (no
    layer, or only an overlay without pieces) gives None. Inputs are not changed; they must have passed the checks."""
    stuecke = korrektur["stuecke"] if korrektur else []
    if not erkannt and not stuecke:
        return None
    basis = erkannt or korrektur
    if erkannt and korrektur:
        if korrektur["quelle_sha"] != erkannt["quelle_sha"]:
            raise ValueError("verschmelze: the layers belong to different sources (sha)")
        if korrektur["art"] != erkannt["art"]:
            raise ValueError("verschmelze: the layers are of different kinds (art)")
    art = basis["art"]
    liste = [{**copy.deepcopy(e), "grad": e.get("grad", erkannt["grad"])} for e in erkannt["eintraege"]] if erkannt else []
    for st in stuecke:
        neu = [{**copy.deepcopy(e), "grad": st["grad"]} for e in st["eintraege"]]
        if st["bereich"] is None:
            liste = neu
        else:
            von, bis = st["bereich"]
            liste = [e for e in liste if not (von <= position(art, e) < bis)] + neu
    if art not in EINZELWERT_ARTEN:   # single-value kinds have no position
        liste.sort(key=lambda e: position(art, e))
    if liste:
        grad = niedrigster_grad(e["grad"] for e in liste)
    elif stuecke:
        grad = niedrigster_grad(s["grad"] for s in stuecke)
    else:
        grad = erkannt["grad"]
    r = {"format": FORMAT, "art": art, "quelle_sha": basis["quelle_sha"], "ara": art in ARA_ARTEN,
         "erzeuger": dict(erkannt["erzeuger"]) if erkannt else {"name": "korrektur", "version": "1"},
         "grad": grad, "erzeugt": erkannt["erzeugt"] if erkannt else stuecke[-1]["zeit"], "eintraege": liste, "korrigiert": len(stuecke)}
    if erkannt and erkannt.get("bereich"):
        r["bereich"] = list(erkannt["bereich"])
    return r
