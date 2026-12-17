// t_8d86b673 rest: the ANALYZE button must not jump to another row of the transport bar while a run label ("Analysing · 12 s") appears in the row above.
// Seen at 1920 px with a long project name: idle at the end of row 2, running at the start of row 3. The button now wraps as one pair with the master meter.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, neuesProjekt } from '../check/page_mock.mjs';

const KLEIN = { skip: !fs.existsSync('/usr/bin/google-chrome') && 'no google-chrome' };
const LANG = 'A very long project name for a set that nobody can remember fully';

for (const breite of [1920, 1280]) {
  test(`page ${breite} px, long project name: ANALYZE keeps its place while the run label comes and goes`, KLEIN, async (t) => {
    const s = await starteSeite({ breite, hoehe: 900 });
    t.after(() => s.stoppe());
    await s.oeffne(); await s.saat(neuesProjekt(LANG.slice(0, 60)));
    // "zeile" is the index of the row band the button sits in, not its pixel y: a status message above it (the stub answers "Rejected: ...", an error wraps
    // onto more lines when the box is narrow or the machine is slow to settle) makes a row taller by a few px without anything having jumped (CI run 614: 171 against 162 px).
    const stelle = () => s.w(`(() => { const b = [...document.querySelectorAll('.p-transport button')].find((x) => x.textContent.trim() === 'ANALYZE'); const r = b.getBoundingClientRect();
      const m = document.querySelector('[data-p="mastermeter"]').getBoundingClientRect();
      const kasten = [...document.querySelector('.p-transport').children].map((c) => c.getBoundingClientRect()).filter((q) => q.width > 0 && q.height > 0).sort((p, q) => p.y - q.y);
      let zeile = 0, unten = -Infinity, meine = -1;
      for (const q of kasten) { if (q.y >= unten - 1) { zeile += 1; unten = q.y + q.height; } else unten = Math.max(unten, q.y + q.height); if (meine < 0 && r.y >= q.y - 1 && r.y < q.y + q.height) meine = zeile; }
      return { zeile: meine, mitMeter: Math.abs(r.y - m.y) < 8 }; })()`);
    const setze = (x) => s.w(`(() => { document.querySelector('.p-ausgabe-text').textContent = ${JSON.stringify(x)}; return true; })()`);
    const ruhe = await stelle();
    for (const text of ['Analysing · 3 s', 'Analysing · 12 s', 'Analysing · 123 s']) {
      await setze(text);
      assert.deepEqual(await stelle(), ruhe, `${text}: the button stays where it was`);
    }
    await setze('');
    assert.deepEqual(await stelle(), ruhe, 'and after the run');
    // a long wrapping error message in the row above makes that row taller but must not move the button to another row either
    await s.w(`(() => { const m = document.querySelector('[data-p="meldung"]'); m.textContent = 'Rejected: nicht_da, and a much longer explanation of what went wrong with the request so that it wraps'; m.classList.add('fehler'); return true; })()`);
    for (const text of ['', 'Analysing · 12 s']) {
      await setze(text);
      assert.deepEqual(await stelle(), ruhe, `${text || 'idle'} with a wrapping error message: same row`);
    }
  });
}
