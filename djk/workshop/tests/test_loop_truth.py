"""The test set of the note readers, without a renderer: a stand-in plays a click per hit."""
import numpy as np

from werkstatt import loop_truth as lt

ROLES = {role: [{"name": f"{role}-a", "graph": "glide-sub" if role == "bass" else role, "role": role, "knobs": {}, "pins": None,
                 "file": "", "offset": -12 if role == "bass" else 0}] for role in lt.ROLES}


def click(preset, hits, gate, seconds, knobs):
    out = np.zeros((int(round(seconds * lt.SR)), 2), np.float32)
    for _, t, v in hits:
        out[int(t * lt.SR):int(t * lt.SR) + 48] = v
    return out


def test_the_plan_has_the_classes_and_full_mixes_that_fit():
    plan = lt.plan()
    assert len(plan) == 200
    assert {k: sum(p[0] == k for p in plan) for k in lt.COUNTS} == {"drums": 50, "bass": 50, "chords": 60, "lead": 20, "mix": 20}
    numbers = {(klass, i): n for klass, i, n in plan}
    assert len(lt.FULL_MIXES) == 40
    assert all(len({numbers[part] for part in mix}) == 1 for mix in lt.FULL_MIXES)


def test_a_loop_is_the_same_for_the_same_seed_and_has_the_length_of_its_bars():
    a, truth = lt.make_loop(click, 1, "chords", 3, 3, ROLES)
    b, again = lt.make_loop(click, 1, "chords", 3, 3, ROLES)
    other, _ = lt.make_loop(click, 2, "chords", 3, 3, ROLES)
    assert truth == again and np.array_equal(a, b)
    assert len(other) != len(a) or not np.array_equal(other, a)
    assert len(a) == round(truth["bars"] * 240 / truth["bpm"] * lt.SR)
    assert 84 <= truth["bpm"] <= 174 and 2 <= truth["bars"] <= 4


def test_bass_is_one_voice_and_the_slides_overlap_by_gate():
    for index in (0, 1):                                     # 0 slides, 1 does not
        _, parts = lt.compose(1, "bass", index, index, ROLES)
        preset, notes, glide = parts[0]
        assert all(n["send"] == n["midi"] + 12 for n in notes)          # the preset sounds an octave down
        if index == 0:
            assert glide == {4: 0.3} and len({n["dur"] for n in notes}) == 1
            assert any(n["slide_into_next"] for n in notes[:-1])
            assert all(a["midi"] != b["midi"] for a, b in zip(notes, notes[1:]))
        _, truth = lt.make_loop(click, 1, "bass", index, index, ROLES)
        assert all(a["t"] + a["dur"] <= b["t"] + 1e-4 for a, b in zip(truth["notes"], truth["notes"][1:]))


def test_every_note_of_a_dry_loop_is_in_the_audio():
    audio, truth = lt.make_loop(click, 1, "drums", 0, 0, ROLES)
    assert truth["fx"] == "dry"
    for n in truth["notes"]:
        at = int(n["t"] * lt.SR)
        assert np.abs(audio[at:at + 48]).max() > 0


def test_effects_keep_length_and_wrap_around():
    x = np.zeros((lt.SR, 2))
    x[-10] = 1.0
    r = np.random.default_rng(0)
    for y in (lt.echo(x, 120, r), lt.reverb(x, r), lt.filter_sweep(x, r, 200, 4000)):
        assert y.shape == x.shape
        assert np.abs(y[:lt.SR // 2]).max() > 1e-4           # the tail of the last samples starts the loop


def test_split_is_by_hash_per_role_and_keeps_trained_graphs_out_of_test():
    split = lt.make_split({"kick": ["a", "b", "c", "d"], "keys": ["drums-909", "e"]})
    assert sum(split[g] == "test" for g in "abcd") == 2
    assert split["drums-909"] == "train" and split["e"] == "test"
    assert split == lt.make_split({"kick": ["d", "c", "b", "a"], "keys": ["e", "drums-909"]})


def test_the_committed_split_has_no_trained_graph_in_test_and_every_role():
    split = lt.load_split()
    assert not any(split.get(g) == "test" for g in lt.TRAINED_ON)
    roles = {p["role"] for p in lt.factory_presets() if split.get(p["graph"]) == "test"}
    assert set(lt.ROLES) <= roles


def test_scores_pair_one_to_one_and_prefer_the_right_pitch():
    truth = [(0.0, 60), (0.0, 64), (1.0, 62)]
    counts = lt.match(truth, [(0.01, 64), (0.02, 60), (1.2, 62), (1.0, 50)])
    assert counts == {"onset": 3, "note": 2, "truth": 3, "found": 4}
    s = lt.scores([counts])
    assert round(s["onset_f1"], 3) == round(6 / 7, 3) and round(s["note_f1"], 3) == round(4 / 7, 3) and s["pitch_acc"] == 2 / 3
