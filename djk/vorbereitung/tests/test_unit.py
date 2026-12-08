"""Argument lists of the transient units (library plan task 9): names with the instance suffix, caps, no scope, one argument per word.
Pure functions: nothing here starts a process."""
import pytest

from vorbereitung import unit

PFAD = "/musik/Müller & Söhne/Tänzer's #1 (Ünderground).mp3"


def _eig(args):
    """The values of all `-p NAME=VALUE` pairs."""
    return [args[i + 1] for i, a in enumerate(args) if a == "-p"]


def test_names_with_and_without_instance_suffix():
    assert unit.scheibe("") == "cypherdj-vorbereitung.slice"
    assert unit.scheibe("j") == "cypherdj-vorbereitung-j.slice"
    assert unit.kind_einheit(3, "") == "cypherdj-vorbereitung-kind-3"
    assert unit.kind_einheit(3, "j") == "cypherdj-vorbereitung-kind-3-j"
    assert unit.laeufer_einheit("nacht", "") == "cypherdj-vorbereitung-nacht"
    assert unit.laeufer_einheit("jetzt", "l") == "cypherdj-vorbereitung-jetzt-l"


@pytest.mark.parametrize("schlecht", ["J", "j-k", "j k", "../x", "1a", "abcdefghi", "j.slice"])
def test_bad_instance_is_refused(schlecht):
    with pytest.raises(ValueError):
        unit.scheibe(schlecht)
    with pytest.raises(ValueError):
        unit.kind_einheit(1, schlecht)


def test_bad_runner_kind_is_refused():
    with pytest.raises(ValueError):
        unit.laeufer_einheit("nacht-x", "")


def test_slice_properties():
    assert unit.scheibe_eigenschaften() == ["CPUWeight=10", "MemoryMax=28G", "MemorySwapMax=0"]


def test_child_arguments_cap_slice_and_no_scope():
    a = unit.kind_argumente(["/py/python", "-m", "werkstatt.single", "--quelle", PFAD], nr=4, instanz="j", speicher_mb=6144,
                            zeitlimit_s=1200, cwd="/work/dir", laeufer="cypherdj-vorbereitung-nacht-j")
    assert a[:2] == ["systemd-run", "--user"]
    assert "--scope" not in a
    for flag in ("--collect", "--wait", "--pipe", "--slice=cypherdj-vorbereitung-j.slice", "--unit=cypherdj-vorbereitung-kind-4-j",
                 "--working-directory=/work/dir"):
        assert flag in a
    e = _eig(a)
    for p in ("MemoryMax=6144M", "MemorySwapMax=0", "CPUWeight=10", "Nice=19", "IOSchedulingClass=idle", "RuntimeMaxSec=1200",
              "TimeoutStopSec=3", "BindsTo=cypherdj-vorbereitung-nacht-j.service", "After=cypherdj-vorbereitung-nacht-j.service"):
        assert p in e, p
    # the command comes last, after "--", one argument per word: the path with umlauts, an apostrophe, spaces and "#" stays one word
    i = a.index("--")
    assert a[i + 1:] == ["/py/python", "-m", "werkstatt.single", "--quelle", PFAD]


def test_child_without_runner_unit_has_no_binding():
    a = unit.kind_argumente(["true"], nr=1, instanz="", speicher_mb=256, zeitlimit_s=600)
    e = _eig(a)
    assert not [p for p in e if p.startswith(("BindsTo=", "After="))]
    assert "--slice=cypherdj-vorbereitung.slice" in a and "--unit=cypherdj-vorbereitung-kind-1" in a
    assert not [x for x in a if x.startswith("--working-directory")]


def test_child_environment_goes_through_setenv():
    a = unit.kind_argumente(["true"], nr=1, instanz="", speicher_mb=256, zeitlimit_s=600, umgebung={"CYPHERDJ_INSTANZ": "j", "X": "a b=c"})
    assert "--setenv=CYPHERDJ_INSTANZ=j" in a and "--setenv=X=a b=c" in a


def test_child_limits_must_be_positive_whole_numbers():
    with pytest.raises(ValueError):
        unit.kind_argumente(["true"], nr=1, instanz="", speicher_mb=0, zeitlimit_s=60)
    with pytest.raises(ValueError):
        unit.kind_argumente(["true"], nr=1, instanz="", speicher_mb=64, zeitlimit_s=0)
    with pytest.raises(ValueError):
        unit.kind_argumente([], nr=1, instanz="", speicher_mb=64, zeitlimit_s=60)


def test_runner_arguments_lie_in_the_slice_and_are_not_waited_for():
    a = unit.laeufer_argumente("nacht", ["/py/python", "-m", "vorbereitung", "lauf", "--nacht"], instanz="j", zeitlimit_s=7 * 3600)
    assert a[:2] == ["systemd-run", "--user"]
    assert "--scope" not in a and "--wait" not in a
    assert "--slice=cypherdj-vorbereitung-j.slice" in a and "--unit=cypherdj-vorbereitung-nacht-j" in a and "--collect" in a
    e = _eig(a)
    assert "RuntimeMaxSec=25200" in e and "CPUWeight=10" in e and "Nice=19" in e
    assert a[a.index("--") + 1:] == ["/py/python", "-m", "vorbereitung", "lauf", "--nacht"]
