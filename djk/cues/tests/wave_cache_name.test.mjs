// The cache name of a waveform is one pure function shared by the cue server and the CDJ export (which reads the studio's cue cache as a lookup).
// Pinned against the old inline formula: sha1 of "rel|groesse|mtimeMs".
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { welleCacheName } from '../wave.ts';
import { CueServer } from '../server.ts';

const alt = (rel, groesse, mtime) => crypto.createHash('sha1').update(`${rel}|${groesse}|${mtime}`).digest('hex');

test('welleCacheName equals sha1("rel|groesse|mtimeMs") for fixed inputs', () => {
  assert.equal(welleCacheName('a/b.mp3', 1234, 1700000000000.5), alt('a/b.mp3', 1234, 1700000000000.5));
  assert.equal(welleCacheName('x.mp3', 0, 0), alt('x.mp3', 0, 0));
  assert.match(welleCacheName('x.mp3', 1, 2), /^[0-9a-f]{40}$/);
  // a different size or time gives a different name (the cache misses on a changed file)
  assert.notEqual(welleCacheName('x.mp3', 1, 2), welleCacheName('x.mp3', 2, 2));
  assert.notEqual(welleCacheName('x.mp3', 1, 2), welleCacheName('x.mp3', 1, 3));
});

test('CueServer.welleDatei still returns the path of the old formula for the same track', () => {
  const cache = path.join('/nonexistent-cache-root', 'c');
  const s = new CueServer({ port: 0, wurzel: '/nonexistent-music-root', nml: null, daten: '/nonexistent-data-root', cache });
  const t = { rel: 'Ordner/Titel.mp3', groesse: 4711, mtime: 1699999999123.25 };
  assert.equal(s.welleDatei(t), path.join(cache, 'welle', `${alt(t.rel, t.groesse, t.mtime)}.welle`));
  assert.equal(s.welleDatei({ rel: 'n.mp3', groesse: 1, mtime: 2 }), path.join(cache, 'welle', `${alt('n.mp3', 1, 2)}.welle`));
});
