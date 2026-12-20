// W1-E: a one-shot of the library, dragged with the real HTML5 drag of Chrome from a library row onto a pad cell, posts the sha and the note to
// POST /rack/pad_setzen (the route of W1-C, answered here by a script in the page), and the rack kit event follows. The pad grid of W1-D does not exist
// in this task: the test builds cells with `data-note` (the contract of bindePadRaster) over the real page. The page runs against the project stub
// (check/page_mock.mjs). Without google-chrome the test is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis } from '../check/page_mock.mjs';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const SHA = 'ab'.repeat(32);
const SHA2 = 'cd'.repeat(32);
// the page: /rack/pad_setzen is answered by the script (a refusal when `window.__nein` is set), /kits and /kits/klaenge answer a small kit that grows with each accepted drop
const VORHER = `(() => {
  const f = window.fetch.bind(window);
  const json = (j, status = 200) => Promise.resolve(new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } }));
  window.__posts = []; window.__kit = []; window.__nein = null;
  window.__klaenge = [{ note: 36, name: 'bd:0' }, { note: 42, name: 'hh:0' }, { note: 43, name: 'hh:1' }, { note: 44, name: 'hh:2' }];
  window.fetch = (u, o = {}) => {
    const w = String(u).replace(location.origin, '');
    if (w === '/rack/pad_setzen') {
      const k = JSON.parse(o.body); window.__posts.push(k);
      if (window.__nein) return json({ ok: false, grund: window.__nein, text: 'The kit has no free pad', fehler: window.__nein }, 409);
      window.__klaenge = [...window.__klaenge, { note: k.note, name: 'hh:3' }];
      return json({ ok: true, note: k.note, name: 'hh:3', fassung: null });
    }
    if (w === '/kits') return json({ kits: [{ name: 'battery', quelle: 'global' }] });
    if (w.startsWith('/kits/klaenge')) return json({ name: 'battery', klaenge: window.__klaenge });
    if (w.startsWith('/strudel?strom=1')) return json({ text: 's("hh*4")', von: 'cypher', zeit: Date.now() - 60000, bezeichnung: null, ziel: 'kit:battery', autonom: true,
      status: { nr: 4, ab_beat: 40592, fehler: null, taub: [], taub_muster: 4, taub_gruende: {}, noten: 'kit', zeit: Date.now(), unbekannt: ['nope'], unbekannt_muster: 4 } });
    return f(u, o);
  };
})();`;
const EINE = (art, sha, extra = '') => `{ typ: '${art}', sha: '${sha}', name: 'Hat ${art}', instrument: 'hat', pfad_da: true, dauer_s: 0.2, nur_live: false, favorit: false ${extra} }`;
// the fixture: a library table (the rows of the LIBRARY list), a row of the browser section, and 16 pad cells (notes 36..51)
const AUFBAU = `(async () => {
  const { stoebernZeile } = await import('/stoebern_tabelle.js');
  const { bauZeile, bibliotheksZeilen } = await import('/browser/sektion_library.js');
  const { bindePadRaster, KIT_EREIGNIS } = await import('/rack/rack_storage.js');
  document.addEventListener(KIT_EREIGNIS, (e) => window.__kit.push(e.detail));
  const huelle = document.createElement('div');
  huelle.id = 'test-huelle';
  huelle.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#222;padding:8px;width:520px';
  const tabelle = document.createElement('table');
  tabelle.id = 'test-tabelle';
  const zeilen = [${EINE('oneshot', SHA)}, ${EINE('loop', SHA2)}, { ...${EINE('oneshot', SHA2)}, pfad_da: false }];
  zeilen.forEach((t, i) => { const tr = stoebernZeile(t, i); tr.id = 'zeile-' + i; tabelle.append(tr); });
  const sektion = document.createElement('div');
  sektion.id = 'test-sektion';
  const host = { holeGet: async () => ({ status: 404, j: null }), holeJson: async () => ({ status: 404, j: null }), melde() {} };
  const bz = bibliotheksZeilen([${EINE('oneshot', SHA)}], 'oneshot')[0];
  const r = bauZeile(bz, host, {}); r.id = 'sektion-zeile'; sektion.append(r);
  const raster = document.createElement('div');
  raster.id = 'test-raster';
  raster.style.cssText = 'display:grid;grid-template-columns:repeat(4,60px);gap:4px;margin-top:8px';
  for (let n = 0; n < 16; n++) { const z = document.createElement('div'); z.className = 'rack-pad'; z.dataset.note = String(36 + n); z.style.cssText = 'height:40px;background:#444'; z.textContent = String(n + 1); raster.append(z); }
  huelle.append(tabelle, sektion, raster);
  document.body.append(huelle);
  window.__meldungen = [];
  bindePadRaster(raster, { zelle: '.rack-pad', strom: () => 1, melde: (t, fehler) => window.__meldungen.push({ t, fehler: !!fehler }) });
  return true;
})()`;

async function seite(t) {
  const s = await starteSeite({ breite: 1280, hoehe: 900 });
  t.after(() => s.stoppe());
  await s.b.sende('Page.addScriptToEvaluateOnNewDocument', { source: VORHER });
  await s.b.oeffne(s.url);
  await bis(s, `!!document.querySelector('#deck-c')`);
  assert.equal(await s.w(AUFBAU), true);
  return s;
}
const mitteVon = (s, sel) => s.w(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const ziehe = async (s, von, nach) => { const m = await mitteVon(s, nach); return s.b.zieheDnD(von, m.x, m.y); };
const T = { skip: CHROME ? false : 'no Chrome on this machine' };
// the drag starts from the actions cell: the row centre can fall into a gap of the unstyled fixture table when a row grows a button

test('a one-shot row of the LIBRARY list dragged onto pad 3 posts the sha and the note, and the kit event follows', T, async (t) => {
  const s = await seite(t);
  assert.equal(await s.w(`document.querySelector('#zeile-0').draggable`), true, 'a one-shot with its file is draggable');
  assert.equal(await ziehe(s, '#zeile-0 td.aktion', '.rack-pad[data-note="39"]'), true, 'the browser started a drag');
  await bis(s, `window.__posts.length > 0`);
  assert.deepEqual(await s.w(`window.__posts`), [{ strom: 1, note: 39, sha: SHA }]);
  await bis(s, `window.__kit.length > 0`);
  assert.deepEqual(await s.w(`window.__kit`), [{ strom: 1, note: 39, name: 'hh:3' }]);
  assert.equal(await s.w(`document.querySelectorAll('.rack-pad.ablage').length`), 0, 'the drop highlight is gone after the drop');
});

test('a row of the browser section (LIBRARY, ONE-SHOTS) drags the same payload', T, async (t) => {
  const s = await seite(t);
  assert.equal(await ziehe(s, '#sektion-zeile', '.rack-pad[data-note="36"]'), true);
  await bis(s, `window.__posts.length > 0`);
  assert.deepEqual(await s.w(`window.__posts`), [{ strom: 1, note: 36, sha: SHA }]);
});

test('a loop, a one-shot whose file is missing, and a drop outside the pads post nothing', T, async (t) => {
  const s = await seite(t);
  assert.equal(await s.w(`document.querySelector('#zeile-2').draggable`), false, 'a one-shot without its file is not draggable');
  await ziehe(s, '#zeile-1 td.aktion', '.rack-pad[data-note="40"]');   // a loop row is a drag source of the loop deck, but carries no one-shot
  await ziehe(s, '#zeile-0 td.aktion', '#test-tabelle');
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(await s.w(`window.__posts`), [], 'a loop on a pad and a one-shot beside the pads post nothing');
});

test('a refusal (kit_voll) shows its text, posts once and sends no kit event', T, async (t) => {
  const s = await seite(t);
  await s.w(`window.__nein = 'kit_voll'`);
  assert.equal(await ziehe(s, '#zeile-0 td.aktion', '.rack-pad[data-note="51"]'), true);
  await bis(s, `window.__meldungen.length > 0`);
  assert.equal((await s.w(`window.__posts`)).length, 1);
  assert.deepEqual(await s.w(`window.__meldungen`), [{ t: 'The kit has no free pad', fehler: true }]);
  assert.deepEqual(await s.w(`window.__kit`), []);
});

test('the chip hh:3 appears in the open large view without reopening it, and an unknown name shows under the editor', T, async (t) => {
  const s = await seite(t);
  await s.w(`document.querySelector('#test-huelle').style.top = '420px'`);
  await bis(s, `!!document.querySelector('#deck-c [data-strudel-gross]')`);
  await s.w(`document.querySelector('#deck-c [data-strudel-gross]').click()`);
  const chips = `[...document.querySelectorAll('#deck-c .instanz[data-strom="1"] .sg-chip')].map((c) => c.textContent)`;
  const vorher = await bis(s, chips, (c) => c.length > 0);
  assert.deepEqual(vorher, ['bd', 'hh:0', 'hh:1', 'hh:2']);
  assert.equal(await ziehe(s, '#zeile-0 td.aktion', '.rack-pad[data-note="45"]'), true);
  const nachher = await bis(s, chips, (c) => c.includes('hh:3'));
  assert.deepEqual(nachher, ['bd', 'hh:0', 'hh:1', 'hh:2', 'hh:3']);
  const hinweis = await bis(s, `document.querySelector('#deck-c .instanz[data-strom="1"] .muster-hinweis').textContent`, (x) => x !== '');
  assert.equal(hinweis, 'unknown sound: nope');
  assert.equal(await s.w(`document.querySelector('#deck-c .instanz[data-strom="1"] .muster-hinweis').hidden`), false);
});
