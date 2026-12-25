// The APC20 keeps the clip grid while a loop player window lives (screens wish 2026-12-23): the main window reports `studio` then, PRODUCTION goes first.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere({ html: fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8') });
const erstes = await import('../public/seitenrahmen.js');
const { setzeAnsicht, setzeLoopFenster, loopFensterLebt } = erstes;
const gemeldet = () => attrappe.anrufe.filter((c) => c.url === '/controller/ansicht').map((c) => c.koerper.ansicht);

test('report of the main window while a loop player window lives', () => {
  attrappe.anrufe.length = 0;
  setzeAnsicht('dj', false);
  setzeLoopFenster(true);
  assert.equal(loopFensterLebt(), true);
  setzeLoopFenster(true);
  setzeAnsicht('produktion', false);
  setzeAnsicht('werkbank', false);
  setzeLoopFenster(false);
  assert.deepEqual(gemeldet(), ['dj', 'studio', 'produktion', 'studio', 'werkbank'], 'the window gone: the view shows again');
});

// Both main windows see the loop player window, neither has the focus: if both repeated their view the APC20 would flip between the two every 20 s.
test('two main windows and a loop player window: only the main window that had the focus last repeats its view', async () => {
  const zweites = await import('../public/seitenrahmen.js?second');   // a second main window: a module state of its own, the same localStorage
  globalThis.document.hasFocus = () => false;
  const binde = (fenster) => {
    const horcht = {}, takte = [], alt = { add: globalThis.addEventListener, takt: globalThis.setInterval };
    globalThis.addEventListener = (art, f) => { horcht[art] = f; };
    globalThis.setInterval = (f) => { takte.push(f); return 0; };
    try { fenster.bindeHauptfenster(); } finally { globalThis.addEventListener = alt.add; globalThis.setInterval = alt.takt; }
    return { focus: horcht.focus, schliesse: horcht.pagehide, takt: takte[0] };
  };
  const dj = binde(erstes), produktion = binde(zweites);
  erstes.setzeAnsicht('dj', false);
  zweites.setzeAnsicht('produktion', false);
  const nachEinemTakt = () => { attrappe.anrufe.length = 0; dj.takt(); produktion.takt(); return gemeldet(); };
  assert.deepEqual(nachEinemTakt(), [], 'no loop player window: a window without the focus says nothing');
  dj.focus();
  attrappe.anrufe.length = 0;
  erstes.setzeLoopFenster(true);
  zweites.setzeLoopFenster(true);
  assert.deepEqual(gemeldet(), ['studio'], 'the loop player window opens: the window he worked in says it');
  assert.deepEqual(nachEinemTakt(), ['studio']);
  produktion.focus();
  assert.deepEqual(nachEinemTakt(), ['produktion']);
  produktion.schliesse();
  attrappe.anrufe.length = 0;
  dj.takt();
  assert.deepEqual(gemeldet(), ['studio'], 'that window is closed: the one left repeats again');
});
