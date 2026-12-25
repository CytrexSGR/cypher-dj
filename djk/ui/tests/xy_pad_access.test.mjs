// What the XY pad writes to the core (areas/xy_pad/access.ts) by the one rule of hand_rows.ts. Fake server: the sent messages are collected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { xyPadZugang } from '../areas/xy_pad/access.ts';
import { HandRows } from '../hand_rows.ts';

function setup() {
  const sent = [], hand = new HandRows();
  const server = { id: 0, gesendet: 0, kern: { sende: (a, f) => sent.push([a, f]) }, planVon: () => '', abVon: () => 16, stand: { regler: {} } };
  const pad = xyPadZugang.call(server, hand);
  const parts = () => sent.filter(([a]) => a === '/k/teil').map(([, f]) => f);
  return { pad, sent, parts, hand };
}

test('a finger on the pad is his grip: a ramp of cypher cannot refuse it, and two writes of a glide never share a beat', () => {
  const x = setup();
  x.pad.reglerSchreiben('deck/1/filter', 0.4, 'andreas');
  x.pad.reglerSchreiben('deck/1/filter', 0.5, 'andreas');
  const [a, b] = x.parts();
  assert.deepEqual([a.quelle, a.hoerschein, a.politik, a.nach], ['andreas', 'hand', 1, 0.4]);
  assert.notEqual(a.ab_beat, b.ab_beat, 'the core refuses a second set at the beat of a running one');
  assert.ok(a.ab_beat >= 16 && a.ab_beat < 16.001);
});

test('a row a hardware knob holds is let free for his finger, never for the agent', () => {
  const x = setup();
  x.hand.holder.set('deck/1/filter', 'mensch');
  x.pad.reglerSchreiben('deck/1/filter', 0.4, 'cypher');
  assert.deepEqual(x.sent.map(([a]) => a), ['/k/teil']);
  assert.equal(x.parts()[0].hoerschein, '');
  x.pad.reglerSchreiben('deck/1/filter', 0.4, 'andreas');
  assert.deepEqual(x.sent.slice(1).map(([a]) => a), ['/k/hand/frei', '/k/teil']);
  assert.equal(x.sent[1][1].pfade, 'deck/1/filter');
});
