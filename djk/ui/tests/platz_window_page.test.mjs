// What a person sees: the S8 mark on the heads of the shown places, and a strip in a window of one place when the core or the page server is gone (the CORE
// lamp sits in the head row, which such a window does not show). Headless Chrome (check/cdp.mjs) against the page mock on free ports, moment M8.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { starteSeite, bis, sei } from '../check/page_mock.mjs';
import { momentSkript } from '../check/page_moments.mjs';
import { pultPlaceIds, pultPageBanks } from '../public/pult.js';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const bilder = process.env.U3_BILDER ?? null;
const [VORN, HINTEN] = pultPageBanks;
const kopf = (p) => `.platzkopf[data-platz-kopf="${p}"]`;
const nach = (sel, teil) => `getComputedStyle(document.querySelector(${JSON.stringify(sel)}), '::${teil}').content`;

async function mitSeite(anhang, f) {
  const s = await starteSeite({ breite: 2560, hoehe: 1440 });
  try {
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: momentSkript('M8') });
    await s.b.oeffne(s.url + anhang);
    assert.equal(await bis(s, `document.querySelector('#v-kern').classList.contains('an') && !!document.querySelector('#pult .deck[data-platz]')`), true, 'the moment M8 shows');
    await f(s);
    if (bilder) await s.b.bild(path.join(bilder, `place-window${anhang ? '-window' : '-main'}.png`));
  } finally { await s.stoppe(); }
}
const sende = (s, a, f) => s.w(`window.__ereignis(${JSON.stringify(a)}, ${JSON.stringify(f)}) ?? true`);

test('the heads of shown places and the chips of hidden ones say which side of the S8 shows them', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite('', async (s) => {
    const [a, b, c] = VORN;
    await sei(s, nach(kopf(a), 'before'), 'none', 'no S8, no mark');
    await sende(s, 's8', { left: { place: a, view: 'place' }, right: { place: b, view: 'place' } });
    await sei(s, nach(kopf(a), 'before'), '"S8 L"', 'left');
    await sei(s, nach(kopf(b), 'before'), '"S8 R"', 'right');
    await sei(s, nach(kopf(c), 'before'), 'none', 'not held');
    await sende(s, 's8', { left: { place: HINTEN[0], view: 'place' }, right: { place: HINTEN[0], view: 'place' } });
    await sei(s, nach(`[data-bank-chip="${HINTEN[0]}"]`, 'after'), '"S8 L R"', 'both sides on a hidden place');
    await sei(s, nach(kopf(a), 'before'), 'none', 'the mark goes');
  });
});

test('a window of one place says when the core is gone, and stops saying it when it is back', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(`#platz=${pultPlaceIds[VORN[0] - 1]}`, async (s) => {
    const streifen = nach('body', 'after');
    await sei(s, streifen, 'none', 'connected: no strip');
    await sende(s, 'kern', { zustand: 'getrennt' });
    const text = await bis(s, streifen, (v) => v !== 'none');
    assert.match(text, /NO CONNECTION/);
    assert.equal(await s.w(`getComputedStyle(document.body, '::after').position`), 'fixed');
    await sende(s, 'kern', { zustand: 'verbunden' });
    await sei(s, streifen, 'none', 'back again');
  });
});
