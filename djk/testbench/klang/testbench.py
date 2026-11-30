#!/usr/bin/env python3
"""Sound test bench (klang): renders the drum voices of our kits offline and measures them against documented target values.

    testbench.py geraet style-808|style-909 [--renderer PATH] [--aus DIR] [--keep-wav]
    testbench.py referenz fischer|lib-a|lib-b|lib-c [--aus DIR]

`geraet` renders every condition of knopf_karte.json (one hit per file, velocity 0.9, accent conditions 1.0) with the
render_kit example, measures it with measure.py, compares it with sollwerte.json and writes DIR/<device>.json (all measured
numbers, pass or fail per check) and DIR/<device>.md. `referenz` measures sample folders with the same functions (internal
use only, the audio is never copied) to show how close each pack is to the service-note values.
"""
from __future__ import annotations

import argparse
import datetime
import json
import math
import os
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import measure as messen  # noqa: E402

REPO = HERE.parents[2]
DEFAULT_RENDERER = REPO / "djk/instruments/target/release/examples/render_kit"
MAX_PARALLEL = 2

# Where the reference packs live on this machine: a local JSON {"fischer": "/path", "lib-a": "/path", ...}, from
# $CYPHERDJ_KLANG_REFERENZEN or ~/.config/cypherdj/klang-referenzen.json. Reference audio is for internal measuring only.
REFERENZ_CONFIG = Path(os.environ.get("CYPHERDJ_KLANG_REFERENZEN") or Path.home() / ".config/cypherdj/klang-referenzen.json")


def referenz_root(pack: str) -> Path:
    try:
        roots = json.loads(REFERENZ_CONFIG.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        sys.exit(f"no reference config at {REFERENZ_CONFIG}: a JSON object pack -> folder")
    if pack not in roots:
        sys.exit(f"{REFERENZ_CONFIG} names no folder for {pack!r}")
    return Path(roots[pack])


def load_json(name: str) -> dict:
    return json.loads((HERE / name).read_text(encoding="utf-8"))


# ------------------------------------------------------------------ measuring one signal


def measure_signal(x: np.ndarray, rate: int, voice: str, analysis_by_voice: dict) -> dict:
    """All numbers of one hit: peak, decays, late fundamental, pitch sweep, spectral peaks, high-frequency share."""
    cfg = analysis_by_voice.get(voice, {})
    m: dict = {"rate": rate, "peak_dbfs": round(messen.peak_dbfs(x, rate), 3)}
    for th in (-40, -60):
        m[f"decay{-th}_ms"] = round(messen.decay_ms(x, th, rate), 1)
        m[f"decay{-th}_censored"] = messen.decay_censored(x, th, rate)
    if "f0_band" in cfg:
        m["f0_late_hz"] = round(messen.f0_late(x, rate, tuple(cfg["f0_band"])), 3)
    if "pitch" in cfg:
        p = cfg["pitch"]
        t, f = messen.pitch_track(x, rate, first_ms=p.get("first_ms", 40.0), lowpass_hz=p.get("lowpass_hz"))
        s = messen.pitch_summary(t, f, m.get("f0_late_hz", float("nan")))
        m["pitch"] = {k: (round(v, 2) if math.isfinite(v) else None) for k, v in s.items()}
        m["pitch"]["track"] = [[round(float(a), 2), round(float(b), 1)] for a, b in zip(t, f)]
    if "peaks" in cfg:
        p = cfg["peaks"]
        m["peaks"] = [[round(f, 2), round(d, 1)] for f, d in messen.spectral_peaks(
            x, rate, n=p["n"], fmin=p["fmin"], fmax=p["fmax"], win_ms=p["win_ms"])]
    hf = messen.hf_ratio_db(x, rate)
    m["hf_ratio_db"] = round(hf, 2) if math.isfinite(hf) else None
    return m


# ------------------------------------------------------------------ checks


def _num(v):
    return v is not None and isinstance(v, (int, float)) and math.isfinite(v)


def extract(check: dict, meas: dict) -> dict | None:
    """The raw numbers a check needs, or None if its measurement is missing. `meas` maps condition id to a measure dict."""
    m = meas.get(check["condition"])
    if m is None:
        return None
    q = check["quantity"]
    ref = meas.get(check["ref_condition"]) if check.get("ref_condition") else None
    if check.get("ref_condition") and ref is None:
        return None
    if q == "f0_late":
        return {"v": m.get("f0_late_hz")}
    if q == "decay_ms":
        return {"d40": m.get("decay40_ms"), "d60": m.get("decay60_ms"), "c40": m.get("decay40_censored"), "c60": m.get("decay60_censored")}
    if q == "peak_hz":
        pk = [p[0] for p in m.get("peaks", [])]
        if not pk:
            return {"v": None}
        return {"v": min(pk, key=lambda f: abs(math.log(f / check["target"]))), "all": pk}
    if q in ("level_rel", "accent_gain"):
        return {"v": round(m["peak_dbfs"] - ref["peak_dbfs"], 3)}
    if q == "pitch_peak_min":
        return {"v": (m.get("pitch") or {}).get("peak_hz")}
    if q == "pitch_back_max_ms":
        return {"v": (m.get("pitch") or {}).get("back_ms")}
    if q == "pitch_tau_ms":
        return {"v": (m.get("pitch") or {}).get("tau_ms")}
    if q == "f0_invariance":
        a, b = m.get("f0_late_hz"), ref.get("f0_late_hz")
        return {"v": (a / b - 1.0) if _num(a) and _num(b) and b else None}
    if q == "hf_ratio_max_db":
        return {"v": m.get("hf_ratio_db")}
    if q == "deterministic":
        return {"v": 1.0 if m.get("identical") else 0.0}
    raise ValueError("unknown quantity " + q)


def _tol_ok(tol: dict, target: float, v: float) -> bool:
    t = tol["type"]
    if t == "rel":
        return abs(v - target) <= tol["value"] * abs(target)
    if t == "abs":
        return abs(v - target) <= tol["value"]
    if t == "cents":
        return abs(messen.cents(v, target)) <= tol["value"]
    raise ValueError(t)


def _fmt(v, nd=1):
    return "n/a" if not _num(v) else f"{v:.{nd}f}"


def judge(check: dict, vals: dict | None) -> dict:
    """measured text, deviation text and status of one check from its raw numbers.

    Status is PASS, FAIL, INFO, N/A or WEAK. A check with `na` (the reason) is N/A whatever was measured (the measured numbers stay
    visible); a check with `weak: true` is reported as WEAK, a working target that nobody acts on."""
    out = _judge(check, vals)
    if check.get("na"):
        out["status"] = "N/A"
    elif check.get("weak") and out["status"] in ("PASS", "FAIL"):
        out["status"] = "WEAK"
    return out


def _judge(check: dict, vals: dict | None) -> dict:
    q, tol, target = check["quantity"], check["tolerance"], check["target"]
    out = {"measured": None, "deviation": None, "status": "N/A", "measured_text": "n/a", "deviation_text": "n/a"}
    if vals is None:
        return out
    if q == "decay_ms":
        d40, d60 = vals["d40"], vals["d60"]
        out["measured"] = {"d40_ms": d40, "d60_ms": d60}
        mark = lambda v, c: (">" if c else "") + _fmt(v, 0)
        out["measured_text"] = f"{mark(d40, vals.get('c40'))} / {mark(d60, vals.get('c60'))} (-40/-60 dB)"
        if not (_num(d40) and _num(d60)):
            return out
        dev = {"d40_rel": d40 / target - 1.0, "d60_rel": d60 / target - 1.0}
        out["deviation"] = dev
        out["deviation_text"] = f"{dev['d40_rel'] * 100:+.0f} % / {dev['d60_rel'] * 100:+.0f} %"
        if check.get("criterion") == "d40":  # the -40 dB time alone (hardware targets are measured on that criterion)
            ok = _tol_ok(tol, target, d40)
        else:
            ok = _tol_ok(tol, target, d40) or _tol_ok(tol, target, d60)
        out["status"] = "PASS" if ok else "FAIL"
        return out
    v = vals["v"]
    out["measured"] = v
    if not _num(v):
        return out
    nd = 3 if q == "f0_invariance" else 1
    out["measured_text"] = f"{v * 100:+.1f} %" if q == "f0_invariance" else _fmt(v, nd)
    if q == "deterministic":
        out["measured_text"] = "identical" if v == 1.0 else "differs"
        out["deviation_text"] = "-"
        out["status"] = "PASS" if v == 1.0 else "FAIL"
        return out
    t = tol["type"]
    if q == "f0_invariance":
        out["deviation"] = v
        out["deviation_text"] = f"{v * 100:+.1f} %"
        ok = abs(v) <= tol["value"]
    elif t in ("rel", "cents") and q in ("f0_late", "peak_hz"):
        rel, ct = v / target - 1.0, messen.cents(v, target)
        out["deviation"] = {"rel": rel, "cents": ct}
        out["deviation_text"] = f"{rel * 100:+.1f} % ({ct:+.0f} ct)"
        ok = _tol_ok(tol, target, v) if t != "info" else None
    elif t == "min":
        out["deviation"] = v - target
        out["deviation_text"] = f"{v - target:+.1f}"
        ok = v >= target
    elif t == "max":
        limit = tol.get("limit", target)
        out["deviation"] = v - limit
        out["deviation_text"] = f"{v - limit:+.1f}"
        ok = v <= limit
    elif t == "abs":
        out["deviation"] = v - target
        out["deviation_text"] = f"{v - target:+.2f}"
        ok = _tol_ok(tol, target, v)
    elif t == "info":
        rel, ct = v / target - 1.0, messen.cents(v, target)
        out["deviation"] = {"rel": rel, "cents": ct}
        out["deviation_text"] = f"{rel * 100:+.1f} % ({ct:+.0f} ct)"
        ok = None
    else:
        ok = _tol_ok(tol, target, v)
        out["deviation"] = v - target
        out["deviation_text"] = f"{v - target:+.2f}"
    out["status"] = "INFO" if tol["type"] == "info" else ("PASS" if ok else "FAIL")
    return out


def tol_text(check: dict) -> str:
    t = check["tolerance"]
    kind = t["type"]
    if kind == "rel":
        return f"+-{t['value'] * 100:g} %"
    if kind == "abs":
        return f"+-{t['value']:g} {check['unit']}"
    if kind == "cents":
        return f"+-{t['value']:g} ct"
    if kind == "max":
        return f"<= {t.get('limit', check['target']):g}"
    if kind == "min":
        return f">= {check['target']:g}"
    return kind


def run_checks(checks: list[dict], meas: dict) -> list[dict]:
    rows = []
    for c in checks:
        res = judge(c, extract(c, meas))
        tgt = c["target"]
        rows.append({"id": c["id"], "voice": c["voice"], "quantity": c["quantity"], "condition": c["condition"], "ref_condition": c.get("ref_condition"),
                     "condition_text": c["condition_text"], "target": tgt, "unit": c["unit"], "tolerance": tol_text(c),
                     "tolerance_source": c["tolerance_source"], "source": c["source"], "primary": c.get("primary"), "why": c.get("why"),
                     "secondary": c.get("secondary"), "na": c.get("na"), **res})
    return rows


# ------------------------------------------------------------------ markdown


def md_table(head: list[str], rows: list[list[str]]) -> list[str]:
    out = ["| " + " | ".join(head) + " |", "|" + "|".join("---" for _ in head) + "|"]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return out


def check_rows_md(rows: list[dict]) -> list[str]:
    body = []
    for r in rows:
        tgt = r["target"]
        tgt = "identical" if tgt is True else (f"{tgt:g} {r['unit']}" if isinstance(tgt, (int, float)) else str(tgt))
        sec = r.get("secondary")
        also = ", ".join(f"{k.replace('_', ' ')} {v:g}" for k, v in sec.items()) if sec else ""
        body.append([r["voice"], r["quantity"], r["condition_text"], tgt, r["tolerance"] + f" ({r['tolerance_source']}, {r['source']})",
                     (r.get("primary") or "").replace("_", " "), also, r["measured_text"], r["deviation_text"], r["status"]])
    return md_table(["voice", "quantity", "condition", "target", "tolerance", "primary", "also", "measured", "deviation", "result"], body)


def why_rows_md(rows: list[dict]) -> list[str]:
    """One line per check that carries a reason (`why`, or the `na` text of a check that is not applicable)."""
    out = []
    for r in rows:
        txt = r.get("na") or r.get("why")
        if txt:
            out.append(f"- `{r['id']}` ({r['status']}): {txt}")
    return out


def summary_line(rows: list[dict]) -> str:
    n = {s: sum(1 for r in rows if r["status"] == s) for s in ("PASS", "FAIL", "INFO", "N/A", "WEAK")}
    return f"PASS {n['PASS']}, FAIL {n['FAIL']}, INFO {n['INFO']}, N/A {n['N/A']}, WEAK {n['WEAK']}"


# ------------------------------------------------------------------ device mode


def verify_knobs(graph_path: Path, dev: dict) -> None:
    """Every knob named in the map must exist in the graph with the label the map expects; every condition knob must be listed."""
    g = json.loads(graph_path.read_text())
    nrs = {k["nr"] for k in g["knoten"] if k.get("art") == "regler"}
    names = g.get("regler_namen", {})
    listed = set()
    for role, (nr, label) in dev["knobs"].items():
        if nr not in nrs:
            raise SystemExit(f"knob {nr} ({role}) is not a regler of {graph_path.name}")
        if names.get(str(nr)) != label:
            raise SystemExit(f"knob {nr} ({role}) is labelled {names.get(str(nr))!r} in {graph_path.name}, the map expects {label!r}")
        listed.add(nr)
    for cid, c in dev["conditions"].items():
        for nr in c["knobs"]:
            if int(nr) not in listed:
                raise SystemExit(f"condition {cid}: knob {nr} is not in the knob map")


def render(renderer: Path, graph: Path, out: Path, cond: dict, hit_s: float, off_s: float) -> None:
    cmd = ["nice", "-n", "10", str(renderer), str(graph), str(out), "--hits", f"{cond['note']}@{hit_s}:{cond['velocity']}",
           "--dauer", str(round(hit_s + cond["duration_s"], 3)), "--off", str(off_s)]
    cmd += [f"{nr}={v}" for nr, v in cond["knobs"].items()]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise RuntimeError(f"render_kit failed for {out.name}: {r.stderr.strip() or r.returncode}")


def run_geraet(device: str, renderer: Path, aus: Path, keep_wav: bool) -> int:
    karte, soll = load_json("knopf_karte.json"), load_json("sollwerte.json")
    dev = karte["devices"][device]
    graph = REPO / dev["graph"]
    if not renderer.exists():
        raise SystemExit(f"renderer not found: {renderer}")
    verify_knobs(graph, dev)
    hit_s, off_s = karte["meta"]["hit_time_s"], karte["meta"]["note_off_s"]
    checks = soll["devices"][device]["checks"]
    repeat = {c["condition"] for c in checks if c["quantity"] == "deterministic"}
    aus.mkdir(parents=True, exist_ok=True)
    wavdir = Path(tempfile.mkdtemp(prefix=f"klang-{device}-", dir=aus))
    try:
        jobs = []
        for cid, c in dev["conditions"].items():
            jobs.append((cid, wavdir / f"{cid}.wav", c))
            if cid in repeat:
                jobs.append((cid + "~2", wavdir / f"{cid}~2.wav", c))
        with ThreadPoolExecutor(MAX_PARALLEL) as ex:
            list(ex.map(lambda j: render(renderer, graph, j[1], j[2], hit_s, off_s), jobs))
        meas: dict = {}
        for cid, c in dev["conditions"].items():
            x, rate = messen.read_wav(wavdir / f"{cid}.wav")
            m = measure_signal(x, rate, c["voice"], karte["analysis_by_voice"])
            if cid in repeat:
                y, _ = messen.read_wav(wavdir / f"{cid}~2.wav")
                m["identical"] = bool(np.array_equal(x, y))
            meas[cid] = m
        if keep_wav:
            shutil.copytree(wavdir, aus / f"wav-{device}", dirs_exist_ok=True)
    finally:
        shutil.rmtree(wavdir, ignore_errors=True)
    applicable = [c for c in checks if c["condition"] in dev["conditions"] or not c.get("reference_only")]
    rows = run_checks(applicable, meas)
    skipped = [c["id"] for c in checks if c not in applicable]
    result = {"device": device, "generated": datetime.datetime.now().isoformat(timespec="seconds"), "renderer": str(renderer),
              "graph": dev["graph"], "summary": summary_line(rows), "checks": rows, "not_covered": {"voices": dev["not_available"], "checks": skipped},
              "conditions": {cid: {"voice": dev["conditions"][cid]["voice"], "note": dev["conditions"][cid]["note"],
                                   "velocity": dev["conditions"][cid]["velocity"], "knobs": dev["conditions"][cid]["knobs"],
                                   "text": dev["conditions"][cid]["text"], "measured": m} for cid, m in meas.items()}}
    (aus / f"{device}.json").write_text(json.dumps(result, indent=1, ensure_ascii=False), encoding="utf-8")
    (aus / f"{device}.md").write_text(device_md(device, result, meas, dev), encoding="utf-8")
    print(f"{device}: {result['summary']}  ->  {aus / (device + '.md')}")
    return 0


def device_md(device: str, result: dict, meas: dict, dev: dict) -> str:
    ref = meas.get("bd_mid", {}).get("peak_dbfs")
    L = [f"# Sound test bench: {device}", "", f"Generated {result['generated']}. Graph `{result['graph']}`. Result: **{result['summary']}**.", "",
         "Hits: one per file, velocity 0.9 (accent proxy 1.0), 48 kHz, mono = mean of L/R. Decay columns are the time from the envelope "
         "peak to the last 1 ms block above peak-40 dB and peak-60 dB.", ""]
    fails = [r for r in result["checks"] if r["status"] == "FAIL"]
    L += ["## Failed checks", ""]
    L += md_table(["voice", "quantity", "condition", "target", "measured", "deviation"],
                  [[r["voice"], r["quantity"], r["condition_text"], f"{r['target']:g} {r['unit']}" if isinstance(r["target"], (int, float)) else r["target"],
                    r["measured_text"], r["deviation_text"]] for r in fails]) if fails else ["none"]
    L += ["", "## All checks", ""] + check_rows_md(result["checks"])
    why = why_rows_md(result["checks"])
    if why:
        L += ["", "## Why these targets", ""] + why
    if result["not_covered"]["voices"]:
        L += ["", f"Voices of the service table that this kit does not have: {', '.join(result['not_covered']['voices'])}."]
    L += ["", "## All measured conditions", ""]
    body = []
    for cid, m in meas.items():
        c = dev["conditions"][cid]
        rel = f"{m['peak_dbfs'] - ref:+.2f}" if ref is not None else "n/a"
        pk = ", ".join(f"{p[0]:.0f}" for p in m.get("peaks", []))
        body.append([cid, c["note"], c["velocity"], m["peak_dbfs"], rel, m["decay40_ms"], m["decay60_ms"], m.get("f0_late_hz", ""), pk,
                     m["hf_ratio_db"] if m["hf_ratio_db"] is not None else ""])
    L += md_table(["condition", "note", "vel", "peak dBFS", "re bd_mid dB", "decay -40 ms", "decay -60 ms", "f0 late Hz", "peaks Hz", "HF >15k dB"], body)
    bd = meas.get("bd_mid", {}).get("pitch")
    if bd:
        L += ["", f"Bass drum pitch sweep (bd_mid): peak {bd['peak_hz']} Hz at {bd['peak_ms']} ms, back within 1 semitone after {bd['back_ms']} ms, "
                  f"1/e time {bd['tau_ms']} ms (zero-crossing track, resolution half a period)."]
    return "\n".join(L) + "\n"


# ------------------------------------------------------------------ reference mode

VOICE_RULES = [
    (r"^kick|^bd", "bd"), (r"^snare|^sd", "sd"), (r"^lowtom|^lt", "lt"), (r"^midtom|^mt", "mt"), (r"^hitom|^ht", "ht"),
    (r"^lowconga|^lc", "lc"), (r"^midconga|^mc", "mc"), (r"^hiconga|^hc", "hc"), (r"^rimshot|^rs", "rs"), (r"^clave|^cl\d*$", "cl"),
    (r"^clap|^cp", "cp"), (r"^maracas|^ma", "ma"), (r"^cowbell|^cb", "cb"), (r"^cymbal|^cy", "cy"), (r"^crash", "crash"), (r"^ride", "ride"),
    (r"^closedhh|^ch", "ch"), (r"^openhh|^oh", "oh"),
]


def classify(stem: str) -> tuple[str | None, str | None]:
    """(device, voice) of a sample file name, (None, None) if it is not a plain 808/909 one-shot."""
    s = stem.lower().replace(" ", "")
    dev = "style-808" if "808" in s else "style-909" if "909" in s else None
    if re.search(r"(808|909)x", s):
        return None, None
    for pat, v in VOICE_RULES:
        if re.search(pat, s):
            return dev, v
    return dev, None


def collect_files(pack: str, karte: dict) -> list[dict]:
    ref = karte["references"][pack]
    out = []
    root = referenz_root(pack)
    if pack == "fischer":
        for cid, rel in ref["files"].items():
            p = root / rel
            if p.exists():
                out.append({"path": p, "device": "style-808", "voice": karte["devices"]["style-808"]["conditions"].get(cid, {}).get("voice") or cid.split("_")[0], "condition": cid})
        return out
    if pack == "lib-a":
        for dev, sub in ref["subdirs"].items():
            for p in sorted((root / sub).glob("*.wav")):
                if re.search(r" [a-z]\.wav$", p.name):
                    continue
                d, v = classify(p.stem)
                if v:
                    out.append({"path": p, "device": dev, "voice": v})
        return out
    if ref.get("subdir"):
        root = root / ref["subdir"]
    for p in sorted(root.rglob("*.wav")):
        d, v = classify(p.stem)
        if d and v:
            out.append({"path": p, "device": d, "voice": v})
    return out


def _med(vals):
    vals = [v for v in vals if _num(v)]
    return statistics.median(vals) if vals else None


def run_referenz(pack: str, aus: Path) -> int:
    karte, soll = load_json("knopf_karte.json"), load_json("sollwerte.json")
    files = collect_files(pack, karte)
    if not files:
        raise SystemExit(f"no files found for {pack}")
    aus.mkdir(parents=True, exist_ok=True)
    per_file = []
    for f in files:
        try:
            x, rate = messen.read_wav(f["path"])
            m = measure_signal(x, rate, f["voice"], karte["analysis_by_voice"])
        except Exception as e:  # unreadable file: record and go on
            per_file.append({**f, "path": str(f["path"]), "error": str(e)})
            continue
        per_file.append({**f, "path": str(f["path"]), "measured": m})
    good = [f for f in per_file if "measured" in f]
    result = {"pack": pack, "generated": datetime.datetime.now().isoformat(timespec="seconds"), "files": per_file, "devices": {}}
    md = [f"# Reference pack: {pack}", "", f"Generated {result['generated']}. {len(good)} files measured with the same functions as the kit test. "
          "Internal use only: the audio stays where it is. "
          "Caveat: level rows only mean something if the pack kept the hardware gain between voices; many packs normalise each file.", ""]
    for device in sorted({f["device"] for f in good}):
        gd = [f for f in good if f["device"] == device]
        checks = soll["devices"][device]["checks"]
        if pack == "fischer":
            meas = {f["condition"]: f["measured"] for f in gd}
            rows = run_checks([c for c in checks if c["condition"] in meas and (not c.get("ref_condition") or c["ref_condition"] in meas)], meas)
            mode = "Dial positions known: every condition of the kit test is mapped to its file."
        else:
            rows = aggregate_checks(checks, gd, karte)
            mode = ("No dial positions: each check uses the median of all files of the voice; measured shows median [min..max] over n files "
                    "(checks at `mid` and `any` positions, only quantities that need no dial position).")
        summ = voice_summary(gd)
        result["devices"][device] = {"mode": mode, "summary": summary_line(rows), "checks": rows, "voices": summ}
        md += [f"## {device}", "", mode, "", f"Result: **{summary_line(rows)}**", ""]
        md += check_rows_md(rows) + ["", "Per voice (median [min..max], levels relative to the bass drum median of the pack):", ""]
        body = []
        for v, s in summ.items():
            body.append([v, s["n"], s["level_rel_bd_db"], s["decay40_ms"], s["decay60_ms"], s["f0_late_hz"], s["peaks_hz"]])
        md += md_table(["voice", "n", "level re BD dB", "decay -40 ms", "decay -60 ms", "f0 late Hz", "peaks Hz (first file)"], body) + [""]
    (aus / f"ref-{pack}.json").write_text(json.dumps(result, indent=1, ensure_ascii=False), encoding="utf-8")
    (aus / f"ref-{pack}.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print(f"{pack}: {len(good)}/{len(per_file)} files  ->  {aus / ('ref-' + pack + '.md')}")
    return 0


def _rng(vals, nd=1):
    vals = sorted(v for v in vals if _num(v))
    if not vals:
        return "n/a"
    return f"{statistics.median(vals):.{nd}f} [{vals[0]:.{nd}f}..{vals[-1]:.{nd}f}]"


def voice_summary(files: list[dict]) -> dict:
    by: dict = {}
    for f in files:
        by.setdefault(f["voice"], []).append(f["measured"])
    bd = _med([m["peak_dbfs"] for m in by.get("bd", [])])
    out = {}
    for v, ms in by.items():
        out[v] = {"n": len(ms),
                  "level_rel_bd_db": _rng([m["peak_dbfs"] - bd for m in ms], 2) if bd is not None else "n/a",
                  "decay40_ms": _rng([m["decay40_ms"] for m in ms], 0), "decay60_ms": _rng([m["decay60_ms"] for m in ms], 0),
                  "f0_late_hz": _rng([m.get("f0_late_hz") for m in ms], 1),
                  "peaks_hz": ", ".join(f"{p[0]:.0f}" for p in ms[0].get("peaks", []))}
    return out


AGG_QUANTITIES = {"f0_late", "decay_ms", "peak_hz", "level_rel", "hf_ratio_max_db"}


def aggregate_checks(checks: list[dict], files: list[dict], karte: dict) -> list[dict]:
    """Checks of a pack without dial information: raw numbers of every file of the voice, judged on their median."""
    by: dict = {}
    for f in files:
        by.setdefault(f["voice"], []).append(f["measured"])
    rows = []
    for c in checks:
        if c["quantity"] not in AGG_QUANTITIES or c["position"] not in ("mid", "any"):
            continue
        devs = karte["devices"]
        cond = next((d["conditions"][c["condition"]] for d in devs.values() if c["condition"] in d["conditions"]), None)
        voice = cond["voice"] if cond else c["voice"]
        cands = by.get(voice, [])
        if not cands:
            continue
        refm = {}
        if c.get("ref_condition"):
            rv = next(d["conditions"][c["ref_condition"]]["voice"] for d in devs.values() if c["ref_condition"] in d["conditions"])
            peaks = [m["peak_dbfs"] for m in by.get(rv, [])]
            if not peaks:
                continue
            refm = {c["ref_condition"]: {"peak_dbfs": statistics.median(peaks)}}
        vals_list = [extract(c, {c["condition"]: m, **refm}) for m in cands]
        vals_list = [v for v in vals_list if v is not None]
        if not vals_list:
            continue
        keys = [k for k in vals_list[0] if not k.startswith("c") and k != "all"]
        med = {k: _med([v[k] for v in vals_list]) for k in keys}
        res = judge(c, {**med, "c40": None, "c60": None})
        spread = {k: [min(v[k] for v in vals_list if _num(v[k])), max(v[k] for v in vals_list if _num(v[k]))] for k in keys if any(_num(v[k]) for v in vals_list)}
        text = " / ".join(f"{_rng([v[k] for v in vals_list], 0 if k.startswith('d') else 1)}" for k in keys) if keys else res["measured_text"]
        res["measured_text"] = f"{text} (n={len(cands)})"
        rows.append({"id": c["id"], "voice": c["voice"], "quantity": c["quantity"], "condition": c["condition"], "ref_condition": c.get("ref_condition"),
                     "condition_text": c["condition_text"] + " (all files of the voice)", "target": c["target"], "unit": c["unit"], "tolerance": tol_text(c),
                     "tolerance_source": c["tolerance_source"], "source": c["source"], "n_files": len(cands), "spread": spread, **res})
    return rows


# ------------------------------------------------------------------ cli


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("geraet", help="render and measure a drum kit of ours")
    g.add_argument("geraet", choices=["style-808", "style-909"])
    g.add_argument("--renderer", type=Path, default=Path(os.environ.get("KLANG_RENDERER", DEFAULT_RENDERER)))
    g.add_argument("--aus", type=Path, default=Path("klang-out"))
    g.add_argument("--keep-wav", action="store_true", help="keep the rendered WAV files in DIR/wav-<device>")
    r = sub.add_parser("referenz", help="measure a reference sample folder with the same functions")
    r.add_argument("pack", choices=["fischer", "lib-a", "lib-b", "lib-c"])
    r.add_argument("--aus", type=Path, default=Path("klang-out"))
    a = ap.parse_args(argv)
    if a.cmd == "geraet":
        return run_geraet(a.geraet, a.renderer, a.aus, a.keep_wav)
    return run_referenz(a.pack, a.aus)


if __name__ == "__main__":
    sys.exit(main())
