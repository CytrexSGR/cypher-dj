// The player against a stand-in page server: what it may do to a stream whose AUTO is off, and what it does once AUTO is on again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const BPM = 1200;                       // a bar lasts 0.2 s here
type Call = { route: string; body: any };

type Options = { off?: number[]; dir?: string; landing?: (n: number, takt: number) => number };
async function studio({ off = [], landing }: Options = {}) {
  const t0 = Date.now(), calls: Call[] = [], autoOff = new Set(off), kits: Record<number, string> = { 1: 'techno+rec', 2: 'battery', 3: 'battery' };
  const desk = { stopped: false, writes: 0, open: 'live' as string, regler: { 'place/5/fader': -200, 'erz/1/fader': -3 } as Record<string, number>,
    patterns: {} as Record<number, { text: string; bezeichnung: string | null }> };
  const beat = () => ((Date.now() - t0) / 60_000) * BPM;
  const server = http.createServer((q, a) => {
    let raw = '';
    q.on('data', (d) => { raw += d; });
    q.on('end', () => {
      const u = new URL(q.url!, 'http://x'), route = u.pathname, body = raw ? JSON.parse(raw) : null;
      calls.push({ route, body });
      const send = (code: number, j: unknown) => { a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j)); };
      if (route === '/lage') return send(200, { uhr: { beat: beat(), bpm: BPM }, ki: { gestoppt: desk.stopped }, plaetze: desk.open === 'live' ? [{ typ: 'strudel' }] : null, regler: desk.regler,
        studio: { stroeme: [1, 2, 3, 5, 6, 7, 9, 10].map((strom) => ({ strom, autonom: !autoOff.has(strom) })) } });
      if (route === '/rack/zustand') return send(200, { kit: kits[Number(u.searchParams.get('strom'))] });
      if (route === '/strudel' && q.method === 'GET') return send(200, desk.patterns[Number(u.searchParams.get('strom'))] ?? {});
      if (q.method === 'POST' && desk.stopped) return send(409, { fehler: 'ki_gestoppt' });
      if (route === '/proj/aktuell') return send(200, { slug: desk.open });
      if (route === '/live/oeffnen') desk.open = 'live';
      if (route === '/proj/oeffnen') desk.open = body.slug;
      if (route === '/rack/kit_waehlen') { kits[body.strom] = body.strom === 1 ? `${body.kit.split('+')[0]}+rec` : body.kit; return send(200, {}); }   // stream 1 carries the rec overlay, as the studio does
      if (route === '/regler') { desk.regler[body.pfad] = body.nach; return send(200, {}); }
      if (route === '/strudel/gruppe') {
        const held = body.muster.find((m: any) => autoOff.has(m.strom));
        if (held) return send(409, { fehler: 'auto_aus', strom: held.strom });
        for (const m of body.muster) desk.patterns[m.strom] = { text: m.text, bezeichnung: m.bezeichnung };
        const takt = Math.floor(beat() / 4) + 2;
        return send(200, { takt: landing ? landing(desk.writes++, takt) : takt, stroeme: body.muster.map((m: any) => ({ strom: m.strom })) });
      }
      send(200, {});
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rave-'));
  return { calls, autoOff, kits, desk, dir, url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
type Studio = Awaited<ReturnType<typeof studio>>;

function player(s: Studio, piece: string, extra: string[] = ['--feed', 'quiet']) {
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'play.ts'), '--seite', s.url, '--piece', piece, '--cache', path.join(s.dir, 'quakes.json'), '--state', path.join(s.dir, 'state.json'), ...extra]);
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const exit = new Promise((ok) => child.on('exit', ok));
  return { child, exit, out: () => out, stop: async () => { child.kill('SIGINT'); await exit; } };
}

async function until(what: string, check: () => unknown): Promise<void> {
  const end = Date.now() + 15_000;
  while (!check()) {
    if (Date.now() > end) assert.fail(`never happened: ${what}`);
    await new Promise((ok) => setTimeout(ok, 20));
  }
}
const sent = (calls: Call[], stream: number) => calls.flatMap((c) => (c.route === '/strudel/gruppe' ? c.body.muster.filter((m: any) => m.strom === stream) : []));
const sounds = (calls: Call[], stream: number) => sent(calls, stream).some((m: any) => m.text !== 'silence');
const bars = (calls: Call[]) => calls.filter((c) => c.route === '/lage').length / 2;
const later = async (calls: Call[], n: number) => { const from = bars(calls); await until(`${n} bars`, () => bars(calls) >= from + n); };

test('a stream given back with AUTO on is played again and silenced at the end', async (t) => {
  const s = await studio(), p = player(s, 'dub-techno');
  t.after(() => { p.child.kill('SIGKILL'); s.close(); });
  await until('the kick plays', () => sounds(s.calls, 1));
  s.autoOff.add(1);
  await until('the refusal', () => p.out().includes('AUTO is off for stream 1'));
  await later(s.calls, 24);                                    // the kick changes within these bars: a held stream is not tried again
  assert.equal(p.out().split('AUTO is off for stream 1').length - 1, 1, p.out());
  const at = s.calls.length;
  s.autoOff.delete(1);
  await until('the kick plays again', () => sounds(s.calls.slice(at), 1));
  await p.stop();
  assert.equal(sent(s.calls, 1).at(-1).text, 'silence', p.out());
});

test('no kit is changed on a stream whose AUTO is off', async (t) => {
  const s = await studio({ off: [2] }), p = player(s, 'dub-dnb');
  t.after(() => { p.child.kill('SIGKILL'); s.close(); });
  const chosen = (calls: Call[]) => calls.filter((c) => c.route === '/rack/kit_waehlen').map((c) => c.body.strom);
  await until('the drums play', () => sounds(s.calls, 1));
  await later(s.calls, 4);
  assert.deepEqual(chosen(s.calls), [1, 3]);
  // given back: the kit of the piece is in place before the first pattern
  const hats = 2;
  const at = s.calls.length;
  s.autoOff.delete(2);
  await until('the hats play', () => sounds(s.calls.slice(at), 2));
  const after = s.calls.slice(at);
  const kit = after.findIndex((c) => c.route === '/rack/kit_waehlen' && c.body.strom === hats);
  assert.ok(kit >= 0 && kit < after.findIndex((c) => sounds([c], 2)), `kit before pattern, ${p.out()}`);
  // taken over while the player runs: its kit stays when the player ends
  s.autoOff.add(1);
  const end = s.calls.length;
  await p.stop();
  assert.deepEqual(chosen(s.calls.slice(end)).sort(), [2, 3]);
  assert.deepEqual(s.kits, { 1: 'marschbefehl+rec', 2: 'battery', 3: 'battery' });
});

const graphs = (calls: Call[], stream: number) => calls.filter((c) => c.route === '/graph' && c.body.kanal === `erz/${stream}`);
const asBefore = (s: Studio) => {
  assert.deepEqual([s.kits[1], s.kits[2], s.kits[3]], ['techno+rec', 'battery', 'battery']);
  assert.equal(s.desk.regler['place/5/fader'], -200);
  assert.equal(s.desk.regler['erz/1/fader'], -3);
  assert.equal(s.desk.regler['erz/2/fader'] ?? 0, 0);       // never reported before: it stood at its default, open
  for (const [stream, p] of Object.entries(s.desk.patterns)) assert.equal(p.text, 'silence', `stream ${stream}`);
  assert.equal(fs.existsSync(path.join(s.dir, 'state.json')), false);
};

test('an interrupted rave leaves kits, faders and streams as they were', async (t) => {
  const s = await studio(), p = player(s, 'dub-dnb');
  t.after(() => { p.child.kill('SIGKILL'); s.close(); });
  await until('the drums play', () => sounds(s.calls, 1));
  await later(s.calls, 4);
  assert.equal(s.kits[1], 'marschbefehl+rec');
  await p.stop();
  asBefore(s);
});

test('under Stop Cypher the player writes nothing and puts everything back once it is released', async (t) => {
  const s = await studio(), p = player(s, 'dub-dnb');
  t.after(() => { p.child.kill('SIGKILL'); s.close(); });
  await until('the drums play', () => sounds(s.calls, 1));
  await later(s.calls, 4);
  s.desk.stopped = true;
  await until('it waits', () => p.out().includes('Stop Cypher is pressed: nothing may be written'));
  assert.equal(s.kits[1], 'marschbefehl+rec');
  s.desk.stopped = false;
  await p.exit;
  asBefore(s);
});

test('rave.sh stop under Stop Cypher does not end the waiting player and does not say stopped', async (t) => {
  const s = await studio(), p = player(s, 'dub-dnb');
  t.after(() => { p.child.kill('SIGKILL'); s.close(); });
  await until('the drums play', () => sounds(s.calls, 1));
  await later(s.calls, 4);
  s.desk.stopped = true;
  await until('it waits', () => p.out().includes('Stop Cypher is pressed: nothing may be written'));
  const stop = spawn('bash', [path.join(import.meta.dirname, '..', 'rave.sh'), 'stop', '--state', path.join(s.dir, 'state.json')]);
  let said = '';
  stop.stdout.on('data', (d) => { said += d; });
  stop.stderr.on('data', (d) => { said += d; });
  await new Promise((ok) => stop.on('exit', ok));
  assert.match(said, /the player waits for Stop Cypher to be released/);
  assert.doesNotMatch(said, /djk-rave: stopped/);
  assert.equal(p.child.exitCode, null, 'the player is still there');
  s.desk.stopped = false;
  await p.exit;
  asBefore(s);
});

test('rave.sh stop ends a playing rave and leaves the studio as it was', async (t) => {
  const s = await studio(), p = player(s, 'dub-dnb');
  t.after(() => { p.child.kill('SIGKILL'); s.close(); });
  await until('the drums play', () => sounds(s.calls, 1));
  const stop = spawn('bash', [path.join(import.meta.dirname, '..', 'rave.sh'), 'stop', '--state', path.join(s.dir, 'state.json')]);
  let said = '';
  stop.stdout.on('data', (d) => { said += d; });
  await new Promise((ok) => stop.on('exit', ok));
  assert.match(said, /djk-rave: stopped/);
  await p.exit;
  asBefore(s);
});

test('a killed player is repaired by the next start, and a second rave is refused while one runs', async (t) => {
  const s = await studio(), p = player(s, 'dub-dnb');
  const others: ReturnType<typeof player>[] = [];
  t.after(() => { for (const x of [p, ...others]) x.child.kill('SIGKILL'); s.close(); });
  await until('the drums play', () => sounds(s.calls, 1));
  await later(s.calls, 4);
  const second = player(s, 'dub-dnb'); others.push(second);
  await second.exit;
  assert.match(second.out(), /a rave is already running/);
  p.child.kill('SIGKILL');
  await p.exit;
  const repair = player(s, 'dub-dnb', ['--restore']); others.push(repair);
  await repair.exit;
  assert.match(repair.out(), /put back what the last run left behind/);
  asBefore(s);
});

test('a stream held at the start gets its instrument, knobs and fader once it is given back', async (t) => {
  const s = await studio({ off: [5] }), p = player(s, 'dub-techno');
  t.after(() => { p.child.kill('SIGKILL'); s.close(); });
  await until('the kick plays', () => sounds(s.calls, 1));
  const bass = 5;
  assert.equal(graphs(s.calls, 5).length, 0);
  s.autoOff.delete(5);
  await until('the bass plays', () => sounds(s.calls, 5));
  const first = s.calls.findIndex((c) => c.route === '/strudel/gruppe' && c.body.muster.some((m: any) => m.strom === bass && m.text !== 'silence'));
  const before = s.calls.slice(0, first);
  assert.equal(graphs(before, 5).length, 1);
  assert.ok(before.some((c) => c.route === '/regler' && c.body.pfad === 'erz/5/bk/1'));
  assert.ok(before.some((c) => c.route === '/regler' && c.body.pfad === 'erz/5/fader'));
  await p.stop();
});

test('a cached day starts at once, the slow feed is asked beside it', async (t) => {
  const s = await studio();
  const feed = http.createServer(() => { /* never answers */ });
  await new Promise<void>((ok) => feed.listen(0, '127.0.0.1', ok));
  const recorded = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'data', 'quakes_day.geojson'), 'utf8'));
  const shift = Date.now() - 3_600_000 - Math.max(...recorded.features.map((f: any) => f.properties.time));
  for (const f of recorded.features) f.properties.time += shift;
  fs.writeFileSync(path.join(s.dir, 'quakes.json'), JSON.stringify(recorded));
  const from = Date.now(), p = player(s, 'dub-techno', ['--url', `http://127.0.0.1:${(feed.address() as { port: number }).port}/`]);
  t.after(() => { p.child.kill('SIGKILL'); s.close(); feed.closeAllConnections(); feed.close(); });
  await until('the kick plays', () => sounds(s.calls, 1));
  assert.ok(Date.now() - from < 10_000, `${Date.now() - from} ms`);
  assert.match(p.out(), /strongest quake of the day M \d\.\d .* drops at minute \d+\.\d/);
  await p.stop();
});

test('a windowed write may land two bars late; later than that counts as missed', async (t) => {
  // the first write is the silence of the set up, then the bars of the journey follow
  const s = await studio({ landing: (n, takt) => takt + (n === 1 ? 2 : n === 2 ? 3 : 0) }), p = player(s, 'dub-dnb');
  t.after(() => { p.child.kill('SIGKILL'); s.close(); });
  await until('three writes', () => s.desk.writes >= 4);
  await p.stop();
  assert.equal(p.out().split('missed landing:').length - 1, 1, p.out());
});

test('started over an open production project: the live container opens for the rave, the project comes back at the end', async (t) => {
  const s = await studio(); s.desk.open = 'my-track';
  const p = player(s, 'dub-techno');
  t.after(() => { p.child.kill('SIGKILL'); s.close(); });
  await until('the kick plays', () => sounds(s.calls, 1));
  assert.equal(s.desk.open, 'live');
  await p.stop();
  assert.equal(s.desk.open, 'my-track');
  assert.match(p.out(), /the studio is as it was/);
});
