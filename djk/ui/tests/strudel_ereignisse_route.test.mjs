// Strudel large view task 10: POST /strudel/ereignisse evaluates one pattern through the clip child and writes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { belegeTestInstanz } from './support/instance.mjs';
import { spawnSync } from 'node:child_process';
import { kindBefehl, messung } from '../areas/proj/pattern_run.ts';
import { echterServer } from './support/echter_server.mjs';

belegeTestInstanz();
const T = { timeout: 300_000 };

test('s("bd*4") answers four events one beat apart; no hint; the project rev is unchanged', T, async (t) => {
  const { post, o } = await echterServer(t, 'se1', 12);
  await o.proj.sitzung.liveOeffnen('andreas');
  const rev = o.proj.zugang.offen()?.projekt.rev;
  const r = await post('/strudel/ereignisse', { text: 's("bd*4")', takte: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.ok, true);
  assert.deepEqual(r.j.ereignisse.map((e) => e.beat), [0, 1, 2, 3]);
  assert.equal(r.j.hinweis, undefined);
  assert.equal(o.proj.zugang.offen()?.projekt.rev, rev, 'nothing is written');
});

test('a syntax error answers 400 with a text; a bad body answers 400', T, async (t) => {
  const { post } = await echterServer(t, 'se2', 13);
  let r = await post('/strudel/ereignisse', { text: 's("bd*4")\n  .gain(' });
  assert.equal(r.code, 400);
  assert.equal(typeof r.j.text, 'string');
  assert.ok(r.j.text.length > 0);
  r = await post('/strudel/ereignisse', { text: 5 });
  assert.equal(r.code, 400);
  r = await post('/strudel/ereignisse', { text: 's("bd")', takte: 9 });
  assert.equal(r.code, 400);
});

test('.harm( sets the hint ohne_harmonie', T, async (t) => {
  const { post } = await echterServer(t, 'se3', 14);
  const r = await post('/strudel/ereignisse', { text: 'note("c3").harm()' });
  assert.equal(r.j.hinweis, 'ohne_harmonie', JSON.stringify(r.j));
});

test('the event route starts its child under nice -n 10; the pool itself still starts children as before', T, async (t) => {
  const mit = kindBefehl(true), ohne = kindBefehl(false);
  assert.equal(mit.prog, '/usr/bin/nice');
  assert.deepEqual(mit.args.slice(0, 3), ['-n', '10', ohne.prog]);
  assert.deepEqual(mit.args.slice(3), ohne.args, 'the same command behind the prefix');
  assert.notEqual(ohne.prog, '/usr/bin/nice');
  // The prefix ADDS 10 to the niceness of the test process, capped at 19: the CI runs every suite but the quiet ones under nice -n 10 (tools/alles.sh), so the
  // child there has 19, not 10 (runs 372 and 374). Own niceness is read, not assumed.
  const eigene = Number(spawnSync('/usr/bin/nice', { encoding: 'utf8' }).stdout.trim());
  assert.ok(Number.isInteger(eigene), 'nice without a command prints the niceness of its parent');
  const kind = spawnSync('/usr/bin/nice', ['-n', '10', '/usr/bin/nice'], { encoding: 'utf8' }).stdout.trim();
  assert.equal(kind, String(Math.min(19, eigene + 10)), 'the prefix really lowers the priority');
  const { post } = await echterServer(t, 'se4', 15);
  const vor = messung.niedrigeStarts;
  const r = await post('/strudel/ereignisse', { text: 's("hh*3")', takte: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(messung.niedrigeStarts - vor, 1, 'the route asked for a low-priority child');
});

test('asked for 8 bars the route cuts the events to the loop and says its length: periode_takte (the strip of the large view reads it)', T, async (t) => {
  const { post } = await echterServer(t, 'se5', 16);
  let r = await post('/strudel/ereignisse', { text: 's("bd*4")', takte: 8 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.ereignisse.map((e) => e.beat), [0, 1, 2, 3], 'one bar of events, not eight');
  assert.equal(r.j.periode_takte, 1);
  r = await post('/strudel/ereignisse', { text: 's("<bd sd>")', takte: 8 });
  assert.deepEqual(r.j.ereignisse.map((e) => e.beat), [0, 4]);
  assert.equal(r.j.periode_takte, 2);
  r = await post('/strudel/ereignisse', { text: 's("<bd sd cp hh oh rim cb lt>")', takte: 8 });
  assert.equal(r.j.periode_takte, null, 'no repeat inside 8 bars');
  assert.equal(r.j.ereignisse.length, 8, 'then every bar is there');
  r = await post('/strudel/ereignisse', { text: 's("bd*4")', takte: 1 });
  assert.equal(r.j.periode_takte, null, 'asked for one bar nothing can repeat');
});
