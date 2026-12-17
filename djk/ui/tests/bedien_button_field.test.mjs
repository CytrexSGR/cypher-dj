// Master knob over a range input (bedien/button_field.js) in a real Chrome with the real sheets and modules: the knob stands in for the input, the input stays the
// value carrier. The page code that listens to the input (input / change / pointerdown / pointerup / dblclick) and reads or sets `.value` / `.disabled` must see
// what it saw with the slider. Without a Chrome on the machine the test is skipped (it says so). Without a real DOM (the stand-in of the page tests) nothing is built.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const CHROME = ['google-chrome', 'chromium', 'chromium-browser'].find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } });

function messen() {
  const html = `<!doctype html><meta charset="utf-8"><html><head>
<link rel="stylesheet" href="file://${PUBLIC}/bedien/bedien.css"><link rel="stylesheet" href="file://${PUBLIC}/bedien/field.css">
</head><body><div id="a" style="--farbe:#2fd6c3"><label class="knopf-zelle"><span class="knopf-name">Cutoff</span><input id="r" type="range" min="0" max="1" step="0.01" value="0.5" aria-label="Cutoff" title="Double click: 0.5"><output class="knopf-wert"></output></label>
<label><input id="p" type="range" min="-100" max="100" step="1" value="0"></label><label><input id="g" type="range" min="0" max="1000" step="1" value="250"></label></div>
<pre id="out"></pre><script type="module">
import { knopfAnRange, knopfAnBereich } from 'file://${PUBLIC}/bedien/button_field.js';
Element.prototype.setPointerCapture = () => {};   // a synthetic pointer is not an active one
const aus = {}, r = document.getElementById('r'), log = [];
for (const art of ['input', 'change', 'pointerdown', 'pointerup', 'dblclick']) r.addEventListener(art, (e) => log.push(art + (e.bubbles ? '+' : '')));
const sieht = (e) => e.dispatchEvent(new Event('x'));
const feld = knopfAnRange(r);
const k = r.nextElementSibling, ws = (v) => k.getAttribute('aria-valuenow');
aus.gebaut = !!feld && k.classList.contains('knopf') && k.classList.contains('knopf-feld') && r.classList.contains('knopf-traeger');
aus.versteckt = getComputedStyle(r).display;
aus.groesse = [k.getBoundingClientRect().width, k.getBoundingClientRect().height];
aus.bogenFarbe = getComputedStyle(k.querySelector('.bogen')).stroke;
aus.start = ws();
const ptr = (art, y) => k.dispatchEvent(new PointerEvent(art, { clientY: y, pointerId: 1, bubbles: true }));
ptr('pointerdown', 200); ptr('pointermove', 170); ptr('pointerup', 170);   // 30 px up = +0.2 of 150 px
aus.zug = { wert: r.value, knopf: ws(), ereignisse: log.splice(0) };
ptr('pointerdown', 200); ptr('pointerup', 200);   // a click without a move: no change event
aus.klick = log.splice(0);
r.value = '0.2';
aus.setzen = { knopf: ws(), ereignisse: log.splice(0) };
r.valueAsNumber = 0.9;
aus.setzenZahl = ws();
const seite = []; document.addEventListener('keydown', (e) => seite.push(e.key));   // what a page listener (record key, library arrows) would see
const taste = (key, extra = {}) => k.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...extra }));
taste('ArrowUp');
aus.taste = { wert: r.value, ereignisse: log.splice(0) };
taste('PageDown'); aus.seiteAb = r.value; taste('Home'); aus.home = r.value; taste('PageUp'); aus.seiteAuf = r.value; taste('End'); aus.ende = r.value;
log.splice(0);
taste('r'); taste('ArrowLeft'); taste('Escape'); taste('Tab'); taste('r', { ctrlKey: true });
aus.seiteSieht = seite.splice(0);
r.value = '0.5'; log.splice(0);
// a drag that stays on the same rounded value sends nothing (a slider fires only when the value changes)
ptr('pointerdown', 200); ptr('pointermove', 200); ptr('pointermove', 200); ptr('pointermove', 200); ptr('pointerup', 200);
aus.stillstand = log.splice(0);
r.value = '0.91';
k.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
aus.doppelklick = log.splice(0);
r.disabled = true; await Promise.resolve(); await new Promise((f) => setTimeout(f, 20));
aus.gesperrt = k.classList.contains('gesperrt');
const vorher = r.value; ptr('pointerdown', 200); ptr('pointermove', 100); ptr('pointerup', 100);
k.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
aus.gesperrtZug = { gleich: r.value === vorher, ereignisse: log.splice(0) };
r.disabled = false; await new Promise((f) => setTimeout(f, 20));
aus.frei = !k.classList.contains('gesperrt');
// symmetric range: the arc starts at the centre; a double click with a neutral value sets it and sends input + change
const p = document.getElementById('p'), pl = []; for (const art of ['input', 'change', 'dblclick']) p.addEventListener(art, () => pl.push(art));
knopfAnRange(p, { neutral: 0 }); p.value = '40'; const pk = p.nextElementSibling;
aus.bipolar = pk.querySelector('.bogen').getAttribute('d') !== '';
pk.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
aus.neutral = { wert: p.value, ereignisse: pl.splice(0) };
// the whole tree at once; a second call builds nothing twice
aus.bereich = [knopfAnBereich(document.getElementById('a')), knopfAnBereich(document.getElementById('a'))];
aus.knoepfe = document.querySelectorAll('.knopf').length;
// a log-position input (0..1000) rounds to whole steps
const g = document.getElementById('g'); const gk = g.nextElementSibling;
gk.dispatchEvent(new PointerEvent('pointerdown', { clientY: 300, pointerId: 1, bubbles: true })); gk.dispatchEvent(new PointerEvent('pointermove', { clientY: 285, pointerId: 1, bubbles: true })); gk.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }));
aus.ganz = g.value;
document.getElementById('out').textContent = JSON.stringify(aus);
document.title = 'fertig';
</script></body></html>`;
  const datei = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'knopf-feld-')), 'probe.html');
  fs.writeFileSync(datei, html);
  const dom = execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files', '--window-size=600,400', '--virtual-time-budget=3000', '--dump-dom', `file://${datei}`],
    { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'], timeout: 60000 }).toString();
  fs.rmSync(path.dirname(datei), { recursive: true, force: true });
  return JSON.parse(dom.match(/<pre id="out">([\s\S]*?)<\/pre>/)[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

test('knob over a range input in a real Chrome: events, value, disabled, double click', { skip: CHROME ? false : 'no Chrome on this machine' }, () => {
  const a = messen();
  assert.equal(a.gebaut, true, 'the knob stands next to the input, the input is the hidden carrier');
  assert.equal(a.versteckt, 'none');
  assert.deepEqual(a.groesse, [40, 40]);
  assert.notEqual(a.bogenFarbe, 'none', 'the arc takes --farbe of its area');
  assert.equal(a.start, '0.50');
  assert.equal(a.zug.wert, '0.7', 'a drag of 30 px up moves 0.2 of the range, rounded to the step');
  assert.equal(a.zug.knopf, '0.70');
  assert.deepEqual(a.zug.ereignisse, ['pointerdown', 'input+', 'change+', 'pointerup'], 'same events as the slider: grip, input per move, change and pointerup at the release');
  assert.deepEqual(a.klick, ['pointerdown', 'pointerup'], 'a grip without a move sends no change');
  assert.deepEqual(a.setzen, { knopf: '0.20', ereignisse: [] }, 'code that sets .value redraws the knob and sends no event (like a slider)');
  assert.equal(a.setzenZahl, '0.90', 'valueAsNumber too');
  assert.equal(a.taste.wert, '0.91', 'an arrow key moves one step, like the slider');
  assert.deepEqual(a.taste.ereignisse, ['input+', 'change+']);
  assert.deepEqual([a.seiteAb, a.home, a.seiteAuf, a.ende], ['0.81', '0', '0.1', '1'], 'PageDown / PageUp a tenth, Home / End the ends');
  assert.deepEqual(a.seiteSieht, ['Escape', 'Tab', 'r'], 'the keys of the knob stay with the knob (the page record key must not fire), Escape, Tab and Ctrl combinations climb to the page');
  assert.deepEqual(a.stillstand, ['pointerdown', 'pointerup'], 'a move that leaves the value alone sends no input');
  assert.deepEqual(a.doppelklick, ['dblclick'], 'the double click reaches the reset of the caller');
  assert.equal(a.gesperrt, true, 'a disabled input greys the knob');
  assert.deepEqual(a.gesperrtZug, { gleich: true, ereignisse: [] }, 'a disabled knob ignores grip and keys');
  assert.equal(a.frei, true);
  assert.equal(a.bipolar, true);
  assert.deepEqual(a.neutral, { wert: '0', ereignisse: ['dblclick', 'input', 'change'] }, 'without an own reset the double click sets the neutral value');
  assert.deepEqual(a.bereich, [1, 0], 'knopfAnBereich builds the missing knobs once');
  assert.equal(a.knoepfe, 3);
  assert.match(a.ganz, /^\d+$/, 'a whole-step input stays whole');
});

test('without a real DOM the input stays a slider', async () => {
  const { knopfAnRange, knopfAnBereich } = await import('../public/bedien/button_field.js');
  const fast = { type: 'range', min: '0', max: '1', step: '0.1', value: '0.5', dataset: {} };   // no after(), no dispatchEvent()
  assert.equal(knopfAnRange(fast), null);
  assert.equal(knopfAnRange(null), null);
  assert.equal(knopfAnRange({ type: 'text' }), null);
  assert.equal(knopfAnBereich(null), 0);
  assert.equal(knopfAnBereich({}), 0);
});
