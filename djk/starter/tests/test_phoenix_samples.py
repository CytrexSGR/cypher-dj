"""Phoenix factory sounds: the shipped .phx files are installed into <ziel>/samples when absent, never overwritten."""
import hashlib
import json

from starter import graphs as graphen

ORDNER = graphen.PHOENIX_ORDNER


def test_shipped_files_are_copied_into_samples(tmp_path):
    neu = graphen.installiere_phoenix(tmp_path)
    assert "phoenix-a2.phx" in neu
    for n in neu:
        assert (tmp_path / "samples" / n).read_bytes() == (ORDNER / n).read_bytes()


def test_second_run_copies_nothing(tmp_path):
    graphen.installiere_phoenix(tmp_path)
    assert graphen.installiere_phoenix(tmp_path) == []


def test_existing_file_with_other_content_is_kept(tmp_path):
    (tmp_path / "samples").mkdir()
    (tmp_path / "samples" / "phoenix-a2.phx").write_bytes(b"mine")
    assert "phoenix-a2.phx" not in graphen.installiere_phoenix(tmp_path)
    assert (tmp_path / "samples" / "phoenix-a2.phx").read_bytes() == b"mine"


def test_manifest_sha_matches_the_committed_file():
    m = json.loads((ORDNER / "MANIFEST.json").read_text(encoding="utf-8"))
    assert m["phoenix-a2.phx"]["sha256"] == hashlib.sha256((ORDNER / "phoenix-a2.phx").read_bytes()).hexdigest()
