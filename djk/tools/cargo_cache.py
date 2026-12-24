#!/usr/bin/env python3
"""Shares a static library of cargo between checkouts:  cargo_cache.py <cargo> build --release -p <package> --manifest-path <toml> [--quiet]

The CMake rule of libhall_ffi.a calls this instead of cargo. KEY: the content of everything that goes into the package: per workspace package of its
dependency chain Cargo.toml and src/, files embedded by include!/include_str!/include_bytes!/#[path], the workspace Cargo.toml and Cargo.lock, cargo
config files, the package name, cargo and rustc version, the CARGO*, RUST* and C compiler variables and what env!() reads. Crates from outside the
workspace count by Cargo.lock alone. VALUE: the library. Hit: copy it, done. Miss: cargo as before, then store. One key builds once at a time; who
had to wait computes the key again. NOT stored (a miss too many is fine, a wrong hit is not): cargo reused a workspace crate from an earlier build in
the target folder; an input changed while building; cargo's dep-info names a file the key does not cover; a path of this checkout is left after ld
drops everything no exported symbol reaches (panic messages still name the source files of the checkout that built it).
Cache: ~/.cache/cypherdj-cargo, at most 6 GB, the least recently used entry goes first. Off in the test container (nothing outlives it), when a
workspace package of the chain has a build script (it may read anything) and for any argument this file does not know; if the cache itself fails,
cargo simply runs. Says one line on stderr: "cargo_cache: <package> hit|miss|off ..."."""
import fcntl
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from collections import namedtuple
from pathlib import Path

LIMIT = 6 * 1024 ** 3
# variables that steer where and how fast cargo works, not what comes out
NOT_IN_KEY = re.compile(r"CARGO_(TARGET_DIR|BUILD_JOBS|MAKEFLAGS|NET_OFFLINE|TERM_.*)$")
IN_KEY = re.compile(r"(CARGO|RUST).*|CC|CXX|CFLAGS|CXXFLAGS|AR|SOURCE_DATE_EPOCH")
EMBED = re.compile(r'(?:\binclude(?:_str|_bytes)?!\s*\(|#\[\s*path\s*=)\s*"([^"\n]+)"')
ENV_MACRO = re.compile(r'\b(?:option_)?env!\s*\(\s*"(\w+)"')

Plan = namedtuple("Plan", "key package inputs workspace target output chain")


def cache_dir():
    return Path.home() / ".cache/cypherdj-cargo"


def say(plan_or_name, what):
    print(f"cargo_cache: {getattr(plan_or_name, 'package', plan_or_name)} {what}", file=sys.stderr, flush=True)


def parse(args):
    """-> the parts of a release build of one package, or None: anything else is left to cargo."""
    if args[:1] != ["build"]:
        return None
    p = {"release": False, "package": None, "manifest": None}
    values = {"-p": "package", "--manifest-path": "manifest"}
    it = iter(args[1:])
    for a in it:
        if a == "--release":
            p["release"] = True
        elif a == "--quiet":
            continue
        elif a in values:
            name, value = values[a], next(it, None)
            if value is None or p[name] is not None:
                return None
            p[name] = value
        else:
            return None
    return p if p["release"] and p["package"] else None


def run(cmd):
    return subprocess.run(cmd, check=True, capture_output=True, text=True).stdout


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while block := f.read(1 << 20):
            h.update(block)
    return h.hexdigest()


def package_files(package):
    """The source files of one workspace package."""
    root = Path(package["manifest_path"]).parent
    found = {root / "Cargo.toml"} | {Path(t["src_path"]) for t in package["targets"] if {"lib", "staticlib", "cdylib", "rlib", "bin"} & set(t["kind"])}
    for folder, dirs, files in os.walk(root / "src"):
        dirs[:] = [d for d in dirs if d not in ("target", ".git", "__pycache__")]
        found.update(Path(folder) / f for f in files)
    return found


def embedded(files):
    """files plus every file they pull in by a literal path; -> (files, names read by env!)."""
    seen, todo, names = set(), [os.path.normpath(f) for f in files], set()
    while todo:
        f = todo.pop()
        if f in seen or not os.path.isfile(f):
            continue
        seen.add(f)
        if f.endswith(".rs"):
            text = Path(f).read_text(errors="replace")
            names.update(ENV_MACRO.findall(text))
            todo += [os.path.normpath(os.path.join(os.path.dirname(f), m)) for m in EMBED.findall(text)]
    return seen, names


def config_files():
    """cargo reads .cargo/config of the working folder, of every folder above it, and of CARGO_HOME."""
    folders = [p / ".cargo" for p in [Path.cwd(), *Path.cwd().parents]] + [Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo"))]
    return [f for d in folders for f in (d / "config.toml", d / "config") if f.is_file()]


def plan(cargo, p):
    """What the build reads and writes. None: the package does not build one static library and nothing else."""
    manifest = ["--manifest-path", p["manifest"]] if p["manifest"] else []
    meta = json.loads(run([cargo, "metadata", "--format-version", "1", "--locked", "--offline", *manifest]))
    by_id = {x["id"]: x for x in meta["packages"]}
    root = next(i for i in meta["workspace_members"] if by_id[i]["name"] == p["package"])
    nodes = {n["id"]: n for n in meta["resolve"]["nodes"]}
    reached, todo = set(), [root]
    while todo:
        i = todo.pop()
        if i not in reached:
            reached.add(i)
            todo += [d["pkg"] for d in nodes[i]["deps"] if any(k["kind"] != "dev" for k in d["dep_kinds"])]
    chain = {i for i in reached if by_id[i]["source"] is None}

    scripted = sorted(by_id[i]["name"] for i in chain if any("custom-build" in t["kind"] for t in by_id[i]["targets"]))
    if scripted:
        raise ValueError(f"{', '.join(scripted)} has a build script")
    targets = by_id[root]["targets"]
    lib = next((t for t in targets if "staticlib" in t["crate_types"]), None)
    if not lib or "cdylib" in lib["crate_types"] or any("bin" in t["kind"] for t in targets):
        return None

    workspace, target = Path(meta["workspace_root"]), Path(meta["target_directory"])
    files = {workspace / "Cargo.toml", workspace / "Cargo.lock"}
    for i in chain:
        files |= package_files(by_id[i])
    inputs, env_names = embedded(files)
    env = {k: v for k, v in os.environ.items() if IN_KEY.fullmatch(k) and not NOT_IN_KEY.match(k)}
    env.update({f"env!{n}": os.environ.get(n) for n in env_names if not n.startswith("CARGO_") and n != "OUT_DIR"})
    what = {"tool": sha(__file__), "package": p["package"], "env": sorted(env.items()),
            "cargo": run([cargo, "-V"]), "rustc": run([os.environ.get("RUSTC", "rustc"), "-vV"]),
            "config": [sha(f) for f in config_files()],
            "files": sorted((os.path.relpath(f, workspace), sha(f)) for f in inputs)}
    key = hashlib.sha256(json.dumps(what, sort_keys=True).encode()).hexdigest()
    return Plan(key, p["package"], inputs, workspace, target, "lib" + lib["name"].replace("-", "_") + ".a", chain)


def fetch(plan_):
    """Copy the entry of this key into the target folder. The entry is never removed here: a copy can fail because of the target (a full disk),
    and a damaged entry is replaced by the next build that stores."""
    entry = cache_dir() / plan_.key
    release = plan_.target / "release"
    fresh = release / f".{plan_.output}.cache"       # rename onto the output: never write through cargo's hard link into deps/
    try:
        wanted = json.loads((entry / "meta.json").read_text())["files"][plan_.output]
        release.mkdir(parents=True, exist_ok=True)
        shutil.copy(entry / plan_.output, fresh)
        if sha(fresh) != wanted:
            return False
        os.replace(fresh, release / plan_.output)
        os.utime(entry / "meta.json")
    except (OSError, ValueError, KeyError):
        return False
    finally:
        fresh.unlink(missing_ok=True)
    return True


def cargo_build(cargo, args):
    """cargo as asked, plus the message stream that says which crates it really compiled. -> (status, ids of the reused crates)."""
    reused = set()
    with subprocess.Popen([cargo, *args, "--message-format=json-render-diagnostics"], stdout=subprocess.PIPE, text=True) as proc:
        for line in proc.stdout:
            if not line.startswith("{"):
                sys.stdout.write(line)
                continue
            m = json.loads(line)
            if m.get("reason") == "compiler-artifact" and m.get("fresh"):
                reused.add(m["package_id"])
    return proc.returncode, reused


def dependencies(dep_file):
    """The files cargo's dep-info names (spaces in a path are escaped)."""
    text = dep_file.read_text()
    words = [w.replace("\0", " ") for line in text.splitlines() if ": " in line for w in line.split(": ", 1)[1].replace("\\ ", "\0").split()]
    if not words:
        raise ValueError("empty dep-info")
    return words


def exports(nm_listing):
    """The symbols of `nm -g --defined-only` that C++ can call: C identifiers that are no Rust mangling. Names with dots are compiler internals."""
    return [w[2] for w in (z.split() for z in nm_listing.splitlines())
            if len(w) == 3 and w[1] in "TDRBVW" and re.fullmatch(r"[A-Za-z_]\w*", w[2]) and not w[2].startswith(("_ZN", "_R"))]


def reachable_bytes(output, scratch):
    """The bytes of a static library that can end up being used: it is linked into one object from its exported symbols, dropping the rest (rustc
    puts every function and constant in a section of its own)."""
    roots = exports(run(["nm", "-g", "--defined-only", str(output)]))
    if not roots:
        raise ValueError("no exported symbol")
    (scratch / "roots").write_text("".join(f"-u {r}\n" for r in roots))
    run(["ld", "-r", "--gc-sections", f"@{scratch / 'roots'}", "--whole-archive", str(output), "--no-whole-archive", "-o", str(scratch / "linked.o")])
    return (scratch / "linked.o").read_bytes()


def names_this_checkout(data, plan_, deps):
    """A path below the workspace or target folder that is not just a compiled source file (those are the file names in panic messages)."""
    sources = [d.encode() for d in deps]
    for root in {str(plan_.workspace), str(plan_.target)}:
        for m in re.finditer(re.escape(root.encode()), data):
            if not any(data.startswith(s, m.start()) for s in sources):
                return True
    return False


def store(cargo, p, plan_, started, reused):
    """-> None when stored, else why not."""
    release = plan_.target / "release"
    old = sorted(i.split("#")[0].rsplit("/", 1)[-1] for i in reused & plan_.chain)
    if old:
        return f"cargo reused an earlier build of {', '.join(old)}"
    again = plan(cargo, p)
    if again.key != plan_.key or any(os.stat(f).st_mtime_ns > started for f in plan_.inputs):
        return "an input changed while building"
    deps = dependencies((release / plan_.output).with_suffix(".d"))
    own = tuple(os.path.join(str(d), "") for d in (Path(os.environ.get("CARGO_HOME", Path.home() / ".cargo")), plan_.target))
    for d in deps:
        if os.path.normpath(d) not in plan_.inputs and not d.startswith(own):
            return f"an input is not part of the key: {d}"
    tmp = Path(tempfile.mkdtemp(prefix="tmp-", dir=cache_dir()))
    try:
        if names_this_checkout(reachable_bytes(release / plan_.output, tmp), plan_, deps):
            return f"{plan_.output} has a path of this checkout in reachable code"
        for extra in list(tmp.iterdir()):
            extra.unlink()
        shutil.copy(release / plan_.output, tmp / plan_.output)
        files = {plan_.output: sha(tmp / plan_.output)}
        (tmp / "meta.json").write_text(json.dumps({"package": plan_.package, "built_in": str(plan_.workspace), "files": files}))
        shutil.rmtree(cache_dir() / plan_.key, ignore_errors=True)
        os.rename(tmp, cache_dir() / plan_.key)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    prune(cache_dir(), LIMIT)
    return None


def prune(folder, limit):
    """Remove the least recently used entries until the folder is at most limit bytes; half-written folders older than a day go too."""
    entries, total = [], 0
    for entry in folder.iterdir():
        if entry.name == "locks" or not entry.is_dir():
            continue
        try:
            if entry.name.startswith("tmp-"):
                if time.time() - entry.stat().st_mtime > 86400:
                    shutil.rmtree(entry, ignore_errors=True)
                continue
            size = sum(f.stat().st_size for f in entry.iterdir())
            entries.append(((entry / "meta.json").stat().st_mtime, size, entry))
            total += size
        except OSError:          # another process removed it
            continue
    for _used, size, entry in sorted(entries):
        if total <= limit:
            break
        shutil.rmtree(entry, ignore_errors=True)
        total -= size


def locked(cargo, p, plan_):
    """-> (plan, its held lock file). Who had to wait computes the key again: the sources may have changed meanwhile, and a hit for the old key
    would hand out a library that ninja never builds again."""
    while True:
        lock = open(cache_dir() / "locks" / plan_.key, "w")
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return plan_, lock
        except BlockingIOError:
            fcntl.flock(lock, fcntl.LOCK_EX)
        again = plan(cargo, p)
        if again is None:
            raise ValueError("no static library any more")
        if again.key == plan_.key:
            return again, lock
        lock.close()
        plan_ = again


def main(argv):
    cargo, args = argv[0], argv[1:]

    def plain(why=None):
        if why:
            say("-", f"off: {why}")
        sys.stderr.flush()
        os.execvp(cargo, [cargo, *args])

    p = parse(args)
    if p is None or os.environ.get("CDJCI_CONTAINER") == "1":
        plain()
    try:
        plan_ = plan(cargo, p)
        if plan_ is None:
            plain(f"{p['package']} builds more or other than a static library")
        (cache_dir() / "locks").mkdir(parents=True, exist_ok=True)
        plan_, lock = locked(cargo, p, plan_)
    except (OSError, ValueError, KeyError, StopIteration, subprocess.CalledProcessError) as e:
        plain(f"{type(e).__name__}: {e}".splitlines()[0])
    with lock:
        if fetch(plan_):
            say(plan_, f"hit {plan_.key[:12]}")
            return 0
        started = time.time_ns()
        status, reused = cargo_build(cargo, args)
        if status:
            return status
        try:
            why = store(cargo, p, plan_, started, reused)
        except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as e:
            why = f"{type(e).__name__}: {e}".splitlines()[0]
        say(plan_, f"miss, not stored: {why}" if why else f"miss, stored {plan_.key[:12]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
