// One name per place: the letter. No text, tooltip or label of the DJ page names a place by its number; server texts that still do are
// rewritten where the page shows them (public/place_names.js). The addresses and the request fields keep their numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis } from '../check/page_mock.mjs';
import { MOMENTE, momentSkript } from '../check/page_moments.mjs';
import { pultPlaceIds, pultPlaceNumbers, pultContainerPlayer } from '../public/pult.js';

const CHROME = fs.existsSync('/usr/bin/google-chrome');

test('BUCHSTABE and platzWort give the letter of every place', async () => {
  const { BUCHSTABE } = await import('../public/page_state.js');
  const { platzWort } = await import('../public/slots.js');
  for (const n of pultPlaceNumbers) assert.deepEqual([BUCHSTABE[n], platzWort(n)], [pultPlaceIds[n - 1], pultPlaceIds[n - 1]], `place ${n}`);
});

test('placeNames rewrites server texts outside quotes and leaves everything else alone', async () => {
  const { placeNames } = await import('../public/place_names.js');
  const id = (n) => pultPlaceIds[n - 1];
  assert.equal(placeNames('place 3 already holds a SEQ deck'), `place ${id(3)} already holds a SEQ deck`);
  assert.equal(placeNames('Deck 4 has no active loop'), `Deck ${id(pultContainerPlayer.indexOf(4) + 1)} has no active loop`);
  assert.equal(placeNames('loaded 2 patterns into SEQ 2'), `loaded 2 patterns into SEQ ${id(2)}`);
  assert.equal(placeNames('MACHINE 1 · stopped'), `MACHINE ${id(1)} · stopped`);
  assert.equal(placeNames('Loading “Deck 3 Blues” to deck 3'), `Loading “Deck 3 Blues” to deck ${id(3)}`, 'a title in quotes stays');
  for (const keep of ['Track 3 is armed', 'M1.1 (muted)', 'pad 36 of the kit', 'deck 12', 'slot 2 of 8', 'SEQ scene 3: save']) assert.equal(placeNames(keep), keep);
});

test('the DJ page names no place by a number, in texts, tooltips and labels', { skip: !CHROME && 'no Chrome' }, async () => {
  const basis = MOMENTE.M8;
  MOMENTE.PLACE_NAMES = () => {
    const d = basis();
    const place = pultPlaceIds.indexOf('D');
    d.lage.plaetze[place] = { typ: 'track' };
    d.lage.container[place] = { art: 'player' };
    return d;
  };
  const s = await starteSeite({ breite: 2560, hoehe: 1440 });
  try {
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: momentSkript('PLACE_NAMES') });
    await s.b.oeffne(s.url);
    await bis(s, `document.querySelector('.platzkopf[data-platz-kopf="4"] [data-platz-text]')?.textContent.includes('no track loaded')`, (v) => v === true, 20000);
    const funde = () => s.w(`(() => {
      const re = /\\b(deck|seq|machine|track [1-8] ·|takt-16|rb-338|place)[ ]?\\b[1-8]\\b|\\bTRACK [1-8]\\b/i, aus = [];
      for (const e of document.querySelectorAll('#pult *, #bestand *')) {
        for (const n of e.childNodes) if (n.nodeType === 3 && re.test(n.textContent) && !/loop player/i.test(n.textContent)) aus.push(n.textContent.trim());
        for (const a of ['title', 'aria-label']) if (re.test(e.getAttribute(a) ?? '') && !/loop player/i.test(e.getAttribute(a))) aus.push(a + ': ' + e.getAttribute(a));
      }
      return [...new Set(aus)];
    })()`);
    assert.deepEqual(await funde(), []);
    assert.deepEqual(await s.w(`[...document.querySelectorAll('#pult .deck .buchstabe')].map((b) => b.textContent).sort()`), [1, 2, 3, 4].map((n) => pultPlaceIds[pultContainerPlayer.indexOf(n)]));
    // the second bank: the machines and the SEQ deck
    await s.b.klick('[data-bank-taste="1"]');
    await bis(s, `JSON.parse(localStorage.getItem('djk-place-fields') ?? '[]')[0]`, (v) => v === pultPlaceNumbers[pultPlaceNumbers.length / 2]);
    assert.deepEqual(await funde(), []);
  } finally { await s.stoppe(); }
});
