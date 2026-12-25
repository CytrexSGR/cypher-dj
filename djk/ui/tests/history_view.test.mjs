// HISTORY tab (public/history_view.js): evenings newest first, LOAD keys for a track, the title list to copy, honest empty state.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const at = new Date(2026, 11, 23, 23, 14).getTime();
const HISTORY = { running: { name: 'mix', start_ms: at - 60_000 }, evenings: [{ date: '2026-12-23', lines: [
  { id: 1, at, until: at + 200_000, kind: 'track', name: 'Nightshift', artist: 'Someone', bpm: 174, camelot: '8A', place: 'A', material_id: 'abc', basis_bpm: 128, fassung: 1 },
  { id: 2, at: at + 240_000, until: at + 300_000, kind: 'loop', name: 'Amen', place: 'L' },
  { id: 3, at: at + 400_000, until: at + 500_000, kind: 'track', name: 'Gone', place: 'B', material_id: 'zzz', basis_bpm: 128, fassung: 1 },
], exports: [{ recording: 'mix', start: at - 60_000, end: at + 350_000, text: '01:00 Someone - Nightshift\n05:00 Loop: Amen\n' }] }] };

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
installiere({ html, antworten: { 'GET /history': { j: HISTORY }, 'POST /laden': { j: { ok: true, felder: { id: 7 } } } } });
window.djkGesendet = [];
const { loadHistory } = await import('../public/history_view.js');
const { zustand } = await import('../public/page_state.js');
const quiet = async () => { for (let i = 0; i < 8; i++) await new Promise((ok) => setImmediate(ok)); };
const box = () => document.querySelector('#history-list');

test('the tab exists beside the other library tabs', () => {
  assert.equal(document.querySelectorAll('[data-reiter="history"]').length, 1);
  assert.equal(document.querySelectorAll('[data-tabelle="history"]').length, 1);
});

test('one row per line with time, place in the mix and name; a track of the working set has LOAD keys', async () => {
  zustand.bestand = [{ material_id: 'abc', titel: 'Nightshift', basis_bpm: 128, fassung: 1 }];
  await loadHistory();
  const rows = box().querySelectorAll('tr');
  assert.equal(rows.length, 3);
  const cells = (r) => r.querySelectorAll('td').map((c) => c.textContent);
  assert.deepEqual(cells(rows[0]).slice(0, 4), ['23:14', '01:00', 'Someone - Nightshift', '8A']);
  assert.deepEqual(cells(rows[1]).slice(0, 3), ['23:18', '05:00', 'Loop: Amen']);
  assert.equal(cells(rows[2])[1], '', 'a line that began after the recording ended has no mark in it');
  assert.equal(rows[1].querySelectorAll('button').length, 0, 'a loop line loads nothing');
  assert.match(rows[2].textContent, /not prepared/);
  const load = rows[0].querySelectorAll('button');
  assert.deepEqual(load.map((b) => b.textContent), ['LOAD A', 'LOAD B', 'LOAD C', 'LOAD D']);
  load[1].click();
  await quiet();
  assert.deepEqual(attrappe.anrufe.filter((x) => x.url === '/laden').map((x) => x.koerper), [{ deck: 2, material_id: 'abc', basis_bpm: 128, fassung: 1 }]);
  assert.match(box().textContent, /REC MIX mix \(running\)/);
});

test('COPY LIST hands over the title list of the recording', async () => {
  const copied = [];
  navigator.clipboard.writeText = async (t) => { copied.push(t); };
  await loadHistory();
  box().querySelector('[data-history-copy]').click();
  await quiet();
  assert.deepEqual(copied, ['01:00 Someone - Nightshift\n05:00 Loop: Amen\n']);
});

test('nothing played yet says how a line gets there', async () => {
  attrappe.antworten['GET /history'] = { j: { running: null, evenings: [] } };
  await loadHistory();
  assert.match(box().textContent, /30 seconds/);
});

test('OPEN TRACK opens through the PRODUCTION host, says so and switches the view; a refusal stays visible', async () => {
  const { registriereHost } = await import('../public/browser/host.js');
  const opened = [];
  let answer = { ok: false, text: 'Project is damaged' };
  registriereHost('produktion', { oeffne: async (slug) => { opened.push(slug); return answer; } });
  attrappe.antworten['GET /history'] = { j: { ...HISTORY, running: null } };
  attrappe.antworten['POST /mitschnitt/projekt'] = { j: { slug: 'set-one', name: 'Set one' } };
  await loadHistory();
  const key = () => box().querySelector('[data-history-track="mix"]');
  key().click();
  await quiet();
  assert.equal(key().textContent, 'OPEN TRACK');
  const message = () => document.querySelector('#meldung').textContent;
  key().click();
  await quiet();
  assert.deepEqual(opened, ['set-one']);
  assert.equal(message(), 'Project is damaged');
  assert.equal(document.body.classList.contains('produktion'), false);
  answer = { ok: true };
  key().click();
  await quiet();
  assert.equal(message(), 'Opened: Set one');
  assert.equal(document.body.classList.contains('produktion'), true);
});
