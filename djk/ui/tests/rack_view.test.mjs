// The drum rack in the Strudel views, in a real Chrome (the DOM stand-in has no layout and no pointer): the large view shows the grid of the kit stream (16 cells and
// a page chip per 16 pads), the knobs of the selected pad as labelled groups with a learn key each, the kit picker; a knob drag reaches the page server as ONE throttled
// POST /rack/pad_einstellen per 40 ms; a click on a pad plays it through the core with POST /rack/anspielen, Alt + click only selects. The compact deck shows eight pads and the kit
// name in the place of the old kit hint and keeps the height budget of tests/strudel_kompakt_hoehe.test.mjs. The rack routes are answered by check/rack_mock.ts, which
// imports its types from areas/rack/contract.ts, the file the page server imports too (the second test guards that). Without google-chrome the browser tests are skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { starteSeite, bis, warte } from '../check/page_mock.mjs';
import { starteRackAttrappe } from '../check/rack_mock.ts';
import { pultContainerPfad } from '../../contract/pult.ts';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MUSTER = 's("bd*4, ~ sd ~ sd, hh*8").bank("RolandTR909").gain(.9)';

// /strudel answers the kit target of stream 1 like the page server (`ziel`), everything else goes to the page stub
const vorher = (ziel, geladen) => `(() => {
  const f = window.fetch.bind(window);
  const json = (j) => Promise.resolve(new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }));
  window.fetch = (u, o = {}) => {
    const w = String(u).replace(location.origin, '');
    if (w === '/graphen') return json({ graphen: [], geladen: ${JSON.stringify(geladen)} });
    if (/^\\/strudel\\?strom=1/.test(w)) return json({ text: ${JSON.stringify(MUSTER)}, von: 'cypher', zeit: Date.now() - 60000, bezeichnung: null, ziel: 'kit:${ziel}', autonom: true,
      status: { nr: 4, ab_beat: 40592, fehler: null, taub: [], taub_muster: 4, taub_gruende: {}, noten: 'kit', zeit: Date.now() } });
    return f(u, o);
  };
})();`;

async function seite(t, { breite = 1920, hoehe = 1080, ziel = 'techno', geladen = { 'fx/3': 'plate_reverb', 'fx/4': 'tape_echo' }, danach = null } = {}) {
  const attrappe = await starteRackAttrappe({ ziel });
  const s = await starteSeite({ breite, hoehe });
  t.after(async () => { await s.stoppe(); await attrappe.stoppe(); });
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: vorher(ziel, geladen) });
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: attrappe.umleitung() });
  if (danach) await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: danach });
  await s.b.oeffne(s.url);
  await bis(s, `!!document.querySelector('#deck-c .strom-reiter-tab[data-strom-reiter="1"]')`);
  return { s, attrappe };
}
const gross = async (s) => {
  await s.w(`document.querySelector('[data-strudel-gross]').click()`);
  await bis(s, `!!document.querySelector('#deck-c.gross .rack-grid > .pad.an')`);
};
const posts = (a, pfad) => a.anfragen.filter((x) => x.methode === 'POST' && x.pfad === pfad);
// the page stub answers 404 to routes it does not know (other tests of the page see the same): only an exception, a script error or a failed rack request counts
const fehler = (s) => s.b.konsole.filter((k) => k.typ === 'exception' || /is not defined|Cannot read|before initialization/.test(k.text ?? '') || (k.typ === 'error' && /\/(rack|kits)\b/.test(k.url ?? '')));

test('large view: 16 cells, a page chip per 16 pads, the knob groups of the selected pad with a learn key on every knob', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s } = await seite(t);
  await gross(s);
  const m = await s.w(`(() => {
    const r = document.querySelector('#deck-c.gross .rack');
    const q = (x) => [...r.querySelectorAll(x)];
    return { zellen: q('.rack-grid > .pad').length, belegt: q('.rack-grid > .pad:not(.leer)').length, seiten: q('.rack-seiten .chip').length, seiteAn: q('.rack-seiten .chip.an').map((c) => c.textContent),
      auswahl: q('.rack-grid > .pad.an').map((c) => c.dataset.note), kit: r.querySelector('.rack-kitmenue')?.value,
      gruppen: q('.rack-gruppe').map((g) => g.dataset.gruppe), knoepfe: q('.rack-knoepfe .kl').map((k) => k.dataset.pfad),
      lern: q('.rack-knoepfe .kl').map((k) => [k.dataset.pfad.split('/').pop(), !!k.querySelector('.kl-lern[data-lern-platz]')]), halten: q('.rack-halten').length, choke: q('.rack-choke .chip').length,
      welle: !!r.querySelector('canvas.rack-welle'), erste: q('.rack-grid > .pad')[0].dataset.note, text: q('.rack-grid > .pad')[0].textContent };
  })()`);
  assert.equal(m.zellen, 16, 'the grid has 16 cells');
  assert.equal(m.belegt, 16);
  assert.equal(m.seiten, 5, '73 pads and one empty cell make 5 pages of 16');
  assert.deepEqual(m.seiteAn, ['1']);
  assert.deepEqual(m.auswahl, [m.erste], 'the first pad of the page is selected');
  assert.equal(m.kit, 'techno');
  assert.deepEqual(m.gruppen, ['source', 'filter', 'drive', 'amp', 'pansend', 'choke'], 'every group at once, no tabs');
  assert.deepEqual(m.knoepfe.map((p) => p.split('/').pop()), ['halbton', 'start_ms', 'ende_ms', 'cutoff', 'resonance', 'lpenv', 'lpattack', 'lpdecay', 'lpsustain', 'lprelease',
    'shape', 'crush', 'coarse', 'attack_ms', 'decay', 'sustain', 'release_ms', 'gain', 'pan', 'room', 'delay']);
  assert.deepEqual(m.lern.filter(([, an]) => !an).map(([k]) => k), [], 'every knob has its learn place, the two sends too since W2-G');
  assert.equal(m.halten, 1);
  assert.equal(m.choke, 9, 'OFF and the groups 1 to 8');
  assert.ok(m.welle, 'the waveform of the selected pad');
  assert.deepEqual(fehler(s), [], 'no console errors');
});

test('large view: a page chip shows the next 16 pads; a click on a pad selects it and plays through the core (/rack/anspielen), Alt + click only selects', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s, attrappe } = await seite(t);
  await gross(s);
  const ersteNote = await s.w(`document.querySelector('#deck-c.gross .rack-grid > .pad').dataset.note`);
  await s.b.klick('#deck-c.gross .rack-seiten .chip[data-rack-seite="2"]');
  await bis(s, `document.querySelector('#deck-c.gross .rack-grid > .pad').dataset.note !== '${ersteNote}'`);
  assert.equal(await s.w(`document.querySelector('#deck-c.gross .rack-seiten .chip.an').textContent`), '2');
  const note = await s.w(`document.querySelector('#deck-c.gross .rack-grid > .pad').dataset.note`);
  assert.ok(Number(note) > Number(ersteNote));
  const n0 = posts(attrappe, '/rack/anspielen').length;
  await s.b.klick(`#deck-c.gross .rack-grid > .pad[data-note="${note}"]`);
  await bis(s, `document.querySelector('#deck-c.gross .rack-grid > .pad.an')?.dataset.note === '${note}'`);
  await bis(s, `true`);
  for (let i = 0; i < 100 && posts(attrappe, '/rack/anspielen').length === n0; i++) await warte(20);
  const vor = posts(attrappe, '/rack/anspielen');
  assert.equal(vor.length, n0 + 1, 'the click plays the pad once, through the core');
  assert.deepEqual(vor.at(-1).koerper, { strom: 1, note: Number(note), vel: 100 });
  assert.equal(posts(attrappe, '/kits/vorhoeren').length, 0, 'the TypeScript preview is no longer used');
  const note2 = await s.w(`document.querySelectorAll('#deck-c.gross .rack-grid > .pad')[1].dataset.note`);
  await s.w(`(() => { const p = document.querySelector('#deck-c.gross .rack-grid > .pad[data-note="${note2}"]'); p.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true })); })()`);
  await bis(s, `document.querySelector('#deck-c.gross .rack-grid > .pad.an')?.dataset.note === '${note2}'`);
  await warte(150);
  assert.equal(posts(attrappe, '/rack/anspielen').length, n0 + 1, 'Alt + click selects without a sound');
  assert.deepEqual(fehler(s), []);
});

test('large view: a knob drag sends throttled POST /rack/pad_einstellen (fewer posts than pointer moves, the last value arrives); UNDO takes a step back', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s, attrappe } = await seite(t);
  await gross(s);
  const note = Number(await s.w(`document.querySelector('#deck-c.gross .rack-grid > .pad.an').dataset.note`));
  const sel = `#deck-c.gross .rack-knoepfe .kl[data-pfad$="/halbton"] .knopf`;
  await bis(s, `!!document.querySelector('${sel}')`);
  await s.b.ziehe(sel, 0, -60, 30);   // up: a positive pitch
  for (let i = 0; i < 100 && posts(attrappe, '/rack/pad_einstellen').length === 0; i++) await warte(20);
  await warte(250);
  const p = posts(attrappe, '/rack/pad_einstellen');
  assert.ok(p.length >= 1, 'the drag reaches the server');
  assert.ok(p.length < 15, `30 pointer moves made ${p.length} posts: they are throttled`);
  assert.ok(p.every((x) => x.koerper.note === note && x.koerper.strom === 1), 'the selected pad of stream 1');
  const letzte = p.at(-1).koerper;
  assert.ok(typeof letzte.halbton === 'number' && letzte.halbton > 0, `pitch went up: ${JSON.stringify(letzte)}`);
  assert.equal(attrappe.zustand().pads.find((x) => x.note === note).params.halbton, letzte.halbton, 'the server holds the last value');
  const anzeige = await s.w(`document.querySelector('#deck-c.gross .rack-knoepfe .kl[data-pfad$="/halbton"] .kl-wert').textContent`);
  assert.match(anzeige, /st$/, `the readout names its unit: ${anzeige}`);
  await bis(s, `/\\d/.test(document.querySelector('#deck-c.gross .rack-undo').textContent)`);
  await s.b.klick('#deck-c.gross .rack-undo');
  for (let i = 0; i < 100 && posts(attrappe, '/rack/rueckgaengig').length === 0; i++) await warte(20);
  assert.equal(posts(attrappe, '/rack/rueckgaengig').length, 1);
  assert.deepEqual(fehler(s), []);
});

test('large view: choke chips and HOLD send their key; picking another kit changes the grid and the pages', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s, attrappe } = await seite(t);
  await gross(s);
  const note = Number(await s.w(`document.querySelector('#deck-c.gross .rack-grid > .pad.an').dataset.note`));
  await s.b.klick('#deck-c.gross .rack-choke .chip[data-rack-choke="3"]');
  await s.b.klick('#deck-c.gross .rack-halten');
  for (let i = 0; i < 100 && posts(attrappe, '/rack/pad_einstellen').length < 2; i++) await warte(20);
  const k = posts(attrappe, '/rack/pad_einstellen').map((x) => x.koerper);
  assert.ok(k.some((x) => x.choke === 3 && x.note === note), JSON.stringify(k));
  assert.ok(k.some((x) => x.halten === true && x.note === note), JSON.stringify(k));
  // the kit picker: the menu lists the global kits, a pick posts the target and the grid follows
  assert.deepEqual(await s.w(`[...document.querySelectorAll('#deck-c.gross .rack-kitmenue option')].map((o) => o.value)`), ['battery', 'rec', 'techno']);
  await s.w(`(() => { const m = document.querySelector('#deck-c.gross .rack-kitmenue'); m.value = 'battery'; m.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  for (let i = 0; i < 100 && posts(attrappe, '/rack/kit_waehlen').length === 0; i++) await warte(20);
  assert.deepEqual(posts(attrappe, '/rack/kit_waehlen').at(-1).koerper, { strom: 1, kit: 'battery' });
  await bis(s, `document.querySelectorAll('#deck-c.gross .rack-seiten .chip').length === 2`);   // battery has 24 pads: 2 pages
  assert.equal(await s.w(`document.querySelector('#deck-c.gross .rack-kitmenue').value`), 'battery');
  assert.equal(await s.w(`document.querySelector('#deck-c.gross .rack-kits .chip.an')?.dataset.rackKit`), 'battery', 'the quick chip follows');
  assert.equal(await s.w(`document.querySelectorAll('#deck-c.gross .rack-grid > .pad:not(.leer)').length`), 16);
  assert.deepEqual(fehler(s), []);
});

// the chip rows below the editor grow by what the pattern field gives up, so nothing below moves; Chrome's scroll anchor must not move the scrolled column either
test('large view, column scrolled down: the sound chips of the kit arriving above the rack leave it where it is', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const zurueckhalten = `(() => { const f = window.fetch.bind(window); let frei; const tor = new Promise((ok) => { frei = ok; }); window.__chipsFrei = frei;
    window.fetch = (u, o) => (String(u).includes('/kits/klaenge') ? tor.then(() => f(u, o)) : f(u, o)); })();`;
  const { s } = await seite(t, { danach: zurueckhalten });
  await gross(s);
  const chips = `document.querySelector('#deck-c.gross .instanz:not([hidden]) .sg-chips')`;
  await bis(s, `${chips}?.hidden === true`);
  const bild = `new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`;
  await s.w(`(() => { document.querySelector('#deck-c.gross .rack-choke .chip[data-rack-choke="3"]').scrollIntoView({ block: 'nearest' }); return ${bild}; })()`);
  const lage = () => s.w(`Math.round(document.querySelector('#deck-c.gross .rack-halten').getBoundingClientRect().top)`);
  assert.ok(await s.w(`document.querySelector('#deck-c.gross .instanz:not([hidden])').scrollTop`) > 100, 'the column is scrolled down');
  const vorher = await lage();
  await s.w(`window.__chipsFrei()`);
  await bis(s, `${chips}.hidden === false`);
  await s.w(bild);
  assert.equal(await lage(), vorher, 'HOLD moved under the mouse');
  assert.deepEqual(fehler(s), []);
});

test('large view at 1280 and 2560 wide: the rack stays inside its column, nothing is cut by a horizontal scroll',{ skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  for (const [breite, hoehe] of [[1280, 800], [2560, 1440]]) {
    const { s } = await seite(t, { breite, hoehe });
    await gross(s);
    await warte(200);
    const m = await s.w(`(() => {
      const r = document.querySelector('#deck-c.gross .rack'), sp = r.closest('.instanz'), b = r.getBoundingClientRect(), c = sp.getBoundingClientRect();
      const raus = [...r.querySelectorAll('.pad, .kl, .chip, select, canvas')].filter((e) => { const x = e.getBoundingClientRect(); return x.width > 0 && (x.right > c.right + 1 || x.left < c.left - 1); }).length;
      return { raus, hscroll: sp.scrollWidth - sp.clientWidth, w: b.width, pad: r.querySelector('.rack-grid > .pad').getBoundingClientRect().width };
    })()`);
    assert.equal(m.raus, 0, `${breite}: ${m.raus} elements stick out of the column`);
    assert.ok(m.hscroll <= 1, `${breite}: the column scrolls sideways by ${m.hscroll} px`);
    assert.ok(m.pad >= 24, `${breite}: a pad cell is ${m.pad} px wide`);
  }
});

// ---- the compact deck ------------------------------------------------------------------------------------------------------------------------------
const MESSEN = `(() => {
  const d = document.querySelector('#deck-c'), dr = d.getBoundingClientRect(), box = d.querySelector('.instanzen'), z = d.querySelector('.instanz:not([hidden])');
  const r = (e) => { const b = e.getBoundingClientRect(); return { y: b.y, h: b.height, x: b.x, w: b.width, b: b.bottom, r: b.right }; };
  const sichtbar = (e) => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().width > 0;
  const rack = z.querySelector('.rack-kompakt');
  const bedienung = [...z.querySelectorAll('.knopf, .rack-kompakt .pad, .rack-kompakt select, .rack-kompakt button, .musterzeile button, .muster-feld')].filter(sichtbar);
  const raus = bedienung.filter((e) => { const b = e.getBoundingClientRect(); return b.bottom > dr.bottom - 1 || b.right > dr.right || b.y < dr.y; }).map((e) => String(e.className).slice(0, 30));
  const pads = [...rack.querySelectorAll('.pad')].filter(sichtbar);
  const karte = z.querySelector('.sound-stimme');
  return { vscroll: box.scrollHeight - box.clientHeight, raus, pads: pads.length, padH: pads.length ? pads[0].getBoundingClientRect().height : 0, padB: pads.length ? pads[0].getBoundingClientRect().width : 0,
    kit: rack.querySelector('.rack-kmenue')?.value, rack: r(rack), karte: r(karte), zug: r(z.querySelector('.zug')), hinweis: !!z.querySelector('.sound-hinweis') && sichtbar(z.querySelector('.sound-hinweis')),
    seiten: rack.querySelectorAll('.rack-kseite').length, box: dr.height };
})()`;

// S3: how large a pad of the strip is at least (width, height) and how far the first row is below STOP; 1366 only must not break
const TREFFBAR = { 1366: [30, 18, 20], 1920: [32, 34, 22], 2560: [44, 44, 22] };
for (const [breite, hoehe, name] of [[1366, 768, '1366 x 768'], [1920, 1080, '1920 x 1080'], [2560, 1440, '2560 x 1440']]) {
  test(`compact deck at ${name}: eight pads and the kit menu in the place of the kit hint, the band keeps its height, nothing scrolls`, { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
    const { s, attrappe } = await seite(t, { breite, hoehe });
    await bis(s, `document.querySelectorAll('#deck-c:not(.gross) .instanz:not([hidden]) .rack-kompakt .pad').length === 8`);
    await bis(s, `document.querySelector('#deck-c .rack-kompakt .rack-kmenue')?.value === 'techno'`);
    await warte(150);
    const m = await s.w(MESSEN);
    const wo = `${name} (box ${Math.round(m.box)} px)`;
    assert.equal(m.pads, 8, `${wo}: eight pads`);
    assert.equal(m.kit, 'techno', `${wo}: the kit menu shows the kit`);
    assert.equal(m.hinweis, false, `${wo}: the kit hint is gone`);
    assert.ok(m.seiten >= 2, `${wo}: page keys`);
    const [breit, hoch, abstand] = TREFFBAR[breite];
    assert.ok(m.padB >= breit && m.padH >= hoch, `${wo}: a pad is ${m.padB} x ${m.padH} px`);
    const unterStop = await s.w(`(() => { const z = document.querySelector('#deck-c .instanz:not([hidden])'); return z.querySelector('.rack-kompakt .pad').getBoundingClientRect().top - z.querySelector('.muster-stopp').getBoundingClientRect().bottom; })()`);
    assert.ok(unterStop >= abstand, `${wo}: the first pad row is ${unterStop} px below STOP`);
    if (breite !== 1366) assert.deepEqual(await s.w(`[...document.querySelectorAll('#deck-c .instanz:not([hidden]) .rack-kompakt .pad')].filter((p) => { const b = p.getBoundingClientRect(); const t = document.elementFromPoint(b.x + b.width / 2, b.bottom - 1); return t !== p && !p.contains(t); }).map((p) => p.dataset.note)`), [], `${wo}: every pad can be hit down to its lower edge`);
    assert.ok(await s.w(`[...document.querySelectorAll('#deck-c .instanz:not([hidden]) .zug .knopf')].every((k) => k.getBoundingClientRect().right <= document.querySelector('#deck-c .instanz:not([hidden]) .zug').getBoundingClientRect().right)`), `${wo}: the knobs of the strip stay inside it`);
    assert.equal(m.vscroll, 0, `${wo}: the body scrolls by ${m.vscroll} px`);
    assert.deepEqual(m.raus, [], `${wo}: controls outside the box`);
    assert.ok(Math.abs(m.karte.h - m.zug.h) <= 3, `${wo}: card ${m.karte.h} px, strip ${m.zug.h} px: the band is two heights`);
    assert.ok(m.rack.h <= m.karte.h + 1, `${wo}: the rack (${m.rack.h} px) fits the card (${m.karte.h} px)`);
    // a click on a compact pad plays it through the core (/rack/anspielen); the compact menu picks a kit
    await s.b.klick('#deck-c:not(.gross) .instanz:not([hidden]) .rack-kompakt .pad');
    for (let i = 0; i < 100 && posts(attrappe, '/rack/anspielen').length === 0; i++) await warte(20);
    assert.equal(posts(attrappe, '/rack/anspielen').length, 1);
    await s.w(`(() => { const m = document.querySelector('#deck-c .rack-kompakt .rack-kmenue'); m.value = 'battery'; m.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    for (let i = 0; i < 100 && posts(attrappe, '/rack/kit_waehlen').length === 0; i++) await warte(20);
    assert.deepEqual(posts(attrappe, '/rack/kit_waehlen').at(-1).koerper, { strom: 1, kit: 'battery' });
    await s.b.klick('#deck-c:not(.gross) .instanz:not([hidden]) .rack-kompakt .rack-kseite[data-richtung="1"]');
    assert.deepEqual(fehler(s), [], `${wo}: no console errors`);
  });
}

test('the compact deck is the same view of the same stream as the large one: one store, so the kit picked in one shows in the other', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s } = await seite(t);
  await bis(s, `document.querySelector('#deck-c .rack-kompakt .rack-kmenue')?.value === 'techno'`);
  await s.w(`(() => { const m = document.querySelector('#deck-c .rack-kompakt .rack-kmenue'); m.value = 'battery'; m.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await gross(s);
  await bis(s, `document.querySelector('#deck-c.gross .rack-kitmenue').value === 'battery'`);
  assert.equal(await s.w(`document.querySelector('#deck-c.gross .rack-kitmenue').value`), 'battery');
});

// ---- S1: the rack answers to the pads; S2: playing with the mouse -------------------------------------------------------------------------------------
const ereignis = (s, a, f) => s.w(`window.dispatchEvent(new CustomEvent('djk:ereignis', { detail: ${JSON.stringify({ a, f })} }))`);
const zelle = (note) => `#deck-c.gross .rack-grid > .pad[data-note="${note}"]`;
const notenDerSeite = (s) => s.w(`[...document.querySelectorAll('#deck-c.gross .rack-grid > .pad')].map((p) => Number(p.dataset.note))`);

test('S1: a pad hit of the controller lights the cell at once and selects it; an edit under way keeps the selection', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s, attrappe } = await seite(t);
  await gross(s);
  const noten = await notenDerSeite(s);
  await ereignis(s, 'rack_pad', { strom: 1, note: noten[3], vel: 90 });
  assert.equal(await s.w(`document.querySelector('${zelle(noten[3])}').classList.contains('spielt')`), true, 'lit in the same turn');
  await bis(s, `document.querySelector('${zelle(noten[3])}').classList.contains('an')`);
  assert.deepEqual(posts(attrappe, '/rack/auswahl').at(-1).koerper, { strom: 1, note: noten[3], treffer: true }, 'the server is told it is a hit; its answer selects');
  assert.equal(posts(attrappe, '/rack/anspielen').length, 0, 'a hit of the controller is not played a second time');
  // a knob in the hand: the hit lights, the selection stays
  await s.w(`document.querySelector('#deck-c.gross .rack-knoepfe .knopf').classList.add('gegriffen')`);
  await ereignis(s, 'rack_pad', { strom: 1, note: noten[5], vel: 90 });
  assert.deepEqual(await s.w(`[document.querySelector('${zelle(noten[5])}').classList.contains('spielt'), document.querySelector('${zelle(noten[5])}').classList.contains('an'), document.querySelector('${zelle(noten[3])}').classList.contains('an')]`), [true, false, true]);
  await s.w(`document.querySelector('#deck-c.gross .rack-knoepfe .knopf').classList.remove('gegriffen')`);
  // an open field of the rack: the same
  await s.w(`document.querySelector('#deck-c.gross .rack-kitmenue').focus()`);
  await ereignis(s, 'rack_pad', { strom: 1, note: noten[6], vel: 90 });
  assert.equal(await s.w(`document.querySelector('${zelle(noten[3])}').classList.contains('an')`), true);
  await s.w(`document.querySelector('#deck-c.gross .rack-kitmenue').blur()`);
  await ereignis(s, 'rack_pad', { strom: 1, note: noten[6], vel: 90 });
  assert.equal(await bis(s, `document.querySelector('${zelle(noten[6])}').classList.contains('an')`), true);
  assert.deepEqual(fehler(s), []);
});

test('S1: the head says whether the pads play here; a tap puts them here', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s } = await seite(t);
  await gross(s);
  const kopf = () => s.w(`(() => { const b = document.querySelector('#deck-c.gross .rack-kopf .rack-hier'); return b.hidden ? null : [b.textContent, b.classList.contains('an')]; })()`);
  await ereignis(s, 'controller_fokus', { fokus: { kanal: 'erz/5' }, pads: [{ platz: 1, art: 'drums' }] });
  assert.deepEqual(await kopf(), ['tap to play from pads', false]);
  await ereignis(s, 'controller_fokus', { fokus: { kanal: 'erz/1', seite: 'rack-16-1' }, pads: [{ platz: 1, art: 'strom' }] });
  assert.deepEqual(await kopf(), ['PADS HERE', true]);
  await ereignis(s, 'controller_fokus', { fokus: { kanal: 'erz/1', seite: 'rack-16-1' }, pads: [] });
  assert.deepEqual(await kopf(), ['NO PAD CONTROLLER', false]);
  await s.w(`(() => { window.__fokus = []; const f = window.fetch.bind(window); window.fetch = (u, o) => { if (String(u).includes('/controller/fokus') && o?.method === 'POST') window.__fokus.push(JSON.parse(o.body)); return f(u, o); }; })()`);
  await s.b.klick('#deck-c.gross .rack-kopf .rack-hier');
  await bis(s, `window.__fokus.length > 0`);
  assert.deepEqual(await s.w(`window.__fokus[0]`), { kanal: 'erz/1', seite: 'rack-16-1' });
});

test('S2: a pad plays on the press, with the velocity of the height of the click; the release adds nothing', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s, attrappe } = await seite(t);
  await gross(s);
  const noten = await notenDerSeite(s);
  const r = await s.w(`(() => { const b = document.querySelector('${zelle(noten[2])}').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y, h: b.height }; })()`);
  const druecke = async (y) => {
    const n = posts(attrappe, '/rack/anspielen').length;
    await s.b.maus('mouseMoved', r.x, y, { buttons: 0 });
    await s.b.maus('mousePressed', r.x, y);
    for (let i = 0; i < 100 && posts(attrappe, '/rack/anspielen').length === n; i++) await warte(20);
    assert.equal(posts(attrappe, '/rack/anspielen').length, n + 1, 'plays while the button is still down');
    await s.b.maus('mouseReleased', r.x, y);
    await warte(120);
    assert.equal(posts(attrappe, '/rack/anspielen').length, n + 1, 'the release plays nothing');
    return posts(attrappe, '/rack/anspielen').at(-1).koerper.vel;
  };
  const oben = await druecke(r.y + 2), unten = await druecke(r.y + r.h - 2);
  assert.ok(oben > 115 && unten < 60, `top ${oben}, bottom ${unten}`);
  assert.deepEqual(fehler(s), []);
});

// ---- S4: resample onto the selected pad ----------------------------------------------------------------------------------------------------------------
test('S4: RESAMPLE records the chosen source for 1, 2 or 4 bars onto the selected pad and says what it is doing', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s, attrappe } = await seite(t);
  await gross(s);
  const note = Number(await s.w(`document.querySelector('#deck-c.gross .rack-grid > .pad.an').dataset.note`));
  const knopf = () => s.w(`document.querySelector('#deck-c.gross .rack-rs-los').textContent`);
  assert.equal(await knopf(), 'RESAMPLE → free cell 109', 'nothing picked since the page opened: the button names the first free cell, not the pad that is shown');
  await s.b.klick(`#deck-c.gross .rack-grid > .pad.an`);
  await bis(s, `!/free/.test(document.querySelector('#deck-c.gross .rack-rs-los').textContent)`);
  assert.equal(await knopf(), 'RESAMPLE → bd:0', 'a picked pad is the target');
  const quellen = await s.w(`[...document.querySelectorAll('#deck-c.gross .rack-rs-quelle option')].map((o) => o.value)`);
  assert.deepEqual(quellen, ['master', ...pultContainerPfad], 'the sources of the contract');
  await s.w(`(() => { const q = document.querySelector('#deck-c.gross .rack-rs-quelle'); q.value = 'deck/2'; q.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const titel = () => s.w(`document.querySelector('#deck-c.gross .rack-rs-los').title`);
  assert.match(await titel(), /from the next bar line$/);
  await s.b.klick('#deck-c.gross .rack-resample .chip[data-rack-takte="2"]');
  assert.match(await titel(), /from the next 2-bar block$/, 'the recorder waits for the next multiple of the take length');
  // what the row says while the take runs
  await s.w(`(() => { window.__stand = []; const z = document.querySelector('#deck-c.gross .rack-rs-stand'); new MutationObserver(() => window.__stand.push(z.textContent)).observe(z, { childList: true }); })()`);
  await s.b.klick('#deck-c.gross .rack-rs-los');
  await bis(s, `/^On the pad/.test(document.querySelector('#deck-c.gross .rack-rs-stand').textContent)`);
  assert.match((await s.w(`window.__stand`))[0], /^From the next 2-bar block: DECK B, 2 bars onto bd:0/);
  assert.deepEqual(posts(attrappe, '/rack/resample').map((x) => x.koerper), [{ strom: 1, note, quelle: 'deck/2', takte: 2 }]);
  assert.match(await s.w(`document.querySelector('#deck-c.gross .rack-rs-stand').textContent`), new RegExp(`2 bars onto note ${note}`));
  assert.equal(await s.w(`document.querySelector('#deck-c.gross .rack-rs-los').disabled`), false);
  assert.deepEqual(fehler(s), []);
});

test('a kit picked while a take runs: the button and the finished line keep naming the pad and the kit the take goes into', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const zurueckhalten = `(() => { const f = window.fetch.bind(window); let frei; const tor = new Promise((ok) => { frei = ok; }); window.__takeFertig = frei;
    window.fetch = (u, o) => (String(u).includes('/rack/resample') ? f(u, o).then((r) => tor.then(() => r)) : f(u, o)); })();`;
  const { s, attrappe } = await seite(t, { danach: zurueckhalten });
  await gross(s);
  const knopf = () => s.w(`(() => { const b = document.querySelector('#deck-c.gross .rack-rs-los'); return { text: b.textContent, titel: b.title, gesperrt: b.disabled }; })()`);
  const zeile = () => s.w(`document.querySelector('#deck-c.gross .rack-rs-stand').textContent`);
  await s.b.klick('#deck-c.gross .rack-grid > .pad.an');
  await bis(s, `document.querySelector('#deck-c.gross .rack-rs-los').textContent === 'RESAMPLE → bd:0'`);
  await s.b.klick('#deck-c.gross .rack-rs-los');
  for (let i = 0; i < 100 && posts(attrappe, '/rack/resample').length === 0; i++) await warte(20);
  await s.w(`(() => { const m = document.querySelector('#deck-c.gross .rack-kitmenue'); m.value = 'battery'; m.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await bis(s, `document.querySelectorAll('#deck-c.gross .rack-seiten .chip').length === 2`);
  const m = await knopf();
  assert.deepEqual([m.text, m.gesperrt], ['RECORDING → bd:0 · techno', true]);
  assert.match(m.titel, /bd:0.*techno.*note 36/);
  assert.match(await zeile(), /onto bd:0 · note 36 of techno$/);
  await s.w(`window.__takeFertig()`);
  await bis(s, `/^On the pad/.test(document.querySelector('#deck-c.gross .rack-rs-stand').textContent)`);
  assert.equal(await zeile(), 'On the pad: bd:0 · techno (MASTER, 1 bar onto note 36)');
  assert.equal((await knopf()).gesperrt, false);
  assert.deepEqual(fehler(s), []);
});

test('an empty cell is chosen by click or Enter and becomes the target;knobs and chips stay quiet about it and the server hears that it is empty',{ skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s, attrappe } = await seite(t);
  await gross(s);
  await s.b.klick('#deck-c.gross .rack-seiten .chip[data-rack-seite="5"]');
  await bis(s, `!!document.querySelector('#deck-c.gross .rack-grid > .pad.leer')`);
  const leer = await s.w(`[...document.querySelectorAll('#deck-c.gross .rack-grid > .pad.leer')].map((p) => Number(p.dataset.note))`);
  const vorher = posts(attrappe, '/rack/auswahl').length;
  await s.b.klick(`#deck-c.gross .rack-grid > .pad[data-note="${leer[1]}"]`);
  await bis(s, `document.querySelector('#deck-c.gross .rack-grid > .pad.an')?.dataset.note === '${leer[1]}'`);
  const stand = () => s.w(`({ name: document.querySelector('#deck-c.gross .rack-padname').textContent, knopf: document.querySelector('#deck-c.gross .rack-rs-los').textContent,
    gesperrt: document.querySelector('#deck-c.gross .rack-rs-los').disabled, rand: getComputedStyle(document.querySelector('#deck-c.gross .rack-grid > .pad.an')).backgroundColor })`);
  const m = await stand();
  assert.deepEqual([m.name, m.knopf, m.gesperrt], [`empty cell · note ${leer[1]}`, `RESAMPLE → free cell ${leer[1]}`, false]);
  assert.notEqual(m.rand, 'rgba(0, 0, 0, 0)', 'the chosen empty cell is marked');
  await s.b.ziehe('#deck-c.gross .rack-knoepfe .kl[data-pfad$="/halbton"] .knopf', 0, -40, 10);
  await s.b.klick('#deck-c.gross .rack-halten');
  await warte(250);
  assert.equal(posts(attrappe, '/rack/pad_einstellen').length, 0, 'an empty cell has no parameters');
  assert.equal(posts(attrappe, '/rack/anspielen').length, 0);
  assert.deepEqual(posts(attrappe, '/rack/auswahl').slice(vorher).map((x) => x.koerper), [{ strom: 1, note: leer[1], leer: true }], 'the learned knobs write nothing now');
  // the keyboard: a focused empty cell and a key press (a click without a pointer)
  await s.w(`document.querySelector('#deck-c.gross .rack-grid > .pad[data-note="${leer[2]}"]').click()`);
  await bis(s, `document.querySelector('#deck-c.gross .rack-grid > .pad.an')?.dataset.note === '${leer[2]}'`);
  await s.b.klick('#deck-c.gross .rack-rs-los');
  await bis(s, `/^On the pad/.test(document.querySelector('#deck-c.gross .rack-rs-stand').textContent)`);
  assert.equal(posts(attrappe, '/rack/resample').at(-1).koerper.note, leer[2]);
  assert.deepEqual(fehler(s), []);
});

// ---- the contract ----------------------------------------------------------------------------------------------------------------------------------
test('the UI mock and the page server import the same contract file and declare no type of their own', () => {
  const mock = fs.readFileSync(path.join(UI, 'check/rack_mock.ts'), 'utf8');
  assert.match(mock, /from\s+['"]\.\.\/areas\/rack\/vertrag\.ts['"]/, 'the mock imports areas/rack/contract.ts');
  assert.match(mock, /RACK_ROUTEN/, 'the mock answers by the route table of the contract');
  assert.ok(!/^\s*(?:export\s+)?(?:type|interface)\s+(?:RackZustand|RackPad|PadParameter|PadEinstellenAnfrage|KitWaehlenAnfrage|WelleAntwort)\b/m.test(mock), 'the mock declares no contract type');
  for (const f of ['rack_model.js']) {
    const quelle = fs.readFileSync(path.join(UI, 'public/rack', f), 'utf8');
    assert.ok(!/^\s*(?:export\s+)?(?:type|interface)\s/m.test(quelle), `${f} declares no type`);
  }
});

test('W1-F: the pad the view selects is told to the page server (the learned knobs act on it) and a pad picked by a learned knob is followed', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s, attrappe } = await seite(t);
  await gross(s);
  const erste = await s.w(`document.querySelector('#deck-c.gross .rack-grid > .pad.an').dataset.note`);
  for (let i = 0; i < 100 && posts(attrappe, '/rack/auswahl').length === 0; i++) await warte(20);
  assert.deepEqual(posts(attrappe, '/rack/auswahl').at(-1)?.koerper, { strom: 1, note: Number(erste) }, 'the first pad, selected by the view itself, is told');
  const zweite = await s.w(`document.querySelectorAll('#deck-c.gross .rack-grid > .pad')[2].dataset.note`);
  await s.w(`(() => { const p = document.querySelector('#deck-c.gross .rack-grid > .pad[data-note="${zweite}"]'); p.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true })); })()`);
  await bis(s, `document.querySelector('#deck-c.gross .rack-grid > .pad.an')?.dataset.note === '${zweite}'`);
  for (let i = 0; i < 100 && posts(attrappe, '/rack/auswahl').at(-1)?.koerper?.note !== Number(zweite); i++) await warte(20);
  assert.deepEqual(posts(attrappe, '/rack/auswahl').at(-1).koerper, { strom: 1, note: Number(zweite) });
  // a learned pad knob moves the selection on the server: the next state the view polls carries it, and the view follows
  const dritte = await s.w(`document.querySelectorAll('#deck-c.gross .rack-grid > .pad')[5].dataset.note`);
  attrappe.setzeAuswahl(Number(dritte));
  await bis(s, `document.querySelector('#deck-c.gross .rack-grid > .pad.an')?.dataset.note === '${dritte}'`);
  assert.deepEqual(fehler(s), []);
});

// ---- W2-E: the knob groups of the schema 3 keys ------------------------------------------------------------------------------------------------------
test('W2-E: the filter slope chips, a cutoff drag and a pitch drag: schema 3 only with a schema 3 key, the default slope removes its key', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s, attrappe } = await seite(t);
  await gross(s);
  const note = Number(await s.w(`document.querySelector('#deck-c.gross .rack-grid > .pad.an').dataset.note`));
  const chips = await s.w(`[...document.querySelectorAll('#deck-c.gross .rack-gruppe-filter .rack-typ .chip')].map((c) => [c.textContent, c.classList.contains('an')])`);
  assert.deepEqual(chips, [['12 dB', true], ['LADDER', false], ['24 dB', false]], 'three slopes, the default is on');
  // a pitch drag is a schema 2 key: the state of the kit stays schema 2
  await s.b.ziehe(`#deck-c.gross .rack-knoepfe .kl[data-pfad$="/halbton"] .knopf`, 0, -40, 20);
  for (let i = 0; i < 100 && posts(attrappe, '/rack/pad_einstellen').length === 0; i++) await warte(20);
  await warte(200);
  assert.equal(attrappe.zustand().schema, 2, 'a pitch edit leaves the kit at schema 2');
  assert.ok(posts(attrappe, '/rack/pad_einstellen').every((x) => Object.keys(x.koerper).every((k) => ['strom', 'note', 'halbton'].includes(k))), 'only the pitch key is sent');
  // the cutoff knob rests at OPEN (its top); a drag down sets a number
  assert.equal(await s.w(`document.querySelector('#deck-c.gross .rack-knoepfe .kl[data-pfad$="/cutoff"] .kl-wert').textContent`), 'OPEN');
  const n0 = posts(attrappe, '/rack/pad_einstellen').length;
  await s.b.ziehe(`#deck-c.gross .rack-knoepfe .kl[data-pfad$="/cutoff"] .knopf`, 0, 60, 30);
  for (let i = 0; i < 100 && posts(attrappe, '/rack/pad_einstellen').length === n0; i++) await warte(20);
  await warte(250);
  const ps = posts(attrappe, '/rack/pad_einstellen').slice(n0).filter((x) => 'cutoff' in x.koerper);
  assert.ok(ps.length >= 1 && typeof ps.at(-1).koerper.cutoff === 'number' && ps.at(-1).koerper.cutoff < 20000, `the cutoff went down: ${JSON.stringify(ps.at(-1)?.koerper)}`);
  assert.ok(ps.every((x) => x.koerper.note === note && x.koerper.strom === 1));
  assert.equal(attrappe.zustand().schema, 3, 'a schema 3 key makes the kit schema 3');
  assert.doesNotMatch(await s.w(`document.querySelector('#deck-c.gross .rack-knoepfe .kl[data-pfad$="/cutoff"] .kl-wert').textContent`), /OPEN/);
  // the slope chips
  await s.b.klick('#deck-c.gross .rack-gruppe-filter .rack-typ .chip:nth-child(2)');
  for (let i = 0; i < 100 && !posts(attrappe, '/rack/pad_einstellen').some((x) => x.koerper.ftype === 'ladder'); i++) await warte(20);
  assert.ok(posts(attrappe, '/rack/pad_einstellen').some((x) => x.koerper.ftype === 'ladder'), 'LADDER sends ftype ladder');
  await s.b.klick('#deck-c.gross .rack-gruppe-filter .rack-typ .chip:nth-child(1)');
  for (let i = 0; i < 100 && !posts(attrappe, '/rack/pad_einstellen').some((x) => x.koerper.ftype === null); i++) await warte(20);
  assert.ok(posts(attrappe, '/rack/pad_einstellen').some((x) => x.koerper.ftype === null), 'the default slope removes the key');
  // the rest readouts are what the core plays for an absent key: 1 octave of filter envelope, full sustain (no decay set)
  assert.equal(await s.w(`document.querySelector('#deck-c.gross .rack-knoepfe .kl[data-pfad$="/lpenv"] .kl-wert').textContent`), '1.00 oct');
  assert.equal(await s.w(`document.querySelector('#deck-c.gross .rack-knoepfe .kl[data-pfad$="/sustain"] .kl-wert').textContent`), '100 %');
  assert.deepEqual(fehler(s), [], 'no console errors');
});

test('W2-G: the send knobs are live and name the graph on their channel (kein_graph while none is loaded); the gain reads in dB, the pan reads L / C / R', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s, attrappe } = await seite(t);
  await gross(s);
  await bis(s, `document.querySelectorAll('#deck-c.gross .rack-sendzeile').length === 2`);
  await bis(s, `/plate_reverb/.test(document.querySelector('#deck-c.gross .rack-sendinfo').textContent)`);
  const m = await s.w(`(() => {
    const k = (x) => document.querySelector('#deck-c.gross .rack-knoepfe .kl[data-pfad$="/' + x + '"]');
    return { info: document.querySelector('#deck-c.gross .rack-sendinfo').textContent, room: k('room').querySelector('.knopf').classList.contains('gesperrt'),
      delay: k('delay').querySelector('.knopf').classList.contains('gesperrt'), pan: k('pan').querySelector('.knopf').classList.contains('gesperrt'), cutoff: k('cutoff').querySelector('.knopf').classList.contains('gesperrt'),
      grund: k('room').title, gain: k('gain').querySelector('.kl-wert').textContent, panText: k('pan').querySelector('.kl-wert').textContent, crush: k('crush').querySelector('.kl-wert').textContent,
      decay: k('decay').querySelector('.kl-wert').textContent };
  })()`);
  assert.deepEqual([m.room, m.delay, m.pan, m.cutoff], [false, false, false, false], 'no knob is disabled');
  assert.doesNotMatch(m.grund, /Deaf/, 'a live send has no deaf reason');
  assert.match(m.info, /fx\/3: plate_reverb/);
  assert.match(m.info, /fx\/4: tape_echo/);
  assert.deepEqual([m.gain, m.panText, m.crush, m.decay], ['0.0 dB', 'C', 'OFF', 'OFF']);
  // both channels have a graph here, so no line carries a reason
  assert.equal(await s.w(`document.querySelectorAll('#deck-c.gross .rack-sendzeile[data-grund]').length`), 0);
  // a key on the send knob reaches the page server like on any other knob
  const n0 = posts(attrappe, '/rack/pad_einstellen').length;
  await s.w(`(() => { const k = document.querySelector('#deck-c.gross .rack-knoepfe .kl[data-pfad$="/room"] .knopf'); k.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); })()`);
  for (let i = 0; i < 100 && posts(attrappe, '/rack/pad_einstellen').length === n0; i++) await warte(20);
  assert.ok(posts(attrappe, '/rack/pad_einstellen').some((x) => typeof x.koerper.room === 'number'), 'a live send knob sends room');
  assert.deepEqual(fehler(s), [], 'no console errors');
});

test('W2-G: a send whose channel has no graph carries the reason kein_graph, the other one does not', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s } = await seite(t, { geladen: { 'fx/3': 'plate_reverb' } });
  await gross(s);
  await bis(s, `document.querySelectorAll('#deck-c.gross .rack-sendzeile').length === 2`);
  await bis(s, `document.querySelector('#deck-c.gross .rack-sendzeile[data-grund]')`);
  const m = await s.w(`[...document.querySelectorAll('#deck-c.gross .rack-sendzeile')].map((z) => [z.textContent, z.dataset.grund ?? null, /kein_graph/.test(z.title)])`);
  assert.deepEqual(m, [['fx/3: plate_reverb', null, false], ['fx/4: no graph', 'kein_graph', true]]);
  assert.deepEqual(fehler(s), [], 'no console errors');
});

test('HOLD of the selected pad is on the screen without scrolling at 1920 x 1080, beside the pad name; the pads keep their size', { skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  const { s } = await seite(t);
  await gross(s);
  await warte(250);
  const m = await s.w(`(() => {
    const r = document.querySelector('#deck-c.gross .rack'), h = r.querySelector('.rack-halten'), x = h.getBoundingClientRect();
    const treffer = document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2);
    return { seen: treffer === h || h.contains(treffer), bottom: x.bottom, inner: innerHeight, pad: r.querySelector('.rack-grid > .pad').getBoundingClientRect().height,
      beside: !!h.closest('.rack-detail') };
  })()`);
  assert.ok(m.seen && m.bottom <= m.inner, `HOLD is visible: ${JSON.stringify(m)}`);
  assert.ok(m.beside, 'HOLD sits with the name of the selected pad');
  assert.equal(Math.round(m.pad), 36, 'the pads are as high as before');
});

test('W2-E: every group is visible at 1280, 1920 and 2560 wide, in the column, without a horizontal scroll',{ skip: CHROME ? false : 'no Chrome on this machine' }, async (t) => {
  for (const [breite, hoehe] of [[1280, 800], [1920, 1080], [2560, 1440]]) {
    const { s } = await seite(t, { breite, hoehe });
    await gross(s);
    await warte(250);
    const m = await s.w(`(() => {
      const r = document.querySelector('#deck-c.gross .rack'), sp = r.closest('.instanz'), c = sp.getBoundingClientRect();
      const g = [...r.querySelectorAll('.rack-gruppe')].map((e) => { const b = e.getBoundingClientRect(); return [e.dataset.gruppe, b.width > 0 && b.height > 0, Math.round(b.right - c.right)]; });
      const raus = [...r.querySelectorAll('.rack-gruppe .kl, .rack-gruppe .chip')].filter((e) => { const x = e.getBoundingClientRect(); return x.width > 0 && (x.right > c.right + 1 || x.left < c.left - 1); }).length;
      return { g, raus, hscroll: sp.scrollWidth - sp.clientWidth };
    })()`);
    assert.deepEqual(m.g.map(([n]) => n), ['source', 'filter', 'drive', 'amp', 'pansend', 'choke']);
    assert.ok(m.g.every(([, sichtbar]) => sichtbar), `${breite}: every group has a size`);
    assert.equal(m.raus, 0, `${breite}: ${m.raus} controls stick out of the column`);
    assert.ok(m.hscroll <= 1, `${breite}: the column scrolls sideways by ${m.hscroll} px`);
  }
});
