// Broadcast page stage (public/sende/sende.js) on the DOM stand-in: the real page module, director and scenes, driven by events and frames. No studio port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, sendeStrom } from './helpers/pages_mock.mjs';

const ruhe = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };

test('a cut from a scene to the same scene with another target keeps a picture on the stage', async (t) => {
  installiere({ html: '<body><div id="rahmen"><div id="buehne"></div><div id="zeile"></div><canvas id="baender"></canvas></div></body>' });
  globalThis.innerWidth = 1920; globalThis.innerHeight = 1080;
  const echt = Date.now;
  let uhr = 1_000_000;
  Date.now = () => uhr;
  t.after(() => { Date.now = echt; });
  t.mock.method(console, 'error', () => {});   // the idle scene cannot draw on the stand-in canvas; what counts here is the stage
  let bilder = [], zeit = 0;
  globalThis.requestAnimationFrame = (f) => { bilder.push(f); return 0; };
  await import('../public/sende/sende.js');
  await ruhe();
  const bild = () => { zeit += 100; const jetzt = bilder; bilder = []; for (const f of jetzt) f(zeit); };
  const takt = (n) => { sendeStrom('/uhr', { beat: n * 4, takt: n }); bild(); };
  const muster = (strom, text) => sendeStrom('regie', { art: 'muster', ziel: { strom }, text });
  const buehne = document.getElementById('buehne');
  const koepfe = () => buehne.querySelectorAll('.sz-code-head').map((h) => h.textContent);

  bild(); takt(0);
  muster(1, 'note("c1")'); takt(1);
  assert.deepEqual(koepfe(), ['STREAM 1'], 'the code scene shows stream 1');
  uhr += 7000;
  muster(2, 'note("c2")'); takt(2);
  await new Promise((ok) => setTimeout(ok, 400));   // past the 250 ms crossfade and its delayed unmount
  bild();
  assert.deepEqual(koepfe(), ['STREAM 2'], 'the stage shows stream 2 after the fade');
  assert.equal(buehne.querySelectorAll('.schicht').length, 1, 'the old layer is gone');
});
