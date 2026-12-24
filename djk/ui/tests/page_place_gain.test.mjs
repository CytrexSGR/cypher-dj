// A GAIN hint of the page server (stream event `notice`) is shown in the message line of the page. Real page (app.js with index.html) on the DOM
// stand-in; fake fetch, no studio port.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe, sendeStrom } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const wait = async () => { for (let i = 0; i < 40; i++) await new Promise((ok) => setImmediate(ok)); };

before(async () => {
  installiere({ html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'), antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] } } });
  await import('../public/app.js');
  await wait();
});

test('a GAIN hint of the page server is shown in the message line', async () => {
  sendeStrom('notice', { text: 'the trim of place A was 12.1 dB: it is at 0 dB for the new SEQ deck.' });
  await wait();
  assert.match(attrappe.body.querySelector('#meldung').textContent, /trim of place A was 12\.1 dB/);
});
