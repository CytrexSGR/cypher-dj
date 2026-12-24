// One source, train G closing: ties for the literals that stay in the page server, the device store and the learn store, and for the
// place letters of the loop deck export message. Every expectation is computed from the generated console lists, not from a second literal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import '../areas/live/instrument_host.ts';   // first: the module cycle of project/commands.ts only resolves in this order
import { CONTROLLER_PLAETZE } from '../areas/devices/store.ts';
import { PLAETZE as LERN_PLAETZE } from '../areas/learn/store.ts';
import { ansageZiel } from '../areas/server/anfrage.ts';
import { pultMidiInPorts, pultSends } from '../../contract/pult.ts';
import { pultPlaceIds } from '../public/pult.js';

test('controller places: the device store and the learn store count the raw MIDI inputs of pult.json', () => {
  assert.equal(CONTROLLER_PLAETZE, pultMidiInPorts, 'areas/devices/store.ts CONTROLLER_PLAETZE differs from inputs.midi_in_ports');
  assert.equal(LERN_PLAETZE, pultMidiInPorts, 'areas/learn/store.ts PLAETZE differs from inputs.midi_in_ports');
});

test('ansageZiel accepts the effect unit of a send path: exactly 1..sends', () => {
  for (let v = 0; v <= pultSends + 1; v++) {
    const erwartet = v >= 1 && v <= pultSends;
    assert.equal(ansageZiel({ einheit: v })?.einheit === v, erwartet, `areas/server/anfrage.ts ansageZiel einheit ${v}`);
  }
});

test('the loop deck export message names the SEQ place by the place letters of pult.js', () => {
  const text = readFileSync(fileURLToPath(new URL('../public/loopdeck/view.js', import.meta.url)), 'utf8');
  // U3: the letters are read from the table, no typed letter string is left to drift
  assert.match(text, /`SEQ \$\{pultPlaceIds\[platz - 1\] \?\? platz\} exported`/, 'loopdeck/view.js names the place by pultPlaceIds (or the anchor is gone)');
  assert.doesNotMatch(text, /'[A-Z]+'\[platz - 1\]/);
});
