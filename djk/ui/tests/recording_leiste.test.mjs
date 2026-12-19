// The play-in bar (public/maschine/recording_leiste.js): the raster rule against project/einspiel.ts, the stand it reads, the posts it writes, the ghost steps and
// the count-in badge of the step views. Runs on the DOM stand-in; a fake send, no studio port.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { tragbar as tsTragbar, zellSchrittBeats as tsSchritt, RASTER_IDS, EINSPIEL_VORGABE } from '../project/einspiel.ts';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
let L;
before(async () => {
  installiere({ html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'), antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] } } });
  L = await import('../public/maschine/recording_leiste.js');
});

const warte = async () => { for (let i = 0; i < 10; i++) await new Promise((ok) => setImmediate(ok)); };
const alle = (k, s) => k.querySelectorAll(s);
const eins = (k, s) => k.querySelectorAll(s)[0];
const ZELLEN = [
  { laenge_beats: 4 }, { laenge_beats: 4, schritt: 0.5 }, { laenge_beats: 4, schritt: 0.25 }, { laenge_beats: 4, schritt: 0.125 },
  { laenge_beats: 4, schritt: 0.0625 }, { laenge_beats: 4, schritt: 1 / 3 }, { laenge_beats: 4, schritt: 0.25, tempo_faktor: 2 }, { laenge_beats: 4, schritt: 0.5, tempo_faktor: 0.5 },
];

test('tragbar on the page equals project/einspiel.ts for every raster and cell', () => {
  for (const z of ZELLEN) {
    for (const r of [...RASTER_IDS, 'nonsense']) {
      assert.equal(L.tragbar(r, z), tsTragbar(r, z), `${r} on ${JSON.stringify(z)}`);
    }
    assert.ok(Math.abs(L.zellSchrittBeats(z) - tsSchritt(z)) < 1e-12);
  }
  assert.equal(L.tragbar('1/32', null), true, 'no cell: nothing to check');
});

test('the defaults equal the server defaults, the id lists equal the server lists', () => {
  assert.deepEqual(L.RASTER_WAHL.map(([i]) => i), [...RASTER_IDS]);
  assert.deepEqual({ raster: L.EINSPIEL_ANFANG.raster, staerke: L.EINSPIEL_ANFANG.staerke, swing: L.EINSPIEL_ANFANG.swing, vel: L.EINSPIEL_ANFANG.vel }, { ...EINSPIEL_VORGABE });
});

test('a raster the cell cannot carry is locked and its title says why', () => {
  const o = L.rasterOptionen({ laenge_beats: 4, schritt: 1 });   // a quarter-note cell step: every raster finer than 1/4 is locked
  assert.deepEqual(o.filter((x) => x.aus).map((x) => x.wert), ['1/8', '1/8T', '1/16', '1/16T', '1/32']);
  for (const x of o) { assert.ok(x.titel && x.titel.length > 0, `${x.wert} has a title`); }
  const zu = L.rasterOptionen({ laenge_beats: 4, schritt: 0.5 });   // an 1/8 cell: 1/8T and finer are locked
  assert.deepEqual(zu.filter((x) => x.aus).map((x) => x.wert), ['1/8T', '1/16', '1/16T', '1/32']);
  assert.match(zu.find((x) => x.wert === '1/16').titel, /finer than the cell step: set GRID to 1/);
  assert.match(L.rasterOptionen({ laenge_beats: 4, schritt: 0.5 }, 'RATE').find((x) => x.wert === '1/32').titel, /set RATE to/);
  assert.equal(L.rasterOptionen(null).every((x) => !x.aus), true);
});

test('the status line', () => {
  const e = (spuren) => ({ spuren });
  assert.equal(L.statusText(e([{ aufnahme: null }]), 1), '');
  assert.equal(L.statusText(e([{ aufnahme: { pass: 3, offen: 2 } }]), 1), 'PASS 3 · 2 open');
  assert.equal(L.statusText(e([{ aufnahme: { pass: 0, offen: 0, einzaehl: 3 } }]), 1), 'COUNT-IN 3');
  assert.equal(L.statusText(e([{ name: 'A', aufnahme: null }, { name: 'B', aufnahme: { pass: 1, offen: 0 } }]), 1), 'focus on A, REC on B');
  assert.equal(L.statusText(e([{ name: 'A', aufnahme: { pass: 1, offen: 1 } }, { name: 'B', aufnahme: { pass: 1, offen: 0 } }]), 1), 'PASS 1 · 1 open · also REC on B');
});

test('ghost steps and the count-in come from the take of the unit', () => {
  const e = { spuren: [{ aufnahme: { geister: [{ schritt: 2, ton: 40 }, { schritt: 5, ton: 43 }, { schritt: -1, ton: 1 }], einzaehl: 2 } }, { aufnahme: null }] };
  assert.deepEqual([...L.geisterSchritte(e, 1)], [2, 5]);
  assert.equal(L.geisterSchritte(e, 2).size, 0);
  assert.equal(L.geisterSchritte(null, 1).size, 0);
  assert.deepEqual(L.geisterNoten(e, 1), [{ schritt: 2, ton: 40 }, { schritt: 5, ton: 43 }]);
  assert.equal(L.einzaehlVon(e, 1), 2);
  assert.equal(L.einzaehlVon(e, 2), null);
  const b = L.baueEinzaehler();
  assert.equal(b.knoten.hidden, true);
  b.zeige(e, 1); assert.equal(b.knoten.hidden, false); assert.equal(b.knoten.textContent, 'COUNT-IN 2');
  // the master label (chip.css .chip-fest, lit in the colour of the area), no look of its own
  assert.ok(['chip', 'chip-fest', 'an'].every((c) => b.knoten.classList.contains(c)));
  b.zeige(e, 2); assert.equal(b.knoten.hidden, true);
});

function bau(extra = {}, st = {}) {
  const posts = [];
  const stand = { spuren: [{ spur_id: 's1', name: 'T1', aufnahme: null }, { spur_id: 's2', name: 'T2', aufnahme: null }], ...st };
  const l = L.baueAufnahmeLeiste({ platz: 3, nr: 1, sende: (pfad, daten) => { posts.push([pfad, daten]); return Promise.resolve({ ok: true }); },
    stand: () => stand, zelle: () => ({ laenge_beats: 4 }), klassen: { reihe: 'x-reihe', rec: 'x-rec', modus: 'x-modus', undoPass: 'x-undo' }, ...extra });
  return { l, posts, stand };
}

test('one REC, one ODUB, one UNDO PASS; the housing classes are kept; REC posts the same body as before', async () => {
  const { l, posts } = bau();
  assert.equal(alle(l.knoten, 'button.x-rec').length, 1);
  assert.equal(alle(l.knoten, 'button.x-modus').length, 1);
  assert.equal(alle(l.knoten, 'button.x-undo').length, 1);
  assert.equal(alle(l.knoten, 'button').filter((b) => b.textContent === 'REC').length, 1, 'exactly one REC key');
  eins(l.knoten, 'button.x-rec').click(); await warte();
  assert.deepEqual(posts, [['/maschine/aufnahme', { platz: 3, spur: 1, an: true, modus: 'overdub' }]]);
});

test('REC ALL exists only when the housing asks for it and posts alle: true', async () => {
  assert.equal(eins(bau().l.knoten, 'button.al-alle').hidden, true);
  const { l, posts } = bau({ alle: () => true });
  const k = eins(l.knoten, 'button.al-alle');
  assert.equal(k.hidden, false);
  k.click(); await warte();
  assert.deepEqual(posts.at(-1), ['/maschine/aufnahme', { platz: 3, spur: 1, an: true, modus: 'overdub', alle: true }]);
});

test('VEL is hidden on an RB-338 unit and shown elsewhere', () => {
  assert.equal(eins(bau({ rb: true }).l.knoten, '.al-vel').hidden, true);
  assert.equal(eins(bau().l.knoten, '.al-vel').hidden, false);
});

test('QUANT LAST posts aufnahme_nachquant, UNDO PASS posts aufnahme_zurueck, both only while the unit keeps a newest take (stand letzter_take)', async () => {
  const { l, posts, stand } = bau();
  const quant = () => eins(l.knoten, 'button.al-nachquant'), undo = () => eins(l.knoten, 'button.x-undo');
  assert.equal(quant().disabled, true, 'no take: nothing to quantise, no server error to provoke');
  assert.equal(undo().disabled, true);
  quant().click(); await warte();
  assert.equal(posts.length, 0, 'a disabled key posts nothing');
  stand.spuren[0].aufnahme = { modus: 'overdub', offen: 0, schritte: 2, pass: 1 };
  l.zeichne();
  assert.equal(undo().disabled, false, 'an open take with a written pass');
  assert.equal(quant().disabled, false);
  stand.spuren[0].aufnahme = null;
  l.zeichne();
  assert.equal(quant().disabled, true, 'take ended and the stand does not know a newest take: both keys agree');
  assert.equal(undo().disabled, true);
  stand.spuren[0].letzter_take = true;   // the take ended, the server keeps its levels
  l.zeichne();
  assert.equal(quant().disabled, false); assert.equal(undo().disabled, false);
  quant().click(); await warte();
  assert.deepEqual(posts.at(-1), ['/maschine/aufnahme_nachquant', { platz: 3, spur: 1 }]);
  undo().click(); await warte();
  assert.deepEqual(posts.at(-1), ['/maschine/aufnahme_zurueck', { platz: 3, spur: 1 }]);
});

test('pruefZelle is the cell the server checks: the playing pattern, else the first filled one', () => {
  const a = { laenge_beats: 4, schritt: 0.25 }, b = { laenge_beats: 4, schritt: 0.5 }, c = { laenge_beats: 4, schritt: 1 };
  const spur = { mzellen: [null, a, null, b, c] };
  assert.deepEqual(L.pruefZelle(spur, { muster: 4 }), { zelle: b, slot: 4 }, 'pattern 4 plays');
  assert.deepEqual(L.pruefZelle(spur, { muster: null }), { zelle: a, slot: 2 }, 'nothing plays: the first filled cell');
  assert.deepEqual(L.pruefZelle(spur, null), { zelle: a, slot: 2 });
  assert.deepEqual(L.pruefZelle(spur, { muster: 3 }), { zelle: a, slot: 2 }, 'the playing slot holds no cell: the first filled one, as on the server');
  assert.deepEqual(L.pruefZelle({ mzellen: [] }, { muster: 1 }), { zelle: null, slot: null });
  assert.deepEqual(L.pruefZelle(null, null), { zelle: null, slot: null });
});

test('the chips lock against the playing cell, not the edited one; the GRID hint only when the playing cell is the edited one', () => {
  const fein = { laenge_beats: 4, schritt: 0.125 }, grob = { laenge_beats: 4, schritt: 0.25 };
  const gesperrt = (l) => alle(l.knoten, '[data-raster]').filter((b) => b.disabled).map((b) => b.dataset.raster);
  // pattern 1 (1/32 step) plays, pattern 2 (1/16 step) is edited: the server checks pattern 1, so 1/32 is free (a bar that looked at the edited cell would lock it)
  const a = bau({ pruef: () => ({ zelle: fein, slot: 1 }), editSlot: () => 2 });
  assert.deepEqual(gesperrt(a.l), []);
  const a2 = bau({ pruef: () => ({ zelle: grob, slot: 1 }), editSlot: () => 1 });
  assert.deepEqual(gesperrt(a2.l), ['1/16T', '1/32']);
  // an 1/8 cell plays, another pattern is edited: the locked chips name the playing cell
  const b = bau({ pruef: () => ({ zelle: { laenge_beats: 4, schritt: 0.5 }, slot: 3 }), editSlot: () => 1 });
  const c16 = alle(b.l.knoten, '[data-raster]').find((x) => x.dataset.raster === '1/16');
  assert.equal(c16.disabled, true);
  assert.match(c16.title, /finer than the playing cell step/);
  assert.doesNotMatch(c16.title, /set GRID/, 'changing the GRID of the edited pattern would not help the playing one');
  // the playing cell is the edited one: the title says how to change it
  const d = bau({ pruef: () => ({ zelle: { laenge_beats: 4, schritt: 0.5 }, slot: 3 }), editSlot: () => 3 });
  assert.match(alle(d.l.knoten, '[data-raster]').find((x) => x.dataset.raster === '1/16').title, /finer than the cell step: set GRID to 1\/32/);
});

test('the bar sets no look of its own: no colour and no font in recording_leiste.css', () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'maschine', 'recording_leiste.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(|color\s*:|font\s*:|font-weight|background/, 'only places and sizes');
});

test('raster, START, VEL and CLICK chips write aufnahme_quant with one field each', async () => {
  const { l, posts } = bau();
  const chip = (name, wert) => alle(l.knoten, `[data-${name}]`).find((b) => b.dataset[name] === wert);
  for (const [name, wert, koerper] of [['raster', '1/16', { raster: '1/16' }], ['start', 'vorz', { start: 'vorz' }], ['vel', 'hart', { vel: 'hart' }], ['klick', 'klick', { klick: true }]]) {
    const c = chip(name, wert);
    assert.ok(c, `chip ${name}=${wert}`);
    c.click(); await warte();
    assert.deepEqual(posts.at(-1), ['/maschine/aufnahme_quant', { platz: 3, spur: 1, ...koerper }]);
  }
});

test('without einspiel in the stand the bar shows the defaults; with it, the setting', () => {
  const a = bau();
  const lit = (l, name) => alle(l.knoten, `[data-${name}]`).filter((b) => b.classList.contains('an')).map((b) => b.dataset[name]);
  assert.deepEqual([lit(a.l, 'raster'), lit(a.l, 'start'), lit(a.l, 'vel')], [['zelle'], ['sofort'], ['roh']]);
  const b = bau({}, { spuren: [{ spur_id: 's1', einspiel: { quant: { raster: '1/8', staerke: 60, swing: 58, vel: 'weich' }, start: 'loop', klick: true } }] });
  assert.deepEqual([lit(b.l, 'raster'), lit(b.l, 'start'), lit(b.l, 'vel'), lit(b.l, 'klick')], [['1/8'], ['loop'], ['weich'], ['klick']]);
  assert.deepEqual(alle(b.l.knoten, '.al-wert').map((x) => x.textContent), ['60', '58']);
});

test('locked raster chips are disabled and carry their title in the bar', () => {
  const { l } = bau({ zelle: () => ({ laenge_beats: 4, schritt: 0.5 }) });
  const c = alle(l.knoten, '[data-raster]').find((b) => b.dataset.raster === '1/32');
  assert.equal(c.disabled, true);
  assert.match(c.title, /finer than the cell step/);
});

test('STEP KEYS: one key next to REC shows the studio switch and posts the opposite', async () => {
  const { l, posts, stand } = bau();
  const sk = () => eins(l.knoten, 'button.al-schritttasten');
  assert.equal(alle(l.knoten, 'button.al-schritttasten').length, 1);
  assert.equal(sk().classList.contains('an'), false, 'off by default');
  sk().click(); await warte();
  assert.deepEqual(posts.at(-1), ['/maschine/schritt_tasten', { an: true }]);
  stand.schritt_tasten = true; l.zeichne();
  assert.equal(sk().classList.contains('an'), true);
  sk().click(); await warte();
  assert.deepEqual(posts.at(-1), ['/maschine/schritt_tasten', { an: false }]);
});
