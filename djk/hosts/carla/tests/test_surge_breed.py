"""BREED for Surge presets (surge_breed.py, surge_features.py). The pure parts and the selection run everywhere with a stand-in for the
plugin; the class at the end loads Surge XT (CLAP) and skips where the plugin, its factory patches or ffmpeg are missing."""
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pytest

import surge_sound as klang
import surge_breed as sb
import surge_features as sf
import surge_render as sr

HIER = Path(__file__).resolve().parent
INIT_PATCH = klang.carxs_patch((HIER / "data" / "surge-init.carxs").read_text())
DATEN = Path(os.environ.get("CYPHERDJ_TEST_SURGE_DATEN") or Path.home() / ".local/share/cypherdj/surge-daten/usr")
CLAP = DATEN / "lib/clap/Surge XT.clap"
WERK = DATEN / "share/surge-xt/patches_factory"
T = np.arange(10 * sf.RATE) / sf.RATE
PHRASE = {"bpm": 130.0, "beats": 8.0, "noten": [[b + 0.5, 48, 0.4, 100] for b in range(8)], "halte": 48}


def held(wave, envelope):
    """A note of 8 s with a short release, as the measure render hears it."""
    release = np.where(T < sf.HOLD_S, 1.0, np.exp(-(T - sf.HOLD_S) / 0.1))
    return wave * envelope * release


def sine(hz):
    return 0.3 * np.sin(2 * np.pi * hz * T)


def saw(hz):
    return 0.2 * (2 * ((hz * T) % 1) - 1)


def analyse(x):
    return sf.analyse(x, x)


# --- the measures and the role of a sound -----------------------------------------------------------------------------------------
@pytest.mark.parametrize("x, mono, role", [
    (held(saw(261.6), np.minimum(T / 1.5, 1)), False, "pad"),        # slow attack
    (held(sine(65.4), np.ones_like(T)), False, "bass"),              # sounds two octaves below the note
    (held(saw(261.6), np.exp(-T / 0.15)), False, "pluck"),           # gone while the key is held
    (held(saw(261.6), np.exp(-T / 1.5)), False, "keys"),             # decays slowly
    (held(saw(261.6), np.ones_like(T)), True, "lead"),               # sustained, one voice
])
def test_the_role_is_read_off_the_sound(x, mono, role):
    assert sf.role_of(analyse(x)["role"], mono, None)[0] == role


def test_a_name_hint_only_decides_where_the_sound_does_not():
    sustained = analyse(held(saw(261.6), np.ones_like(T)))["role"]
    assert sf.role_of(sustained, False, "keys")[0] == "keys"
    assert sf.role_of(sustained, False, "pad")[0] == "pad"
    assert sf.role_of(sustained, False, None)[0] == "lead"
    plucked = analyse(held(saw(261.6), np.exp(-T / 0.15)))["role"]
    assert sf.role_of(plucked, False, "pad")[0] == "pluck"


def test_a_mellow_sound_at_the_height_of_the_note_is_no_bass_unless_its_parent_was_one():
    mellow = analyse(held(sine(130.8), np.ones_like(T)))["role"]      # dark, but not below the note that was played
    assert sf.role_of(mellow, False, "keys")[0] == "keys"
    assert sf.role_of(mellow, False, None)[0] == "lead"
    assert sf.role_of(mellow, False, "bass") == ("bass", "sub")
    decaying = analyse(held(sine(130.8), np.exp(-T / 1.5)))["role"]
    assert sf.role_of(decaying, False, "keys")[0] == "keys"


def test_every_role_has_a_sub_kind_of_the_vocabulary():
    words = json.loads((HIER.parents[2] / "ui/presets/vokabular.json").read_text())["inhalt"]
    kinds = words["familien"]["instrument"]
    for x, mono in [(held(sine(65.4), np.ones_like(T)), False), (held(saw(261.6), np.minimum(T / 1.5, 1)), False),
                    (held(saw(261.6), np.exp(-T / 0.15)), False), (held(saw(261.6), np.exp(-T / 1.5)), False), (held(saw(261.6), np.ones_like(T)), True)]:
        role, sub = sf.role_of(analyse(x)["role"], mono, None)
        assert sub in kinds[role], (role, sub)
    for centroid, side in [(3000, -20), (200, -20), (700, -6), (700, -40), (700, -20), (1100, -20)]:
        assert sf.word_of(centroid, side) in words["charakter"]


def test_the_timbre_does_not_depend_on_the_level():
    x = held(saw(261.6), np.ones_like(T))
    assert np.abs(analyse(x)["timbre"] - analyse(0.05 * x)["timbre"]).max() < 0.2


def test_the_distance_is_the_median_over_all_pairs_of_renders_and_noise_is_the_spread_of_one_sound():
    take = lambda v: np.full(sf.FEATURES, float(v))
    a = {"takes": [take(0), take(0), take(9)]}
    b = {"takes": [take(1), take(1), take(1)]}
    assert sf.distance(a, b) == pytest.approx(1.0)          # one odd render does not decide
    assert sf.noise(b) == 0.0 and sf.noise(a) == pytest.approx(9.0)
    assert sf.too_close(a, b, 5.0) and not sf.too_close(b, {"takes": [take(8)] * 3}, 5.0)
    assert sf.too_close(a, {"takes": [take(7)] * 3}, 5.0), "inside the noise of one of the two it is the same sound"


def test_the_listening_order_starts_with_the_most_different_and_goes_on_far_from_what_was_heard():
    at = [0.0, 1.0, 2.0, 20.0, 10.0]
    d = [[abs(x - y) for y in at] for x in at]
    assert sf.most_different_first(d) == [3, 0, 4, 2, 1]


# --- crossing whole blocks -------------------------------------------------------------------------------------------------------
def patch_with(**values):
    xml = klang.setze(klang.xml_aus_patch(INIT_PATCH), {k: str(v) for k, v in values.items()})
    return klang.patch_mit_xml(INIT_PATCH, xml)


def value(patch, name):
    return float(dict((n, a) for n, a in klang.werte(klang.xml_aus_patch(patch)))[name].split('value="')[1].split('"')[0])


KEYS = {"a_osc1_type": "source", "a_level_o1": "source", "a_filter1_cutoff": "filter", "a_env1_attack": "env", "a_lfo0_rate": "mod",
        "fx1_type": "fx", "a_send_fx_1": "fx", "a_polymode": None, "volume": None, "scenemode": None, "a_f_balance": "filter",
        "a_vca_level": "env", "a_ws_type": "filter", "b_osc2_pitch": "source", "b_env2_decay": "env"}


def test_every_parameter_belongs_to_one_block():
    assert {k: sf.block_of(k) for k in KEYS} == KEYS


def test_a_cross_takes_the_named_blocks_from_the_second_parent_and_everything_else_from_the_first():
    a = patch_with(a_osc1_type=1, a_filter1_cutoff=1.0, a_env1_attack=-1.0, a_lfo0_rate=1.0, a_polymode=0, volume=-3.0, a_send_fx_1=-2.0)
    b = patch_with(a_osc1_type=2, a_filter1_cutoff=2.0, a_env1_attack=-2.0, a_lfo0_rate=2.0, a_polymode=1, volume=-9.0, a_send_fx_1=-7.0)
    wavetables = b"\x07" * 16
    child = sf.cross(a + wavetables, b, {"filter", "env", "mod"})
    assert [value(child, n) for n in ("a_osc1_type", "a_filter1_cutoff", "a_env1_attack", "a_lfo0_rate", "a_polymode", "volume", "a_send_fx_1")] \
        == [1, 2.0, -2.0, 2.0, 0, -3.0, -2.0]
    assert child.endswith(wavetables), "the oscillators' wavetables stay with the source parent"
    assert value(sf.cross(a, b, {"env", "fx"}), "a_filter1_cutoff") == 1.0
    assert value(sf.cross(a, b, {"env", "fx"}), "a_send_fx_1") == -7.0


def test_a_modulation_routing_travels_with_the_parameter_it_moves_and_the_step_patterns_with_the_modulation():
    xml = klang.xml_aus_patch(INIT_PATCH)
    start = xml.index("<a_filter1_cutoff ")
    end = xml.index("/>", start)
    routed = xml[:start] + xml[start:end].rstrip() + '><modrouting source="17" depth="3.5" /></a_filter1_cutoff>' + xml[end + 2:]
    routed = routed.replace("<stepsequences />", "<stepsequences><sequence n=\"1\" /></stepsequences>") if "<stepsequences />" in routed \
        else routed.replace("<stepsequences>", "<stepsequences><sequence n=\"1\" />", 1)
    b = klang.patch_mit_xml(INIT_PATCH, routed)
    child = klang.xml_aus_patch(sf.cross(INIT_PATCH, b, {"filter"}))
    assert '<modrouting source="17" depth="3.5" />' in child and '<sequence n="1" />' not in child
    assert '<sequence n="1" />' in klang.xml_aus_patch(sf.cross(INIT_PATCH, b, {"mod"}))


# --- the run: who becomes a child ------------------------------------------------------------------------------------------------
class Lab:
    """Stands in for Surge: the sound of a patch is read off two of its values, so crossing really changes it."""

    def __init__(self, quiet=(), sick=(), clock=None, per_level=0.0):
        self.measured, self.levelled, self.quiet, self.sick, self.clock, self.per_level = 0, [], set(quiet), set(sick), clock, per_level

    def upgrade(self, patches):
        return list(patches)

    def measure(self, patches):
        out = []
        for p in patches:
            self.measured += 1
            cut, env = value(p, "a_filter1_cutoff"), value(p, "a_env1_attack")
            timbre = np.concatenate([np.full(sf.FEATURES // 2, cut), np.full(sf.FEATURES - sf.FEATURES // 2, env)])
            health = [10.0, 0.5, 0.1, 0.0, 9.0]
            if (cut, env) in self.sick:
                health = [99.0, 0.5, 0.1, 0.0, 9.0]
            role = {"attack_s": 0.01, "held_db": -1.0, "mid_db": -1.0, "low_share": 0.0, "centroid_hz": 900.0, "release_s": 0.1, "side_db": -20.0}
            out.append({"takes": [timbre] * 3, "health": health, "role": role, "peak_db": -10.0})
        return out

    def level(self, items, job):
        out = []
        for patch, phrase in items:
            if self.clock is not None:
                self.clock.t += self.per_level
            key = (value(patch, "a_filter1_cutoff"), value(patch, "a_env1_attack"))
            self.levelled.append(phrase)
            lufs = -40.0 if key in self.quiet else -21.4
            out.append((sr.mit_volume(patch, -6.0), {"volume": -6.0, "lufs": lufs, "spitze_db": -5.0}))
        return out


class Clock:
    t = 0.0

    def __call__(self):
        return self.t


def parents(tmp_path, n=8):
    out = []
    for i in range(n):
        p = tmp_path / f"p{i}.fxp"
        p.write_bytes(klang.fxp_bauen(patch_with(a_filter1_cutoff=12.0 * i, a_env1_attack=-40.0 + 11.0 * ((3 * i) % 8), a_osc1_type=i % 3), f"p{i}"))
        out.append({"path": str(p), "role": "lead"})
    return out


def order(tmp_path, **more):
    phrases = {r: {**PHRASE, "halte": 36 if r == "bass" else 48, "bpm": 100.0 + i} for i, r in enumerate(("bass", "lead", "pad", "keys", "pluck"))}
    return {"parents": parents(tmp_path), "known": [], "out": str(tmp_path / "out"), "count": 4, "seed": 3, "phrases": phrases,
            "target_lufs": -21.4, "ceiling_dbfs": -4.4, "budget_s": 45, **more}


def test_children_are_crosses_that_are_new_next_to_parents_known_sounds_and_each_other(tmp_path):
    lab = Lab()
    job = order(tmp_path)
    r = sb.breed(job, lab)
    assert len(r["children"]) == 4 and r["tried"] >= r["clean"] >= 4
    assert 3.0 <= r["min_distance"] <= 5.2
    sounds = lab.measure([klang.fxp_lesen(Path(p["path"]).read_bytes()) for p in job["parents"]])
    kept = []
    for c in r["children"]:
        patch = klang.fxp_lesen(Path(c["file"]).read_bytes())
        assert sr.volume_von(patch) == -6.0 and c["volume"] == -6.0, "the level is in the state"
        assert c["a"] != c["b"] and 0 <= c["near"] < 8
        assert value(patch, "a_osc1_type") == c["a"] % 3, "the oscillators come from the first parent"
        (s,) = lab.measure([patch])
        assert not any(sf.too_close(s, o, r["min_distance"]) for o in sounds + kept)
        kept.append(s)
        assert c["role"] == "lead" and c["sub"] and c["word"] and c["distance"] >= r["min_distance"]
    assert {p["bpm"] for p in lab.levelled} == {101.0}, "each child is levelled in the phrase of the role it was given"
    assert sorted(Path(job["out"]).iterdir()) == sorted(Path(c["file"]) for c in r["children"])


def test_the_same_seed_gives_the_same_crosses_and_what_is_known_is_not_offered_again(tmp_path):
    job = order(tmp_path)
    first = sb.breed(job, Lab())
    again = sb.breed({**job, "out": str(tmp_path / "again")}, Lab())
    assert [(c["a"], c["b"]) for c in first["children"]] == [(c["a"], c["b"]) for c in again["children"]]
    known = sb.breed({**job, "out": str(tmp_path / "third"), "known": [c["file"] for c in first["children"]]}, Lab())
    pairs = lambda r: {Path(c["file"]).read_bytes() for c in r["children"]}
    assert not pairs(first) & pairs(known)


def test_broken_and_too_quiet_children_are_left_out(tmp_path):
    job = order(tmp_path)
    first = sb.breed(job, Lab())
    key = lambda c: (lambda p: (value(p, "a_filter1_cutoff"), value(p, "a_env1_attack")))(klang.fxp_lesen(Path(c["file"]).read_bytes()))
    quiet, sick = key(first["children"][0]), key(first["children"][1])
    r = sb.breed({**job, "out": str(tmp_path / "again")}, Lab(quiet=[quiet], sick=[sick]))
    keys = [key(c) for c in r["children"]]
    assert quiet not in keys and sick not in keys and len(keys) == 4


def test_a_run_stops_levelling_when_its_time_is_up_and_hands_over_what_it_has(tmp_path):
    clock = Clock()
    lab = Lab(clock=clock, per_level=20.0)
    r = sb.breed(order(tmp_path, count=8, threads=1), lab, clock=clock)
    assert 1 <= len(r["children"]) <= 3 and clock.t <= 60


def test_measures_are_kept_as_they_come_so_a_run_that_is_cut_off_still_gets_the_next_one_further(tmp_path):
    class CutOff(Lab):
        def measure(self, patches):
            if self.measured >= 8:
                raise sr.Abgelehnt("breed_too_slow", "time is up")
            return super().measure(patches)

    job = {"cache": str(tmp_path / "cache")}
    patches = [patch_with(a_filter1_cutoff=float(i)) for i in range(20)]
    with pytest.raises(sr.Abgelehnt):
        sb.measured(job, CutOff(), patches, patches)
    assert len(list((tmp_path / "cache").iterdir())) == 8
    lab = Lab()
    sounds = sb.measured(job, lab, patches, patches)
    assert lab.measured == 12 and [float(s["takes"][0][0]) for s in sounds] == [float(i) for i in range(20)]


def test_known_sounds_get_a_share_of_the_time_and_the_run_still_has_children(tmp_path):
    clock = Clock()

    class Slow(Lab):
        def measure(self, patches):
            clock.t += len(patches)
            return super().measure(patches)

    known = []
    for i in range(40):
        f = tmp_path / f"known{i}.fxp"
        f.write_bytes(klang.fxp_bauen(patch_with(a_filter1_cutoff=500.0 + i), "known"))
        known.append(str(f))
    lab = Slow()
    r = sb.breed(order(tmp_path, known=known, cache=str(tmp_path / "cache")), lab, clock=clock)
    assert r["children"] and len(list((tmp_path / "cache").iterdir())) <= 8 + 16 + len(r["children"]), "not all forty known sounds"


def test_the_measures_of_a_child_are_kept_under_its_levelled_state(tmp_path):
    class Never(Lab):
        def measure(self, patches):
            raise AssertionError("measured again")

    job = order(tmp_path, cache=str(tmp_path / "cache"))
    r = sb.breed(job, Lab())
    made = [klang.fxp_lesen(Path(c["file"]).read_bytes()) for c in r["children"]]
    assert all(s is not None for s in sb.measured(job, Never(), made, made))


def test_the_processes_share_the_work_of_one_child_and_a_child_that_is_not_done_in_time_is_none(monkeypatch):
    class Running:
        def __init__(self, out):
            self.out = out

        def get(self, timeout):
            if self.out is None:
                raise sb.multiprocessing.TimeoutError
            return self.out

    class Pool:
        def __init__(self):
            self.probes = []

        def map_async(self, work, items, chunksize):
            assert work is sb._peak and chunksize <= 4
            self.probes.append(len(items))
            return Running([0.1 * (i % 3 + 1) for i in range(len(items))])

    farm = sb.Farm(Pool(), time.monotonic() + 60)
    job = {"halte": 48}
    assert farm.stress_spitze(b"patch", job) == pytest.approx(0.3)
    assert farm.pool.probes == [len(sr.probes_for({"halte": 48}))] and len(job["probes"]) == sr.LOUDEST

    lab = sb.Lab.__new__(sb.Lab)
    lab.end, lab.pool = time.monotonic() + 60, Pool()
    levels = iter([("patch-a", {"lufs": -21.0}), "late", ("patch-c", {"lufs": -22.0})])

    def pegle(surge, patch, job):
        assert isinstance(surge, sb.Farm) and job["min_lufs"] == sb.MIN_LUFS
        out = next(levels)
        if out == "late":
            raise sb.multiprocessing.TimeoutError
        return out

    monkeypatch.setattr(sr, "pegle", pegle)
    monkeypatch.setattr(sb.Farm, "ends", lambda self, patch: True)
    r = lab.level([(b"a", PHRASE), (b"b", PHRASE), (b"c", PHRASE)], {"target_lufs": -21.4, "ceiling_dbfs": -4.4})
    assert [x and x[0] for x in r] == ["patch-a", None, "patch-c"]


def test_a_run_that_ran_out_of_time_without_a_child_says_so(tmp_path):
    clock = Clock()

    class Slow(Lab):
        def level(self, items, job):
            clock.t += 30
            return [None] * len(items)

    with pytest.raises(sr.Abgelehnt) as e:
        sb.breed(order(tmp_path), Slow(), clock=clock)
    assert e.value.grund == "breed_too_slow"

    class NothingFits(Lab):
        def level(self, items, job):
            return [None] * len(items)

    assert sb.breed(order(tmp_path), NothingFits(), clock=Clock())["children"] == []      # in time, just nothing to keep


def test_the_search_goes_on_after_levelling_while_children_are_missing(tmp_path):
    class Choosy(Lab):
        def level(self, items, job):
            (done,) = super().level(items, job)
            return [done] if len(self.levelled) > 10 else [None]     # the first ten found do not level

    r = sb.breed(order(tmp_path), Choosy(), clock=Clock())
    assert len(r["children"]) == 4 and "short" not in r


def test_a_search_cut_off_with_one_find_is_taken_up_again_after_it_was_levelled(tmp_path):
    clock = Clock()

    class OneEarly(Lab):
        """One healthy cross in the first batch, then nothing until the first share of the time (0.35 of 45 s) is used up."""

        def measure(self, patches):
            keys = [(value(p, "a_filter1_cutoff"), value(p, "a_env1_attack")) for p in patches]
            if self.measured == 0:
                self.parents = set(keys)
            one = next((i for i, k in enumerate(keys) if k not in self.parents), None) if self.measured == len(self.parents) else None
            out = []
            for i, s in enumerate(super().measure(patches)):
                clock.t += 0.5
                if self.measured > len(self.parents) and clock.t < 16.0 and i != one:
                    s = {**s, "health": [99.0] * 5}
                out.append(s)
            return out

    r = sb.breed(order(tmp_path), OneEarly(clock=clock, per_level=2.0), clock=clock)
    assert len(r["children"]) == 4 and "short" not in r, r


def test_fewer_children_than_asked_say_why(tmp_path):
    clock = Clock()
    r = sb.breed(order(tmp_path, count=8), Lab(clock=clock, per_level=20.0), clock=clock)
    assert len(r["children"]) < 8 and r["short"] == "time"

    class NothingFits(Lab):
        def level(self, items, job):
            return [None] * len(items)

    r = sb.breed(order(tmp_path), NothingFits(), clock=Clock())     # every cross there is was tried, in no time at all
    assert r["children"] == [] and r["short"] == "nothing_new" and r["tried"] > 96
    assert "short" not in sb.breed(order(tmp_path), Lab(), clock=Clock())


def test_a_further_search_the_plugin_does_not_finish_keeps_the_children_there_are(tmp_path):
    class Hangs(Lab):
        def level(self, items, job):
            (done,) = super().level(items, job)
            return [done] if len(self.levelled) == 1 else [None]

        def measure(self, patches):
            if self.levelled:
                raise sr.Abgelehnt("breed_too_slow", "Surge did not finish in time")
            return super().measure(patches)

    r = sb.breed(order(tmp_path), Hangs(), clock=Clock())
    assert len(r["children"]) == 1 and r["short"] == "time"


def test_too_few_usable_parents_are_refused(tmp_path):
    job = order(tmp_path)
    for p in job["parents"][1:]:
        Path(p["path"]).write_bytes(b"junk")
    with pytest.raises(sr.Abgelehnt) as e:
        sb.breed(job, Lab())
    assert e.value.grund == "parents_unusable"


# --- with the plugin -------------------------------------------------------------------------------------------------------------
FEHLT = None if CLAP.is_file() and WERK.is_dir() and shutil.which("ffmpeg") else f"Surge XT (CLAP), its factory patches or ffmpeg are not installed ({CLAP})"
FACTORY = ["Basses/Sub 1", "Leads/Tok", "Keys/EP 1", "Plucks/Clean", "Polysynths/Stab", "Pads/Choir Pad", "Basses/FM Bass 1", "Leads/Sharp"]


@pytest.mark.skipif(FEHLT is not None, reason=str(FEHLT))
class TestWithSurge:
    def run(self, tmp_path, **more):
        files = [f for f in (WERK / f"{n}.fxp" for n in FACTORY) if f.is_file()]
        if len(files) < 8:
            files += sorted(WERK.glob("Leads/*.fxp"))[: 8 - len(files)]
        job = order(tmp_path, count=2, threads=4, parents=[{"path": str(f), "role": "lead"} for f in files[:8]], cmd="breed",
                    clap=str(CLAP), data=str(DATEN / "share/surge-xt"), home=str(tmp_path / "home"), cache=str(tmp_path / "cache"), **more)
        t0 = time.time()
        p = subprocess.run([sys.executable, str(HIER.parent / "surge_breed.py")], input=json.dumps(job).encode(), capture_output=True, timeout=600)
        return json.loads(p.stdout), time.time() - t0, p.stderr[-2000:]

    def test_a_run_ends_in_time_however_busy_the_computer_is(self, tmp_path):
        r, seconds, _ = self.run(tmp_path, budget_s=4)
        assert seconds < 4 + sb.GRACE_S + 8, "the budget, the grace and the start of the processes"
        assert r["ok"] or r["grund"] == "breed_too_slow", r

    def test_a_breed_run_over_factory_patches_gives_levelled_new_states(self, tmp_path):
        r, _, log = self.run(tmp_path, budget_s=400)       # the time limit is the other test: here the machine may take its time
        assert r["ok"], (r, log)
        assert len(r["children"]) >= 1, r
        for c in r["children"]:
            assert c["peak_db"] <= -4.4 + 0.3, "nothing passes -1 dBFS after the lift of the bench"
            assert c["lufs"] >= -30
            assert sr.volume_von(klang.fxp_lesen(Path(c["file"]).read_bytes())) == pytest.approx(c["volume"], abs=1e-5)
        assert list((tmp_path / "cache").iterdir()), "the measures of the parents are kept for the next run"
