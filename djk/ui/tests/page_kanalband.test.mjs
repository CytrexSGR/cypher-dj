// The compact Strudel place: the stream chips (number, role, short name, activity dot, level bar) and the arc line above them,
// on the real app.js and index.html (DOM stand-in, fake fetch; no studio port).
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const kompakt = fs.readFileSync(path.join(PUBLIC, 'strudel_kompakt.css'), 'utf8');
let kb, deck, spur, instanzen;

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /graphen': { j: { graphen: [] } }, 'GET /proj/kits': { j: { kits: [] } }, 'GET /proj/liste': { j: [] },
      'GET /strudel': { j: { text: 's("bd")', autonom: true, bezeichnung: 'conga' } },
    },
  });
  await import('../public/app.js');
  kb = await import('../public/kanalband.js');
  deck = await import('../public/deck_view.js');
  instanzen = (await import('../public/instanzen.js')).instanzen;
  await new Promise((r) => setTimeout(r, 40));
});
const wurzel = () => attrappe.body.querySelector('#kanalband');
const chip = (n) => attrappe.body.querySelector(`#strudel-zeilen .strom-reiter-tab[data-strom-reiter="${n}"]`);

test('one chip per stream row in a single tab bar: number first, role name, short name, dot, level bar', () => {
  assert.ok(html.indexOf('id="kanalband"') > html.indexOf('id="deck-c"') && html.indexOf('id="kanalband"') < html.indexOf('id="strudel-zeilen"'));
  assert.deepEqual([...instanzen.keys()].sort(), ['1', '2', '3'].map(Number).sort());
  for (const n of [1, 2, 3]) {
    assert.equal(chip(n).querySelector('.kanalnr').textContent, String(n));
    assert.ok(chip(n).classList.contains('chip'), 'built on the chip master');
    assert.ok(chip(n).querySelector('.strom-reiter-name'));
    assert.ok(chip(n).querySelector('.kanalname'));
    assert.ok(chip(n).querySelector('.strom-aktiv'));
  }
  assert.equal(chip(2).querySelector('.meter').dataset.kanal, 'erz/2');
  assert.ok(chip(2).querySelector('.meter').classList.contains('waagrecht'));
  assert.equal(wurzel().querySelector('.kanalzelle'), null, 'the big number tiles are gone');
});

test('a label from /strudel?strom=n appears in the chip; without one the pattern start shows, dimmed; an empty pattern reads silent', () => {
  kb.meldeStrom(2, 'acid line', 's("a")');
  assert.equal(chip(2).querySelector('.kanalname').textContent, 'acid line');
  assert.equal(chip(2).querySelector('.kanalname').classList.contains('ohne-bezeichnung'), false);
  assert.match(chip(2).title, /acid line/);
  kb.meldeStrom(2, null, 'note("c2 e2")   .s("sawtooth")');
  assert.equal(chip(2).querySelector('.kanalname').textContent, 'note("c2 e2") .s("sawtooth")');
  assert.equal(chip(2).querySelector('.kanalname').classList.contains('ohne-bezeichnung'), true);
  kb.meldeStrom(2, null, '');
  assert.equal(chip(2).querySelector('.kanalname').textContent, 'silent');
});

test('a /pegel event moves the chip meter through the existing zeigePegel', () => {
  deck.zeigePegel('erz/2', -30);
  deck.zeigePegelJetzt();
  assert.equal(chip(2).querySelector('.meter i').style.width, '50%');
});

test('a jump of 10 dB over the floor sets the blink class; a steady level does not', () => {
  let t = 0;
  kb.setzeUhr(() => t);
  deck.zeigePegel('erz/3', -40); deck.zeigePegel('erz/3', -40);
  assert.equal(chip(3).classList.contains('blinkt'), false);
  t += 100;
  deck.zeigePegel('erz/3', -30);
  assert.equal(chip(3).classList.contains('blinkt'), true);
});

test('the floor rises 1 dB/s: after 20 s the same level no longer blinks', async () => {
  let t = 0;
  kb.setzeUhr(() => t);
  deck.zeigePegel('erz/1', -50);
  t += 20000;
  deck.zeigePegel('erz/1', -40);   // floor is min(-40, -50 + 20) = -40
  assert.equal(chip(1).classList.contains('blinkt'), false);
});

test('B6: after silence the first audible level blinks once, a steady level stops blinking within 2 s', () => {
  let t = 0;
  kb.setzeUhr(() => t);
  deck.zeigePegel('erz/2', -200);
  t += 100;
  deck.zeigePegel('erz/2', -20);
  assert.equal(chip(2).classList.contains('blinkt'), true, 'blinks once on the way out of silence');
  chip(2).classList.remove('blinkt');
  for (let i = 0; i < 4; i++) {   // 2 s of steady level, an event every 500 ms
    t += 500;
    deck.zeigePegel('erz/2', -20);
    assert.equal(chip(2).classList.contains('blinkt'), false, `no blink ${(i + 1) * 500} ms into the steady level`);
  }
});

test('a /spur list with bogen renders "in 3 bars: drop"; none hides the line', () => {
  kb.zeigeBogen([{ name: 'x', fahrten: [] }, { name: 'bogen-a', bogen: { name: 'build', takte: 16, takt_im_bogen: 5, naechste: { in_takten: 3, text: 'drop' } } }]);
  const l = wurzel().querySelector('.kanalbogen');
  assert.equal(l.hidden, false);
  assert.match(l.textContent, /build/);
  assert.match(l.textContent, /5\/16/);
  assert.match(l.textContent, /in 3 bars: drop/);
  kb.zeigeBogen([]);
  assert.equal(wurzel().querySelector('.kanalbogen').hidden, true);
});

test('the compact layout is scoped to the small box: every rule of strudel_kompakt.css carries :not(.gross), and index.html links it', () => {
  assert.match(html, /<link rel="stylesheet" href="strudel_kompakt\.css">/);
  assert.ok(html.indexOf('strudel_kompakt.css') > html.indexOf('strudel_gross.css'), 'after the large view sheet and style.css');
  const regeln = kompakt.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((z) => /^\s*(body|@container)/.test(z) && /\{/.test(z));
  assert.ok(regeln.length > 20);
  for (const z of regeln.filter((z) => !z.startsWith('@container') && !z.startsWith('  '))) assert.match(z, /^body:not\(\.studio\) #deck-c:not\(\.gross\)/, z.slice(0, 90));
  assert.ok(!/horizontal|overflow-x:\s*(auto|scroll)/.test(kompakt.replace(/\/\*[\s\S]*?\*\//g, '')), 'no horizontal scrolling in the box');
});

test('the chip row carries the transport and controls: no rule hides a live control behind a tab', () => {
  const k = kompakt.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const sel of ['.muster-uebernehmen', '.muster-stopp', '.muster-zurueck', '.muster-sichern', '.muster-auto', '.fxzuweisung', '.pfl']) assert.ok(!new RegExp(`${sel.replace('.', '\\.')}[^{}]*\\{[^}]*display:\\s*none`).test(k), `${sel} stays visible`);
});

test('no page timer is left in kanalband.js; the other page timers of the DJ page are quiet while hidden', () => {
  assert.ok(!/taktSichtbar|setInterval/.test(fs.readFileSync(path.join(PUBLIC, 'kanalband.js'), 'utf8')), 'the chip row needs no timer');
  for (const [datei, muster] of [['strudel_module.js', /taktSichtbar\(auffrischen, 250\)/],
    ['strudel_gross.js', /taktSichtbar\(zeigeGrossKopf, KOPF_MS\)/], ['track_tape_view.js', /taktSichtbar\(hole, 250\)/],
    ['effects_bindung.js', /taktSichtbar\(holeFxInhalt, 2000\)/]]) {
    const q = fs.readFileSync(path.join(PUBLIC, datei), 'utf8');
    assert.match(q, muster, datei);
    assert.ok(!/setInterval\((auffrischen|zeigeGrossKopf|hole|holeFxInhalt),/.test(q), `${datei}: no bare setInterval left`);
  }
});
