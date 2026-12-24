// An audio input on a place, project side (spec 2026-12-23 I3): the place entry {typ: 'input', device, pair?}, the command platz_setzen with it, the
// check of a stored project and the source kind the core is told (3). The name is the device; a project opens without the device being there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pultPlaces, pultPlaceKinds, pultPlaceNumbers } from '../../contract/pult.ts';
import { pruefeProjekt, PLATZ_TYPEN } from '../project/model.ts';
import { fuehreListeAus, BefehlFehler } from '../project/commands.ts';
import { containerQuellen } from '../project/playback.ts';
import { sourceWords } from '../areas/live/loopdeck.ts';
import { livePlayer } from './support/project.mjs';

const kopie = (x) => JSON.parse(JSON.stringify(x));
const live = () => livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
const setze = (p, platz, extra) => fuehreListeAus(p, [{ befehl: 'platz_setzen', platz, typ: 'input', ...extra }]).projekt;
const fehler = (p, b) => { try { fuehreListeAus(p, [b]); } catch (e) { assert.ok(e instanceof BefehlFehler, String(e)); return e; } return assert.fail(`${JSON.stringify(b)} was not refused`); };
const loops = pultPlaceKinds.indexOf('loops') + 1;
const ohneLoops = pultPlaceNumbers.filter((n) => n !== loops);

test('input is a place type', () => assert.ok(PLATZ_TYPEN.includes('input')));

test('every place but the loop player takes an input, with the device name and a pair hint; it round-trips through the stored format', () => {
  for (const n of ohneLoops) {
    const p = setze(live(), n, { device: 'Electribe SX', pair: 2 });
    assert.deepEqual(p.plaetze[n - 1], { typ: 'input', device: 'Electribe SX', pair: 2 }, `place ${n}`);
    const r = pruefeProjekt(kopie(p));
    assert.ok('projekt' in r, JSON.stringify(r));
    assert.deepEqual(r.projekt.plaetze[n - 1], p.plaetze[n - 1], 'nothing dropped or rewritten');
    assert.deepEqual(setze(live(), n, { device: 'Turntable' }).plaetze[n - 1], { typ: 'input', device: 'Turntable' }, 'the hint is optional');
  }
});

test('the loop player place takes no input', () => {
  assert.equal(fehler(live(), { befehl: 'platz_setzen', platz: loops, typ: 'input', device: 'X' }).grund, 'platz_fest');
});

test('the command needs a device name and takes no group', () => {
  for (const extra of [{}, { device: '' }, { device: 'x'.repeat(41) }, { device: 3 }, { device: 'X', pair: 0 }, { device: 'X', pair: 5 }, { device: 'X', gruppe_id: 'g1' }]) {
    assert.equal(fehler(live(), { befehl: 'platz_setzen', platz: 1, typ: 'input', ...extra }).grund, 'argument_ungueltig', JSON.stringify(extra));
  }
  assert.equal(fehler(live(), { befehl: 'platz_setzen', platz: 1, typ: 'leer', device: 'X' }).grund, 'argument_ungueltig', 'a device belongs to an input');
});

test('an input replaces what sat on the place; switching away leaves no trace of it', () => {
  const [, , platz] = pultPlaceNumbers;
  let p = fuehreListeAus(live(), [{ befehl: 'platz_setzen', platz, typ: 'seq' }]).projekt;
  const seq = p.plaetze[platz - 1].gruppe;
  p = setze(p, platz, { device: 'Mic' });
  assert.ok(p.gruppen.some((g) => g.id === seq), 'the SEQ deck is parked, not deleted');
  p = fuehreListeAus(p, [{ befehl: 'platz_setzen', platz, typ: 'leer' }]).projekt;
  assert.deepEqual(p.plaetze[platz - 1], { typ: 'leer' });
});

test('a stored project with a broken input entry is refused', () => {
  for (const e of [{ typ: 'input' }, { typ: 'input', device: '' }, { typ: 'input', device: 5 }, { typ: 'input', device: 'X', pair: 9 }]) {
    const p = live();
    p.plaetze[1] = e;
    assert.ok('fehler' in pruefeProjekt(kopie(p)), JSON.stringify(e));
  }
});

test('a project opens with a device nobody has ever set up: the name is all the project knows', () => {
  const p = live();
  p.plaetze[0] = { typ: 'input', device: 'a device that is nowhere' };
  assert.ok('projekt' in pruefeProjekt(kopie(p)));
});

test('a loop recording of an input place names the place and the device', () => {
  const p = setze(live(), 2, { device: 'Electribe SX' });
  assert.equal(sourceWords('container/2', p), 'B Electribe SX');
});

test('the core is told source kind 3 for an input place', () => {
  const p = setze(live(), 6, { device: 'X' });
  const soll = containerQuellen(p);
  assert.equal(soll.length, pultPlaces);
  assert.equal(soll[5], 3);
});
