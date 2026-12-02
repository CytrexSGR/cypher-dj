"""The content store (C2): one folder per source sha, atomic file writes, a per-source lock shared with djk/ui/inhalt/ablage.ts.

Layout: <inhalt>/<sha[0:2]>/<sha>/{quelle.json, <art>.json, <art>.korrektur.json, .sperre}. The folder comes from the storage table
(kind "inhalt": env CYPHERDJ_INHALT, a test instance gets /dev/shm/cypherdj-<i>/inhalt, else <heim>/inhalt).

Writes: `<file>.<pid>.<8 hex>.tmp`, write, fsync, rename, fsync of the folder; a reader never locks and sees the old or the new file.
Lock: `.sperre` created with O_CREAT|O_EXCL holding {pid, host, zeit, token}. A lock whose pid is dead on this host, or whose file is older
than 60 s, is taken over; waiting polls every 20 ms with a real sleep and gives up after 5 s with `sperre_belegt`. The TypeScript twin
follows exactly the same rules; djk/inhalt/tests/test_lock_gemischt.py runs them against each other.
Residual race: taking over moves the stale file aside and checks that it is the file that was judged (inode and mtime); a lock that a
live holder created in that instant is put back. Two takers of the same stale lock cannot both win, a double fault (the put-back target
is taken again) is the one case that is not covered.
"""
from __future__ import annotations

import contextlib
import importlib.util
import json
import os
import re
import secrets
import socket
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from . import envelope as _umschlag

# The storage table package djk/ablage is loaded from its file: with djk/inhalt as the working directory (python -m pytest) the name `ablage`
# would find this very module first. It is registered under its own name only, `ablage` stays untouched.
_TABELLE_INIT = Path(__file__).resolve().parents[1] / "ablage" / "__init__.py"


def _lade_tabelle():
    vorhanden = sys.modules.get("ablage")
    if vorhanden is not None and os.path.realpath(getattr(vorhanden, "__file__", "") or "") == str(_TABELLE_INIT):
        return vorhanden
    spec = importlib.util.spec_from_file_location("_djk_ablage_tabelle", _TABELLE_INIT, submodule_search_locations=[str(_TABELLE_INIT.parent)])
    modul = importlib.util.module_from_spec(spec)
    sys.modules["_djk_ablage_tabelle"] = modul
    spec.loader.exec_module(modul)
    return modul


_tabelle = _lade_tabelle()

SHA_RE = re.compile(r"^[0-9a-f]{64}$")
PRAEFIX_RE = re.compile(r"^[0-9a-f]{16,64}$")
NAME_RE = re.compile(r"^[a-z]+(\.korrektur)?\.json$|^quelle\.json$")
SPERRE = ".sperre"
POLL_S = 0.02
WARTEZEIT_S = 5.0
SPERRE_ALT_S = 60.0
TMP_ALT_S = 10 * 60.0


class InhaltFehler(Exception):
    """A refusal of the store; `code` is one of sha_ungueltig, name_ungueltig, inhalt_unbekannt, sha_mehrdeutig, sperre_belegt, inhalt_defekt."""

    def __init__(self, code: str, text: str = ""):
        super().__init__(f"{code}: {text}" if text else code)
        self.code = code


def ordner(env=None) -> Path:
    return _tabelle.ordner("inhalt", env)


def _wurzel(wurzel) -> Path:
    return Path(wurzel) if wurzel is not None else ordner()


def _pruefe_sha(sha) -> str:
    if not isinstance(sha, str) or not SHA_RE.match(sha):
        raise InhaltFehler("sha_ungueltig", "a source is named by its full lower-case sha256 (64 hex characters)")
    return sha


def _pruefe_name(name) -> str:
    if not isinstance(name, str) or not NAME_RE.match(name):
        raise InhaltFehler("name_ungueltig", f"{name!r} is not a content file name")
    return name


def ordner_von(sha: str, wurzel=None) -> Path:
    _pruefe_sha(sha)
    return _wurzel(wurzel) / sha[:2] / sha


def lies_datei(sha: str, name: str, wurzel=None):
    """The parsed file, or None when it does not exist. Never locks."""
    _pruefe_name(name)
    try:
        roh = (ordner_von(sha, wurzel) / name).read_bytes()
    except FileNotFoundError:
        return None
    try:
        return json.loads(roh.decode("utf-8"))
    except ValueError as e:
        raise InhaltFehler("inhalt_defekt", f"{name} of {sha[:16]} is not valid JSON: {e}") from e


def _fsync_ordner(o: Path) -> None:
    try:
        fd = os.open(o, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def _tmp_name(o: Path, name: str) -> Path:
    return o / f"{name}.{os.getpid()}.{secrets.token_hex(4)}.tmp"


def _raeume_alte_tmp(o: Path) -> None:
    grenze = time.time() - TMP_ALT_S
    try:
        eintraege = list(os.scandir(o))
    except OSError:
        return
    for e in eintraege:
        if e.name.endswith(".tmp"):
            try:
                if e.stat(follow_symlinks=False).st_mtime < grenze:
                    os.unlink(e.path)
            except OSError:
                pass


def _schreibe_tmp(tmp: Path, daten: bytes) -> None:
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    try:
        view = memoryview(daten)
        while view:
            view = view[os.write(fd, view):]
        os.fsync(fd)
    finally:
        os.close(fd)


def _json_bytes(x) -> bytes:
    return (json.dumps(x, ensure_ascii=False) + "\n").encode("utf-8")


def schreibe_datei(sha: str, name: str, x, wurzel=None) -> None:
    """Atomic: temp file, fsync, rename, fsync of the folder. Does not lock; read-modify-write belongs inside mit_sperre."""
    _pruefe_name(name)
    o = ordner_von(sha, wurzel)
    o.mkdir(parents=True, exist_ok=True)
    _raeume_alte_tmp(o)
    tmp = _tmp_name(o, name)
    try:
        _schreibe_tmp(tmp, _json_bytes(x))
        os.replace(tmp, o / name)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
        raise
    _fsync_ordner(o)


def dateien(sha: str, wurzel=None) -> list[str]:
    try:
        return sorted(n for n in os.listdir(ordner_von(sha, wurzel)) if NAME_RE.match(n))
    except FileNotFoundError:
        return []


def _lebt(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _versuche_sperre(pfad: Path, inhalt: bytes) -> bool:
    try:
        fd = os.open(pfad, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    except FileExistsError:
        return False
    try:
        os.write(fd, inhalt)
    finally:
        os.close(fd)
    return True


def _uebernimm_verwaiste(pfad: Path, alt_s: float) -> bool:
    """True when the lock is gone (taken over or vanished), so the caller may try again at once; False when a live holder has it."""
    try:
        fd = os.open(pfad, os.O_RDONLY)
    except FileNotFoundError:
        return True
    try:
        st = os.fstat(fd)
        roh = os.read(fd, 4096)
    finally:
        os.close(fd)
    verwaist = time.time() - st.st_mtime > alt_s
    if not verwaist:
        try:
            i = json.loads(roh.decode("utf-8"))
            pid, host = int(i["pid"]), i["host"]
        except (ValueError, KeyError, TypeError):
            pid, host = 0, None
        verwaist = pid > 0 and host == socket.gethostname() and not _lebt(pid)
    if not verwaist:
        return False
    weg = pfad.with_name(f"{SPERRE}.{os.getpid()}.{secrets.token_hex(4)}.weg")
    try:
        os.rename(pfad, weg)
    except FileNotFoundError:
        return True
    try:
        st2 = os.stat(weg)
        dasselbe = (st2.st_ino, st2.st_dev, st2.st_mtime_ns) == (st.st_ino, st.st_dev, st.st_mtime_ns)
        if not dasselbe:   # a live holder created a new lock in the instant between judging and moving: put it back
            with contextlib.suppress(OSError):
                os.link(weg, pfad)
    finally:
        with contextlib.suppress(OSError):
            os.unlink(weg)
    return dasselbe


def _gib_frei(pfad: Path, token: str) -> None:
    """Remove the lock only when it is still ours (a stale holder that was taken over must not remove the new holder's lock)."""
    try:
        if json.loads(pfad.read_bytes().decode("utf-8")).get("token") != token:
            return
    except (OSError, ValueError, AttributeError):
        return
    with contextlib.suppress(OSError):
        os.unlink(pfad)


@contextlib.contextmanager
def mit_sperre(sha: str, wurzel=None, wartezeit_s: float = WARTEZEIT_S, alt_s: float = SPERRE_ALT_S):
    """Hold the per-source lock. Waits (real sleep, 20 ms poll) up to `wartezeit_s`, then raises InhaltFehler("sperre_belegt")."""
    o = ordner_von(sha, wurzel)
    o.mkdir(parents=True, exist_ok=True)
    pfad = o / SPERRE
    token = secrets.token_hex(8)
    inhalt = json.dumps({"pid": os.getpid(), "host": socket.gethostname(), "zeit": datetime.now(timezone.utc).isoformat(), "token": token}).encode("utf-8")
    frist = time.monotonic() + wartezeit_s
    while not _versuche_sperre(pfad, inhalt):
        if _uebernimm_verwaiste(pfad, alt_s):
            continue
        if time.monotonic() >= frist:
            raise InhaltFehler("sperre_belegt", f"the lock of {sha[:16]} is held by a live writer")
        time.sleep(POLL_S)
    try:
        yield
    finally:
        _gib_frei(pfad, token)


def loese(praefix: str, wurzel=None) -> str:
    """The full sha of a prefix of 16 to 64 hex characters. inhalt_unbekannt (also for a malformed prefix) or sha_mehrdeutig."""
    if not isinstance(praefix, str) or not PRAEFIX_RE.match(praefix):
        raise InhaltFehler("inhalt_unbekannt", "a prefix is 16 to 64 lower-case hex characters")
    w = _wurzel(wurzel)
    try:
        namen = sorted(os.listdir(w / praefix[:2]))
    except (FileNotFoundError, NotADirectoryError):
        namen = []
    treffer = [n for n in namen if SHA_RE.match(n) and n.startswith(praefix) and (w / praefix[:2] / n).is_dir()]
    if not treffer:
        raise InhaltFehler("inhalt_unbekannt", f"no source starts with {praefix}")
    if len(treffer) > 1:
        raise InhaltFehler("sha_mehrdeutig", f"{len(treffer)} sources start with {praefix}")
    return treffer[0]


def _pruefe_abgeleitet(sha: str, av, wurzel):
    """A link may only point at another source, and never at a stem itself (no chains in slice 2): abgeleitet_von or abgeleitet_kette."""
    f = _umschlag.pruefe_abgeleitet(av)
    if f or av is None:
        raise InhaltFehler("abgeleitet_von", f.removeprefix("abgeleitet_von: ") if f else "abgeleitet_von must be an object {sha, art, name?}")
    if av["sha"] == sha:
        raise InhaltFehler("abgeleitet_von", "a source cannot be derived from itself")
    return av, lies_datei(av["sha"], "quelle.json", wurzel)


def _link_nachtragen(sha: str, link: dict, wurzel) -> None:
    """Add the link to an existing record that has none (under the lock); an existing link stays."""
    with mit_sperre(sha, wurzel):
        x = lies_datei(sha, "quelle.json", wurzel)
        if isinstance(x, dict) and x.get("abgeleitet_von") is None:
            schreibe_datei(sha, "quelle.json", {**x, "abgeleitet_von": link}, wurzel)


def quelle_merken(sha: str, frames: int, sr: int, kanaele: int, pfad: str, wurzel=None, abgeleitet_von=None) -> None:
    """Write quelle.json once; an existing one stays (erster_pfad is the first path seen). Create-once through link(), no lock needed.
    `abgeleitet_von` ({sha, art: "stem", name?}, C8) is written into a new record; an existing record gains it only when it has none."""
    o = ordner_von(sha, wurzel)
    av = None
    if abgeleitet_von is not None:
        link, eltern = _pruefe_abgeleitet(sha, abgeleitet_von, wurzel)
        if isinstance(eltern, dict) and eltern.get("abgeleitet_von") is not None:
            raise InhaltFehler("abgeleitet_kette", f"{link['sha'][:16]} is itself derived; a stem links to its mix, not to another stem")
        av = {k: link[k] for k in ("sha", "art", "name") if k in link}
    ziel = o / "quelle.json"
    if ziel.exists():
        if av:
            _link_nachtragen(sha, av, wurzel)
        return
    o.mkdir(parents=True, exist_ok=True)
    _raeume_alte_tmp(o)
    satz = {"format": "cypherdj-quelle/1", "sha": sha, "frames": frames, "sr": sr, "kanaele": kanaele, "erster_pfad": str(pfad),
            "gesehen": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "abgeleitet_von": av}
    tmp = _tmp_name(o, "quelle.json")
    try:
        _schreibe_tmp(tmp, _json_bytes(satz))
        try:
            os.link(tmp, ziel)
        except FileExistsError:
            if av:
                _link_nachtragen(sha, av, wurzel)
            return
        _fsync_ordner(o)
    finally:
        with contextlib.suppress(OSError):
            os.unlink(tmp)
