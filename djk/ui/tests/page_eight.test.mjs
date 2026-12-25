// The DJ page at eight places and the loop player place (plan U3), against the pult table of the branch: two banks in the same four fields, the chips
// of the hidden bank, the player band, the type keys per place kind, and no overlap or cut-off control with the library open. Headless Chrome
// (check/cdp.mjs) against the page mock on free ports, the fixed moment M8 (check/page_moments.mjs). Screenshots: set U3_BILDER to a folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { starteSeite, bis, sei } from '../check/page_mock.mjs';
import { momentSkript } from '../check/page_moments.mjs';
import { pultPlaceIds, pultContainerPfad, pultBusPfad, pultPageBanks, pultPlayerBand, pultContainerPlayer, pultFixedPlaces } from '../public/pult.js';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const bilder = process.env.U3_BILDER ?? null;
const PRUEFUNG = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'check', 'layout_check.js'), 'utf8');
const [VORN, HINTEN] = pultPageBanks;
const ALLE = pultPageBanks.flat();
const bild = async (s, name) => { if (bilder) await s.b.bild(path.join(bilder, `${name}.png`)); };
const zug = (p) => `.zug[data-kanalzug="${pultContainerPfad[p - 1]}"]`;
const kopf = (p) => `.platzkopf[data-platz-kopf="${p}"]`;

// Shows M8 and runs f(s). Failed requests are collected from the network events.
async function mitSeite(f, { breite = 2560, hoehe = 1440 } = {}) {
  const s = await starteSeite({ breite, hoehe });
  try {
    await s.b.sende('Network.enable');
    await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: momentSkript('M8') });
    await s.b.oeffne(s.url);
    await zeigt(s);
    await f(s);
  } finally { await s.stoppe(); }
}
const zeigt = async (s) => {
  const ok = await bis(s, `document.querySelector('.deck[data-deck="2"] [data-status]')?.textContent === 'PLAYING' && !!document.querySelector('#pult [data-platz="${HINTEN[0]}"]:not(.platzkopf)')`, (v) => v === true, 20000);
  assert.equal(ok, true, 'the moment M8 shows');
};
const sichtbar = (s, sel) => s.w(`(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return !!r && r.width > 0 && r.height > 0; })()`);
const FELDER = `localStorage.getItem('djk-place-fields')`;
const bankWahl = async (s, n) => { await s.b.klick(`[data-bank-taste="${n}"]`); await bis(s, `${FELDER} ?? '${JSON.stringify(VORN)}'`, (v) => v === JSON.stringify(pultPageBanks[n])); };
const libZu = async (s, zu) => { if ((await s.w(`document.body.classList.contains('lib-zu')`)) !== zu) await s.b.klick('#schublade'); await sei(s, `document.body.classList.contains('lib-zu')`, zu, 'library'); };
const ruhe = () => new Promise((r) => setTimeout(r, 400));

test('no console error and no failed request while M8 shows', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    await ruhe();
    // The mock serves no route of the page server but the few the moment answers: its 404 for another route says nothing about the page. A file of the
    // page that is missing (a path with an extension), an exception, any other console error, a failed load and every socket do.
    const attrappe404 = (url) => !/\.[a-z0-9]+$/i.test(new URL(url).pathname);
    assert.deepEqual(s.b.konsole.filter((k) => (k.typ === 'error' || k.typ === 'exception') && !(k.url && /status of 404/.test(k.text) && attrappe404(k.url))).map((k) => `${k.text} ${k.url ?? ''}`), []);
    const kaputt = s.b.ereignisse.filter((e) => e.method === 'Network.loadingFailed' && !e.params.canceled).map((e) => e.params.errorText)
      .concat(s.b.ereignisse.filter((e) => e.method === 'Network.responseReceived' && e.params.response.status >= 400 && !(e.params.response.status === 404 && attrappe404(e.params.response.url))).map((e) => `${e.params.response.status} ${e.params.response.url}`))
      .concat(s.b.ereignisse.filter((e) => e.method === 'Network.webSocketCreated').map((e) => `socket ${e.params.url}`));
    assert.deepEqual(kaputt, []);
  });
});

test('bank row, chips with type and meter, the fields follow the bank, a reload keeps it', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    const zeile = `[...document.querySelectorAll('[data-bank-taste]')].map((b) => b.textContent)`;
    await sei(s, zeile, [`${pultPlaceIds[VORN[0] - 1]} - ${pultPlaceIds[VORN.at(-1) - 1]}`, `${pultPlaceIds[HINTEN[0] - 1]} - ${pultPlaceIds[HINTEN.at(-1) - 1]}`], 'bank keys');
    const chips = `[...document.querySelectorAll('[data-bank-chip]')].map((c) => [c.querySelector('b').textContent, c.querySelector('[data-bank-typ]').textContent, !!c.querySelector('.meter.waagrecht[data-kanal] > i'), c.classList.contains('dim')])`;
    await sei(s, chips, [['E', 'machine', true, false], ['F', 'machine', true, false], ['G', 'SEQ', true, false], ['H', 'empty', true, true]], 'chips of the hidden bank');
    assert.ok(await bis(s, `parseFloat(document.querySelector('[data-bank-chip="${HINTEN[0]}"] .meter > i').style.width || '0')`, (v) => v > 0), 'the chip meter takes the level of its strip');
    for (const [bank, gezeigt, versteckt] of [[1, HINTEN, VORN], [0, VORN, HINTEN]]) {
      await bankWahl(s, bank);
      for (const p of gezeigt) {
        for (const sel of [kopf(p), zug(p)]) assert.equal(await sichtbar(s, sel), true, `${sel} is shown`);
        assert.equal(await sichtbar(s, `#pult [data-platz="${p}"]:not(.platzkopf)`), true, `body of place ${p}`);
        assert.ok(await s.w(`document.querySelector('${zug(p)} .zugname').textContent.startsWith('${pultPlaceIds[p - 1]} ')`), `strip head of ${p}`);
      }
      for (const p of versteckt) for (const sel of [kopf(p), zug(p)]) assert.equal(await sichtbar(s, sel), false, `${sel} is hidden`);
      assert.deepEqual(await s.w(`[...document.querySelectorAll('[data-bank-chip] b')].map((b) => b.textContent)`), versteckt.map((p) => pultPlaceIds[p - 1]));
    }
    await bankWahl(s, 1);
    await s.b.oeffne(s.url);
    await zeigt(s);
    assert.equal(await sichtbar(s, zug(HINTEN[0])), true, 'the stored bank after a reload');
    assert.equal(await sichtbar(s, zug(VORN[0])), false);
  });
});

test('strips beside the middle column; hidden strips stay in the page and take controller values', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    const links = (sel) => s.w(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top }; })()`);
    const kappe = (p) => s.w(`parseFloat(document.querySelector('${zug(p)} .regler.senkrecht .kappe').style.bottom)`);
    await s.w(`window.__ereignis('/e/regler', { pfad: '${pultContainerPfad[HINTEN[0] - 1]}/fader', wert: -60 })`);
    const unten = await bis(s, `parseFloat(document.querySelector('${zug(HINTEN[0])} .regler.senkrecht .kappe').style.bottom)`, (v) => v < 20);
    assert.equal(await s.w(`!!document.querySelector('${zug(HINTEN[0])}')`), true);
    await s.w(`window.__ereignis('/e/regler', { pfad: '${pultContainerPfad[HINTEN[0] - 1]}/fader', wert: 0 })`);
    const oben = await bis(s, `parseFloat(document.querySelector('${zug(HINTEN[0])} .regler.senkrecht .kappe').style.bottom)`, (v) => v > unten);
    assert.ok(oben > unten, `the hidden fader moved (${unten} -> ${oben})`);
    await bankWahl(s, 1);
    assert.equal(await kappe(HINTEN[0]), oben, 'it shows when the bank switches');
    const master = await links('#mischer .mitte');
    for (const [p, seite] of [[HINTEN[0], 'l'], [HINTEN[1], 'r'], [HINTEN[2], 'l'], [HINTEN[3], 'r']]) {
      const z = await links(zug(p)), k = await links(kopf(p));
      if (seite === 'l') assert.ok(z.r <= master.l && k.r <= z.l, `place ${p}: head, strip, middle`);
      else assert.ok(z.l >= master.r && k.l >= z.r, `place ${p}: middle, strip, head`);
    }
  });
});

test('the band: loop player, its strip in the colour of the loops place, the bus strips at its right; no strip loses its record row', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    const [l] = pultPlayerBand;
    assert.equal(await sichtbar(s, '#playerband #loop-player'), true);
    assert.equal(await s.w(`getComputedStyle(document.querySelector('${zug(l)}')).borderTopColor`), await s.w(`(() => { const e = document.createElement('i'); e.style.color = 'var(--pl)'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; })()`));
    const x = (sel) => s.w(`document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().left`);
    assert.ok(await x(zug(l)) > await x('#loop-player'));
    for (const bus of pultBusPfad) assert.ok(await x(`.zug[data-kanalzug="${bus}"]`) > await x(zug(l)), `${bus} right of the loops strip`);
    // the record control of a strip (R-P6) lies inside its strip
    for (const sel of [...VORN.map(zug), zug(l), '.mitte']) {
      assert.deepEqual(await s.w(`(() => { const z = document.querySelector('${sel.replace(/'/g, "\\'")}'), r = z.getBoundingClientRect();
        return [...z.querySelectorAll('[data-rec] button')].filter((b) => b.getClientRects().length).filter((b) => { const k = b.getBoundingClientRect(); return k.bottom > r.bottom + 1 || k.right > r.right + 1; }).length; })()`), 0, sel);
    }
  });
});

test('the LOAD keys of the library name places by letter', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    const letters = ALLE.filter((n) => pultContainerPlayer[n - 1] !== null).map((n) => pultPlaceIds[n - 1]);
    const keys = `[...new Set([...document.querySelectorAll('#bestand button.laden[data-deck]')].map((b) => b.textContent))]`;
    await sei(s, keys, letters.map((l) => `LOAD ${l}`), 'LOAD keys');
  });
});

test('the header stays one row at 2560 px; no key text of the COLOR block is cut off', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    await ruhe();
    const zeilen = await s.w(`(() => { const mitten = [...document.querySelectorAll('#kopf button, #kopf output')].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; });
      return Math.round(Math.max(...mitten) - Math.min(...mitten)); })()`);
    assert.ok(zeilen < 30, `the header controls span ${zeilen} px`);
    // the width of the text itself against the box of its key (scrollWidth also counts the enlarged hit areas)
    assert.deepEqual(await s.w(`[...document.querySelectorAll('#fxmitte button')].filter((b) => { if (!b.getClientRects().length) return false; const r = document.createRange(); r.selectNodeContents(b);
      return r.getBoundingClientRect().width > b.clientWidth + 0.5; }).map((b) => b.textContent)`), []);
  });
});

test('type keys follow the place kind; the loops place has none', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    const tasten = (p) => s.w(`[...document.querySelectorAll('${kopf(p)} [data-platz-typ]')].map((b) => [b.dataset.platzTyp, b.disabled, b.title])`);
    const halter = VORN[2];   // the Strudel module of M8 is in place C
    for (const p of ALLE) {
      const t = await tasten(p);
      assert.equal(t.some(([typ]) => typ === 'loops'), false, `no LOOPS key at place ${p}`);
      const von = Object.fromEntries(t.map(([typ, aus, titel]) => [typ, { aus, titel }]));
      const ohnePlayer = pultContainerPlayer[p - 1] === null;   // a module place has no file player: the server refuses track and stems there
      assert.deepEqual(t.map(([typ]) => typ), ohnePlayer ? ['leer', 'strudel', 'seq', 'maschine', 'input'] : ['leer', 'track', 'strudel', 'seq', 'stems', 'maschine', 'input'], `keys of place ${p}`);
      assert.equal(von.strudel.aus, p !== halter && true, `STRUDEL at ${p}`);
      if (p !== halter) assert.match(von.strudel.titel, /already shown/);
    }
    for (const p of pultFixedPlaces) assert.deepEqual(await tasten(p), [], 'the loops place has no picker');
    assert.deepEqual(await s.w(`[...document.querySelectorAll('#colorziel option')].map((o) => o.value)`), ['', ...pultContainerPfad, ...pultBusPfad]);
    assert.deepEqual(await s.w(`[...document.querySelectorAll('#colorziel option')].map((o) => o.textContent)`), ['ALL', ...pultPlaceIds, ...pultBusPfad.map((b) => `BUS ${b.split('/')[1]}`)]);
  });
});

test('a track or module drag over a module place finds no drop target', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    for (const p of ALLE.filter((n) => pultContainerPlayer[n - 1] === null)) {
      assert.deepEqual(await s.w(`(() => { const z = [...document.querySelectorAll('#pult [data-platz="${p}"], #pult [data-platz="${p}"] *, ${zug(p)}, ${zug(p)} *')];
        return ['application/x-djk-loopquelle', 'application/x-djk-clip'].flatMap((typ) => z.filter((e) => { const dt = new DataTransfer(); dt.setData(typ, '{}');
          return !e.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); }).map((e) => typ + ' ' + e.className)); })()`), [], `place ${p}`);
    }
  });
});

test('an empty place keeps its row: a dashed box under its head, the heads of a row on one line', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    const oben = (p) => s.w(`Math.round(document.querySelector('${kopf(p)}').getBoundingClientRect().top)`);
    for (const [bank, plaetze] of pultPageBanks.entries()) {
      await bankWahl(s, bank);
      await ruhe();
      const [a, b, c, d] = plaetze;
      assert.equal(await oben(a), await oben(b), `heads of places ${a} and ${b}`);
      assert.equal(await oben(c), await oben(d), `heads of places ${c} and ${d}`);
    }
    for (const [bank, p, worte] of [[0, VORN[3], /pick a type above: track, Strudel, SEQ, stems, machine/], [1, HINTEN[3], /pick a type above: Strudel, SEQ, machine/]]) {
      await bankWahl(s, bank);
      await ruhe();
      const box = `#pult .platzleer[data-platz="${p}"]`;
      assert.equal(await sichtbar(s, box), true, `box of place ${p}`);
      assert.match(await s.w(`document.querySelector('${box}').textContent`), worte);
      assert.equal(await s.w(`getComputedStyle(document.querySelector('${box} .platzleer-rahmen')).borderStyle`), 'dashed');
    }
  });
});

test('the Strudel body shows the letter and colour of the place that holds it', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    await sei(s, `document.querySelector('#deck-c .buchstabe').textContent`, pultPlaceIds[VORN[2] - 1], 'letter at C');
    const p = HINTEN[1];
    await s.w(`(() => { const f = window.fetch; window.fetch = async (u, o) => { if (String(u).endsWith('/lage')) { const j = await (await f(u, o)).json();
      j.plaetze = j.plaetze.map((x, i) => (i === ${VORN[2] - 1} ? { typ: 'leer' } : i === ${p - 1} ? { typ: 'strudel', gruppe: 'g-strudel' } : x)); return new Response(JSON.stringify(j)); } return f(u, o); }; })()`);
    await s.w(`window.__ereignis('proj', { slug: 'live', rev: 2 })`);
    await sei(s, `document.querySelector('#deck-c .buchstabe').textContent`, pultPlaceIds[p - 1], 'letter after the move');
    await bankWahl(s, 1);
    assert.equal(await s.w(`document.querySelector('#deck-c').style.getPropertyValue('--farbe')`), 'var(--p6)');
  });
});

// A control of the pult is cut off when it lies outside its own strip, column or band (they clip), or outside the page's scroll area.
const ABGESCHNITTEN = `(() => { const aus = [];
  for (const z of document.querySelectorAll('#pult .zug, #pult .mitte, #pult .fxmitte, #pult .xfader, #pult .bankzeile, #pult .playerband')) {
    if (!z.getClientRects().length) continue;
    const r = z.getBoundingClientRect();
    for (const k of z.querySelectorAll('button, .knopf, .regler, select, input, .meter')) {
      if (k.closest('.zellen, .ld-szenenzeilen')) continue;   // the rows of the loop player scroll inside their box (the player page test looks at them)
      const b = k.getBoundingClientRect(); if (!b.width && !b.height) { if (getComputedStyle(k).display !== 'none') continue; continue; }
      if (b.top < r.top - 1 || b.bottom > r.bottom + 1 || b.left < r.left - 1 || b.right > r.right + 1) aus.push((z.dataset.kanalzug ?? z.id ?? z.className) + ': ' + (k.dataset.pfad ?? k.dataset.teil ?? k.textContent.trim() ?? k.className) + ' by ' + [b.top - r.top, b.bottom - r.bottom, b.left - r.left, b.right - r.right].map(Math.round));
      else if (k.matches('.regler.senkrecht') && b.height < 24) aus.push((z.dataset.kanalzug ?? z.className) + ': fader ' + Math.round(b.height) + ' px high');
    }
  }
  return aus; })()`;
// Blocks of the page grid that must not run into each other.
const UEBERLAPPT = `(() => { const z = [...document.querySelectorAll('#pult .zug, #pult .mitte, #pult .fxmitte, #pult .xfader, #pult .bankzeile, #pult #loop-player, #pult .platzkopf, #pult [data-platz]:not(.platzkopf)')]
    .filter((e) => e.getClientRects().length);
  const aus = []; for (let i = 0; i < z.length; i++) for (let j = i + 1; j < z.length; j++) { if (z[i].contains(z[j]) || z[j].contains(z[i])) continue;
    const a = z[i].getBoundingClientRect(), b = z[j].getBoundingClientRect();
    if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) aus.push((z[i].dataset.kanalzug ?? z[i].className) + ' / ' + (z[j].dataset.kanalzug ?? z[j].className)); }
  return aus; })()`;

for (const [breite, hoehe] of [[2560, 1440], [1920, 1080]]) {
  test(`no overlap and no cut-off control at ${breite} x ${hoehe}, library open and closed, both banks`, { skip: !CHROME && 'no Chrome' }, async () => {
    await mitSeite(async (s) => {
      for (const zu of [false, true]) {
        await libZu(s, zu);
        for (const bank of [0, 1]) {
          await bankWahl(s, bank);
          await ruhe();
          const wo = `bank ${bank}, library ${zu ? 'closed' : 'open'}`;
          await bild(s, `m8-${breite}-bank${bank}-lib-${zu ? 'closed' : 'open'}`);
          assert.deepEqual(await s.w(UEBERLAPPT), [], `overlap, ${wo}`);
          assert.deepEqual(await s.w(ABGESCHNITTEN), [], `cut off, ${wo}`);
          if (hoehe >= 1440) assert.equal(await s.w(`(() => { const p = document.querySelector('#pult'); return p.scrollHeight - p.clientHeight; })()`), 0, `no vertical scroll, ${wo}`);
          assert.deepEqual((await s.w(`(() => { ${PRUEFUNG}; return layoutPruefung(document, {}); })()`)).ueberlappt, [], `audit overlap, ${wo}`);
        }
      }
    }, { breite, hoehe });
  });
}

test('a fader drag survives a bank switch by a chip, and switching re-parents nothing', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    await s.w(`window.__eltern = new Map([...document.querySelectorAll('#pult .zug, #pult .zug *')].map((e) => [e, e.parentElement])), window.__posts = [], 0`);
    const fader = `${zug(VORN[0])} .regler.senkrecht`;
    const m = await s.b.mitte(fader);
    await s.b.maus('mouseMoved', m.x, m.y, { buttons: 0 });
    await s.b.maus('mousePressed', m.x, m.y);
    await s.b.maus('mouseMoved', m.x, m.y - 10);
    assert.equal(await s.w(`document.querySelector('${fader}').classList.contains('gegriffen')`), true, 'the drag runs');
    await s.w(`document.querySelector('[data-bank-chip]').click(), 0`);   // the chip, while the mouse holds the fader
    await bis(s, FELDER, (v) => v === JSON.stringify([HINTEN[0], ...VORN.slice(1)]));
    assert.equal(await s.w(`document.querySelector('${fader}').classList.contains('gegriffen')`), true, 'the drag still runs after the switch');
    const vorher = await s.w(`document.querySelector('${fader} .kappe').style.bottom`);
    await s.b.maus('mouseMoved', m.x, m.y - 60);
    await bis(s, `document.querySelector('${fader} .kappe').style.bottom`, (v) => v !== vorher);
    assert.notEqual(await s.w(`document.querySelector('${fader} .kappe').style.bottom`), vorher, 'the fader still follows the pointer');
    await s.b.maus('mouseReleased', m.x, m.y - 60);
    assert.deepEqual(await s.w(`[...window.__eltern].filter(([e, p]) => e.parentElement !== p).length`), 0, 'no strip and no control of a strip moved');
  });
});

// The STUDIO key opens the workbench (body.werkbank), which covers the desk: there are no fields in that view. The bank stays as chosen.
test('the Studio view covers the desk; back in the DJ view the chosen bank shows', { skip: !CHROME && 'no Chrome' }, async () => {
  await mitSeite(async (s) => {
    await bankWahl(s, 1);
    await s.b.klick('[data-ansicht="werkbank"]');
    await sei(s, `document.body.classList.contains('werkbank')`, true, 'studio view');
    await ruhe();
    await bild(s, 'studio');
    assert.equal(await sichtbar(s, '#pult'), false);
    await s.b.klick('[data-ansicht="dj"]');
    await sei(s, `document.body.classList.contains('werkbank')`, false, 'DJ view');
    assert.equal(await sichtbar(s, zug(HINTEN[0])), true);
    assert.equal(await sichtbar(s, zug(VORN[0])), false);
  });
});
