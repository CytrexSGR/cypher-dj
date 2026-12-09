// Crate line on the page (rollslip task 20): the server turns /e/taste kiste_wahl into /e/kiste_wahl {index, n, titel, material_id}; the real page
// (app.js on the DOM stand-in) writes "Crate <i+1>/<n>: <title>" into the header of every deck. Without an event the line stays hidden.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe, sendeStrom } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const warte = () => new Promise((r) => setTimeout(r, 30));
const zeilen = () => attrappe.body.querySelectorAll('[data-kiste]');

before(async () => {
  installiere({ html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'),
    antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /lage': { j: {} } } });
  await import('../public/app.js');
  await warte();
});

test('before any selection the crate lines of the decks are hidden and empty', () => {
  assert.ok(zeilen().length >= 4, 'one line per deck header (the stand-in also lists the one inside the template)');
  for (const z of zeilen()) { assert.equal(z.hidden, true); assert.equal(z.textContent, ''); }
});

test('a kiste_wahl event shows the position and the title on every deck', async () => {
  sendeStrom('/e/kiste_wahl', { index: 2, n: 12, titel: 'Night Shift', material_id: '1ac28792d355a38b' });
  await warte();
  for (const z of zeilen()) { assert.equal(z.hidden, false); assert.equal(z.textContent, 'Crate 3/12: Night Shift'); }
});

test('the next step replaces the line; a missing title shows the material id; an empty crate hides the line again', async () => {
  sendeStrom('/e/kiste_wahl', { index: 3, n: 12, titel: null, material_id: 'deadbeef' });
  await warte();
  assert.equal(zeilen()[0].textContent, 'Crate 4/12: deadbeef');
  sendeStrom('/e/kiste_wahl', { index: 0, n: 0, titel: null, material_id: null });
  await warte();
  for (const z of zeilen()) assert.equal(z.hidden, true);
});
