// The sentence of an open that could not restore a preset sound (`sound_notice`): it stands in the message line of the page, whether the
// project was opened here or elsewhere (the event stream), also after the live container's own "open" message. DOM stand-in.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere, sendeStrom } from './helpers/pages_mock.mjs';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
let attrappe, live;
before(async () => {
  attrappe = installiere({ html, antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] } } });
  await import('../public/app.js');
  live = await import('../public/live_view.js');
  await new Promise((r) => setTimeout(r, 40));
});

const NOTICE = 'Track "Bass" plays a different sound: its preset sound is gone and could not be restored.';
const line = () => document.querySelector('#meldung');

test('the open event of the stream puts the sentence into the message line', () => {
  line().textContent = '';
  sendeStrom('proj', { slug: 'x', rev: 1, label: 'Open', quelle: 'cypher' });
  assert.equal(line().textContent, '');
  sendeStrom('proj', { slug: 'x', rev: 1, label: 'Open', quelle: 'cypher', sound_notice: NOTICE });
  assert.equal(line().textContent, NOTICE);
  assert.match(line().className, /fehler/);
});

test('opening the live set does not write "open" over the sentence', async () => {
  attrappe.antworten['POST /live/oeffnen'] = { j: { slug: 'live', sound_notice: NOTICE } };
  attrappe.antworten['GET /proj/aktuell?nur=rev'] = { j: { slug: null, rev: null } };
  line().textContent = '';
  await live.liveOeffnen();
  assert.equal(line().textContent, NOTICE);
});
