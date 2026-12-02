"""Cross-language lock: Python and TypeScript (djk/ui/inhalt/storage.ts, run by node) honour the same .sperre file."""
import json
import os
import subprocess
import time
from pathlib import Path

from inhalt import storage as store

REPO = Path(__file__).resolve().parents[3]
UI = REPO / "djk" / "ui"
SHA = "ef" + "0123456789abcdef" * 3 + "0123456789abcd"

# The child waits for the lock (default 5 s), writes a file inside it and reports when it got the lock and when it was done.
NODE_SCHREIBER = """
import { InhaltAblage } from './inhalt/storage.ts';
const sha = process.env.TEST_SHA;
const a = new InhaltAblage();
const t0 = Date.now() / 1000;
await a.mitSperre(sha, async () => {
  const erlangt = Date.now() / 1000;
  await a.schreibeDatei(sha, 'tempo.json', { von: 'node', erlangt });
  console.log(JSON.stringify({ t0, erlangt }));
});
"""

# The child takes the lock, says so, holds it for TEST_HALTEN_MS, releases and reports the release time.
NODE_HALTER = """
import { InhaltAblage } from './inhalt/storage.ts';
const sha = process.env.TEST_SHA;
const a = new InhaltAblage();
await a.mitSperre(sha, async () => {
  console.log('gehalten');
  await new Promise((r) => setTimeout(r, Number(process.env.TEST_HALTEN_MS)));
});
console.log(JSON.stringify({ frei: Date.now() / 1000 }));
"""


def node(code: str, wurzel: Path, **extra):
    env = {**os.environ, "CYPHERDJ_INHALT": str(wurzel), "TEST_SHA": SHA, **{k: str(v) for k, v in extra.items()}}
    env.pop("CYPHERDJ_INSTANZ", None)
    return subprocess.Popen(["node", "--input-type=module", "-e", code], cwd=UI, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


def test_python_haelt_node_wartet_und_schreibt_nach_der_freigabe(tmp_path):
    datei = store.ordner_von(SHA, wurzel=tmp_path) / "tempo.json"
    with store.mit_sperre(SHA, wurzel=tmp_path):
        kind = node(NODE_SCHREIBER, tmp_path)
        time.sleep(0.8)   # real waiting: the child polls every 20 ms and must still be blocked
        assert kind.poll() is None, kind.communicate()
        assert not datei.exists()
        frei = time.time()
    out, err = kind.communicate(timeout=20)
    assert kind.returncode == 0, err
    zeiten = json.loads(out.strip().splitlines()[-1])
    assert zeiten["erlangt"] >= frei - 0.01
    assert store.lies_datei(SHA, "tempo.json", wurzel=tmp_path)["von"] == "node"
    assert not (store.ordner_von(SHA, wurzel=tmp_path) / ".sperre").exists()


def test_node_haelt_python_wartet_und_bekommt_die_sperre_danach(tmp_path):
    kind = node(NODE_HALTER, tmp_path, TEST_HALTEN_MS=900)
    assert kind.stdout.readline().strip() == "gehalten"
    t0 = time.time()
    with store.mit_sperre(SHA, wurzel=tmp_path, wartezeit_s=10):
        erlangt = time.time()
    out, err = kind.communicate(timeout=20)
    assert kind.returncode == 0, err
    frei = json.loads(out.strip().splitlines()[-1])["frei"]
    assert erlangt - t0 >= 0.5, erlangt - t0   # Python really waited for the node holder
    assert erlangt >= frei - 0.01
    assert erlangt - t0 < 5


def test_node_stirbt_mit_sperre_python_uebernimmt(tmp_path):
    kind = node(NODE_HALTER, tmp_path, TEST_HALTEN_MS=60000)
    assert kind.stdout.readline().strip() == "gehalten"
    kind.kill()
    kind.wait()
    t0 = time.time()
    with store.mit_sperre(SHA, wurzel=tmp_path, wartezeit_s=5):
        pass
    assert time.time() - t0 < 2   # dead pid on this host: taken over at once, not after 60 s
