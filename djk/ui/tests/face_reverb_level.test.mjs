// The measured peak of a return on the Hall's decay display: it comes from the level events of the page, sits on the 1 kHz decay line and goes away
// when the reports stop (the return is gone or the core is).
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueHallFace } from '../public/face/reverb.js';
import { noteLevel, subscribeLevel } from '../public/face/levels.js';
import { returnQuelleHall } from '../public/production/return_face.js';
import { neuesDokument } from './support/face_dom.mjs';

const timers = () => {
  const list = new Set();
  return { list, set: (f) => { const h = { f }; list.add(h); return h; }, clear: (h) => list.delete(h), fire() { for (const h of [...list]) { list.delete(h); h.f(); } } };
};

test('levels: a subscriber hears its channel, null when the reports stop, nothing after it ended', () => {
  const t = timers(), heard = [];
  const end = subscribeLevel('ret/1', (db) => heard.push(db), t);
  noteLevel('ret/2', -3);
  noteLevel('ret/1', -12);
  noteLevel('ret/1', -14);
  assert.equal(t.list.size, 1);
  t.fire();
  assert.deepEqual(heard, [-12, -14, null]);
  noteLevel('ret/1', -5);
  end();
  assert.equal(t.list.size, 0);
  noteLevel('ret/1', -6);
  assert.deepEqual(heard, [-12, -14, null, -5]);
});

const build = () => {
  const doc = neuesDokument(), host = doc.createElement('div');
  let hear = null, ended = 0;
  const face = baueHallFace(host, { get: () => 0.5, set() {}, an: { get: () => true, set() {} }, level: (fn) => { hear = fn; return () => { ended++; }; } });
  const one = (cls) => host.finde(cls)[0];
  const show = (hidden) => { doc.hidden = hidden; for (const h of doc.hoerer.filter((x) => x.t === 'visibilitychange')) h.f(); };
  return { doc, host, face, show, say: (db) => hear(db), ended: () => ended, dot: () => one('fa-hall-level-dot'), text: () => one('fa-hall-level-text').textContent };
};

test('Hall face: the reports stop while the tab is in the background; back again no old peak is shown', () => {
  const r = build();
  r.say(-6);
  assert.match(r.text(), /-6\.0 dB/);
  r.show(true);
  r.say(null);
  r.show(false);
  assert.equal(r.text(), '');
  assert.ok(r.dot().klassen.has('fa-hall-level-off'));
  r.show(true);
  r.say(-9);
  assert.equal(r.text(), '', 'nothing is drawn while hidden');
  r.show(false);
  assert.match(r.text(), /-9\.0 dB/);
  r.face.zerstoere();
  assert.equal(r.doc.hoerer.filter((x) => x.t === 'visibilitychange').length, 0, 'the listener leaves with the face');
});

test('Hall face: the measured peak sits on the 1 kHz line, below the axis or silent it shows nothing', () => {
  const r = build();
  assert.ok(r.dot().klassen.has('fa-hall-level-off'), 'quiet before the first report');
  r.say(-30);
  assert.ok(!r.dot().klassen.has('fa-hall-level-off'));
  assert.match(r.text(), /-30\.0 dB.*measured/);
  const x30 = Number(r.dot().getAttribute('cx')), y30 = Number(r.dot().getAttribute('cy'));
  r.say(-12);
  assert.ok(Number(r.dot().getAttribute('cx')) < x30, 'louder sits earlier on the falling line');
  assert.ok(Number(r.dot().getAttribute('cy')) < y30, 'and higher');
  r.say(-70);
  assert.ok(r.dot().klassen.has('fa-hall-level-off'));
  assert.equal(r.text(), '');
  r.say(-6);
  r.say(null);
  assert.ok(r.dot().klassen.has('fa-hall-level-off'));
  r.face.zerstoere();
  assert.equal(r.ended(), 1);
});

test('the source of a return listens to that return only', () => {
  const ctx = { st: { projekt: { returns: [{ id: 'r-b', nr: 2, name: 'B', hall: {} }] } } };
  const q = returnQuelleHall(ctx, ctx.st.projekt.returns[0]);
  const heard = [];
  const end = q.level((db) => heard.push(db));
  noteLevel('ret/1', -1);
  noteLevel('ret/2', -9);
  end();
  assert.deepEqual(heard, [-9]);
});
