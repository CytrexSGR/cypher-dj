// The page tests pin pixels (type chips 366 px, lane rows, the height of the transport row). They were measured where `system-ui` / `sans-serif` resolve to
// Noto Sans. On a machine that resolves them to DejaVu Sans (about 10 % wider; the CI image without the Noto mount of djk/tools/ci/im_container.sh) five page tests
// went red at once (2026-12-17) while the code was fine. This guard names that cause in one line instead of five geometry messages.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const CHROME = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].find((p) => fs.existsSync(p));
const TEXT = 'The quick brown fox jumps over the lazy dog 0123456789 MASTER CHIP';

function breiten() {
  const probe = `<!doctype html><meta charset="utf-8"><body style="margin:0"><pre id="out"></pre><script>
    const w = (fam) => { const s = document.createElement('span'); s.style.cssText = 'position:absolute;white-space:nowrap;font:700 13px ' + fam; s.textContent = ${JSON.stringify(TEXT)}; document.body.append(s); const b = s.getBoundingClientRect().width; s.remove(); return b; };
    document.getElementById('out').textContent = JSON.stringify({ ui: w('system-ui'), noto: w('"Noto Sans"'), dejavu: w('"DejaVu Sans"') });
  </script>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schrift-'));
  try {
    const datei = path.join(dir, 'probe.html');
    fs.writeFileSync(datei, probe);
    const dom = execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--virtual-time-budget=2000', '--dump-dom', 'file://' + datei],
      { maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }).toString();
    return JSON.parse(dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('the UI font of this machine is Noto Sans, not DejaVu Sans: the page tests pin pixels measured with Noto Sans', { skip: CHROME ? false : 'no google-chrome' }, () => {
  const w = breiten();
  assert.ok(Math.abs(w.noto - w.dejavu) > 5, `Noto Sans is not installed here: it measures ${w.noto} px, the same as DejaVu Sans, and system-ui is ${w.ui} px. Install fonts-noto-core; in CI the folder CI_SCHRIFTEN of djk/tools/ci/im_container.sh must be mounted`);
  // only system-ui: it is the first name of the page's font stack (Chrome's own `sans-serif` default is Arial, not what fontconfig says)
  assert.ok(Math.abs(w.ui - w.noto) < 0.5, `system-ui is ${w.ui} px wide, Noto Sans ${w.noto} px, DejaVu Sans ${w.dejavu} px: `
    + 'install Noto Sans (fonts-noto-core); in CI the folder CI_SCHRIFTEN of djk/tools/ci/im_container.sh must be mounted');
});
