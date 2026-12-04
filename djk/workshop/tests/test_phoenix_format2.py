"""PHXP version 2: the reference fundamental and its source in the header, v1 compatibility, the f0 rule."""
import struct

import numpy as np
import pytest

from werkstatt.phoenix import Params, analyse, fileformat
from werkstatt.phoenix.cli import main as cli_main

SR = 48000


def saw(f0, dur=1.0, amp=0.3):
    t = np.arange(int(SR * dur)) / SR
    return amp * sum(np.sin(2 * np.pi * f0 * k * t) / k for k in range(1, int(SR * 0.48 / f0)))


def small(**kw):
    n = 5
    rng = np.random.default_rng(3)
    return fileformat.PartialFile(SR, 512, 2048, rng.uniform(100, 2000, (n, 3)), rng.uniform(0, .3, (n, 3)),
                                  rng.uniform(0, .1, (n, 4)), np.array([0, 100, 1000, 5000, 24000]), **kw)


def v1_bytes(pf):
    """The v1 writer as it was: version 1, bytes 44.. zero."""
    b = bytearray(fileformat.to_bytes(pf))
    struct.pack_into("<H", b, 4, 1)
    b[44:64] = b"\0" * 20
    return bytes(b)


def test_v2_header_bytes():
    b = fileformat.to_bytes(small(f0_ref=220.0, f0_quelle=3))
    assert struct.unpack_from("<H", b, 4)[0] == 2
    assert struct.unpack_from("<f", b, 44)[0] == 220.0
    assert struct.unpack_from("<I", b, 48)[0] == 3
    assert b[52:64] == b"\0" * 12
    back = fileformat.from_bytes(b)
    assert back.f0_ref == 220.0 and back.f0_quelle == 3


def test_writer_never_emits_v1_and_size_formula_is_unchanged():
    pf = small()
    b = fileformat.to_bytes(pf)
    assert struct.unpack_from("<H", b, 4)[0] == 2
    h = fileformat.parse_header(b)
    assert len(b) == 64 + (4 * (pf.bands + 1) + 15) // 16 * 16 + pf.frames * h.frame_bytes


def test_v1_file_still_parses_with_median_as_reference():
    f0 = np.array([0, 200, 210, 220, 0], dtype=np.float32)
    pf = small(f0=f0)
    back = fileformat.from_bytes(v1_bytes(pf))
    assert back.f0_ref == pytest.approx(210.0) and back.f0_quelle == 1
    plain = fileformat.from_bytes(v1_bytes(small()))
    assert plain.f0_ref == 0.0 and plain.f0_quelle == 0
    assert np.array_equal(back.freq, pf.freq)


def test_other_versions_are_refused():
    b = bytearray(fileformat.to_bytes(small()))
    for v in (0, 3):
        struct.pack_into("<H", b, 4, v)
        with pytest.raises(ValueError):
            fileformat.from_bytes(bytes(b))


def test_f0_rule_whole_file_estimate_on_a_saw():
    pf = analyse(saw(110.0, 1.2), Params(keep=40))
    assert abs(pf.f0_ref - 110.0) < 1.1 and pf.f0_quelle == 2


def test_f0_rule_white_noise_is_unpitched():
    x = 0.2 * np.random.default_rng(5).standard_normal(SR)
    pf = analyse(x, Params(keep=16))
    assert pf.f0_ref == 0.0 and pf.f0_quelle == 0


def test_f0_rule_harmonic_and_given():
    pf = analyse(saw(220.0, 0.8), Params(keep=30, harmonic=True))
    assert abs(pf.f0_ref - 220.0) < 1.0 and pf.f0_quelle == 1
    pf = analyse(saw(110.0, 0.8), Params(keep=30), f0=220.0)
    assert pf.f0_ref == 220.0 and pf.f0_quelle == 3


def test_summary_has_the_new_fields_and_cli_f0(tmp_path, capsys):
    import soundfile as sf
    wav = tmp_path / "s.wav"
    sf.write(wav, saw(110.0, 0.8).astype(np.float32), SR)
    out = tmp_path / "s.phx"
    assert cli_main(["analyse", str(wav), str(out), "--partials", "24", "--f0", "220"]) == 0
    pf = fileformat.read(out)
    assert pf.f0_ref == 220.0 and pf.f0_quelle == 3
    d = fileformat.summary(pf, out.stat().st_size)
    assert d["f0_ref"] == 220.0 and d["f0_quelle"] == 3 and d["lebendig_mittel"] > 0 and d["version"] == 2
    capsys.readouterr()
    assert cli_main(["info", str(out)]) == 0
    assert "f0_ref 220 (given)" in capsys.readouterr().out
    with pytest.raises(SystemExit):
        cli_main(["analyse", str(wav), str(out), "--f0", "5000"])
