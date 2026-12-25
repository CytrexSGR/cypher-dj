import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { rolleZeileAusTreffer } from '../project/machine_ausrollen.ts';
import { GROOVE_NAMES, grooveFault, grooveNotes, hitsOfCell, mergeGroove } from '../project/groove.ts';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { maschineAlsModul, maschineInsLive } from '../project/machine_module.ts';
import { FACTORY } from '../public/maschine/groove.js';
import { grooveHits } from '../public/drum_pattern.js';
import { livePlayer } from './support/project.mjs';

// Every import is static. With --test-force-exit the runner ends the file as soon as the tests registered so far have finished: an `await import`
// between two tests gave it that moment, and the tests behind it were cancelled or never ran.

const cell = { id: 'c1', name: 'h', art: 'midi', laenge_beats: 4, noten: Array.from({ length: 16 }, (_, i) => ({ id: `n${i}`, beat: i / 4, laenge: 0.25, ton: 42, vel: 100 })) };
// one drum machine with kick and hats on one track, a second 303 unit, a sub bass synth
const both = { ...cell, noten: cell.noten.map((n, i) => ({ ...n, ton: i % 2 ? 42 : 36, beat: n.beat })) };
const kicks = { ...cell, noten: cell.noten.map((n) => ({ ...n, ton: 36 })) };
const run = (groove, cells, arten, graphen) => rolleZeileAusTreffer({ typ: 'frei', raster: 'takt', ...(groove ? { groove } : {}) }, cells,
  { rastend: () => new Set(), arten, graphen }).spuren.map((s) => s.einlauf.n);
const shuffled = () => mergeGroove(undefined, { name: 'shuffle' }).groove;

test('amount 0 is the written pattern; on a drum machine the hats move and the kick on the same track stays', () => {
  const args = [[cell, kicks, both], ['bk', 'bk', 'bk'], ['drums-909', 'drums-909', 'drums-808']];
  const dry = run(undefined, ...args), g = shuffled();
  assert.equal(g.amount, 100);
  const wet = run(g, ...args);
  assert.equal(wet[0][1].beat, 0.325);
  assert.equal(wet[0][1].vel, 70);
  assert.deepEqual(wet[1], dry[1], 'kick notes, also on the off sixteenths, play as written');
  assert.equal(wet[2][1].beat, 0.325);
  assert.equal(wet[2][0].vel, dry[2][0].vel);
  assert.deepEqual(run({ ...g, amount: 0 }, ...args), dry);
  assert.equal(run({ ...g, amount: 50 }, ...args)[0][1].beat, 0.2875);
});

test('303 units, bass, synths and the source track play as written', () => {
  const args = [[cell, cell, cell, cell], ['rb', 'rb', 'bk', 'bass'], [null, null, 'synth-mono', 'lowline-stimme']];
  assert.deepEqual(run(shuffled(), ...args), run(undefined, ...args));
  const drums = [[cell, cell], ['bk', 'bk'], ['drums-909', 'drums-909']];
  const wet = run({ ...shuffled(), track: 1 }, ...drums), dry = run(undefined, ...drums);
  assert.deepEqual(wet[0], dry[0]);
  assert.notDeepEqual(wet[1], dry[1]);
});

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

test('every percussion graph of the catalogue moves and nothing else, over the factory boxes too', () => {
  const kinds = read('../../instruments/modular_dsp/kategorien.json');
  const percussion = (g) => (kinds[g]?.kategorie === 'drums' && !g.includes('kick')) || g === 'takt-stimme';   // the TAKT sample voice
  for (const g of Object.keys(kinds).filter((k) => typeof kinds[k]?.kategorie === 'string'))
    assert.equal(grooveNotes(g, g) !== null, percussion(g), g);
  let moved = 0;
  for (const file of readdirSync(new URL('../../starter/boxes/', import.meta.url)).filter((f) => f.endsWith('.json'))) {
    for (const t of read(`../../starter/boxes/${file}`).tracks) {
      if (!t.device?.startsWith('bk:')) continue;
      const g = t.device.slice(3), moves = grooveNotes(g, t.role);
      if (moves) moved++;
      assert.ok(!moves || percussion(g), `${file}: ${t.role} on ${g}`);
    }
  }
  assert.ok(moved > 50);
  assert.equal(grooveNotes('tk-abc', 'break'), null);
  assert.equal(grooveNotes('takt-stimme', 'T1', true), null);
  assert.ok(grooveNotes('tk-abc', 'top'));
});

test('eight factory grooves, the same names on the page, each a valid setting', () => {
  assert.equal(GROOVE_NAMES.length, 8);
  assert.deepEqual(FACTORY, GROOVE_NAMES);
  for (const name of GROOVE_NAMES) assert.equal(grooveFault(mergeGroove(undefined, { name }).groove), null, name);
});

test('the feel of a written track and of audio hits; a whole setting survives a copy; null removes', () => {
  const hits = hitsOfCell([{ beat: 0, vel: 120 }, { beat: 0.25, vel: 60, versatz: 20 }, { beat: 0.5, vel: 120 }, { beat: 0.75, vel: 60 }], 0.25, 50);
  const g = mergeGroove(undefined, { hits, name: 'track hat' }).groove;
  assert.equal(g.name, 'track hat');
  assert.equal(g.time[1], 20);
  assert.equal(g.accent[0], 133);
  assert.deepEqual(mergeGroove(undefined, structuredClone(g)).groove, g);
  assert.equal(mergeGroove(g, null).groove, undefined);
  assert.equal(mergeGroove(g, { amount: 30 }).groove.amount, 30);
  assert.equal(typeof mergeGroove(undefined, { name: 'nope' }), 'string');
});

test('the menu reads hats and snare, the kick only where there is hardly anything else', () => {
  const h = (step) => ({ step, off: 0, vel: 100 });
  assert.equal(grooveHits({ kick: [h(0)], hat: [h(1), h(2), h(3), h(4)] }).length, 4);
  assert.equal(grooveHits({ kick: [h(0), h(4)], hat: [h(2)] }).length, 3);
});

test('box: choose, lift from a track, save and load, SAVE BOX and + MACHINE keep the groove', () => {
  const valid = (p) => { const u = pruefeProjekt(JSON.parse(JSON.stringify(p))); assert.ok('projekt' in u, JSON.stringify(u)); return p; };
  const run = (p, ...b) => valid(fuehreListeAus(p, b).projekt);
  let p = run(livePlayer(), { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: ['bk:drums-909', 'bk:drums-909'] });
  const group = (q, platz = 1) => q.gruppen.find((g) => g.id === q.plaetze[platz - 1].gruppe);
  const hat = p.spuren.filter((s) => s.ausgang?.id === group(p).id)[1];
  const noten = [0, 1, 2, 3].map((i) => ({ beat: i / 4, laenge: 0.25, ton: 42, vel: 100, ...(i % 2 ? { versatz: 25 } : {}) }));
  p = run(p, { befehl: 'maschine_zelle_setzen', spur_id: hat.id, slot: 1, zelle: { name: 'h', farbe: 1, art: 'midi', laenge_beats: 4, noten } });
  p = run(p, { befehl: 'maschine_aendern', platz: 1, groove: { from: hat.id } });
  assert.equal(group(p).maschine.groove.time[1], 25);
  assert.equal(group(p).maschine.groove.track, 2);
  const swung = run(p, { befehl: 'maschine_aendern', platz: 1, swing: 60 }, { befehl: 'maschine_aendern', platz: 1, groove: { from: hat.id } });
  assert.equal(group(swung).maschine.groove.time[1], 25, 'the machine swing is not taken a second time');
  p = run(p, { befehl: 'maschine_aendern', platz: 1, groove: { name: 'dub-steppers', amount: 40 } });
  const set = group(p).maschine.groove;
  assert.equal(set.amount, 40);
  const leer = neuesProjekt('box'); leer.werkbank = { schema: 1 };
  const modul = maschineAlsModul(leer, p, 1);
  valid(modul);
  assert.deepEqual(modul.gruppen.find((g) => g.maschine).maschine.groove, set);
  const live = valid(maschineInsLive(livePlayer(), modul, 2).projekt);
  assert.deepEqual(group(live, 2).maschine.groove, set);
  assert.equal(group(run(p, { befehl: 'maschine_aendern', platz: 1, groove: null })).maschine.groove, undefined);
  assert.throws(() => run(p, { befehl: 'maschine_aendern', platz: 1, groove: { name: 'x' } }));
});
