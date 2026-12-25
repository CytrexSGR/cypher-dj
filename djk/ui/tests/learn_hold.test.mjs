// Learn, held controls: a graph knob whose panel control is a hold switch (fx-mangler) takes a pad or a button as "on while it is down", not as
// a knob value and not as a toggle. The page server sees it from the panel of the graph on the channel and writes `hold` into the learn table.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern } from './support/proj_stack.mjs';
import { innen } from './support/inside.mjs';

const BK = path.resolve(import.meta.dirname, '../../instruments/modular_dsp');

/** A graph folder holding fx-mangler as djk-start would install it. */
function graphen(t) {
  const bk = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-hold-bk-'));
  fs.mkdirSync(path.join(bk, 'panels'));
  fs.copyFileSync(path.join(BK, 'demos', 'fx-mangler.json'), path.join(bk, 'fx-mangler.json'));
  fs.copyFileSync(path.join(BK, 'paneele', 'fx-mangler.json'), path.join(bk, 'panels', 'fx-mangler.json'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; fs.rmSync(bk, { recursive: true, force: true }); });
}

async function aufbau(t) {
  graphen(t);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-hold-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller');
  const s = await stapel(t, { geraete: { konfigPfad, kantenPfad: path.join(d, 'kanten'), cacheMs: 0 }, lernen: { ordner, geraeteKonfig: konfigPfad } });
  await ruf(s.url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  // The server asks the core for its graphs on first contact; an answer that arrives after our report would clear it again (seen under load).
  for (const t0 = Date.now(); s.o.graphenVomKernMs === null && Date.now() - t0 < 20000; ) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 300));
  innen(s.o).vomKern('/e/graph', { kanal: 'deck/1', name: 'fx-mangler' });
  const datei = () => JSON.parse(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8')).eintraege;
  return { ...s, datei };
}

test('a pad on a hold switch of the panel is written as taste with hold; other knobs still refuse a note', async (t) => {
  const { url, datei } = await aufbau(t);
  // knob 12 of fx-mangler is Hold Repeat
  const ja = await ruf(url, 'POST', '/lernen/setzen', { pfad: 'deck/1/bk/12', platz: 1, kanal: 10, nr: 36, typ: 'note' });
  assert.equal(ja.code, 200, JSON.stringify(ja.j));
  assert.deepEqual(datei(), [{ nachricht: { typ: 'note', kanal: 10, nr: 36 }, ziel: 'deck/1/bk/12', art: 'taste', hold: true }]);
  assert.equal(ja.j.zuordnungen[0].hold, true);
  // a button (CC) is held the same way
  await ruf(url, 'POST', '/lernen/setzen', { pfad: 'deck/1/bk/13', platz: 1, kanal: 10, nr: 37 });
  assert.deepEqual(datei().find((e) => e.ziel === 'deck/1/bk/13'), { nachricht: { typ: 'cc', kanal: 10, nr: 37 }, ziel: 'deck/1/bk/13', art: 'taste', hold: true });
  // Size (knob 2) is a knob: a note has no value for it
  const nein = await ruf(url, 'POST', '/lernen/setzen', { pfad: 'deck/1/bk/2', platz: 1, kanal: 10, nr: 38, typ: 'note' });
  assert.deepEqual([nein.code, nein.j.fehler], [400, 'argument_ungueltig']);
  // a switch of the desk can be asked to be held
  const kill = await ruf(url, 'POST', '/lernen/setzen', { pfad: 'deck/1/kill/tief', platz: 1, kanal: 10, nr: 39, typ: 'note', hold: true });
  assert.equal(kill.code, 200, JSON.stringify(kill.j));
  assert.deepEqual(datei().find((e) => e.ziel === 'deck/1/kill/tief'), { nachricht: { typ: 'note', kanal: 10, nr: 39 }, ziel: 'deck/1/kill/tief', art: 'taste', hold: true });
});

test('the target list offers a hold switch to pads and buttons (a pad tile takes switches and actions only)', async (t) => {
  const { url } = await aufbau(t);
  const r = await ruf(url, 'GET', '/register/ziele?prefix=deck/1/bk');
  const art = (n) => r.j.ziele.find((z) => z.pfad === `deck/1/bk/${n}`)?.art;
  for (const n of [11, 12, 13, 14, 15, 16]) assert.equal(art(n), 'schalter', `deck/1/bk/${n}`);
  assert.equal(art(2), 'regler', 'Size stays a knob');
  assert.equal(art(17), 'regler', 'a step stays a knob');
  // what the picker of a pad tile in CONTROLLERS lists (register_view.js): switches and actions, here found by the word "hold"
  const { zielZeilen } = await import('../public/register_view.js');
  const alle = (await ruf(url, 'GET', '/register/ziele?prefix=')).j.ziele;
  const zeilen = zielZeilen(alle, { kanten: [], geraete: [] }, { arten: ['schalter', 'aktion'], filter: 'hold repeat', namenlose: false });
  assert.ok(zeilen.some((z) => z.pfad === 'deck/1/bk/12' && z.lernbar), JSON.stringify(zeilen.slice(0, 4)));
});

test('the capture of a hold switch writes a held button, and an entry keeps hold when another one is learned', async (t) => {
  const { o, url, log, datei } = await aufbau(t);
  assert.equal((await ruf(url, 'POST', '/lernen', { pfad: 'deck/1/bk/11' })).code, 200);
  const arm = anKern(log, '/k/lernen').filter((z) => z.felder.an === 2).at(-1);   // a hold switch also takes a pad
  innen(o).vomKern('/e/gelernt', { id: arm.felder.id, quelle: 1, kanal: 1, nr: 80, wert: 127, belegt: 0 });
  for (const t0 = Date.now(); Date.now() - t0 < 30000; ) {
    if ((await ruf(url, 'GET', '/lernen')).j.zuordnungen.length) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.deepEqual(datei(), [{ nachricht: { typ: 'cc', kanal: 1, nr: 80 }, ziel: 'deck/1/bk/11', art: 'taste', hold: true }]);
  await ruf(url, 'POST', '/lernen/setzen', { pfad: 'deck/1/filter', platz: 1, kanal: 1, nr: 81 });
  assert.equal(datei().find((e) => e.ziel === 'deck/1/bk/11').hold, true);
});
