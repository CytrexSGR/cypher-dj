#!/usr/bin/env python3
"""count_probe.py: grow one entity of pult.json by one member in a disposable copy and name every guard that fires.

  prepare --tree DIR [--checkout ROOT]
      DIR (absent or empty) gets `git archive HEAD` of ROOT (djk, docs, MAP.md) and the mark `.count_probe_tree`; the node_modules
      folders of ROOT are linked in read only.
  cheap --tree DIR --entity E --out RES [--source FILE]
      E is one of places, players, busses, sends, input_pairs, streams, or `target` together with --source FILE: then FILE is the probe
      source as it stands (the target source of a later phase) and nothing is grown; its expectation files are expect/target.<stage>.txt. Runs the hub type check on the plain copy (RES/hub_base.txt),
      replaces pult.json of the copy by the probe source, rewrites the generated files, runs the cheap checks (logs in RES/<step>.log)
      and writes RES/cheap.txt (sorted names) and RES/unnamed.txt (failing steps without a name).
  core --tree DIR --out RES --build BUILD [--jobs N]
      After `cheap`: configures and builds the core of the copy in BUILD (ninja -k 0), names the failures, runs BUILD/count_probe_start
      when it exists; writes RES/core.txt and appends to RES/unnamed.txt.
  compare --out RES --entity E --stage cheap|core [--expect-dir DIR]
      Compares RES/<stage>.txt with expect/<E>.<stage>.txt; prints UNEXPECTED, MISSING and UNNAMED lines. Exit 0 equal, 1 differs,
      3 no expectation file yet (the first run records it).

A name is the tripwire a guard carries: `tripwire <name>:` and `closing pin:` name themselves, a failed pytest, a typen excess, a hub
error in conductor/ and a COUNT line of the count-word check get a derived name, every other guard is a row of
djk/tools/count_probe/tripwires.json. Nothing is written outside --tree, --out and --build; no ctest runs here.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path

MARK = ".count_probe_tree"
ENTITIES = ("places", "players", "busses", "sends", "input_pairs", "streams")
TARGET = "target"       # the entity name of the --source mode: the given file is the probe source, nothing is grown
COPY_SOURCE = "import pathlib, sys; t = pathlib.Path(sys.argv[2]); t.parent.mkdir(parents=True, exist_ok=True); t.write_bytes(pathlib.Path(sys.argv[1]).read_bytes())"
STEP_TIMEOUT = 600      # seconds for every cheap step
START_TIMEOUT = 120     # seconds for the start probe of the core
BUILD_TIMEOUT = 7200    # seconds for configure and build together
UNNAMED_LINES = 20
REPO = Path(__file__).resolve().parents[2]
REGISTRY = Path(__file__).resolve().parent / "count_probe" / "tripwires.json"
EXPECT_DIR = Path(__file__).resolve().parent / "count_probe" / "expect"
NODE_MODULES_OF = ("djk/ui", "djk/conductor", "djk/contract", "djk/hand")
PY = "python3"
NODE = "node"


@dataclass
class Step:
    """One command of the probe as data: `argv` may hold {entity}; `cwd` is relative to the tree; `needs` are tree files the step needs."""
    name: str
    argv: list
    cwd: str
    kind: str                 # text | pytest | typen | hub: how its output is read
    needs: tuple = ()


SETUP_STEPS = [
    Step("probe", [PY, "djk/contract/generate_pult.py", "--probe", "{entity}+1", "--out", ".probe"], ".", "text"),
    Step("generate", [PY, "djk/contract/generate_pult.py"], ".", "text"),
    Step("generate-osc", [PY, "djk/contract/generate_osc.py"], ".", "text"),
    Step("generate-keys", [PY, "djk/contract/generate_key.py"], ".", "text"),
]
COPY_PROBE = (".probe/pult.json", "djk/contract/pult.json")
HUB_STEP = Step("hub", [NODE, "--max-old-space-size=3072", "node_modules/typescript/bin/tsc", "--noEmit", "-p", "tsconfig.json", "--pretty", "false"],
                "djk/conductor", "hub")
CONTRACT_TESTS = ("test_pult_today", "test_schema_ties", "test_schluessel_ties", "test_stroeme_tabelle", "test_regler_zeilen_rows",
                  "test_name_list_universes", "test_pult_lists", "test_leitstand_attrappe", "test_osc_ins_host_tie")
CHECK_STEPS = [
    Step("pult-pruefen", [PY, "djk/contract/generate_pult.py", "--pruefen"], ".", "text"),
    Step("key-rules", [PY, "djk/contract/generate_key.py", "--pruefe"], ".", "text"),
    Step("name-lists", [PY, "djk/contract/check_name_lists.py"], ".", "text"),
    Step("contract-tests", [PY, "-m", "pytest", "-q", "-rf", "--continue-on-collection-errors", "-p", "no:cacheprovider"]
         + [f"djk/contract/tests/{t}.py" for t in CONTRACT_TESTS], ".", "pytest"),
    Step("typen", [NODE, "--max-old-space-size=3072", "../tools/types.mjs"], "djk/ui", "typen"),
    HUB_STEP,
    Step("count-words", [PY, "djk/tools/count_words_check.py"], ".", "text", needs=("djk/tools/count_words_check.py",)),
]

TRIPWIRE_RE = re.compile(r"tripwire (?P<name>[a-z0-9-]+):")
PYTEST_FAILED_RE = re.compile(r"^FAILED (?P<file>[^:\s]+)::(?P<test>\S+)")
TYPEN_ENTRY_RE = re.compile(r"^\s*(?P<file>\S+) (?P<code>TS\d+): \d+ -> \d+\s*$")
HUB_ERROR_RE = re.compile(r"^(?P<file>\S+?)\(\d+,\d+\): error (?P<code>TS\d+):")
BUILD_LINE_RE = re.compile(r"static assertion failed|error:")
COUNT_KEY_RE = re.compile(r"pult\.json (?P<key>\w+) is \d+\s*$")


def load_registry(path: Path = REGISTRY) -> list[dict]:
    return json.loads(path.read_text(encoding="utf-8"))["tripwires"]


def self_name(line: str, kind: str) -> str | None:
    """The name a line carries by itself, or None."""
    hit = TRIPWIRE_RE.search(line)
    if hit:
        return hit.group("name")
    if "closing pin:" in line:
        return "closing-value-pins"
    if line.startswith("COUNT ") and len(line.split()) > 1:
        key = COUNT_KEY_RE.search(line)
        return "count-words:" + (key.group("key") if key else line.split()[-1])
    hit = PYTEST_FAILED_RE.match(line)
    if hit and kind == "pytest":
        return f"pytest:{Path(hit.group('file')).name}::{hit.group('test')}"
    return None


def row_applies(row: dict, step: str | None) -> bool:
    """A registry row with a `steps` list reads only the output of those steps; without it, or without a step, it reads every line."""
    return not row.get("steps") or step is None or step in row["steps"]


def classify_lines(lines: list[str], entries: list[dict], kind: str = "text", step: str | None = None) -> set[str]:
    """Names of the guards the lines show; the self-naming rules come first, then the rows of the registry that read this kind of output."""
    names: set[str] = set()
    for line in lines:
        if kind == "typen":
            hit = TYPEN_ENTRY_RE.match(line)
            if not hit:
                continue
            key = f"{hit.group('file')} {hit.group('code')}"
            row = next((e for e in entries if e["kind"] == "typen" and re.search(e["pattern"], key)), None)
            names.add(row["name"] if row else f"typen:{hit.group('file')}:{hit.group('code')}")
            continue
        named = self_name(line, kind)
        if named:
            names.add(named)
            continue
        kinds = ("text", "pytest") if kind == "pytest" and line.startswith("FAILED ") else ("text",)
        row = next((e for e in entries if e["kind"] in kinds and row_applies(e, step) and re.search(e["pattern"], line)), None)
        if row:
            names.add(row["name"])
    return names


def classify_build(code: int, errors: list[str], lines: list[str], entries: list[dict]) -> tuple[set[str], list[str]]:
    """(names, unnamed block) of the core build. The build is one step with many guards, so every error line is classified on its own:
    one named guard must not hide an unnamed one (probe 778, 2026-12-21: the places build named three guards and dropped a tap-code guard
    and five tests with a literal place count). The block holds the error lines that name nothing."""
    if code == 0:
        return classify_lines(errors, entries, "text", "build"), []
    if not errors:
        return classify_step("build", code, lines, entries, "text")
    names: set[str] = set()
    rest: list[str] = []
    for line in errors:
        found = classify_lines([line], entries, "text", "build")
        names |= found
        if not found and line not in rest:
            rest.append(line)
    return names, (["build"] + rest[:UNNAMED_LINES] if rest else [])


def typen_lines(lines: list[str]) -> list[str]:
    """The excess entries `<file> <code>: a -> b` a types.mjs run printed; empty when it said `none above the base`."""
    if any("none above the base" in line for line in lines):
        return []
    return [line.strip() for line in lines if TYPEN_ENTRY_RE.match(line)]


def classify_step(step: str, code: int, lines: list[str], entries: list[dict], kind: str) -> tuple[set[str], list[str]]:
    """(names, unnamed block). The block is the step name and its first lines, only when the step failed and no line named a guard."""
    if kind == "typen":
        excess = typen_lines(lines)
        failed = bool(excess) or (code != 0 and not any("none above the base" in line for line in lines))
        names = classify_lines(excess, entries, "typen", step)
    else:
        failed = code != 0
        names = classify_lines(lines, entries, kind, step)
    if failed and not names:
        return names, [step] + lines[:UNNAMED_LINES]
    return names, []


def hub_counts(lines: list[str]) -> dict:
    """{(file, code): count} of the tsc error lines of the hub."""
    counts: dict = {}
    for line in lines:
        hit = HUB_ERROR_RE.match(line)
        if hit:
            key = (hit.group("file"), hit.group("code"))
            counts[key] = counts.get(key, 0) + 1
    return counts


def hub_names(lines: list[str], base: dict) -> set[str]:
    """Names of the hub errors in conductor/ that are more than in the base; errors in files outside (`../ui/...`) are not the hub's."""
    return {f"hub-typen:{f}:{c}" for (f, c), n in hub_counts(lines).items() if not f.startswith("../") and n > base.get((f, c), 0)}


def format_hub_counts(counts: dict) -> str:
    return "".join(f"{f} {c} {n}\n" for (f, c), n in sorted(counts.items()))


def parse_hub_counts(text: str) -> dict:
    out: dict = {}
    for line in text.splitlines():
        parts = line.split()
        if len(parts) == 3:
            out[(parts[0], parts[1])] = int(parts[2])
    return out


def run_command(argv: list, cwd: Path, log: Path, timeout: int) -> tuple[int, list[str]]:
    """Runs argv, writes stdout and stderr to `log`, returns (exit code, lines). A timeout is code 124 with a closing line saying so."""
    log.parent.mkdir(parents=True, exist_ok=True)
    try:
        done = subprocess.run(argv, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace", timeout=timeout,
                              stdin=subprocess.DEVNULL, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})
        code, text = done.returncode, done.stdout
    except subprocess.TimeoutExpired as e:
        code, text = 124, (e.stdout.decode("utf-8", "replace") if isinstance(e.stdout, bytes) else (e.stdout or "")) + f"\nTIMEOUT after {timeout} s\n"
    except OSError as e:
        code, text = 127, f"cannot run {argv[0]}: {e}\n"
    log.write_text(text, encoding="utf-8")
    return code, text.splitlines()


def archive_commands(root: Path, tree: Path) -> list[list]:
    return [["git", "-C", str(root), "archive", "HEAD", "djk", "docs", "MAP.md"], ["tar", "-x", "-C", str(tree)]]


def core_commands(tree: Path, build: Path, jobs: int) -> list[list]:
    return [["cmake", "-S", str(tree / "djk/core"), "-B", str(build), "-G", "Ninja", "-DCMAKE_BUILD_TYPE=Release",
             f"-DHALL_FFI_TARGET_DIR={build}/cargo"],
            ["ninja", "-k", "0", "-j", str(jobs), "-C", str(build)]]


def refuse(message: str) -> int:
    print(f"count_probe: {message}", file=sys.stderr)
    return 2


def read_mark(tree: Path) -> dict | None:
    try:
        return json.loads((tree / MARK).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def write_mark(tree: Path, mark: dict) -> None:
    (tree / MARK).write_text(json.dumps(mark, indent=1) + "\n", encoding="utf-8")


def append_unnamed(out: Path, stage: str, blocks: list[list[str]], fresh: bool) -> None:
    text = "".join(f"step {stage}:{b[0]}\n" + "".join(f"  {line}\n" for line in b[1:]) for b in blocks)
    path = out / "unnamed.txt"
    old = "" if fresh or not path.exists() else path.read_text(encoding="utf-8")
    path.write_text(old + text, encoding="utf-8")


def write_names(out: Path, stage: str, names: set[str]) -> None:
    (out / f"{stage}.txt").write_text("".join(f"{n}\n" for n in sorted(names)), encoding="utf-8")


def cmd_prepare(args) -> int:
    tree = Path(args.tree)
    root = Path(args.checkout).resolve() if args.checkout else REPO
    if tree.exists() and (not tree.is_dir() or any(tree.iterdir())):
        return refuse(f"{tree} exists and is not empty")
    tree.mkdir(parents=True, exist_ok=True)
    git, tar = archive_commands(root, tree)
    producer = subprocess.Popen(git, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    consumer = subprocess.run(tar, stdin=producer.stdout, capture_output=True)
    producer.stdout.close()
    error = producer.stderr.read().decode("utf-8", "replace")
    if producer.wait() != 0 or consumer.returncode != 0:
        return refuse(f"git archive failed: {error.strip() or consumer.stderr.decode('utf-8', 'replace').strip()}")
    commit = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    for rel in NODE_MODULES_OF:
        source, link = root / rel / "node_modules", tree / rel / "node_modules"
        if source.exists() and link.parent.is_dir() and not link.exists():
            link.symlink_to(source)
    write_mark(tree, {"format": "count-probe-tree/1", "commit": commit, "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "entity": None})
    print(f"prepared {tree} from {commit}")
    return 0


def resolve_argv(step: Step, tree: Path, entity: str) -> list:
    argv = [a.replace("{entity}", entity) for a in step.argv]
    if step.kind == "pytest":
        argv = [a for a in argv if not (a.endswith(".py") and a.startswith("djk/") and not (tree / a).exists())]
    return argv


def run_step(step: Step, tree: Path, out: Path, entity: str, entries: list[dict]) -> tuple[int, set[str], list[str]]:
    """Runs one step of the tree. Returns (code, names, unnamed block); a step whose needed file is missing is skipped with a log line."""
    log = out / f"{step.name}.log"
    if any(not (tree / n).exists() for n in step.needs):
        log.write_text(f"skipped: {', '.join(step.needs)} is not in this tree\n", encoding="utf-8")
        return 0, set(), []
    code, lines = run_command(resolve_argv(step, tree, entity), tree / step.cwd, log, STEP_TIMEOUT)
    if step.kind == "hub":
        names = hub_names(lines, parse_hub_counts((out / "hub_base.txt").read_text(encoding="utf-8")))
        crashed = code not in (0, 1, 2) or (code != 0 and not hub_counts(lines))
        return code, names, ([step.name] + lines[:UNNAMED_LINES] if crashed else [])
    names, unnamed = classify_step(step.name, code, lines, entries, step.kind)
    return code, names, unnamed


def cmd_cheap(args) -> int:
    tree, out, entity = Path(args.tree), Path(args.out), args.entity
    mark = read_mark(tree)
    if mark is None:
        return refuse(f"{tree} has no {MARK}: run prepare first")
    source = Path(args.source).resolve() if args.source else None
    if source is None and entity == TARGET:
        return refuse(f"entity {TARGET} needs --source FILE")
    if source is not None and entity != TARGET:
        return refuse(f"--source needs the entity name {TARGET}, not {entity}")
    if source is not None and not source.is_file():
        return refuse(f"--source {args.source} is not a file")
    if source is None and entity not in ENTITIES:
        return refuse(f"entity {entity} is not one of {', '.join(ENTITIES)}")
    if mark.get("entity"):
        return refuse(f"{tree} already holds the probe of {mark['entity']}: prepare a new tree")
    entries = load_registry()
    out.mkdir(parents=True, exist_ok=True)
    code, lines = run_command(resolve_argv(HUB_STEP, tree, entity), tree / HUB_STEP.cwd, out / "hub_base.log", STEP_TIMEOUT)
    (out / "hub_base.txt").write_text(format_hub_counts(hub_counts(lines)), encoding="utf-8")
    names: set[str] = set()
    blocks: list[list[str]] = []

    def take(result) -> bool:
        step_code, step_names, unnamed = result
        names.update(step_names)
        if unnamed:
            blocks.append(unnamed)
        return step_code == 0

    setup = list(SETUP_STEPS)
    if source is not None:
        setup[0] = Step("probe", [PY, "-c", COPY_SOURCE, str(source), COPY_PROBE[0]], ".", "text")
    for index, step in enumerate(setup):
        if not take(run_step(step, tree, out, entity, entries)):
            break
        if index == 0:
            (tree / COPY_PROBE[1]).parent.mkdir(parents=True, exist_ok=True)
            (tree / COPY_PROBE[1]).write_bytes((tree / COPY_PROBE[0]).read_bytes())
            write_mark(tree, {**mark, "entity": entity})
    else:
        for step in CHECK_STEPS:
            take(run_step(step, tree, out, entity, entries))
    write_names(out, "cheap", names)
    append_unnamed(out, "cheap", blocks, fresh=True)
    print(f"cheap {entity}: {len(names)} names, {len(blocks)} unnamed steps -> {out}")
    return 0


def cmd_core(args) -> int:
    tree, out, build = Path(args.tree), Path(args.out), Path(args.build)
    mark = read_mark(tree)
    if mark is None:
        return refuse(f"{tree} has no {MARK}: run prepare first")
    if not mark.get("entity"):
        return refuse(f"{tree} holds no probe yet: run cheap first")
    entries = load_registry()
    out.mkdir(parents=True, exist_ok=True)
    build.mkdir(parents=True, exist_ok=True)
    names: set[str] = set()
    blocks: list[list[str]] = []
    configure, ninja = core_commands(tree, build, args.jobs)
    code, lines = run_command(configure, tree, out / "configure.log", BUILD_TIMEOUT)
    found, unnamed = classify_step("configure", code, lines, entries, "text")
    names |= found
    blocks += [unnamed] if unnamed else []
    if code == 0:
        code, lines = run_command(ninja, tree, out / "build.log", BUILD_TIMEOUT)
        errors = [line for line in lines if BUILD_LINE_RE.search(line)]
        found, unnamed = classify_build(code, errors, lines, entries)
        names |= found
        blocks += [unnamed] if unnamed else []
        start = build / "count_probe_start"
        if start.exists():
            code, lines = run_command([str(start)], build, out / "start.log", START_TIMEOUT)
            found, unnamed = classify_step("start", code, lines, entries, "text")
            names |= found
            blocks += [unnamed] if unnamed else []
    write_names(out, "core", names)
    append_unnamed(out, "core", blocks, fresh=False)
    print(f"core {mark['entity']}: {len(names)} names, {len(blocks)} unnamed steps -> {out}")
    return 0


def read_names(path: Path) -> set[str]:
    return {line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip() and not line.lstrip().startswith("#")}


def cmd_compare(args) -> int:
    out = Path(args.out)
    expect = Path(args.expect_dir) if args.expect_dir else EXPECT_DIR
    expected_file = expect / f"{args.entity}.{args.stage}.txt"
    if not expected_file.exists():
        print(f"NO EXPECTATION {args.entity}.{args.stage}")
        return 3
    if not (out / f"{args.stage}.txt").exists():
        return refuse(f"{out / (args.stage + '.txt')} does not exist: run the stage first")
    got, want = read_names(out / f"{args.stage}.txt"), read_names(expected_file)
    unnamed_file = out / "unnamed.txt"
    unnamed = re.findall(rf"^step ({args.stage}:\S+)", unnamed_file.read_text(encoding="utf-8"), re.M) if unnamed_file.exists() else []
    for name in sorted(got - want):
        print(f"UNEXPECTED {name}")
    for name in sorted(want - got):
        print(f"MISSING {name}")
    for step in unnamed:
        print(f"UNNAMED {step}")
    return 1 if (got ^ want or unnamed) else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="count_probe.py", description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("--tree", required=True)
    p.add_argument("--checkout")
    p = sub.add_parser("cheap")
    p.add_argument("--tree", required=True)
    p.add_argument("--entity", required=True)
    p.add_argument("--source")
    p.add_argument("--out", required=True)
    p = sub.add_parser("core")
    p.add_argument("--tree", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--build", required=True)
    p.add_argument("--jobs", type=int, default=4)
    p = sub.add_parser("compare")
    p.add_argument("--out", required=True)
    p.add_argument("--entity", required=True)
    p.add_argument("--stage", required=True, choices=("cheap", "core"))
    p.add_argument("--expect-dir")
    args = parser.parse_args(argv)
    return {"prepare": cmd_prepare, "cheap": cmd_cheap, "core": cmd_core, "compare": cmd_compare}[args.command](args)


if __name__ == "__main__":
    sys.exit(main())
