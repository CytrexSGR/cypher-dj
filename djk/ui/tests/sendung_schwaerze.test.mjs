// Live streaming, task 14: every reason text the area builds from a client error passes the redaction, with the secrets of every target and kind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeIcecast } from '../../sendung/tests/support/fake_icecast.mjs';
import { ICE, stapel } from './support/sendung_stack.mjs';

const QUELLE_PW = 'Quelle-Geheim-4410';
const ADMIN_PW = 'Admin-Geheim-9902';
const ANDERES_PW = 'Anderes-Ziel-Pw-5513';

test('a server that echoes the admin password or a pass= value in its status line does not get it into the answer or the log', async (t) => {
  const s = await stapel(t);
  const echo = await fakeIcecast(t, { antwort: `HTTP/1.1 500 pass=${ADMIN_PW} ${ADMIN_PW} http://u:${ANDERES_PW}@h/x\r\n\r\n` });
  for (const [name, port, q, a] of [['lokal', echo.port, QUELLE_PW, ADMIN_PW], ['zweit', 9, 'zweites-quell-pw', ANDERES_PW]]) {
    assert.equal((await s.post('/sendung/ziel', { ziel: { ...ICE, name, port, mount: `/${name}.mp3` }, neu: true })).code, 200);
    assert.equal((await s.post('/sendung/geheimnis', { ziel: name, art: 'quelle', wert: q })).code, 200);
    assert.equal((await s.post('/sendung/geheimnis', { ziel: name, art: 'admin', wert: a })).code, 200);
  }
  const r = await s.post('/sendung/ziel/test', { name: 'lokal' });
  assert.equal(r.code, 502, r.text);
  assert.equal(r.j.grund, 'quelle_server_fehler');
  assert.ok(r.j.detail, 'the detail is there');
  for (const g of [QUELLE_PW, ADMIN_PW, ANDERES_PW]) assert.ok(!r.text.includes(g) && !JSON.stringify(s.log).includes(g), 'a secret leaked');
  assert.match(r.j.detail, /pass=\*\*\*/);
});
