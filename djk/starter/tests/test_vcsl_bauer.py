"""build_vcsl_samples.py: where the source notes come from (local copy, cache, download) and what is verified. No network, no audio."""
import hashlib
import urllib.error

import pytest

from starter import graphs as graphen

PFAD = "Chordophones/Zithers/Grand Piano, Steinway B/Sus/JHPiano_Sus_Close_G#2_vl3_rr1.wav"
DATEN = b"RIFF-not-really-audio"
SHA = hashlib.sha256(DATEN).hexdigest()


@pytest.fixture()
def bauer():
    return graphen.lade_vcsl_bauer()


def test_download_url_is_quoted_and_file_lands_in_the_cache(bauer, tmp_path, monkeypatch):
    urls = []

    def lade(url, ziel):
        urls.append(url)
        open(ziel, "wb").write(DATEN)
    monkeypatch.setattr(bauer, "_herunterladen", lade)
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.delenv("CYPHERDJ_VCSL_REF", raising=False)
    voll = bauer.hole_datei(PFAD, SHA)
    assert urls == ["https://raw.githubusercontent.com/sgossner/VCSL/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/Chordophones/Zithers/"
                    "Grand%20Piano%2C%20Steinway%20B/Sus/JHPiano_Sus_Close_G%232_vl3_rr1.wav"]
    assert voll == str(tmp_path / "cache" / "cypherdj" / "vcsl" / PFAD)
    assert open(voll, "rb").read() == DATEN
    assert bauer.hole_datei(PFAD, SHA) == voll and len(urls) == 1   # second call: the cache, no download
    assert not [p for p in (tmp_path / "cache").rglob("*") if ".part-" in p.name]


def test_wrong_source_hash_is_an_error_and_nothing_is_cached(bauer, tmp_path, monkeypatch):
    monkeypatch.setattr(bauer, "_herunterladen", lambda url, ziel: open(ziel, "wb").write(b"changed upstream"))
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    with pytest.raises(bauer.BauFehler, match="differs from packs.json"):
        bauer.hole_datei(PFAD, SHA)
    assert not [p for p in (tmp_path / "cache").rglob("*") if p.is_file()]


def test_local_copy_is_used_and_verified_without_network(bauer, tmp_path, monkeypatch):
    monkeypatch.setattr(bauer, "_herunterladen", lambda *a: pytest.fail("download although a local copy is given"))
    voll = tmp_path / "vcsl" / PFAD
    voll.parent.mkdir(parents=True)
    voll.write_bytes(DATEN)
    assert bauer.hole_datei(PFAD, SHA, str(tmp_path / "vcsl")) == str(voll)
    with pytest.raises(bauer.BauFehler, match="differs from packs.json"):
        bauer.hole_datei(PFAD, "0" * 64, str(tmp_path / "vcsl"))
    with pytest.raises(bauer.BauFehler, match="missing in the local VCSL copy"):
        bauer.hole_datei("Nope/x.wav", SHA, str(tmp_path / "vcsl"))


def test_offline_is_one_retry_then_a_clear_offline_error(bauer, tmp_path, monkeypatch):
    aufrufe = []

    def urlopen(req, timeout):
        aufrufe.append(timeout)
        raise urllib.error.URLError("no route")
    monkeypatch.setattr(bauer.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(bauer.time, "sleep", lambda s: None)
    with pytest.raises(bauer.BauFehler, match="offline") as e:
        bauer._herunterladen("https://example.invalid/x", str(tmp_path / "x"))
    assert e.value.offline and aufrufe == [30, 30]


def test_http_404_is_not_retried_and_not_offline(bauer, tmp_path, monkeypatch):
    aufrufe = []

    def urlopen(req, timeout):
        aufrufe.append(1)
        raise urllib.error.HTTPError("u", 404, "Not Found", {}, None)
    monkeypatch.setattr(bauer.urllib.request, "urlopen", urlopen)
    with pytest.raises(bauer.BauFehler, match="HTTP 404") as e:
        bauer._herunterladen("https://example.invalid/x", str(tmp_path / "x"))
    assert not e.value.offline and len(aufrufe) == 1


def test_source_list_of_the_script_matches_packs_json(bauer):
    m = bauer.lade_manifest(str(graphen.VCSL_MANIFEST))
    for name, d in bauer.INSTRUMENTE.items():
        assert [q["path"] for q in m[name]["sources"]] == [bauer.quell_pfad(d, n) for n in d["notes"]], name
