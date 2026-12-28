// The way back: only what still carries the value of the player is put back, what the human took or changed stays his.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RestoreState, type StudioNow } from '../restore.ts';

function desk() {
  const d = { bpm: 128, stopped: false, held: new Set<number>(), writes: [] as [string, any][], ramps: [] as (() => void)[], slept: [] as number[], kits: { 1: 'marschbefehl', 2: 'mine' } as Record<number, string>,
    regler: { 'place/5/fader': 0, 'erz/5/fader': -4 } as Record<string, number>, patterns: { 5: { von: 'cypher', bezeichnung: 'rave bass' }, 6: { von: 'andreas', bezeichnung: null } } as Record<number, any> };
  const studio: StudioNow = {
    free: (_s, stream) => !d.held.has(stream),
    sleep: async (ms) => { d.slept.push(ms); d.ramps.splice(0).forEach((arrive) => arrive()); },
    http: async (route, body) => {
      const n = Number(route.split('=')[1]);
      if (route === '/lage') return { code: 200, j: { uhr: { bpm: d.bpm }, ki: { gestoppt: d.stopped }, regler: d.regler, studio: { stroeme: [] } } };
      if (route.startsWith('/rack/zustand')) return { code: 200, j: { kit: d.kits[n] } };
      if (route.startsWith('/strudel?')) return { code: 200, j: d.patterns[n] ?? {} };
      d.writes.push([route, body]);
      return { code: 200, j: {} };
    },
  };
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rave-')), 'state.json');
  const state = new RestoreState(file);
  state.tempo(140, 128); state.fader('place/5/fader', undefined, 0); state.kit(1, 'techno', 'marschbefehl'); state.kit(2, 'battery', 'marschbefehl');
  state.streamFader(5, -3, -4); state.stream(5); state.stream(6);
  return { d, studio, file, state };
}
/** the project page of the stand-in: which project is open */
const opens = (d: ReturnType<typeof desk>, open: string) => {
  const http = d.studio.http, project = { open };
  d.studio.http = async (route, body) => {
    if (route === '/proj/aktuell') return { code: 200, j: { slug: project.open } };
    if (route === '/proj/oeffnen') project.open = (body as { slug: string }).slug;
    return http(route, body);
  };
  return project;
};
const routes = (w: [string, any][]) => w.map(([r, b]) => `${r} ${JSON.stringify(b)}`);

test('everything that is still ours goes back, what the human changed stays', async () => {
  const { d, studio, file, state } = desk();
  assert.equal(await state.putBack(studio), 'done');
  assert.deepEqual(routes(d.writes), [
    '/strudel/gruppe {"muster":[{"strom":5,"text":"silence","bezeichnung":"rave end"}]}',   // stream 6 plays his own pattern
    '/rack/kit_waehlen {"strom":1,"kit":"techno"}',                                          // stream 2 has a kit he chose
    '/regler {"pfad":"erz/5/fader","nach":-3,"takte":1}',
    '/regler {"pfad":"place/5/fader","nach":-200,"takte":1}',
    '/tempo {"bpm":140}',
  ]);
  assert.equal(fs.existsSync(file), false);
});

test('a tempo and a fader he has moved since are left alone', async () => {
  const { d, studio, state } = desk();
  d.bpm = 132; d.regler['place/5/fader'] = -12;
  assert.equal(await state.putBack(studio), 'done');
  assert.ok(!d.writes.some(([r, b]) => r === '/tempo' || b.pfad === 'place/5/fader'));
});

test('Stop Cypher writes nothing, a held stream is kept for later; both survive in the file', async () => {
  const { d, studio, file, state } = desk();
  d.stopped = true;
  assert.equal(await state.putBack(studio), 'stopped');
  assert.equal(d.writes.length, 0);
  d.stopped = false; d.held.add(1);
  assert.match(await state.putBack(studio), /kit of stream 1 \(AUTO off\)/);
  d.held.clear(); d.writes.length = 0;
  assert.equal(await new RestoreState(file).putBack(studio), 'done');
  assert.deepEqual(routes(d.writes), ['/rack/kit_waehlen {"strom":1,"kit":"techno"}']);
});

// A stop within seconds of the start: the player's own ramps are still on their way, the studio still reports the value of before or one in
// between. That is no hand of the human.
for (const [when, bpm, place, stream] of [['not begun', 140, -200, -3], ['half way', 134, -90, -3.5]] as const) {
  test(`a stop while our ramps are ${when} still puts everything back`, async () => {
    const { d, studio, file, state } = desk();
    d.bpm = bpm; d.regler['place/5/fader'] = place; d.regler['erz/5/fader'] = stream;
    d.ramps.push(() => { d.bpm = 128; d.regler['place/5/fader'] = 0; d.regler['erz/5/fader'] = -4; });
    assert.equal(await state.putBack(studio), 'done');
    const sent = routes(d.writes);
    assert.ok(sent.includes('/tempo {"bpm":140}'), sent.join('\n'));
    assert.ok(sent.includes('/regler {"pfad":"place/5/fader","nach":-200,"takte":1}'), sent.join('\n'));
    assert.ok(sent.includes('/regler {"pfad":"erz/5/fader","nach":-3,"takte":1}'), sent.join('\n'));
    assert.ok(d.slept[0]! >= 3000 && d.slept[0]! <= 9 * 60_000 / 128, `waits the ramp out: ${d.slept[0]}`);
    assert.equal(d.slept.length, 2, 'and waits its own ramps of the way back out before it says done');
    assert.equal(fs.existsSync(file), false);
  });
}

test('once the ending has begun nothing new is noted: what the start still had in hand is never written', async () => {
  const { studio, file, state } = desk();
  state.seal();
  const sleep = studio.sleep;
  studio.sleep = async (ms) => { state.stream(9); state.kit(3, 'techno', 'marschbefehl'); await sleep(ms); };
  assert.equal(await state.putBack(studio), 'done');
  assert.equal(fs.existsSync(file), false);
});

test('long after our last write a different value is his: no waiting for it', async () => {
  const { d, studio, file, state } = desk();
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...kept, moved: Date.now() - 60_000 }));
  d.bpm = 134;
  assert.equal(await new RestoreState(file).putBack(studio), 'done');
  assert.ok(!d.writes.some(([r]) => r === '/tempo'));
  assert.equal(d.slept.length, 1);                                                        // only the ramps of the way back
  assert.ok(state);
});

test('Stop Cypher pressed while the ramp is waited out: nothing more is written, the rest stays', async () => {
  const { d, studio, file, state } = desk();
  d.bpm = 134;
  d.ramps.push(() => { d.stopped = true; });
  assert.equal(await state.putBack(studio), 'stopped');
  assert.ok(!d.writes.some(([r]) => r === '/tempo' || r === '/regler'));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).tempo.before, 140);
});

test('the project that was open before the live container is opened again, last of all', async () => {
  const x = desk(), project = opens(x, 'live');
  x.state.project('my-track', 'live');
  assert.equal(await x.state.putBack(x.studio), 'done');
  assert.equal(project.open, 'my-track');
  assert.deepEqual(x.d.writes.at(-1), ['/proj/oeffnen', { slug: 'my-track' }]);
  assert.equal(x.d.slept.length, 1, 'only once the faders and the tempo have arrived');
  assert.equal(fs.existsSync(x.file), false);
});

test('a project he has opened himself since stays open', async () => {
  const x = desk(), project = opens(x, 'another-one');
  x.state.project('my-track', 'live');
  assert.equal(await x.state.putBack(x.studio), 'done');
  assert.equal(project.open, 'another-one');
  assert.ok(!x.d.writes.some(([r]) => r === '/proj/oeffnen'));
});
