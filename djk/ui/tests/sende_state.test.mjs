// Broadcast page store (public/sende/state.js): what the scenes read after stand and events. Pure, no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { leererZustand, maschinenAusStand, uebernimm } from '../public/sende/state.js';

test('the knob values of GET /maschine/stand and of a live knob event sit on the track, where the maschine scene reads them', () => {
  const z = leererZustand();
  z.maschinen = maschinenAusStand({ 2: { typ: 'rb338', spuren: [{ name: 'Unit 1', werte: { cutoff: 0.3, resonanz: 0.5 } }, { name: 'Unit 2' }] } });
  assert.deepEqual(z.maschinen[2].spuren.map((s) => s.werte), [{ cutoff: 0.3, resonanz: 0.5 }, {}]);
  uebernimm(z, 'maschine', { platz: 2, spur: 1, werte: { cutoff: 0.8 } });
  uebernimm(z, 'maschine', { platz: 2, spur: 2, werte: { tune: 0.1 } });
  assert.deepEqual(z.maschinen[2].spuren.map((s) => s.werte), [{ cutoff: 0.8, resonanz: 0.5 }, { tune: 0.1 }]);
});

test('the bar counter starts again when the studio clock runs backwards (studio restart)', () => {
  const z = leererZustand();
  const bar = () => z.uhr.takt - z.uhr.takt0 + 1;
  uebernimm(z, '/uhr', { beat: 208540, takt: 52135 });
  uebernimm(z, '/uhr', { beat: 208544, takt: 52136 });
  assert.equal(bar(), 2);
  uebernimm(z, '/uhr', { beat: 8, takt: 2 });
  assert.equal(bar(), 1);
  uebernimm(z, '/uhr', { beat: 12, takt: 3 });
  assert.equal(bar(), 2);
});
