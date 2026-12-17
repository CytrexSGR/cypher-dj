// Master field (bedien/field.css) in a real Chrome with the real sheets of the main page: a field sized in ch keeps room for its text, a menu keeps room for its arrow,
// a rename field does not outgrow its grid row. Source tests cannot see this: 116 page tests stayed green while the padding of the master cut the tracker slot fields.
// Without a Chrome on the machine the test is skipped (it says so).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const CHROME = ['google-chrome', 'chromium', 'chromium-browser'].find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } });

// [name, markup, what to check]: text = the text must fit the inside of the field, pfeil = menu text clear of the arrow, unter = field ends above the fader of its head
const FAELLE = [
  ['tracker slot field 5ch', '<div id="tracker"><input class="t-eingabe" value="0.75"></div>', 'text'],
  ['tracker slot field, bold value', '<div id="tracker"><input class="t-eingabe" value="FF.2"></div>', 'text'],
  ['workbench BPM 8ch', '<div id="werkbank"><div class="w-kopf"><input data-w="bpm" class="w-bpm" value="128.5"></div></div>', 'text'],
  ['bar field 4ch (class p-takt)', '<div id="produktion"><div class="p-transport"><input class="p-takt" value="128" size="3"></div></div>', 'text'],
  ['export dialog number 8ch', '<dialog class="p-export" open><div><input type="number" value="120"></div></dialog>', 'text'],
  ['pattern length 8ch', '<div id="produktion"><div class="p-detail"><span class="p-muster-rechts"><label><input value="0.75"></label></span></div></div>', 'text'],
  ['clip gain 8ch', '<div id="produktion"><div class="p-detail"><div class="p-clip-audio"><input value="-12.5"></div></div></div>', 'text'],
  ['roll bar 7ch', '<div id="produktion"><div class="p-detail"><div class="p-roll-leiste"><input value="keer"></div></div></div>', 'text'],
  ['roll number 6ch', '<div id="produktion"><div class="p-detail"><div class="p-roll-leiste"><label><input class="p-roll-zahl" value="128"></label></div></div></div>', 'text'],
  ['kit name 16ch', '<div id="produktion"><div class="p-wave-kit"><input value="kick_808"></div></div>', 'text'],
  ['plain text field', '<div><input type="text" value="hello"></div>', 'text'],
  ['menu in the key bar (w-rknopf)', '<div id="werkbank"><div class="w-rkopf"><button class="w-rknopf">ABC</button><select class="w-rknopf w-lane-neu"><option>+ Lane</option></select></div></div>', 'pfeil'],
  ['menu of the preset row (fp-preset)', '<div class="fp-presetzeile"><select class="fp-preset"><option>Init</option></select></div>', 'pfeil'],
  ['menu with its own class (strom-plus)', '<div class="instanz-koerper"><select class="strom-plus"><option>+ ADD</option></select></div>', 'pfeil'],
  ['plain menu', '<div><select><option>Kick</option></select></div>', 'pfeil'],
  ['rename field in a track head', '<div id="produktion"><div class="p-kopf"><input class="p-namefeld" value="Drums"><input type="range" class="p-fader"></div></div>', 'unter'],
];

function messen() {
  const idx = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const links = [...idx.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => `<link rel="stylesheet" href="file://${PUBLIC}/${m[1]}">`).join('\n');
  const html = `<!doctype html><meta charset="utf-8"><html><head>${links}<style>#tracker,#werkbank,#produktion{display:block!important;width:700px;position:static!important} .p-detail [hidden]{display:block!important} html,body{overflow:visible;height:auto;display:block}</style></head><body>
${FAELLE.map(([, h], i) => `<section data-n="${i}" style="margin:6px;width:700px">${h}</section>`).join('\n')}
<pre id="out"></pre><script>
const c = document.createElement('canvas').getContext('2d'), aus = [];
document.querySelectorAll('section').forEach((s) => {
  const el = s.querySelector('input:not([type=range]), select'), cs = getComputedStyle(el), r = el.getBoundingClientRect();
  c.font = cs.font; const text = el.tagName === 'SELECT' ? el.options[el.selectedIndex].text : el.value;
  const pl = parseFloat(cs.paddingLeft), pr = parseFloat(cs.paddingRight), rand = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth), f = s.querySelector('input[type=range]');
  aus.push({ n: +s.dataset.n, innen: r.width - pl - pr - rand, braucht: c.measureText(text).width, pl, pr, unten: r.bottom, faderOben: f ? f.getBoundingClientRect().top : null, pfeil: cs.backgroundImage !== 'none' });
});
document.getElementById('out').textContent = JSON.stringify(aus);
</script></body></html>`;
  const datei = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'feld-layout-')), 'probe.html');
  fs.writeFileSync(datei, html);
  const dom = execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files', '--window-size=900,2000', '--virtual-time-budget=3000', '--dump-dom', 'file://' + datei],
    { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }).toString();
  fs.rmSync(path.dirname(datei), { recursive: true, force: true });
  return JSON.parse(dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

test('fields in a real Chrome: text fits its field, menu text is clear of the arrow, a rename field stays in its row', { skip: CHROME ? false : 'no Chrome on this machine' }, () => {
  const werte = messen();
  assert.equal(werte.length, FAELLE.length);
  for (const w of werte) {
    const [name, , art] = FAELLE[w.n];
    if (art === 'text') assert.ok(w.braucht <= w.innen, `${name}: the text needs ${w.braucht.toFixed(1)} px, the inside of the field is ${w.innen.toFixed(1)} px`);
    if (art === 'pfeil') {
      assert.ok(w.pfeil, `${name}: the menu has its arrow`);
      assert.ok(w.pr >= w.pl + 16 - 2, `${name}: padding right ${w.pr} px leaves no room for the arrow (left ${w.pl} px)`);
      assert.ok(w.braucht <= w.innen, `${name}: the menu text needs ${w.braucht.toFixed(1)} px, the room is ${w.innen.toFixed(1)} px`);
    }
    if (art === 'unter') assert.ok(w.unten <= w.faderOben + 0.5, `${name}: the field ends at ${w.unten} px, the fader below begins at ${w.faderOben} px`);
  }
});
