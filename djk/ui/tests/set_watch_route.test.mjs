// The set watch on the real page server: it takes its bars from the live studio (levels, the streams' pattern files through the real check child), its
// line rides in the answers the player reads, and a set can be counted before it is played.
import test from 'node:test';
import assert from 'node:assert/strict';
import { belegeTestInstanz } from './support/instance.mjs';
import { echterServer, hol } from './support/echter_server.mjs';
import { pultContainerPfad } from '../../contract/pult.ts';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
const T = { timeout: 300_000 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const live = async (t, name, offset) => {
  const s = await echterServer(t, name, offset);
  assert.equal((await s.o.proj.sitzung.liveOeffnen('andreas')).code, 200);
  s.o.setWatch.schliesse();   // the test takes the bars itself
  s.clock = (bar, share = 0.8) => { s.o.kern.uhr = { sample: 0, mono_ns: Number(process.hrtime.bigint()), beat: (bar - 1 + share) * 4, bpm: 150, bpm_pro_s: 0 }; };
  s.loud = () => {
    for (const kanal of [...pultContainerPfad, ...Array.from({ length: 16 }, (_, i) => `spur/${i + 1}`), ...[1, 2, 3, 5, 6, 7, 9, 10].map((n) => `strom/${n}`)]) {
      s.o.pegelPuffer.nimm({ kanal, spitze_db: -8 });
    }
  };
  s.bar = async (bar) => {   // one bar as the watch takes it; the first look at a new pattern waits for its evaluation
    s.clock(bar);
    for (let i = 0; i < 1200; i++) {
      s.loud();   // the meters keep coming, as from a core
      s.o.setWatch.tick();
      if (s.o.setWatch.lastBar === bar) return;
      await wait(50);
    }
    assert.fail(`bar ${bar} was never taken`);
  };
  s.json = async (path) => (await hol(`${s.url}${path}`)).json();
  return s;
};

test('the bars of the studio are counted: the kit sounds, the hits, the things at once; the line rides in GET /gewissen and in the call', T, async (t) => {
  const s = await live(t, 'sw1', 41);
  s.clock(1, 0);
  const w = await s.post('/strudel', { strom: 1, text: 'stack(s("bd*4"), s("hh*8"), s("cp*2"), s("oh*4"), s("rim*4"), s("sd*2"))' });
  assert.equal(w.code, 200, JSON.stringify(w.j));
  assert.ok(!('set_watch' in await s.json('/gewissen')), 'nothing over: the field is not there');
  for (let bar = 2; bar <= 6; bar++) await s.bar(bar);
  const set = (await s.json('/gewissen?set=1')).set;
  assert.deepEqual([set.now.things, set.now.hits, set.bars], [6, 24, 5]);
  assert.equal(set.now.playing[0], 'bd on stream 1');
  assert.match(set.line, /^set watch: 6 things sound at once for 5 bars \(keep it at 5\)\. Next: take .+ out\.$/);
  assert.equal((await s.json('/gewissen')).set_watch, set.line);
  assert.equal((await s.json('/gewissen/ruf')).zeile, set.line);
  assert.equal((await s.json('/gewissen/ruf')).zeile, null, 'said once, then quiet');
});

test('a set is counted before it is played: parts with patterns, the tricks named for them, a part that cannot be read', T, async (t) => {
  const s = await live(t, 'sw2', 42);
  s.clock(1, 0);
  const roll = 's("bd*16")';
  const part = (name) => ({ name, bars: 4, patterns: { 1: 's("bd*4")', 2: 'note("c2 c2 g2 c2")' }, tricks: ['a shouted word before the drop'] });
  const r = await s.post('/gewissen', { aktion: 'plan', bpm: 150, parts: [part('one'), { name: 'roll', bars: 1, patterns: { 1: roll } }, part('two'), { name: 'roll again', bars: 1, patterns: { 1: roll } }, part('three'), { name: 'third roll', bars: 1, patterns: { 1: roll } }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.planned, r.j.bars, r.j.parts.length, r.j.parts[0].things, r.j.parts[0].hits], [true, 15, 6, 2, 8]);
  assert.ok(r.j.repeats.some((x) => x.what === 'a shouted word before the drop' && x.times === 3));
  assert.ok(r.j.repeats.some((x) => x.what === 'kick roll' && x.times === 3));
  assert.match(r.j.parts[5].over.join(' '), /kick roll: 3 times this set/);
  assert.equal((await s.json('/gewissen?set=1')).set.bars, 0, 'the plan leaves the running count alone');
  const bad = await s.post('/gewissen', { aktion: 'plan', parts: [{ bars: 4, scene: 'nowhere' }] });
  assert.deepEqual([bad.code, bad.j.fehler, bad.j.text], [400, 'plan', 'part 1: no scene nowhere in the live project']);
});
