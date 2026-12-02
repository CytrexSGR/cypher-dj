"""The access layer of the workshop (slice 1, task 5; spec C5 and C7): the one door through which detected layers and correction overlays are read
and written from Python. Reads answer the merged view (`verschmelze`, quarter fields recomputed from the merged `tempo`) or one layer as stored;
producers write only `<art>.json` with grade initial or erkannt; corrections go only into `<art>.korrektur.json` through `schreibe_korrektur` /
`nimm_zurueck`. Every write runs inside the per-source lock of the store (shared with the TypeScript twin). Errors are `InhaltFehler` with the
rule code of the contract as `code`. TypeScript twin: djk/ui/inhalt/zugang.ts. Text of the contract: djk/contract/inhalt.md.

All functions take the full sha256 (the doors resolve prefixes) and an optional `wurzel` (store folder; default: the storage table's `inhalt`).
"""
from __future__ import annotations

from datetime import datetime, timezone

from . import storage as _ablage
from . import envelope as _u
from .storage import InhaltFehler
from .time import viertel_neu_berechnen

# the kinds that already have a producer in slice 1 (what the analysis job asks for)
ERZEUGTE_ARTEN = ("tempo", "beats", "takte", "tonarten", "stimmung", "lautheit", "akkorde", "onsets", "noten", "kurve")


def _jetzt() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _aus_pruefung(r: str) -> InhaltFehler:
    """Split a check result "<code>: <text>"."""
    code, sep, text = r.partition(": ")
    return InhaltFehler(code, text) if sep and code else InhaltFehler("form", r)


def _art(art) -> str:
    if not isinstance(art, str) or art not in _u.ARTEN:
        raise InhaltFehler("art_unbekannt", f'unknown kind "{art}"')
    return art


def _datei(art: str) -> str:
    return f"{art}.json"


def _korrektur_datei(art: str) -> str:
    return f"{art}.korrektur.json"


def _gleicher_bereich(a, b) -> bool:
    if a is None or b is None:
        return a is None and b is None
    return a[0] == b[0] and a[1] == b[1]


def _lese_erkannt(sha: str, art: str, wurzel):
    x = _ablage.lies_datei(sha, _datei(art), wurzel)
    if x is None:
        return None
    f = _u.pruefe_umschlag(x)
    if f:
        raise InhaltFehler("inhalt_defekt", f"{_datei(art)} of {sha[:16]}: {f}")
    if x["art"] != art or x["quelle_sha"] != sha:
        raise InhaltFehler("inhalt_defekt", f"{_datei(art)} of {sha[:16]} names another kind or source")
    return x


def _lese_korrektur(sha: str, art: str, wurzel):
    x = _ablage.lies_datei(sha, _korrektur_datei(art), wurzel)
    if x is None:
        return None
    f = _u.pruefe_korrektur(x)
    if f:
        raise InhaltFehler("inhalt_defekt", f"{_korrektur_datei(art)} of {sha[:16]}: {f}")
    if x["art"] != art or x["quelle_sha"] != sha:
        raise InhaltFehler("inhalt_defekt", f"{_korrektur_datei(art)} of {sha[:16]} names another kind or source")
    return x


def umschlag(art, sha, erzeuger_name, erzeuger_version, eintraege, bereich=None) -> dict:
    """A detected envelope for `schreibe_erkannt`: grade `erkannt` (`initial` when `eintraege` is empty: it ran and found nothing), `erzeugt` now.
    Not checked here; the write checks it."""
    r = {"format": _u.FORMAT, "art": art, "quelle_sha": sha, "ara": art in _u.ARA_ARTEN,
         "erzeuger": {"name": erzeuger_name, "version": erzeuger_version},
         "grad": "erkannt" if eintraege else "initial", "erzeugt": _jetzt(), "eintraege": list(eintraege)}
    if bereich is not None:
        r["bereich"] = list(bereich)
    return r


def _eltern_von(sha: str, wurzel):
    """The sha of the mix a source is a stem of (C8), or None. The record is checked like everywhere else."""
    x = _ablage.lies_datei(sha, "quelle.json", wurzel)
    if x is None:
        return None
    f = _u.pruefe_quelle(x)
    if f:
        raise InhaltFehler("inhalt_defekt", f"quelle.json of {sha[:16]}: {f}")
    return x["abgeleitet_von"]["sha"] if x["abgeleitet_von"] else None


def lies(sha: str, art: str, schicht: str | None = None, wurzel=None):
    """The merged view by default (detected layer plus overlay, quarter fields recomputed from the merged tempo), or one layer as stored
    (`schicht` "erkannt" or "korrektur"). None when nothing is known for the kind. A stem without an own detected layer of an inherited kind
    (D4) reads its mix's merged view under its own sha with `geerbt: <mix sha>`; its own overlay is applied on top of the inherited entries."""
    _art(art)
    if schicht == "erkannt":
        return _lese_erkannt(sha, art, wurzel)
    if schicht == "korrektur":
        return _lese_korrektur(sha, art, wurzel)
    if schicht is not None:
        raise InhaltFehler("schicht_unbekannt", f'unknown layer "{schicht}"')
    return _lies_verschmolzen(sha, art, wurzel, True)


def _lies_verschmolzen(sha: str, art: str, wurzel, erbe: bool):
    """`erbe` False: no link is followed (the read of the mix itself; a chain stored by hand is not followed either)."""
    basis = _lese_erkannt(sha, art, wurzel)
    korrektur = _lese_korrektur(sha, art, wurzel)
    geerbt = None
    if basis is None and erbe and art in _u.GEERBTE_ARTEN:
        eltern = _eltern_von(sha, wurzel)
        em = _lies_verschmolzen(eltern, art, wurzel, False) if eltern else None
        if eltern and em:
            basis, geerbt = {**em, "quelle_sha": sha}, eltern
    try:
        m = _u.verschmelze(basis, korrektur)
    except ValueError as e:
        raise InhaltFehler("inhalt_defekt", str(e)) from e
    if not m:
        return m
    if geerbt:
        m["geerbt"] = geerbt
    if art not in _u.VIERTEL_ARTEN:
        return m
    tempo = _lies_verschmolzen(sha, "tempo", wurzel, erbe)
    if tempo and len(tempo["eintraege"]) >= 2:
        m["eintraege"] = viertel_neu_berechnen(art, m["eintraege"], tempo["eintraege"])
    f = _u.pruefe_verschmolzen(m)
    if f:
        raise InhaltFehler("inhalt_defekt", f"merged {art} of {sha[:16]}: {f}")
    return m


def schreibe_erkannt(u: dict, wurzel=None) -> None:
    """The producer path: validates, refuses the grades justiert and bestaetigt, replaces only `<art>.json`."""
    f = _u.pruefe_umschlag(u)
    if f:
        raise _aus_pruefung(f)
    sha = u["quelle_sha"]
    with _ablage.mit_sperre(sha, wurzel):
        _ablage.schreibe_datei(sha, _datei(u["art"]), u, wurzel)


def schreibe_korrektur(sha: str, art: str, bereich, eintraege, grad: str, von: str, wurzel=None) -> dict:
    """A correction piece; a piece with an equal `bereich` is replaced (justiert becomes bestaetigt), otherwise it is appended. The replaced piece is
    removed and the new one appended, so the newest piece wins in an overlap (file order is the order of precedence). Returns {"stuecke": n}."""
    _art(art)
    _ablage.ordner_von(sha, wurzel)   # refuses a malformed sha before anything is built
    bereich = None if bereich is None else list(bereich)
    stueck = {"bereich": bereich, "achse": "s", "grad": grad, "von": von, "zeit": _jetzt(), "eintraege": list(eintraege)}
    f = _u.pruefe_stueck(art, stueck)
    if f:
        raise _aus_pruefung(f)
    with _ablage.mit_sperre(sha, wurzel):
        alt = _lese_korrektur(sha, art, wurzel)
        stuecke = [p for p in (alt["stuecke"] if alt else []) if not _gleicher_bereich(p["bereich"], bereich)]
        stuecke.append(stueck)
        _ablage.schreibe_datei(sha, _korrektur_datei(art),
                               {"format": _u.KORREKTUR_FORMAT, "art": art, "quelle_sha": sha, "stuecke": stuecke}, wurzel)
        return {"stuecke": len(stuecke)}


def nimm_zurueck(sha: str, art: str, bereich, wurzel=None) -> dict:
    """Removes the pieces with an equal range (the explicit take-back); an empty overlay file stays. Returns {"stuecke": n} (what is left)."""
    _art(art)
    _ablage.ordner_von(sha, wurzel)
    bereich = None if bereich is None else list(bereich)
    with _ablage.mit_sperre(sha, wurzel):
        alt = _lese_korrektur(sha, art, wurzel)
        if not alt:
            return {"stuecke": 0}
        stuecke = [p for p in alt["stuecke"] if not _gleicher_bereich(p["bereich"], bereich)]
        if len(stuecke) != len(alt["stuecke"]):
            _ablage.schreibe_datei(sha, _korrektur_datei(art), {**alt, "stuecke": stuecke}, wurzel)
        return {"stuecke": len(stuecke)}


def fehlt(sha: str, arten, wurzel=None) -> list:
    """The kinds of the list that have neither a detected layer nor a correction piece (an inherited kind of a stem counts as present)."""
    aus = []
    for art in arten:
        _art(art)
        k = _lese_korrektur(sha, art, wurzel)
        if (not _lese_erkannt(sha, art, wurzel) and not (k and k["stuecke"])
                and not (art in _u.GEERBTE_ARTEN and _lies_verschmolzen(sha, art, wurzel, True))):
            aus.append(art)
    return aus


def zusammenfassung(sha: str, wurzel=None) -> dict:
    """{quelle_sha, quelle (quelle.json or None), arten: {art: {grad, erzeuger, eintraege, korrigiert}}} for the kinds that are known."""
    q = _ablage.lies_datei(sha, "quelle.json", wurzel)
    if q is not None:
        f = _u.pruefe_quelle(q)
        if f:
            raise InhaltFehler("inhalt_defekt", f"quelle.json of {sha[:16]}: {f}")
    arten = {}
    for art in _u.ARTEN:
        m = lies(sha, art, wurzel=wurzel)
        if m:
            arten[art] = {"grad": m["grad"], "erzeuger": m["erzeuger"], "eintraege": len(m["eintraege"]), "korrigiert": m.get("korrigiert", 0)}
            if m.get("geerbt"):
                arten[art]["geerbt"] = m["geerbt"]
    return {"quelle_sha": sha, "quelle": q, "arten": arten}
