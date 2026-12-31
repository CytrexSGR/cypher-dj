"""The genre axis: one hand-kept source (djk/ui/presets/genres.json) covers the vocabulary and names resolvable sources; the generated
stock (genre_stock.json and the sections in the djk-craft genre cards) is current, names only things that exist, and turns red otherwise."""
import importlib.util
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
SCRIPT = REPO / "djk" / "tools" / "genre_cards.py"


def modul(name: str, pfad: Path):
    spec = importlib.util.spec_from_file_location(name, pfad)
    m = importlib.util.module_from_spec(spec)
    sys.modules[name] = m
    spec.loader.exec_module(m)
    return m


gc = modul("genre_cards", SCRIPT)


def lese(p: Path):
    return json.loads(p.read_text(encoding="utf8"))


VOC = lese(REPO / "djk" / "ui" / "presets" / "vokabular.json")["inhalt"]
SOURCE = lese(REPO / "djk" / "ui" / "presets" / "genres.json")
STOCK = lese(REPO / "djk" / "ui" / "presets" / "genre_stock.json")
CARDS = gc.skill_folder(REPO) / "references" / "genres.md"
CARD_FILES = [CARDS, *sorted(CARDS.parent.glob("genres-*.md"))]
KAT = lese(REPO / "djk" / "instruments" / "modular_dsp" / "kategorien.json")


def rolle(genre: str, name: str) -> dict:
    return next(r for r in STOCK["genres"][genre]["roles"] if r["role"] == name)


# ---------------------------------------------------------------- the source


def test_source_has_exactly_the_vocabulary_genres():
    assert sorted(SOURCE["genres"]) == sorted(VOC["genre"])
    assert gc.check_source(gc.load(REPO)) == []


def test_every_instrument_sound_belongs_to_exactly_one_role():
    pairs = sorted(f"{a}.{u}" for a, us in VOC["familien"]["instrument"].items() for u in us)
    assert sorted(s for sounds in SOURCE["roles"].values() for s in sounds) == pairs


def test_researched_archetypes_moved_into_the_source():
    assert not (REPO / "djk" / "instruments" / "modular_dsp" / "genre_archetypen.json").exists()
    named = lambda g: {s for s, e in SOURCE["genres"][g]["sounds"].items() if e.get("archetypes")}
    assert named("techno") == {"pluck.stab", "pad.strings", "lead.poly", "pad.atmosphere", "keys.chord"}
    assert named("trance") == {"lead.supersaw", "pad.strings", "pad.analog", "keys.chord", "pluck.synth", "lead.poly", "bass.pluck"}
    assert named("disco") >= {"pad.strings", "pluck.stab", "keys.chord", "pad.analog", "pluck.string"}
    assert named("garage") >= {"keys.organ", "keys.electric_piano", "pluck.stab", "keys.chord", "pad.analog", "pluck.string", "keys.bell", "bass.pluck"}
    assert named("hardstyle") >= {"lead.supersaw", "keys.chord", "pluck.stab", "pluck.synth", "pluck.mallet", "pad.analog"}


# ---------------------------------------------------------------- the generated data


def test_generated_files_are_current():
    r = subprocess.run([sys.executable, str(SCRIPT), "--pruefen"], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


def test_the_generated_stock_has_its_own_file_and_every_card_one_pointer_line():
    text = "\n".join(p.read_text(encoding="utf8") for p in CARD_FILES)
    stock = (CARDS.parent / "studio-stock.md").read_text(encoding="utf8")
    assert "### Studio stock" not in text and "<!-- genre-stock" not in text
    for g in VOC["genre"]:
        label, cards = SOURCE["genres"][g]["label"], SOURCE["genres"][g]["cards"]
        assert stock.count(f"\n## {label}\n") == 1, g
        for card in cards:
            # a card lives in genres.md or in a sibling genres-*.md
            files = [CARDS, *sorted(CARDS.parent.glob("genres-*.md"))]
            section = next(s for s in (gc.card_section(f.read_text(encoding="utf8"), card) for f in files) if s)
            lines = [z for z in section.splitlines() if z.startswith("Studio stock (generated):")]
            assert len(lines) == 1 and f'"{label}"' in lines[0] and "studio-stock.md" in lines[0], (g, card, lines)
        if not cards:
            assert label in next(z for z in text.splitlines() if z.startswith("Studio stock (generated):") and "no card yet" in z), g


def test_the_card_files_still_fit_one_read():
    # an agent reads genres.md first (SKILL.md); with the stock sections inside it was 152423 characters = 72406 tokens, over one Read
    for p in CARD_FILES:
        assert len(p.read_text(encoding="utf8")) < 105_000, p.name


def test_a_roles_own_graphs_come_before_the_broad_ones():
    for g, e in STOCK["genres"].items():
        for r in e["roles"]:
            role = set(STOCK["roles"][r["role"]])
            for fit, names in r["graphs"].items():
                own = [set(KAT[n]["eignung"]["kann"]) <= role for n in names]
                assert own == sorted(own, reverse=True), (g, r["role"], fit, names)
    bass = rolle("tech_house", "bass")["graphs"]["usable"]
    assert {"bass-rolling", "bass-pluck"} <= set(bass[:gc.SHOW_GRAPHS]), bass


def test_a_church_instrument_is_not_offered_where_it_does_not_belong():
    assert "house" not in KAT["vcsl-harpsichord"]["eignung"]["genre"]["brauchbar"]
    assert "tech_house" not in KAT["vcsl-pipe-organ"]["eignung"]["genre"]["brauchbar"]


def test_tech_house_stock_answers_by_role():
    t = STOCK["genres"]["tech_house"]
    assert t["cards"] == ["G19", "G24", "G29"]
    for name in ("kick", "clap", "hats", "percussion", "bass", "chords", "vocal"):
        assert rolle("tech_house", name)["sounds"], name
    bass = rolle("tech_house", "bass")
    assert bass["presets"] and all(p.startswith("werk:") for p in bass["presets"])
    assert "bass-rolling" in bass["graphs"]["strong"] + bass["graphs"]["usable"]
    assert "drums-hihat" in rolle("tech_house", "hats")["graphs"]["usable"]
    vocal = rolle("tech_house", "vocal")
    assert vocal["presets"] == [] and vocal["graphs"] == {"strong": [], "usable": []}
    assert "fx.vocal" in t["no_graph"] and "fx.vocal" in t["no_preset"]
    assert any("no mix curve of its own" in g for g in t["gaps"]), t["gaps"]


def test_every_id_in_the_stock_exists():
    kat = lese(REPO / "djk" / "instruments" / "modular_dsp" / "kategorien.json")
    ids = set(gc.factory_presets(REPO))
    for g, e in STOCK["genres"].items():
        for r in e["roles"]:
            assert set(r["graphs"]["strong"] + r["graphs"]["usable"]) <= set(kat), g
            assert set(r["presets"]) <= ids and set(r["untagged"]) <= ids, g
        for ids_je_art in e["effects"].values():
            assert set(ids_je_art) <= ids, g


def test_suitability_reads_the_genre_source():
    eb = modul("eignung_bauen", REPO / "djk" / "tools" / "eignung_build.py")
    voc = eb.vokabular()
    assert "tech_house" in eb.archetyp_genres(["drums.hihat"], voc)
    assert "acid" in eb.archetyp_genres(["bass.acid", "lead.acid"], voc)
    kat = lese(REPO / "djk" / "instruments" / "modular_dsp" / "kategorien.json")
    for graph in ("bass-rolling", "drums-hihat", "drums-clap"):
        g = kat[graph]["eignung"]["genre"]
        assert "tech_house" in g["stark"] + g["brauchbar"], graph


def test_merge_regenerates_suitability_then_the_genre_stock():
    mb = modul("merge_branch", REPO / "djk" / "tools" / "merge_branch.py")
    cmds = mb.generator_commands(set())
    assert cmds.index(["python3", "djk/tools/eignung_build.py"]) < cmds.index(["python3", "djk/tools/genre_cards.py"])


# ---------------------------------------------------------------- red on a copy of the tree

COPY = ("djk/ui/presets/genres.json", "djk/ui/presets/genre_stock.json", "djk/ui/presets/vokabular.json", "djk/ui/presets/hoerbank_phrasen.json",
        "djk/ui/presets/factory", "djk/instruments/modular_dsp/kategorien.json", "djk/instruments/modular_dsp/eignung_ohne_graph.json",
        "djk/instruments/modular_dsp/recipes/RECIPES.md", "djk/instruments/modular_dsp/geraete.json", "djk/instruments/modular_dsp/demos",
        "djk/hand/mischung_ziele.json", "djk/starter/kits.json")


@pytest.fixture
def tree(tmp_path):
    skill = gc.skill_folder(REPO).relative_to(REPO)
    for rel in (*COPY, str(skill)):
        src, dst = REPO / rel, tmp_path / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        (shutil.copytree if src.is_dir() else shutil.copyfile)(src, dst)
    return tmp_path


def lauf(root: Path, *args: str):
    return subprocess.run([sys.executable, str(SCRIPT), "--root", str(root), *args], capture_output=True, text=True)


def cards_of(root: Path) -> Path:
    return gc.skill_folder(root) / "references" / "genres.md"


def aendere_json(root: Path, rel: str, fn) -> None:
    p = root / rel
    d = lese(p)
    fn(d)
    p.write_text(json.dumps(d), encoding="utf8")


def test_the_copy_is_current_and_writing_again_changes_nothing(tree):
    assert lauf(tree, "--pruefen").returncode == 0
    vorher = (cards_of(tree).read_bytes(), (tree / "djk/ui/presets/genre_stock.json").read_bytes())
    assert lauf(tree).returncode == 0
    assert (cards_of(tree).read_bytes(), (tree / "djk/ui/presets/genre_stock.json").read_bytes()) == vorher


def test_an_edited_stock_file_is_stale_and_writing_restores_it(tree):
    stock = cards_of(tree).parent / "studio-stock.md"
    original = stock.read_text(encoding="utf8")
    stock.write_text(original.replace("Mix target", "Mix goal", 1), encoding="utf8")
    r = lauf(tree, "--pruefen")
    assert r.returncode == 1 and "studio-stock.md" in r.stderr, r.stderr
    assert lauf(tree).returncode == 0
    assert stock.read_text(encoding="utf8") == original


def pointer_line(text: str, label: str) -> str:
    return next(z for z in text.splitlines() if z.startswith("Studio stock (generated):") and f'"{label}"' in z)


@pytest.mark.parametrize("damage", [
    lambda line: "",                                  # the line is gone
    lambda line: line.replace("section", "chapter"),  # edited by hand
    lambda line: line[: len(line) // 2],              # cut in the middle
])
def test_a_damaged_pointer_line_is_stale_and_no_hand_text_is_lost(tree, damage):
    original = cards_of(tree).read_text(encoding="utf8")
    line = pointer_line(original, "tech house")
    hand = "A sentence a person added after the generated line."
    cards_of(tree).write_text(original.replace(line, damage(line) + f"\n\n{hand}"), encoding="utf8")
    r = lauf(tree, "--pruefen")
    assert r.returncode == 1 and "genres.md" in r.stderr, (r.returncode, r.stderr)
    assert lauf(tree).returncode == 0
    assert lauf(tree).returncode == 0
    text = cards_of(tree).read_text(encoding="utf8")
    assert text.count(hand) == 1 and pointer_line(text, "tech house") == line and lauf(tree, "--pruefen").returncode == 0


@pytest.mark.parametrize("leftover", ["<!-- genre-stock:tech_house begin: old -->", "<!-- genre-stock:tech_house end -->", "### Studio stock: tech house"])
def test_stock_text_pasted_into_the_cards_is_an_error(tree, leftover):
    text = cards_of(tree).read_text(encoding="utf8")
    cards_of(tree).write_text(text.replace("\n## G19:", f"\n{leftover}\n\n## G19:", 1), encoding="utf8")
    r = lauf(tree, "--pruefen")
    assert r.returncode == 2 and "genres.md" in r.stderr, (r.returncode, r.stderr)
    assert lauf(tree).returncode == 2 and leftover in cards_of(tree).read_text(encoding="utf8"), "nothing is written over a source error"


def test_the_second_card_file_is_generated_and_checked_like_the_first(tree):
    hard = cards_of(tree).parent / "genres-hard.md"
    original = hard.read_text(encoding="utf8")
    hard.write_text(original.replace(pointer_line(original, "schranz"), ""), encoding="utf8")
    r = lauf(tree, "--pruefen")
    assert r.returncode == 1 and "genres-hard.md" in r.stderr, (r.returncode, r.stderr)
    assert lauf(tree).returncode == 0
    assert pointer_line(hard.read_text(encoding="utf8"), "schranz") and "no card yet" not in hard.read_text(encoding="utf8")


def test_a_card_number_written_in_both_card_files_is_an_error(tree):
    text = cards_of(tree).read_text(encoding="utf8")
    cards_of(tree).write_text(text.replace("\n## G19:", "\n## G20: A second one\n\n## G19:", 1), encoding="utf8")
    r = lauf(tree, "--pruefen")
    assert r.returncode == 2 and "G20 is written twice" in r.stderr, (r.returncode, r.stderr)


def test_a_kit_on_a_graph_that_does_not_exist_is_an_error(tree):
    aendere_json(tree, "djk/starter/kits.json", lambda d: d[0].__setitem__("graph", "drums-does-not-exist"))
    r = lauf(tree, "--pruefen")
    assert r.returncode == 2 and "drums-does-not-exist" in r.stderr, (r.returncode, r.stderr)


def test_a_factory_preset_on_a_graph_that_does_not_exist_is_an_error(tree):
    rel = "djk/ui/presets/factory/modular/percussion-shaker-shaker.preset.json"
    aendere_json(tree, rel, lambda d: d.__setitem__("graph", "percussion-gone"))
    r = lauf(tree, "--pruefen")
    assert r.returncode == 2 and "percussion-gone" in r.stderr, (r.returncode, r.stderr)


def test_a_bare_graph_name_in_hand_text_must_exist(tree):
    text = cards_of(tree).read_text(encoding="utf8")
    cards_of(tree).write_text(text.replace("\n## G19:", "\nPlay it on `bass-rollin`.\n\n## G19:", 1), encoding="utf8")
    r = lauf(tree, "--pruefen")
    assert r.returncode == 2 and "bass-rollin" in r.stderr, (r.returncode, r.stderr)


@pytest.mark.parametrize("name, alt, neu, wort", [
    ("references/pairings.md", "| tech house | G19 |", "| tech house | G99 |", "G99"),
    ("references/pairings.md", "| tech house | G19 |", "| tech house | G11 |", "tech house"),
    ("SKILL.md", "tech house is G19", "tech house is G11", "tech house"),
    ("SKILL.md", "tech house is G19", "tech house is G42", "G42"),
])
def test_the_genre_to_card_mapping_of_the_skill_follows_the_source(tree, name, alt, neu, wort):
    datei = gc.skill_folder(tree) / name
    text = datei.read_text(encoding="utf8")
    assert alt in text, alt
    datei.write_text(text.replace(alt, neu), encoding="utf8")
    r = lauf(tree, "--pruefen")
    assert r.returncode == 2 and wort in r.stderr, (r.returncode, r.stderr)


def test_a_new_factory_preset_makes_the_stock_stale(tree):
    ordner = tree / "djk/ui/presets/factory/modular"
    p = lese(ordner / "percussion-shaker-shaker.preset.json")
    p["name"] = "AAA Shaker"
    (ordner / "aaa-shaker.preset.json").write_text(json.dumps(p), encoding="utf8")
    r = lauf(tree, "--pruefen")
    assert r.returncode == 1 and "genre_stock.json" in r.stderr, r.stderr


def test_hand_text_outside_the_sections_is_free(tree):
    text = cards_of(tree).read_text(encoding="utf8")
    cards_of(tree).write_text(text.replace("\n## G19:", "\nA sentence a person added.\n\n## G19:", 1), encoding="utf8")
    r = lauf(tree, "--pruefen")
    assert r.returncode == 0, r.stderr


@pytest.mark.parametrize("fn, wort", [
    (lambda d: d["genres"]["tech_house"]["sounds"]["bass.pluck"].pop("from"), "bass.pluck"),
    (lambda d: d["genres"]["tech_house"]["sounds"]["bass.pluck"].__setitem__("from", "G99"), "G99"),
    (lambda d: d["genres"]["tech_house"]["sounds"]["bass.pluck"].__setitem__("from", "recipe:bass.nothing"), "bass.nothing"),
    (lambda d: d["genres"]["idm"].__setitem__("sounds", {}), "idm"),
    (lambda d: d["genres"].pop("idm"), "idm"),
    (lambda d: d["genres"]["tech_house"].__setitem__("cards", ["G99"]), "G99"),
    (lambda d: d["genres"]["tech_house"]["mix"].__setitem__("target", "no_curve"), "no_curve"),
    (lambda d: d["genres"]["tech_house"]["sounds"].__setitem__("bass.organ", {"from": "judgement"}), "bass.organ"),
])
def test_a_broken_source_is_an_error(tree, fn, wort):
    aendere_json(tree, "djk/ui/presets/genres.json", fn)
    r = lauf(tree, "--pruefen")
    assert r.returncode == 2 and wort in r.stderr, (r.returncode, r.stderr)


@pytest.mark.parametrize("wort", ["werk:baukasten/no-such-preset", "werk:rb338/no-such-line"])
def test_a_preset_id_in_a_card_must_exist(tree, wort):
    text = cards_of(tree).read_text(encoding="utf8")
    cards_of(tree).write_text(text.replace("\n## G19:", f"\nLoad `{wort}`.\n\n## G19:", 1), encoding="utf8")
    r = lauf(tree, "--pruefen")
    assert r.returncode == 2 and wort in r.stderr, (r.returncode, r.stderr)
