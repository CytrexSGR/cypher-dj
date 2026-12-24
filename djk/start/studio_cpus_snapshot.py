#!/usr/bin/env python3
"""studio_cpus_snapshot.py: which threads may run, and did run, on the studio CPUs.

Read-only: reads /proc (or --proc DIR), writes nothing but stdout and stderr.

Call:   studio_cpus_snapshot.py [--duration S=600] [--interval S=0.5] [--studio-cpus LIST] [--proc DIR=/proc]
                                [--json] [--top N=20]
Studio set: --studio-cpus, else the CPUAffinity of cypherdj-kern.service when it is non-empty, else KERN_CPUS of cores.py.
Every interval the whole of /proc is scanned again, so a thread that appears during the run is caught.
Per thread: "mask" = its allowed CPUs intersect the studio set, "ran" = its last processor is in the studio set.
Classes (first match wins): kernel, pid1, user_manager, sshd, studio, audio_server, foreign.
Output: one line per class, the top N foreign threads, then one summary line
  samples=<n> studio_cpus=<list> foreign_mask=<n> foreign_ran=<n> kernel_ran=<n> pid1_ran=<n> user_manager_ran=<n> sshd_ran=<n> audio_server_ran=<n>
(every count is a number of distinct thread ids over all samples). With --json: one object with these keys plus classes and top.
Return: 0 when no foreign thread may run or ran on the studio CPUs, 1 otherwise, 2 on a usage error.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import cores as kerne  # noqa: E402

PF_KTHREAD = 0x00200000
CLASSES = ("kernel", "pid1", "user_manager", "sshd", "studio", "audio_server", "foreign")
USER_MANAGER = re.compile(r"/user@\d+\.service/init\.scope$")
AUDIO_UNITS = ("pipewire.service", "wireplumber.service", "pipewire-pulse.service", "filter-chain.service")
# FileNotFoundError, ProcessLookupError, PermissionError are OSError; ValueError covers empty files and bad lists
SKIPPED = (OSError, ValueError, IndexError)


def _read(path: Path) -> str:
    text = path.read_text(errors="replace")
    if not text.strip():
        raise ValueError(f"empty: {path}")
    return text


def _parse_stat(text: str) -> tuple[str, list[str]]:
    """'<id> (<comm>) <state> ...' -> (comm, fields from field 3 on). The comm may hold ')' and '(' itself."""
    a, b = text.index("("), text.rindex(")")
    return text[a + 1:b], text[b + 1:].split()


def _cgroup_path(text: str) -> str:
    for line in text.splitlines():
        if line.startswith("0::"):
            return line[3:]
    raise ValueError("no cgroup v2 line")


def classify(pid: int, flags: int, cgroup: str, proc_comm: str) -> str:
    if flags & PF_KTHREAD:
        return "kernel"
    if pid == 1:
        return "pid1"
    if USER_MANAGER.search(cgroup):
        return "user_manager"
    if proc_comm in ("sshd", "sshd-session"):
        return "sshd"
    if "/cypherdj.slice/" in cgroup + "/":
        return "studio"
    if "/audio.slice/" in cgroup + "/" or cgroup.rsplit("/", 1)[-1] in AUDIO_UNITS:
        return "audio_server"
    return "foreign"


def scan_once(proc: Path, studio: set[int]) -> list[dict]:
    """One dict per thread: pid, tid, comm, cgroup, cls, mask, ran. Vanished or unreadable entries are skipped."""
    rows: list[dict] = []
    try:
        pids = [e.name for e in os.scandir(proc) if e.name.isdigit()]
    except OSError:
        return rows
    for pname in pids:
        pdir = proc / pname
        try:
            cgroup = _cgroup_path(_read(pdir / "cgroup"))
            proc_comm, _ = _parse_stat(_read(pdir / "stat"))
            tids = [e.name for e in os.scandir(pdir / "task") if e.name.isdigit()]
        except SKIPPED:
            continue
        for tname in tids:
            tdir = pdir / "task" / tname
            try:
                comm, rest = _parse_stat(_read(tdir / "stat"))
                flags, processor = int(rest[6]), int(rest[36])
                allowed = None
                for line in _read(tdir / "status").splitlines():
                    if line.startswith("Cpus_allowed_list:"):
                        allowed = kerne.liste_lesen(line.split(":", 1)[1])
                        break
                if allowed is None:
                    continue
            except SKIPPED:
                continue
            rows.append({
                "pid": int(pname), "tid": int(tname), "comm": comm, "cgroup": cgroup,
                "cls": classify(int(pname), flags, cgroup, proc_comm),
                "mask": bool(allowed & studio), "ran": processor in studio,
            })
    return rows


def summarise(samples: list[list[dict]], studio: set[int], top: int) -> dict:
    seen: dict[str, dict[str, set[int]]] = {c: {"threads": set(), "mask": set(), "ran": set()} for c in CLASSES}
    foreign: dict[int, dict] = {}
    for sample in samples:
        for t in sample:
            c = seen[t["cls"]]
            c["threads"].add(t["tid"])
            if t["mask"]:
                c["mask"].add(t["tid"])
            if t["ran"]:
                c["ran"].add(t["tid"])
            if t["cls"] == "foreign" and (t["mask"] or t["ran"]):
                f = foreign.setdefault(t["tid"], {"pid": t["pid"], "tid": t["tid"], "comm": t["comm"],
                                                   "cgroup": t["cgroup"], "mask": False, "ran_samples": 0})
                f["mask"] = f["mask"] or t["mask"]
                f["ran_samples"] += 1 if t["ran"] else 0
    ranking = sorted(foreign.values(), key=lambda f: (-f["ran_samples"], f["tid"]))[:max(top, 0)]
    out = {
        "samples": len(samples),
        "studio_cpus": kerne.bereiche(studio, ","),
        "foreign_mask": len(seen["foreign"]["mask"]),
        "foreign_ran": len(seen["foreign"]["ran"]),
    }
    for c in ("kernel", "pid1", "user_manager", "sshd", "audio_server"):
        out[f"{c}_ran"] = len(seen[c]["ran"])
    out["classes"] = {c: {k: len(v) for k, v in seen[c].items()} for c in CLASSES}
    out["top"] = ranking
    return out


def summary_line(s: dict) -> str:
    keys = ("samples", "studio_cpus", "foreign_mask", "foreign_ran", "kernel_ran", "pid1_ran", "user_manager_ran",
            "sshd_ran", "audio_server_ran")
    return " ".join(f"{k}={s[k]}" for k in keys)


def render(s: dict) -> str:
    lines = [f"class={c} threads={v['threads']} mask={v['mask']} ran={v['ran']}" for c, v in s["classes"].items()]
    if s["top"]:
        lines.append("top foreign threads (pid tid comm cgroup mask ran_samples):")
        lines += [f"{f['pid']} {f['tid']} {f['comm']} {f['cgroup']} {'yes' if f['mask'] else 'no'} {f['ran_samples']}"
                  for f in s["top"]]
    lines.append(summary_line(s))
    return "\n".join(lines)


def studio_set(arg: str | None) -> set[int]:
    """--studio-cpus, else the kern unit's CPUAffinity, else KERN_CPUS of cores.py. Raises ValueError on a bad list."""
    if arg is not None:
        cpus = kerne.liste_lesen(arg)
        if not cpus:
            raise ValueError("empty CPU list")
        return cpus
    try:
        r = subprocess.run(["systemctl", "--user", "show", "-p", "CPUAffinity", "--value", "cypherdj-kern.service"],
                           capture_output=True, text=True, timeout=5)
        if r.returncode == 0 and r.stdout.strip():
            return kerne.liste_lesen(r.stdout)
    except (OSError, subprocess.TimeoutExpired, ValueError):
        pass
    r = subprocess.run([sys.executable, str(HERE / "cores.py")], capture_output=True, text=True, timeout=30)
    for line in r.stdout.splitlines():
        if line.startswith("KERN_CPUS="):
            return kerne.liste_lesen(line.split("=", 1)[1])
    raise ValueError("cores.py gave no KERN_CPUS")


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(prog="studio_cpus_snapshot.py", description="Read-only: threads on the studio CPUs.")
    ap.add_argument("--duration", type=float, default=600.0)
    ap.add_argument("--interval", type=float, default=0.5)
    ap.add_argument("--studio-cpus")
    ap.add_argument("--proc", default="/proc")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--top", type=int, default=20)
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 2 if e.code else 0
    if a.duration < 0 or a.interval <= 0 or a.top < 0:
        print("studio_cpus_snapshot.py: duration must be >= 0, interval > 0, top >= 0", file=sys.stderr)
        return 2
    try:
        studio = studio_set(a.studio_cpus)
    except ValueError as e:
        print(f"studio_cpus_snapshot.py: {e}", file=sys.stderr)
        return 2
    proc = Path(a.proc)
    samples: list[list[dict]] = []
    deadline = time.monotonic() + a.duration
    try:
        while True:
            t0 = time.monotonic()
            samples.append(scan_once(proc, studio))
            rest = a.interval - (time.monotonic() - t0)
            if time.monotonic() + max(rest, 0.0) >= deadline:
                break
            if rest > 0:
                time.sleep(rest)
    except KeyboardInterrupt:
        print("studio_cpus_snapshot.py: interrupted, reporting what was sampled", file=sys.stderr)
    s = summarise(samples, studio, a.top)
    print(json.dumps(s) if a.json else render(s))
    return 0 if s["foreign_mask"] == 0 and s["foreign_ran"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
