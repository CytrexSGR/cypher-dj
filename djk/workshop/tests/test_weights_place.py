"""Where the model weights are looked for: next to the workshop code (a source checkout), else in the user's workshop (`cypher-dj workshop`)."""
from pathlib import Path

from werkstatt import grid_tools as raster_werkzeuge, stems


def test_the_beat_model_is_taken_from_the_users_workshop(tmp_path, monkeypatch):
    monkeypatch.setenv("CYPHERDJ_WORKSHOP", str(tmp_path))
    monkeypatch.setattr(raster_werkzeuge, "GEWICHTE", tmp_path / "code" / "beat_this-final0.ckpt")
    assert raster_werkzeuge.gewichte_vorgabe() == tmp_path / "weights" / "beat_this-final0.ckpt"
    (tmp_path / "code").mkdir()
    (tmp_path / "code" / "beat_this-final0.ckpt").write_bytes(b"x")
    assert raster_werkzeuge.gewichte_vorgabe() == tmp_path / "code" / "beat_this-final0.ckpt"


def test_missing_weights_name_the_command(tmp_path, monkeypatch):
    monkeypatch.setenv("CYPHERDJ_WORKSHOP", str(tmp_path))
    monkeypatch.setattr(raster_werkzeuge, "GEWICHTE", tmp_path / "code" / "beat_this-final0.ckpt")
    try:
        raster_werkzeuge.beat_this([0.0])
    except FileNotFoundError as e:
        assert "cypher-dj workshop" in str(e) and str(tmp_path / "weights") in str(e)
    else:
        raise AssertionError("no weights: it must not load anything from the network")


def test_the_cpu_stem_model_is_taken_from_the_users_workshop(tmp_path, monkeypatch):
    monkeypatch.setenv("CYPHERDJ_WORKSHOP", str(tmp_path))
    monkeypatch.setattr(stems, "GEWICHTE_CPU", tmp_path / "code" / "htdemucs-955717e8.th")
    assert stems.gewichte_cpu_vorgabe() == tmp_path / "weights" / "htdemucs-955717e8.th"
