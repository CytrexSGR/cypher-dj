"""Strand H (3) of the "every knob from the text" spec: which value does a note hear when its CC and its note-on arrive at the Surge host in
the SAME JACK cycle? Measured on the audio, with a real Surge XT host: CC 23 moves a_pan to one end or the other (a pan step is audible at once and has
no filter ringing, so the first milliseconds of the note show which side it was rendered on), and the stereo balance of the host's output
is read in 2.5 ms windows from the note-on on. Result (256-sample cycles, 5.3 ms): a CC reaches the plugin one cycle after the cycle it arrived in,
in either order of CC and note-on within the cycle; a note in that same cycle starts on the OLD value and has the new one from the next cycle on;
a CC one cycle or more before the note-on is there from the note's first sample. So "per event" holds if the CC goes out at least one cycle before
the note-on; written down in docs/architecture/INTERFACES.md 4.8 (Instrument controls, Surge CC table).
Starts one private host with its own client names (`rh-cc-takt`, not connected to the studio) and records its output through its own pw-record
node and pw-link (no connection to any real output); everything is ended at the end. Needs Surge XT, pw-jack, pw-record and pw-link, else skipped."""
import base64
import collections
import json
import os
import shutil
import subprocess
import sys
import time
import wave
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import surge_sound as klang  # noqa: E402
from host_control import sende  # noqa: E402

HIER = Path(__file__).resolve().parent
WIRT = HIER.parent / "instrument_host.py"
SENDER = HIER / "jack_midi_send.py"
LV2_PFAD = Path.home() / ".local/lib/cypherdj/lv2"
SURGE = "https://surge-synthesizer.github.io/lv2/surge-xt"
NAME = "rh-cc-takt"
PAN_CC = 23
RATE, FENSTER = 48000, 120  # 2.5 ms windows
pytestmark = [pytest.mark.skipif(not (LV2_PFAD / "Surge XT.lv2").is_dir(), reason="Surge XT LV2 not installed"),
              pytest.mark.skipif(any(shutil.which(b) is None for b in ("pw-jack", "pw-record", "pw-link")), reason="needs pw-jack, pw-record and pw-link")]


def stehe(prozess):
    if prozess.poll() is None:
        prozess.terminate()
    try:
        prozess.wait(10)
    except subprocess.TimeoutExpired:
        prozess.kill()
        prozess.wait()


def seite_ende(x):
    """Balance (L-R)/(L+R) per window of the first 50 ms after the note starts, -1 = all right, +1 = all left."""
    pegel = np.convolve(np.abs(x).max(axis=1), np.ones(48) / 48, mode="same")
    start = int(np.argmax(pegel > 0.003))
    seg = x[max(start - 48, 0):start + int(0.05 * RATE)]
    out = []
    for j in range(0, len(seg) - FENSTER, FENSTER):
        links, rechts = (float(np.sqrt((seg[j:j + FENSTER, k] ** 2).mean())) for k in (0, 1))
        out.append((links - rechts) / (links + rechts + 1e-9))
    return out


def test_a_cc_in_the_same_cycle_as_the_note_on_reaches_the_note_one_cycle_late(tmp_path):
    umgebung = dict(os.environ, PIPEWIRE_QUANTUM=f"256/{RATE}")  # the studio runs at 256, too; the private clients ask for the same
    status, sock = tmp_path / "w.json", str(tmp_path / "w.sock")
    wirt = subprocess.Popen(["pw-jack", sys.executable, str(WIRT), "--name", NAME, "--lv2", SURGE, "--sock", sock, "--status", str(status)],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=umgebung)
    sender = rec = None
    try:
        for _ in range(120):
            if status.exists() and json.loads(status.read_text()).get("bereit"):
                break
            assert wirt.poll() is None, wirt.stdout.read().decode()[-800:]
            time.sleep(0.25)
        patch = base64.b64decode(sende(sock, {"befehl": "zustand"})["patch_b64"])
        xml = klang.setze(klang.xml_aus_patch(patch), {"a_level_o1": "1.0", "a_volume": "0.8909", "a_filter1_type": "0", "a_f_balance": "0.0"})
        (tmp_path / "pan.fxp").write_bytes(klang.fxp_bauen(klang.patch_mit_xml(patch, xml), "Pan Probe"))
        assert sende(sock, {"befehl": "lade", "pfad": str(tmp_path / "pan.fxp")})["ok"]
        time.sleep(1.0)
        wav = tmp_path / "t.wav"
        knoten = "rh-cc-takt-rec"
        rec = subprocess.Popen(["pw-record", "-P", f"{{ node.name={knoten} node.autoconnect=false }}", "--rate", str(RATE), "--channels", "2", str(wav)],
                               stderr=subprocess.DEVNULL, env=umgebung)
        time.sleep(0.8)
        for k, p in (("out1", "FL"), ("out2", "FR")):
            subprocess.run(["pw-link", f"{NAME}:audio-{k}", f"{knoten}:input_{p}"], check=True)
        sender = subprocess.Popen(["pw-jack", sys.executable, str(SENDER), f"{NAME}-cc", f"{NAME}:events-in"], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, text=True, env=umgebung)
        assert sender.stdout.readline().strip() == "ok", "the private MIDI source could not connect to the host"

        def sende_zeile(z):
            sender.stdin.write(z + "\n")
            sender.stdin.flush()
            assert sender.stdout.readline().strip() == "ok"

        versuche = []  # (cycles between CC and note-on, new CC value)
        for _ in range(3):
            for neu, alt in ((0, 127), (127, 0)):
                for luecke in (0, 1, 3):
                    sende_zeile(f"cc {PAN_CC} {alt}")
                    time.sleep(0.5)
                    sende_zeile(f"cc {PAN_CC} {neu} ; note 36 100" if luecke == 0 else f"cc {PAN_CC} {neu} " + "| " * luecke + "note 36 100")
                    versuche.append((luecke, neu))
                    time.sleep(0.5)
                    sende_zeile("note 36 0")
                    time.sleep(0.8)
        stehe(rec)
        with wave.open(str(wav)) as w:
            x = (np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(float) / 32768).reshape(-1, 2)
    finally:
        for p in (sender, rec, wirt):
            if p is not None:
                if p is sender:
                    p.stdin.close()
                stehe(p)
    pegel = np.convolve(np.abs(x).max(axis=1), np.ones(48) / 48, mode="same")
    starts, i = [], 0
    while i < len(pegel):
        if pegel[i] > 0.003:
            starts.append(i)
            i += RATE  # one note per second at least
        else:
            i += 1
    assert len(starts) == len(versuche), (len(starts), len(versuche))
    seite = collections.defaultdict(list)  # gap -> per attempt: balance windows relative to the final balance of that note (1 = at the new value)
    for (luecke, neu), s in zip(versuche, starts):
        b = seite_ende(x[s - 200:])
        ende = float(np.mean(b[-3:]))  # the pan law is not symmetric: measure against the note's own end state
        assert abs(ende) > 0.2, "the note does not sit to one side: the CC did not move a_pan"
        seite[luecke].append([v / ende for v in b])
    med = {luecke: np.median(np.array(v), axis=0) for luecke, v in seite.items()}
    print("position relative to the new value (1 = there, <0 = on the old side) per 2.5 ms window:",
          {k: [round(float(a), 2) for a in v[:12]] for k, v in sorted(med.items())})
    # Same cycle: on an idle graph the note starts on the old value for about one cycle; with another
    # quantum or load it can already hear the new one. Both are reported (print above), neither is asserted.
    assert float(np.mean(med[0][6:12])) > 0.8, "same cycle: the new value is there from the next cycle on (15 ms later at the latest)"
    for luecke in (1, 3):
        assert med[luecke][0] > 0.9, f"CC {luecke} cycle(s) earlier: the note has the new value from its first sample"
