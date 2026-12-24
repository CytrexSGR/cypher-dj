// Ringpuffer der Kern-/pegel-Ereignisse: Fenster, Maximum, Median, Speicherdeckel
import test from 'node:test';
import assert from 'node:assert/strict';
import { PegelPuffer } from '../level_buffer.ts';

test('drei Master-Ereignisse in 1 s: max_db -6, median_db -9', () => {
  let t = 1000;
  const p = new PegelPuffer(() => t);
  for (const db of [-6, -12, -9]) { p.nimm({ kanal: 'master', spitze_db: db }); t += 300; }
  const k = p.lies(3).master;
  assert.equal(k.n, 3); assert.equal(k.max_db, -6); assert.equal(k.median_db, -9);
});

test('Fenster: Ereignis vor 5 s fehlt bei lies(3), ist bei lies(10) da', () => {
  let t = 0;
  const p = new PegelPuffer(() => t);
  p.nimm({ kanal: 'master', spitze_db: -3 });
  t = 5000;
  assert.deepEqual(p.lies(3), {}, 'Kanal ohne Ereignis im Fenster fehlt');
  assert.equal(p.lies(10).master.max_db, -3);
});

test('nur Stille (-200): max_db -200, median_db null', () => {
  const p = new PegelPuffer(() => 0);
  p.nimm({ kanal: 'erz/1', spitze_db: -200 }); p.nimm({ kanal: 'erz/1', spitze_db: -200 });
  const k = p.lies(3)['erz/1'];
  assert.equal(k.max_db, -200); assert.equal(k.median_db, null); assert.equal(k.n, 2);
});

test('Ereignisse älter als 10 s werden verworfen (Speicher)', () => {
  let t = 0;
  const p = new PegelPuffer(() => t);
  p.nimm({ kanal: 'master', spitze_db: -1 });
  t = 10001;
  p.nimm({ kanal: 'master', spitze_db: -20 });
  assert.equal(p.groesse(), 1);
  assert.equal(p.lies(10).master.max_db, -20);
});

test('late graph blocks are summed per stream inside the window and absent otherwise', () => {
  let t = 0;
  const p = new PegelPuffer(() => t);
  p.nimm({ kanal: 'strom/7', spitze_db: -12 });
  p.nimm({ kanal: 'strom/3', spitze_db: -12 });
  p.nimmLate({ strom: 7, blocks: 2 });
  t = 1000;
  p.nimmLate({ strom: 7, blocks: 3 });
  assert.equal(p.lies(3)['strom/7'].graph_late_blocks, 5);
  assert.ok(!('graph_late_blocks' in p.lies(3)['strom/3']));
  t = 3500;
  assert.equal(p.lies(3)['strom/7'].graph_late_blocks, 3, 'the first report has left the window');
  t = 20000;
  p.nimmLate({ strom: 7, blocks: 1 });
  assert.equal(p.lies(10)['strom/7'].graph_late_blocks, 1, 'older reports are dropped');
});

test('Kanäle bleiben getrennt', () => {
  const p = new PegelPuffer(() => 0);
  p.nimm({ kanal: 'master', spitze_db: -5 }); p.nimm({ kanal: 'cue', spitze_db: -30 });
  const l = p.lies(3);
  assert.equal(l.master.max_db, -5); assert.equal(l.cue.max_db, -30);
});

test('the window slides with the clock: three reads in a row see the loud event leave, never a frozen window', () => {
  // 20 Hz events (the kern rate); one loud peak at t = 1000 ms, quiet otherwise. A 2 s window read at 2500, 3500 and 4500 ms
  // shows the peak, then (half of the window gone) still shows it only while it lies inside, then nothing of it.
  let t = 0;
  const p = new PegelPuffer(() => t);
  for (t = 0; t <= 4500; t += 50) p.nimm({ kanal: 'erz/1', spitze_db: t === 1000 ? -3 : -30 - (t % 200) / 50 });
  const lies = (jetzt) => { t = jetzt; return p.lies(2)['erz/1']; };
  assert.equal(lies(2500).max_db, -3);
  assert.equal(lies(2900).max_db, -3, 'at 2900 ms the window starts at 900 ms: the peak is still inside');
  assert.ok(lies(3500).max_db < -29, 'at 3500 ms the window starts at 1500 ms: the peak has left');
  // identical max/median to 0.1 dB on three reads are expected for overlapping windows of looping content, and they differ once the content differs
  assert.notEqual(lies(2500).max_db, lies(3500).max_db);
});
