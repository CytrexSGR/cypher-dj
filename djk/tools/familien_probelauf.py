#!/usr/bin/env python3
"""familien_probelauf.py: dry run of a family vocabulary extension for the one-shots of the catalogue. Writes no tag and no catalogue.

Usage: familien_probelauf.py --katalog katalog.sqlite [--json] [--probe-datei FILE] [--probe N]
(--katalog defaults to $CYPHERDJ_KATALOG.)

Takes the one-shots of katalog.sqlite that have no `instrument` and asks, per added token, how many of them an extension of the closed
vocabulary (bibliothek/features.py INSTRUMENTE) would give a family. The matching follows the repo rule: file name tokens first, then the
folders, innermost first, first hit wins; the scope is the path BELOW the pack folder (of the repo rule it agrees best with the production
catalogue, see `abgleich_repo_regel`). Three waves of tokens: 1 = the tokens the study KARTE-KLANG names (shaker, triangle, noise, vocoder,
guitar, voice words), 2 = tokens that the most frequent unmatched words of the first run suggest (bells, hand percussion, strings, winds),
3 = the coarse VCSL folder families (folder names only, below every other token). The answer lists
  - the rows the repo vocabulary alone would already tag (the production builder is not the repo builder: a gap that is not a vocabulary one),
  - per added token: `neu` (first match) and `irgendwo` (the token occurs in the scope of a row nobody else claimed),
  - the 40 most frequent tokens that stay unmatched, and a sample of proposed tags (file, family, token, wave, where it matched).
The catalogue is opened read only; the sample goes to --probe-datei (refused for a *.sqlite name or the catalogue itself)."""
import argparse
import collections
import json
import os
import random
import sqlite3
import sys
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from bibliothek.features import _instrument  # noqa: E402  the repo rule, imported and not copied
from bibliothek.typ_regel import token  # noqa: E402

FAMILIEN_REPO = frozenset(("bass chord clap crash cymbal fill fx hihat kick lead organ pad perc piano ride rim snare synth tom vocal").split())
WELLEN = (1, 2, 3)
SEED = 27


def _w(welle: int, familie: str, *worte: str) -> dict:
    return {w: (familie, welle) for w in worte}


VOKABULAR: dict[str, tuple[str, int]] = {
    **_w(1, "shaker", "shaker", "shakers", "shake", "shakes"),
    **_w(1, "triangle", "triangle", "triangles"),
    **_w(1, "noise", "noise", "noises"),
    **_w(1, "vocoder", "vocoder"),
    **_w(1, "guitar", "guitar", "guitars", "gtr"),
    **_w(1, "vocal", "voice", "voices", "choir", "aah", "ooh", "eeh", "speech", "spoken", "whisper", "singer", "talk"),
    **_w(2, "shaker", "cabasa", "maracas", "maraca"),
    **_w(2, "bell", "bell", "bells", "chime", "chimes", "glockenspiel"),
    **_w(2, "cymbal", "gong"),
    **_w(2, "perc", "cowbell", "conga", "bongo", "clave", "tambourine", "tamb", "guiro"),
    **_w(2, "tom", "timpani"),
    **_w(2, "strings", "cello", "violin", "viola", "strings", "harp"),
    **_w(2, "piano", "harpsichord"),
    **_w(2, "wind", "brass", "trumpet", "trombone", "sax", "saxophone", "flute", "harmonica", "clarinet"),
    **_w(3, "perc", "membranophones", "idiophones"),
    **_w(3, "wind", "aerophones"),
    **_w(3, "strings", "chordophones", "zithers"),
}


def unter_pack(pfad: str, pack: str | None) -> str:
    """The path below the pack folder; without a findable pack folder the last two parts."""
    teile = pfad.split("/")
    if pack and pack in teile[:-1]:
        return "/".join(teile[teile.index(pack) + 1:])
    return "/".join(t for t in teile[-2:] if t)


def _stufen(rel: str) -> list[tuple[str, list[str]]]:
    teile = rel.split("/")
    return [("name", token(os.path.splitext(teile[-1])[0])), *(("folder", token(o)) for o in reversed(teile[:-1]))]


def familie_aus(rel: str, waves=frozenset(WELLEN)):
    """(family, token, wave, where) for the first token that gives a family, else None. The repo vocabulary comes first
    (token None, wave and where "repo"); then the added tokens of wave 1 and 2 in the order file name, folders innermost first;
    then the coarse folder families of wave 3 (folders only)."""
    if (v := _instrument(rel)):
        return (v, None, "repo", "repo")
    stufen = _stufen(rel)
    for wo, toks in stufen:
        for t in toks:
            e = VOKABULAR.get(t)
            if e and e[1] in waves and e[1] < 3:
                return (e[0], t, e[1], wo)
    if 3 in waves:
        for wo, toks in stufen[1:]:
            for t in toks:
                e = VOKABULAR.get(t)
                if e and e[1] == 3:
                    return (e[0], t, 3, wo)
    return None


def oeffne(pfad) -> sqlite3.Connection:
    con = sqlite3.connect(f"file:{quote(str(pfad))}?mode=ro", uri=True)
    con.execute("PRAGMA query_only=1")
    return con


def _prozent(n: int, von: int) -> float:
    return round(100 * n / von, 1) if von else 0.0


def _stichprobe(treffer: list, n: int) -> list:
    """n proposals, one family after the other round robin (a small family appears in full), seeded shuffle inside a family."""
    je = collections.defaultdict(list)
    for t in sorted(treffer, key=lambda t: (t["familie"], t["datei"])):
        je[t["familie"]].append(t)
    rnd = random.Random(SEED)
    for l in je.values():
        rnd.shuffle(l)
    out = []
    while len(out) < n and any(je.values()):
        for fam in sorted(je):
            if je[fam] and len(out) < n:
                out.append(je[fam].pop())
    return out


def probelauf(katalog, probe: int = 0, abgleich_jeder: int = 4) -> dict:
    con = oeffne(katalog)
    try:
        zeilen = con.execute("SELECT id, pack, pfad, instrument FROM katalog WHERE typ = 'oneshot'").fetchall()
    finally:
        con.close()
    ohne = [(p, pk) for _, pk, p, i in zeilen if not i]
    repo_fam, ext_fam, ext_je_token, irgendwo = collections.Counter(), collections.Counter(), collections.Counter(), collections.Counter()
    je_welle = {"1": 0, "1+2": 0, "1+2+3": 0}
    repo_n = ext_n = 0
    treffer, offen = [], []
    ungedeckt_tokens = collections.defaultdict(lambda: [0, 0, 0])
    for pfad, pack in ohne:
        rel = unter_pack(pfad, pack)
        f = familie_aus(rel)
        if f is not None and f[2] == "repo":
            repo_n += 1
            repo_fam[f[0]] += 1
            continue
        stufen = _stufen(rel)
        for t in {t for wo, toks in stufen for t in toks if t in VOKABULAR and not (wo == "name" and VOKABULAR[t][1] == 3)}:
            irgendwo[t] += 1
        if f is None:
            offen.append(stufen)
            continue
        ext_n += 1
        ext_fam[f[0]] += 1
        ext_je_token[f[1]] += 1
        treffer.append({"datei": pfad, "familie": f[0], "token": f[1], "welle": f[2], "wo": f[3]})
        for name, waves in (("1", {1}), ("1+2", {1, 2}), ("1+2+3", {1, 2, 3})):
            if familie_aus(rel, frozenset(waves)) is not None:
                je_welle[name] += 1
    for stufen in offen:
        gesehen: dict[str, set] = collections.defaultdict(set)
        for wo, toks in stufen:
            for t in toks:
                if len(t) > 1 and not t.isdigit():
                    gesehen[t].add(wo)
        for t, wos in gesehen.items():
            e = ungedeckt_tokens[t]
            e[0] += 1
            e[1] += "name" in wos
            e[2] += "folder" in wos
    top = sorted(ungedeckt_tokens.items(), key=lambda kv: (-kv[1][0], kv[0]))[:40]
    tokens = [{"token": t, "familie": fam, "welle": w, "neu": ext_je_token[t], "irgendwo": irgendwo[t]} for t, (fam, w) in VOKABULAR.items()]
    tokens.sort(key=lambda e: (-e["neu"], -e["irgendwo"], e["token"]))
    # agreement of the repo rule (same scope) with the rows the catalogue has tagged: how far the production rule is the repo rule
    ab = {"geprueft": 0, "gleich": 0, "repo_kennt_nichts": 0, "anderer_wert": 0, "jede": abgleich_jeder}
    for (id_, pk, p, ins) in zeilen:
        if not ins or id_ % abgleich_jeder:
            continue
        v = _instrument(unter_pack(p, pk))
        ab["geprueft"] += 1
        ab["gleich" if v == ins else "repo_kennt_nichts" if v is None else "anderer_wert"] += 1
    r = {
        "einzelsounds": len(zeilen), "ohne_instrument": len(ohne), "anteil_ohne_instrument_prozent": _prozent(len(ohne), len(zeilen)),
        "bereich": "path below the pack folder (file name tokens first, then folders innermost first)",
        "repo_vokabular": {"gedeckt": repo_n, "anteil_prozent": _prozent(repo_n, len(ohne)), "familien": dict(repo_fam.most_common())},
        "erweiterung": {"gedeckt": ext_n, "anteil_prozent": _prozent(ext_n, len(ohne)), "je_welle": je_welle,
                        "neue_familien": sorted(f for f in ext_fam if f not in FAMILIEN_REPO)},
        "gedeckt_gesamt": repo_n + ext_n, "unabgedeckt": len(offen),
        "familien": dict(ext_fam.most_common()),
        "tokens": tokens,
        "unabgedeckte_tokens": [{"token": t, "zeilen": n, "im_namen": nm, "im_ordner": fo} for t, (n, nm, fo) in top],
        "abgleich_repo_regel": ab,
    }
    if probe:
        r["probe"] = _stichprobe(treffer, probe)
    return r


def text(r: dict) -> str:
    z = [f"one-shots: {r['einzelsounds']}",
         f"one-shots without instrument: {r['ohne_instrument']} ({r['anteil_ohne_instrument_prozent']} percent of all)",
         f"  the repo vocabulary alone would tag: {r['repo_vokabular']['gedeckt']} ({r['repo_vokabular']['anteil_prozent']} percent of them)",
         f"  covered by the extension: {r['erweiterung']['gedeckt']} ({r['erweiterung']['anteil_prozent']} percent), "
         f"by wave {', '.join(f'{k}: {v}' for k, v in r['erweiterung']['je_welle'].items())}",
         f"  covered in all: {r['gedeckt_gesamt']}, left without a family: {r['unabgedeckt']}",
         "families of the extension: " + ", ".join(f"{k} {v}" for k, v in r["familien"].items()) + f" (new: {', '.join(r['erweiterung']['neue_familien']) or 'none'})",
         "", "token        family     wave  first  anywhere"]
    z += [f"{t['token']:<12} {t['familie']:<10} {t['welle']:<5} {t['neu']:<6} {t['irgendwo']}" for t in r["tokens"]]
    a = r["abgleich_repo_regel"]
    z += ["", "most frequent tokens that stay unmatched (rows, in file name, in folder):"]
    z += [f"  {t['token']:<16} {t['zeilen']:<6} {t['im_namen']:<6} {t['im_ordner']}" for t in r["unabgedeckte_tokens"]]
    z += ["", f"repo rule against the {a['geprueft']} tagged rows checked (every {a['jede']}th): same {a['gleich']}, repo finds nothing {a['repo_kennt_nichts']}, other value {a['anderer_wert']}"]
    return "\n".join(z)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Dry run of a family vocabulary extension (read only).")
    ap.add_argument("--katalog", default=os.environ.get("CYPHERDJ_KATALOG"), help="katalog.sqlite (default $CYPHERDJ_KATALOG)")
    ap.add_argument("--json", action="store_true", help="print the JSON instead of the text")
    ap.add_argument("--probe-datei", metavar="FILE", help="write the sample of proposed tags here (TSV)")
    ap.add_argument("--probe", type=int, default=50, help="size of the sample (default 50)")
    a = ap.parse_args(argv)
    if not a.katalog or not Path(a.katalog).is_file():
        print(f"familien_probelauf: no catalogue: {a.katalog}", file=sys.stderr)
        return 2
    if a.probe_datei:
        ziel = Path(a.probe_datei).resolve()
        if ziel.suffix == ".sqlite" or ziel == Path(a.katalog).resolve():
            print(f"familien_probelauf: --probe-datei {a.probe_datei}: never a sqlite file or the catalogue", file=sys.stderr)
            return 2
    r = probelauf(a.katalog, probe=a.probe if a.probe_datei else 0)
    if a.probe_datei:
        ziel.parent.mkdir(parents=True, exist_ok=True)
        rows = ["file\tfamily\ttoken\twave\twhere"] + [f"{p['datei']}\t{p['familie']}\t{p['token']}\t{p['welle']}\t{p['wo']}" for p in r.pop("probe")]
        ziel.write_text("\n".join(rows) + "\n")
    print(json.dumps(r, indent=1, ensure_ascii=False) if a.json else text(r))
    return 0


if __name__ == "__main__":
    sys.exit(main())
