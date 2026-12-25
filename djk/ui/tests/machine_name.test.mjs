// The own name of a machine group (project/machine_name.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ownMachineName } from '../project/machine_name.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { machinesSentence, machinesShown } from '../scene_machines.ts';

test('an automatic name says only the place and is no own name', () => {
  for (const n of ['MACHINE C', 'MACHINE 3', 'MASCHINE 3', 'Machine C FREE BOX', 'MACHINE C FREE BOX (removed 7)', 'scene', '', undefined, 'FREE BOX', 'FREE BOX Machine'])
    assert.equal(ownMachineName(n, 'frei'), null, String(n));
});

test('the name of a box stays, without its type word and without the mark of a backup', () => {
  assert.equal(ownMachineName('Low Room', 'frei'), 'Low Room');
  assert.equal(ownMachineName('Low Room (removed)', 'frei'), 'Low Room');
  assert.equal(ownMachineName('Low Room (removed 12)', 'frei'), 'Low Room');
  assert.equal(ownMachineName('RAWLINE acid mid', 'rawline'), 'acid mid');
  assert.equal(ownMachineName('Low Room FREE BOX', 'frei'), 'Low Room');
  assert.equal(ownMachineName('Machine Room', 'frei'), 'Machine Room', 'a name that only begins like an automatic one');
  assert.equal(ownMachineName('x'.repeat(200), 'frei').length, 80);
});

test('a stored scene names the box, or the type when the machine has no own name', () => {
  const box = (name) => {
    const leer = neuesProjekt('scene');
    leer.werkbank = { schema: 1 };
    const p = fuehreListeAus(leer, [{ befehl: 'maschine_neu', platz: 1, typ: 'rb338' }], {}).projekt;
    return name ? fuehreListeAus(p, [{ befehl: 'gruppenspur_aendern', gruppe_id: p.gruppen.find((g) => g.maschine).id, name }], {}).projekt : p;
  };
  const saved = (name) => ({ gruppe_id: 'g1', units: [{ muster: null, werte: {} }, { muster: null, werte: {} }], box: box(name) });
  assert.match(machinesSentence({ 2: saved('Night Shift') }), /place 2 Night Shift stopped/);
  assert.match(machinesSentence({ 2: saved(null) }), /place 2 RB-338 stopped/);
  assert.equal(machinesShown({ 2: saved('Night Shift') })[2].name, 'Night Shift');
  assert.equal('name' in machinesShown({ 2: saved(null) })[2], false);
});
