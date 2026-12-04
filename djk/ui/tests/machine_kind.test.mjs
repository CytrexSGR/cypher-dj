// Groovebox plan 3 task 4: the kind of a machine track (machine_kind.ts). Pure functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spurArt, artenVon, SPUR_ART_WORT } from '../project/machine_kind.ts';

test('spurArt: rb338 device is rb, bk device is bk, a kit device is neither', () => {
  assert.equal(spurArt({ geraet: { art: 'intern', name: 'rb338' } }), 'rb');
  assert.equal(spurArt({ geraet: { art: 'intern', name: 'bk', graph: 'g' } }), 'bk');
  assert.equal(spurArt({ geraet: { art: 'intern', name: 'kit', kit: 'k' } }), null);
  assert.equal(spurArt({}), null);
});

test('artenVon falls back to the old rule of the machine type for a track without a device', () => {
  const spuren = [{}, { geraet: { art: 'intern', name: 'bk' } }, {}];
  assert.deepEqual(artenVon({ typ: 'rb338' }, spuren), ['rb', 'bk', 'rb']);
  assert.deepEqual(artenVon({ typ: 'takt16' }, spuren), ['bk', 'bk', 'bk']);
  assert.deepEqual(artenVon({ typ: 'takt16' }, [{ geraet: { art: 'intern', name: 'rb338' } }]), ['rb']);
});

test('SPUR_ART_WORT names both kinds', () => {
  assert.equal(SPUR_ART_WORT.rb, 'RB-338 unit');
  assert.equal(SPUR_ART_WORT.bk, 'Cypher Modular track');
});
