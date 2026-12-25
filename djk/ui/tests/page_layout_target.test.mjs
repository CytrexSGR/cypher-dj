// The page against the phase 3 target table (nine places in two banks, a player band): the page builds itself from the table, shows one bank, switches
// banks with a key or a chip, remembers the bank and shows the player band. Headless Chrome (check/cdp.mjs) against the page mock on free ports; the
// table is generated in memory (check/target_pult.mjs) and served as /pult.js. The other modules still know four places: their console errors under the
// target table are listed, not judged. Skipped without Chrome. Screenshots: set U2_BILDER to a folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { starteSeite, bis } from '../check/page_mock.mjs';
import { zielPult, zielPultJs } from '../check/target_pult.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const bilder = process.env.U2_BILDER ?? null;

test('the target page: places, bank row, band and the bank switch', { skip: !CHROME && 'no Chrome' }, async () => {
  const t = await zielPult();
  const nichtFest = t.pultPlaceIds.filter((_id, i) => !t.pultFixedPlaces.includes(i + 1));
  const s = await starteSeite({ breite: 2560, hoehe: 1440, pultJs: zielPultJs() });
  try {
    await s.b.oeffne(s.url);
    await bis(s, `document.querySelectorAll('.platzkopf').length`, (v) => v === nichtFest.length, 20000);
    const zaehle = (sel) => s.w(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
    assert.equal(await zaehle('.platzkopf'), nichtFest.length, 'one head per place that is no fixed kind (the loop player has none)');
    assert.equal(await zaehle('#mischer > .zug, #mischer-unten > .zug, #playerband > .zug'), t.pultContainerPfad.length, 'one strip per place');
    const ohnePlayer = t.pultPlaceKinds.filter((k) => k === 'module').length;   // a module place offers no TRACK and no STEMS key
    assert.equal(await zaehle('.platzkopf [data-platz-typ]'), nichtFest.length * 7 - ohnePlayer * 2, 'the type keys of the places that are no fixed kind (all types but LOOPS)');
    assert.equal(await zaehle('[data-bank-taste]'), t.pultPageBanks.length, 'one key per bank');
    const hinten = t.pultPageBanks.slice(1).flat();
    assert.equal(await zaehle('[data-bank-chip]'), hinten.length, 'one chip per place of the banks that are not shown');
    assert.equal(await zaehle('#playerband #loop-player'), 1);
    assert.equal(await zaehle('#playerband .zug[data-kanalzug="loops/1"]'), 1);
    assert.equal(await zaehle('#playerband .zug.bus'), t.pultBusPfad.length);

    // the band: title, bus strips with fader, meter and PFL on the bus rows, each handle bound by the page
    // the loop player builds its own head (loopdeck/view.js) once its place shows
    await bis(s, `document.querySelector('#loop-player .ld-deckname')?.textContent`, (v) => v === 'LOOP PLAYER');
    for (const bus of t.pultBusPfad) {
      const zug = `#playerband .zug.bus[data-kanalzug="${bus}"]`;
      assert.equal(await zaehle(`${zug} .regler.senkrecht[data-pfad="${bus}/fader"]`), 1, `fader of ${bus}`);
      assert.equal(await zaehle(`${zug} .meter.senkrecht[data-kanal="${bus}"] > i`), 1, `meter of ${bus}`);
      assert.equal(await zaehle(`${zug} [data-wert="${bus}/fader"]`), 1, `value of ${bus}`);
      assert.equal(await zaehle(`${zug} .pfl.schalter[data-pfad="${bus}/pfl"]`), 1, `PFL of ${bus}`);
      await bis(s, `document.querySelector('${zug} .regler').dataset.gebunden`, (v) => v === '1');
    }
    // a chip names letter and type and carries the level meter of its strip
    const chip = await s.w(`(() => { const c = document.querySelector('[data-bank-chip]'); return [c.querySelector('b')?.textContent, c.querySelector('[data-bank-typ]')?.textContent, c.querySelector('.meter.waagrecht[data-kanal] ')?.dataset.kanal]; })()`);
    assert.deepEqual(chip, [t.pultPlaceIds[hinten[0] - 1], 'empty', t.pultContainerPfad[hinten[0] - 1]]);
    // the middle column and the FX column sit between the strips of the two field rows
    assert.deepEqual(await s.w(`['#mischer .mitte', '#fxmitte'].map((q) => [document.querySelector(q).dataset.mixZeile, document.querySelector(q).dataset.mixSpalte])`), [['1', '3'], ['2', '3']]);
    // with the library closed (draft C) no strip of the shown bank runs into the one below it
    if (!(await s.w(`document.body.classList.contains('lib-zu')`))) await s.b.klick('#schublade');
    await bis(s, `document.body.classList.contains('lib-zu')`, (v) => v === true);
    const ueberlappt = await s.w(`(() => { const z = [...document.querySelectorAll('#pult .zug:not(.bank-aus), #pult .mitte, #pult .fxmitte, #pult .playerband, #pult .xfader')]
      .filter((e) => e.getClientRects().length && !e.parentElement.closest('.playerband'));
      const inhalt = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: Math.max(r.bottom, ...[...e.querySelectorAll('.tb, .knopf')].filter((k) => k.getClientRects().length && !e.classList.contains('fxmitte')).map((k) => k.getBoundingClientRect().bottom)) }; };
      const aus = []; for (let i = 0; i < z.length; i++) for (let j = i + 1; j < z.length; j++) { const a = inhalt(z[i]), b = inhalt(z[j]);
        if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) aus.push(z[i].className + ' / ' + z[j].className); }
      return aus; })()`);
    assert.deepEqual(ueberlappt, []);

    const sichtbar = (platz) => s.w(`(() => { const r = document.querySelector('.zug[data-kanalzug="${t.pultContainerPfad[platz - 1]}"]').getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`);
    for (const p of t.pultPageBanks[0]) assert.equal(await sichtbar(p), true, `place ${p} of the first bank is shown`);
    for (const p of hinten) assert.equal(await sichtbar(p), false, `place ${p} of the other bank is not shown`);
    if (bilder) { fs.mkdirSync(bilder, { recursive: true }); await s.b.bild(path.join(bilder, 'target-abcd.png')); }

    const felder = `localStorage.getItem('djk-place-fields')`, bank = (n) => JSON.stringify(t.pultPageBanks[n]);
    await s.b.klick('[data-bank-taste="1"]');
    await bis(s, felder, (v) => v === bank(1));
    for (const p of t.pultPageBanks[1]) assert.equal(await sichtbar(p), true, `place ${p} of the second bank is shown after the key`);
    for (const p of t.pultPageBanks[0]) assert.equal(await sichtbar(p), false, `place ${p} of the first bank is hidden after the key`);
    assert.equal(await zaehle('[data-bank-chip]'), t.pultPageBanks[0].length, 'the chips now name the places of the first bank');
    if (bilder) await s.b.bild(path.join(bilder, 'target-efgh.png'));

    await s.b.oeffne(s.url);   // reload: the stored bank returns
    await bis(s, `document.querySelectorAll('.platzkopf').length`, (v) => v === nichtFest.length, 20000);
    assert.equal(await sichtbar(t.pultPageBanks[1][0]), true, 'the stored bank is shown after a reload');

    await s.b.klick('[data-bank-chip]');   // a chip of a place that is not shown brings that one place into the field of its partner
    await bis(s, felder, (v) => v === JSON.stringify([t.pultPageBanks[0][0], ...t.pultPageBanks[1].slice(1)]));
    assert.equal(await sichtbar(t.pultPageBanks[0][0]), true, 'a chip shows its place');
    assert.equal(await sichtbar(t.pultPageBanks[1][1]), true, 'the other fields stay');

    const fehler = s.b.konsole.filter((k) => k.typ === 'error' || k.typ === 'exception').map((k) => k.text);
    if (fehler.length) process.stdout.write(`# console errors under the target table (not judged): ${[...new Set(fehler)].slice(0, 6).join(' | ')}\n`);
  } finally { await s.stoppe(); }
});

test('the target page with a live set of nine places: bodies follow the shown bank', { skip: !CHROME && 'no Chrome' }, async () => {
  const t = await zielPult();
  const [vorn, hinten] = t.pultPageBanks;
  // a track on the first field of bank 1 (E to H have no player), the Strudel module on the first field of bank 2, the band place keeps its fixed kind
  const plaetze = t.pultPlaceIds.map((_id, i) => ({ typ: t.pultFixedPlaces.includes(i + 1) ? 'loops' : i + 1 === vorn[0] ? 'track' : i + 1 === hinten[0] ? 'strudel' : 'leer' }));
  const s = await starteSeite({ breite: 2560, hoehe: 1440, pultJs: zielPultJs() });
  try {
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: `{ const f = window.fetch.bind(window); window.fetch = (u, o) => String(u).replace(location.origin, '') === '/lage'
      ? Promise.resolve(new Response(JSON.stringify(${JSON.stringify({ plaetze, container: [], decks: [] })}), { headers: { 'content-type': 'application/json' } })) : f(u, o); }` });
    await s.b.oeffne(s.url);
    const koerper = (platz) => `document.querySelector('#pult [data-platz="${platz}"]:not(.platzkopf)')`;
    await bis(s, `!!${koerper(vorn[0])}`, (v) => v === true, 20000);
    const masse = (sel) => s.w(`(() => { const r = ${sel}.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? [Math.round(r.left), Math.round(r.top)] : null; })()`);
    const kopf = (platz) => `document.querySelector('.platzkopf[data-platz-kopf="${platz}"]')`;
    const vornKoerper = await masse(koerper(vorn[0])), vornKopf = await masse(kopf(vorn[0]));
    assert.ok(vornKoerper && vornKopf, 'the body and the head of the first field are shown');
    assert.equal(await masse(koerper(hinten[0])), null, 'the body of the other bank is hidden');
    const felder = `localStorage.getItem('djk-place-fields')`;
    await s.b.klick('[data-bank-taste="1"]');
    await bis(s, felder, (v) => v === JSON.stringify(hinten));
    assert.deepEqual(await masse(koerper(hinten[0])), vornKoerper, 'field 1 shows the body of the place of the other bank');
    assert.deepEqual(await masse(kopf(hinten[0])), vornKopf);
    assert.equal(await masse(koerper(vorn[0])), null);
    if (bilder) { if (!(await s.w(`document.body.classList.contains('lib-zu')`))) await s.b.klick('#schublade'); await s.b.bild(path.join(bilder, 'target-efgh-live.png')); }
    await s.b.klick('[data-bank-taste="0"]');
    await bis(s, felder, (v) => v === JSON.stringify(vorn));
    assert.ok(await masse(koerper(vorn[0])), 'back on the first bank');
    if (bilder) await s.b.bild(path.join(bilder, 'target-abcd-live.png'));
  } finally { await s.stoppe(); }
});
