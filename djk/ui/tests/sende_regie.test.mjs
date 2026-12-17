// Broadcast page director (public/sende/regie.js): pure cut rules, no DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
const { erstelleRegie } = await import('../public/sende/regie.js');

const szene = (id, will) => ({ id, will });
const reg = (e) => ({ a: 'regie', f: { art: 'muster', ...e } });
const code = szene('code', (e) => (e.a === 'regie' && e.f.art === 'muster' ? 90 : e.a === 'ansage' && e.f.ziel?.strom ? 60 : 0));
const regler = szene('regler', (e) => (e.a === 'regie' && e.f.art === 'regler' ? 70 : 0));
const mix = szene('mix', (e) => (e.a === 'ansage' && /drop|break/i.test(e.f.text ?? '') ? 95 : 0));
const loop = szene('loop', (e) => (e.a === 'regie' && e.f.art === 'loop' ? 88 : 0));
const ruhe = szene('ruhe', () => 0);
const neu = () => erstelleRegie([ruhe, code, regler, mix, loop]);
const uhr = (beat, n = 4) => ({ uhr: { bpm: 120, beat, takt: Math.floor(beat / n), taktart: [n, 4] } });

// helper: first frame lands on ruhe, then the clock runs
function start(r, z, t = 0) { const a = r.tick(z, t); assert.equal(a.szene.id, 'ruhe'); return a; }

test('first frame mounts at once, without a bar line', () => {
  const r = neu();
  assert.equal(r.eingang(reg({ ziel: { strom: 1 } }), uhr(1), 0), 'vorgemerkt');
  const a = r.tick(uhr(1), 0);
  assert.equal(a.szene.id, 'code');
});

test('first frame without any event is ruhe', () => {
  const r = neu();
  assert.equal(r.tick(uhr(0), 0).szene.id, 'ruhe');
});

test('priority: the highest will wins among waiting events', () => {
  const r = neu(); start(r, uhr(0));
  r.eingang(reg({ art: 'regler', ziel: { pfad: 'erz/3/fader' } }), uhr(1), 100);
  r.eingang(reg({ art: 'muster', ziel: { strom: 2 } }), uhr(2), 200);
  r.eingang(reg({ art: 'loop', ziel: { platz: 4 } }), uhr(2), 300);
  assert.equal(r.tick(uhr(3), 400), null, 'no bar line yet');
  const a = r.tick(uhr(4), 500);
  assert.equal(a.szene.id, 'code');
});

test('a cut waits for the next bar line, not for the beat', () => {
  const r = neu(); start(r, uhr(0));
  r.eingang(reg({ ziel: { strom: 1 } }), uhr(1), 1000);
  assert.equal(r.tick(uhr(2), 1500), null);
  assert.equal(r.tick(uhr(3), 2000), null);
  assert.equal(r.tick(uhr(4), 2500)?.szene.id, 'code');
});

test('hold 6 s: a lower scene does not cut early, it cuts at the first bar line after the hold', () => {
  const r = neu(); start(r, uhr(0));
  r.eingang(reg({ ziel: { strom: 1 } }), uhr(1), 0);
  assert.equal(r.tick(uhr(4), 1000).szene.id, 'code');       // mounted at t=1000
  r.eingang(reg({ art: 'regler', ziel: { pfad: 'erz/3/fader' } }), uhr(5), 2000);
  assert.equal(r.tick(uhr(8), 3000), null, 'bar line at 2 s of hold: still held');
  assert.equal(r.tick(uhr(12), 6900), null, 'bar line at 5.9 s: still held');
  assert.equal(r.tick(uhr(16), 7000).szene.id, 'regler', 'bar line at 6 s');
});

test('3 s hold for an ansage with a ziel or a drop word', () => {
  const r = neu(); start(r, uhr(0));
  r.eingang(reg({ ziel: { strom: 1 } }), uhr(1), 0);
  r.tick(uhr(4), 1000);                                        // code mounted at 1000
  r.eingang({ a: 'ansage', f: { text: 'Drop now', art: 'tat' } }, uhr(5), 2000);
  assert.equal(r.tick(uhr(8), 3500), null, 'only 2.5 s held');
  assert.equal(r.tick(uhr(12), 4000).szene.id, 'mix', '3 s held at the bar line');
});

test('ruhe after 16 bars idle, on a bar line', () => {
  const r = neu(); start(r, uhr(0));
  r.eingang(reg({ ziel: { strom: 1 } }), uhr(0), 0);
  assert.equal(r.tick(uhr(4), 100).szene.id, 'code');
  // beat 4 is the last activity at beat 0; 16 bars = 64 beats
  assert.equal(r.tick(uhr(60), 30000), null);
  assert.equal(r.tick(uhr(64), 31000)?.szene.id, 'ruhe');
  assert.equal(r.tick(uhr(68), 32000), null, 'stays on ruhe');
});

test('fresh activity resets the idle counter', () => {
  const r = neu(); start(r, uhr(0));
  r.eingang(reg({ ziel: { strom: 1 } }), uhr(0), 0);
  r.tick(uhr(4), 100);
  r.eingang(reg({ ziel: { strom: 1 } }), uhr(40), 20000);     // same scene, same target: in place, but it is activity
  assert.equal(r.tick(uhr(64), 31000), null);
  assert.equal(r.tick(uhr(104), 40000)?.szene.id, 'ruhe');
});

test('ansage with in_takten pre-cuts one beat before the announced bar', () => {
  const r = neu(); start(r, uhr(0));
  r.eingang(reg({ art: 'loop', ziel: { platz: 4 } }), uhr(1), 0);
  assert.equal(r.tick(uhr(4), 1000).szene.id, 'loop');         // mounted at 1000, bar 1
  // announced at beat 5 (bar 1): "in 4 bars" = bar 5 starts at beat 20, the cut is at beat 19
  r.eingang({ a: 'ansage', f: { text: 'Piano comes in', ziel: { strom: 3 }, in_takten: 4 } }, uhr(5), 8000);
  assert.equal(r.tick(uhr(16), 12000), null, 'bar line, but the announced cut is later and the ansage is not bound to bar lines before');
  assert.equal(r.tick(uhr(18), 13000), null);
  const a = r.tick(uhr(19), 14000);
  assert.equal(a.szene.id, 'code');
  assert.equal(a.ereignis.a, 'ansage');
});

test('pre-cut waits for the hold when the beat comes too early', () => {
  const r = neu(); start(r, uhr(0));
  r.eingang(reg({ art: 'loop', ziel: { platz: 4 } }), uhr(1), 0);
  r.tick(uhr(4), 1000);
  r.eingang({ a: 'ansage', f: { text: 'x', ziel: { strom: 3 }, in_takten: 1 } }, uhr(4), 1100);   // cut beat = (1+1)*4-1 = 7
  assert.equal(r.tick(uhr(7), 2500), null, '1.5 s held, short hold is 3 s');
  assert.equal(r.tick(uhr(7), 4000)?.szene.id, 'code');
});

test('same scene, other target: in place before 6 s, re-mount after 6 s at the bar line', () => {
  const r = neu(); start(r, uhr(0));
  r.eingang(reg({ ziel: { strom: 1 } }), uhr(1), 0);
  assert.equal(r.tick(uhr(4), 1000).szene.id, 'code');
  assert.equal(r.eingang(reg({ ziel: { strom: 2 } }), uhr(5), 3000), 'bleibt', 'held 2 s: updates in place');
  assert.equal(r.tick(uhr(8), 3500), null);
  assert.equal(r.eingang(reg({ ziel: { strom: 3 } }), uhr(9), 8000), 'vorgemerkt', 'held 7 s: re-mount');
  const a = r.tick(uhr(12), 8500);
  assert.equal(a.szene.id, 'code');
  assert.equal(a.neu, true);
  assert.equal(a.ereignis.f.ziel.strom, 3);
});

test('same scene, same target never re-mounts', () => {
  const r = neu(); start(r, uhr(0));
  r.eingang(reg({ ziel: { strom: 1 } }), uhr(1), 0);
  r.tick(uhr(4), 1000);
  assert.equal(r.eingang(reg({ ziel: { strom: 1 } }), uhr(9), 9000), 'bleibt');
  assert.equal(r.tick(uhr(12), 9500), null);
});

test('an event no scene wants is ignored; a throwing scene does not stop the director', () => {
  const kaputt = szene('mix', () => { throw new Error('boom'); });
  const r = erstelleRegie([ruhe, kaputt, code]);
  start(r, uhr(0));
  assert.equal(r.eingang({ a: 'regie', f: { art: 'tempo' } }, uhr(1), 0), 'ignoriert');
  assert.equal(r.eingang(reg({ ziel: { strom: 1 } }), uhr(1), 0), 'vorgemerkt');
});
