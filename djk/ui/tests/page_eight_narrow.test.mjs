// The DJ page on a narrow screen (plan U3, task 4): 1366 px wide must not break. The page scrolls vertically, so the device is measured at the full
// document height and only horizontal cuts and overlaps count. The layout audit may hold no entry that the audit of the four-place page at
// 1366 x 768 did not hold (tests/fixtures/page_narrow_base/), for both banks, and every control of the wide page is there, the busses included.
// Headless Chrome against the page mock, moment M8. Screenshots: set U3_BILDER to a folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { starteSeite, bis, sei } from '../check/page_mock.mjs';
import { momentSkript } from '../check/page_moments.mjs';
import { pultContainerPfad, pultBusPfad, pultPageBanks, pultFixedPlaces } from '../public/pult.js';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const bilder = process.env.U3_BILDER ?? null;
const HIER = path.dirname(fileURLToPath(import.meta.url));
const PRUEFUNG = fs.readFileSync(path.join(HIER, '..', 'check', 'layout_check.js'), 'utf8');
const BASIS = JSON.parse(fs.readFileSync(path.join(HIER, 'fixtures', 'page_narrow_base', 'dj-m1-1366x768.json'), 'utf8')).pruefung;
const ruhe = () => new Promise((r) => setTimeout(r, 500));
const hoehe = (s) => s.w(`Math.ceil(document.documentElement.scrollHeight)`);
const geraet = (s, width, height) => s.b.sende('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
const bankWahl = async (s, n) => { await s.w(`document.querySelector('[data-bank-taste="${n}"]').click(), 0`); await bis(s, `localStorage.getItem('djk-place-fields') ?? '${JSON.stringify(pultPageBanks[0])}'`, (v) => v === JSON.stringify(pultPageBanks[n])); await ruhe(); };
const libZu = async (s, zu) => { if ((await s.w(`document.body.classList.contains('lib-zu')`)) !== zu) await s.w(`document.querySelector('#schublade').click(), 0`); await sei(s, `document.body.classList.contains('lib-zu')`, zu, 'library'); };

// The controls of the pult that show, by what they act on: strip controls, bus strips, place heads, bank keys.
const BEDIENT = `(() => [...document.querySelectorAll('#pult .zug, #pult .mitte, #pult .fxmitte, #pult .xfader, #pult .bankzeile')].flatMap((z) =>
  [...z.querySelectorAll('button, .knopf, .regler, select, input')].filter((k) => { const r = k.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
    .map((k) => [z.dataset.kanalzug ?? z.id ?? z.className, k.dataset.pfad ?? k.dataset.teil ?? k.dataset.colorart ?? k.dataset.bankTaste ?? k.dataset.bankChip ?? (k.textContent.trim() || k.tagName)].join(' '))).sort())()`;

// [list entry] -> a key that does not depend on pixels
const schluessel = { abgeschnitten: (e) => `${e.sel} ${e.text}`, ausserhalb: (e) => e.sel, ueberlappt: (e) => `${e.a} / ${e.b}` };

async function mitSeite(breite, hoch, f) {
  const s = await starteSeite({ breite, hoehe: hoch });
  try {
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: momentSkript('M8') });
    await s.b.oeffne(s.url);
    assert.equal(await bis(s, `document.querySelector('.deck[data-deck="2"] [data-status]')?.textContent === 'PLAYING'`, (v) => v === true, 20000), true, 'the moment shows');
    await f(s);
  } finally { await s.stoppe(); }
}

for (const zu of [true, false]) {
  test(`1366 wide, library ${zu ? 'closed' : 'open'}: the page scrolls down, nothing is cut or overlaps, every control of the wide page is there`, { skip: !CHROME && 'no Chrome' }, async () => {
    const weit = [];
    await mitSeite(2560, 1440, async (s) => { await libZu(s, zu); for (const bank of [0, 1]) { await bankWahl(s, bank); weit[bank] = await s.w(BEDIENT); } });
    await mitSeite(1366, 768, async (s) => {
      await libZu(s, zu);
      for (const bank of [0, 1]) {
        await geraet(s, 1366, 768);
        await bankWahl(s, bank);
        const voll = await hoehe(s);
        assert.ok(voll > 768, `the document is taller than the window (${voll})`);
        await geraet(s, 1366, voll);
        await ruhe();
        const wo = `bank ${bank}`;
        if (bilder) { fs.mkdirSync(bilder, { recursive: true }); await s.b.bild(path.join(bilder, `m8-1366-bank${bank}-lib-${zu ? 'closed' : 'open'}.png`)); }
        assert.ok(await s.w(`document.documentElement.scrollWidth`) <= 1366, 'no horizontal scroll');
        const jetzt = await s.w(`(() => { ${PRUEFUNG}; return layoutPruefung(document, {}); })()`);
        for (const [liste, k] of Object.entries(schluessel)) {
          const alt = new Set(BASIS[liste].map(k));
          assert.deepEqual(jetzt[liste].filter((e) => !alt.has(k(e))), [], `${liste}, ${wo}`);
        }
        const da = await s.w(BEDIENT);
        // A wide Strudel module shows the strips of all streams at once; narrow, the streams that are not chosen sit behind their tab (one click away).
        const hinterReiter = await s.w(`[...document.querySelectorAll('#deck-c .strom-reiter-tab:not(.an)')].map((b) => 'erz/' + b.dataset.stromReiter + ' ')`);
        const fehlt = weit[bank].filter((x, i) => weit[bank].indexOf(x) === i && !da.includes(x) && !hinterReiter.some((r) => x.startsWith(r)));
        assert.deepEqual(fehlt, [], `controls of the wide page that are missing, ${wo}`);
        for (const bus of pultBusPfad) assert.ok(da.includes(`${bus} ${bus}/fader`), `${bus}`);
        for (const p of pultPageBanks[bank]) assert.ok(da.includes(`${pultContainerPfad[p - 1]} ${pultContainerPfad[p - 1]}/fader`), `strip of place ${p}`);
        assert.ok(await s.w(`[...document.querySelectorAll('#pult .seitenspalte > [data-platz]:not(.platzkopf)')].filter((e) => e.getClientRects().length).every((e) => e.getBoundingClientRect().height >= 250)`), 'the fields keep their height');
      }
    });
  });
}

test('1366 wide: the picker of a place is its active chip and a menu with all types', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(1366, 768, async (s) => {
    const kopf = (p) => `.platzkopf[data-platz-kopf="${p}"]`;
    const zeigt = (p) => s.w(`[...document.querySelectorAll('${kopf(p)} [data-platz-typ]')].filter((b) => b.getClientRects().length).map((b) => b.dataset.platzTyp)`);
    const [eins] = pultPageBanks[0];
    const alle = await s.w(`[...document.querySelectorAll('${kopf(eins)} [data-platz-typ]')].map((b) => b.dataset.platzTyp)`);
    assert.deepEqual(await zeigt(eins), ['track'], 'closed: the active type only');
    await s.b.klick(`${kopf(eins)} [data-platz-menu]`);
    assert.deepEqual(await zeigt(eins), alle, 'open: every type');
    assert.ok(await s.w(`[...document.querySelectorAll('${kopf(eins)} [data-platz-typ]')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b; })`), 'every entry can be clicked');
    await s.b.taste('Escape', 'Escape');
    await sei(s, `document.querySelectorAll('${kopf(eins)} .platzwahl.offen').length`, 0, 'Escape closes');
    await s.b.klick(`${kopf(eins)} [data-platz-menu]`);
    await s.b.klick('#bankzeile label');
    await sei(s, `document.querySelectorAll('.platzwahl.offen').length`, 0, 'a click elsewhere closes');
    for (const p of pultFixedPlaces) assert.equal(await s.w(`document.querySelectorAll('${kopf(p)} [data-platz-menu]').length`), 0);
  });
});

test('wide: no menu key, all types in the head', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(2560, 1440, async (s) => {
    assert.equal(await s.w(`[...document.querySelectorAll('[data-platz-menu]')].filter((b) => b.getClientRects().length).length`), 0);
  });
});
