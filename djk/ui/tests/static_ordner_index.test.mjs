// The static handler: a public sub folder serves its index.html (/wave-editor/), without the trailing slash it redirects, a folder without index stays 404.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.CYPHERDJ_INSTANZ = 'g';
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const { datei } = await import('../areas/live/loop_wave.ts');

async function hole(pfad) {
  const server = http.createServer((q, a) => {
    const fake = { json: (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); } };
    datei.call(fake, new URL(q.url, 'http://x').pathname, a);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${pfad}`, { redirect: 'manual' });
    return { status: r.status, location: r.headers.get('location'), type: r.headers.get('content-type'), text: await r.text() };
  } finally { server.close(); }
}

test('/wave-editor/ serves the index page of the folder', async () => {
  const r = await hole('/wave-editor/');
  assert.equal(r.status, 200);
  assert.match(r.type, /text\/html/);
  assert.equal(r.text, fs.readFileSync(path.join(PUBLIC, 'wave-editor', 'index.html'), 'utf8'));
});

test('/wave-editor without the slash redirects to the folder', async () => {
  const r = await hole('/wave-editor');
  assert.equal(r.status, 301);
  assert.equal(r.location, '/wave-editor/');
});

test('files in the folder and an unknown folder behave as before', async () => {
  assert.equal((await hole('/wave-editor/wave-editor.js')).status, 200);
  assert.equal((await hole('/nicht-da/')).status, 404);
  assert.equal((await hole('/../etc/')).status, 404);
});

test('a folder without an index.html is still 404', async () => {
  const leer = fs.mkdtempSync(path.join(PUBLIC, 'leer-test-'));
  try { assert.equal((await hole(`/${path.basename(leer)}/`)).status, 404); } finally { fs.rmdirSync(leer); }
});
