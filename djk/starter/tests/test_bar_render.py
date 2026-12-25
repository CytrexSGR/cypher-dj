"""The factory kits of the TAKT-16: the committed files are complete, and a checkout without the sound files (the public export carries no audio)
gets them rendered by the kit step of djk-starter. No render here: the renderer is replaced."""
import json
from pathlib import Path

from starter import break_render, bar_render as takt_render


def test_the_committed_kits_are_complete():
    for slug in takt_render.KITS:
        assert takt_render.vollstaendig(slug, takt_render.ZIEL), slug
        kit = json.loads((takt_render.ZIEL / slug / "kit.json").read_text())
        assert [s["role"] for s in kit["sounds"]] == list(takt_render.ROLLEN)
        assert sum((takt_render.ZIEL / slug / s["file"]).stat().st_size for s in kit["sounds"]) < 2_000_000, slug


def test_only_missing_kits_are_rendered(tmp_path, monkeypatch):
    gebaut, breaks = [], []
    monkeypatch.setattr(takt_render, "baue", lambda slug, programm, ziel, bericht: gebaut.append(slug))
    monkeypatch.setattr(break_render, "ergaenze", lambda ziel: breaks.append(ziel) or [])
    assert takt_render.ergaenze(tmp_path, programm=lambda: Path("render_kit")) == list(takt_render.KITS)
    assert gebaut == list(takt_render.KITS)
    assert breaks == [tmp_path / "breaks"], "the synthesised breaks are filled in too"
    gebaut.clear()
    breaks.clear()

    def keins():
        raise AssertionError("nothing is missing, so no renderer is needed")

    assert takt_render.ergaenze(takt_render.ZIEL, programm=keins) == []
    assert gebaut == [] and breaks == []
