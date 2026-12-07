// Origin and Host guard of the cue server (contract/lokal_schutz.ts): any web page can POST or PUT to 127.0.0.1 as a simple request. A foreign
// Origin on a state-changing request is refused (403), a foreign Host (DNS rebinding) on every request (421). No Origin and the own page pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { CueServer } from '../server.ts';
import { mp3, tmpOrdner } from './helpers.mjs';

// Plain http.request, because fetch would not let a test choose Host and Origin freely.
function anfrage(port, methode, pfad, headers = {}, koerper) {
  return new Promise((ok, f) => {
    const q = http.request({ host: '127.0.0.1', port, method: methode, path: pfad, headers }, (a) => {
      let s = ''; a.setEncoding('utf8'); a.on('data', (d) => { s += d; }); a.on('end', () => ok({ status: a.statusCode, text: s }));
    });
    q.on('error', f);
    q.end(koerper);
  });
}

async function starte(t) {
  const d = tmpOrdner(t);
  const wurzel = path.join(d, 'musik');
  mp3(path.join(wurzel, '0_T_Mix.mp3'), { f: 440, dauer: 2, meta: { TBPM: '120' } });
  const s = new CueServer({ port: 0, wurzel, nml: null, daten: path.join(d, 'data'), cache: path.join(d, 'cache'), lastGrenze: 1000 });
  await s.starte();
  t.after(() => s.stoppe());
  return s;
}

test('foreign Origin on POST and PUT is refused with 403, the state stays untouched', async (t) => {
  const s = await starte(t);
  const fremd = { origin: 'https://evil.example', 'content-type': 'text/plain' };
  const p = await anfrage(s.port, 'POST', '/api/vorhoerer/play', fremd, '{}');
  assert.equal(p.status, 403);
  assert.equal(JSON.parse(p.text).fehler, 'fremde_herkunft');
  assert.equal((await anfrage(s.port, 'POST', '/api/vorrechnen', fremd, '{}')).status, 403);
  assert.equal((await anfrage(s.port, 'PUT', '/api/cues?rel=0_T_Mix.mp3', fremd, '{}')).status, 403);
  assert.equal((await anfrage(s.port, 'POST', '/api/vorrechnen', { origin: 'null' })).status, 403);
  assert.equal(s.vorrechnen.laeuft, false, 'the refused POST /api/vorrechnen must not start the pre-computation');
});

test('no Origin (curl, node, tests) passes', async (t) => {
  const s = await starte(t);
  assert.equal((await anfrage(s.port, 'POST', '/api/vorrechnen?an=0')).status, 200);
  assert.equal((await anfrage(s.port, 'GET', '/api/status')).status, 200);
  // not a refusal: without a previewer the route answers 409
  assert.equal((await anfrage(s.port, 'POST', '/api/vorhoerer/play')).status, 409);
});

test('own Origin passes (the page of this server, under 127.0.0.1 or localhost)', async (t) => {
  const s = await starte(t);
  for (const o of [`http://127.0.0.1:${s.port}`, `http://localhost:${s.port}`]) {
    assert.equal((await anfrage(s.port, 'POST', '/api/vorrechnen?an=0', { origin: o })).status, 200);
  }
});

test('foreign Host (DNS rebinding) is refused with 421 on every method; localhost passes', async (t) => {
  const s = await starte(t);
  assert.equal((await anfrage(s.port, 'GET', '/api/tracks', { host: `evil.example:${s.port}` })).status, 421);
  assert.equal((await anfrage(s.port, 'POST', '/api/vorrechnen?an=0', { host: `evil.example:${s.port}` })).status, 421);
  assert.equal((await anfrage(s.port, 'GET', '/api/tracks', { host: `localhost:${s.port}` })).status, 200);
});
