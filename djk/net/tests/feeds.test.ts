import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { feedReader, parseFeed, MIN_INTERVAL_MS } from '../feeds/quakes.ts';
import { fromFile, shuffled, DAY_MS } from '../feeds/replay.ts';

const file = path.join(import.meta.dirname, 'data', 'quakes_day.geojson');
const text = fs.readFileSync(file, 'utf8');
const cache = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rave-')), 'quakes.json');

test('the recorded day reads as events sorted by time', () => {
  const day = fromFile(file);
  assert.ok(day.length > 50);
  assert.ok(day.every((e, i) => i === 0 || day[i - 1].time <= e.time));
  assert.throws(() => parseFeed('{"nothing": 1}'));
});

test('the source is asked at most once per minute and the last good day survives a broken answer', async () => {
  let now = 0, calls = 0, answer: () => Promise<string> = async () => text;
  const c = cache();
  const r = feedReader({ cache: c, now: () => now, fetcher: () => { calls++; return answer(); } });
  const good = await r.read();
  await r.read();
  assert.equal(calls, 1);
  now += MIN_INTERVAL_MS;
  answer = async () => { throw new Error('no network'); };
  assert.deepEqual(await r.read(), good);
  assert.equal(r.lastError(), 'no network');
  now += MIN_INTERVAL_MS;
  answer = async () => '<html>';
  assert.deepEqual(await r.read(), good);
  assert.deepEqual(await feedReader({ cache: c, fetcher: async () => { throw new Error('off'); } }).read(), good);   // from the cache file
});

test('shuffled keeps the number of events inside the same day', () => {
  const day = fromFile(file), s = shuffled(day, 1);
  assert.equal(s.length, day.length);
  assert.ok(s.every((e) => e.time <= day[day.length - 1].time && e.time >= day[day.length - 1].time - DAY_MS));
  assert.deepEqual(s, shuffled(day, 1));
});
