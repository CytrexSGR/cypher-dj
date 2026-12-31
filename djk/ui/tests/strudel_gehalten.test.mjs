// A stream that was silenced keeps its last text in the editor (`gehalten`). That text is nobody's edit: the next pattern from the server must replace it.
// Before 2026-12-30 the field counted as edited after a silence, and what Cypher played next only showed up after TAKE OVER.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const warte = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const q = (w, s) => w.querySelectorAll(s)[0];
const T = (typ, gruppe) => (gruppe ? { typ, gruppe } : { typ });
const LEER = T('leer');
let stand = { text: 's("bd")', status: { nr: 1 }, autonom: true };
let postAntwort = null;
let instanzen, ansicht, inst;

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /strudel': () => ({ j: stand }),
      'POST /strudel': () => postAntwort ?? { j: { ok: true } }, 'POST /strudel/autonom': { j: { ok: true } },
      'GET /lage': () => ({ j: { plaetze: [LEER, LEER, T('strudel', 'g2'), LEER], container: [LEER, LEER, LEER, LEER].map(() => ({ art: 'leer' })) } }),
    },
  });
  const El = attrappe.body.constructor;
  El.prototype.dispatchEvent ??= function dispatchEvent(e) { this.dispatch(e.type); return true; };
  await import('../public/app.js');
  ansicht = await import('../public/slots_view.js');
  inst = await import('../public/instanzen.js');
  instanzen = inst.instanzen;
  await import('../public/strudel_module.js');
  await ansicht.holeLage(); await warte(300);
});

const feld = (n) => q(attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === String(n)), '.muster-feld');
const uebernehmen = (n) => q(attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === String(n)), '.muster-uebernehmen');
const server = async (n, neu) => { stand = { autonom: true, von: 'cypher', ...neu }; await instanzen.get(n).hole(); };

test('silence from outside keeps the text in the field, the next pattern replaces it without TAKE OVER', async () => {
  await server(1, { text: 's("bd")', status: { nr: 1 } });
  await server(1, { text: 'silence', gehalten: 's("bd")', status: { nr: 2 } });
  assert.equal(feld(1).value, 's("bd")', 'the held text stays readable');
  assert.equal(instanzen.get(1).schmutzig, true, 'it is not what plays: PLAY would send it');
  await server(1, { text: 's("hh*8")', status: { nr: 3 } });
  assert.equal(feld(1).value, 's("hh*8")');
  assert.equal(instanzen.get(1).schmutzig, false);
  assert.equal(uebernehmen(1).hidden, true);
});

test('a held text the human has edited is an edit: the next pattern waits behind TAKE OVER', async () => {
  await server(1, { text: 'silence', gehalten: 's("hh*8")', status: { nr: 4 } });
  feld(1).value = 's("hh*16")'; feld(1).dispatch('input');
  await server(1, { text: 's("cp")', status: { nr: 5 } });
  assert.equal(feld(1).value, 's("hh*16")');
  assert.equal(uebernehmen(1).hidden, false);
});

test('STOP on the page: the text stays, and the next pattern from the server shows', async () => {
  q(attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '1'), '.muster-zurueck').dispatch('click');
  assert.equal(feld(1).value, 's("cp")');
  stand = { autonom: false, von: 'andreas', text: 'silence', gehalten: 's("cp")', status: { nr: 6 } };
  await instanzen.get(1).stoppe();
  assert.equal(feld(1).value, 's("cp")');
  await server(1, { text: 's("sd")', status: { nr: 7 } });
  assert.equal(feld(1).value, 's("sd")');
  assert.equal(uebernehmen(1).hidden, true);
});

test('STOP with an unplayed edit in the field: the next pattern does not overwrite it', async () => {
  feld(1).value = 's("sd*3")'; feld(1).dispatch('input');
  stand = { autonom: false, von: 'andreas', text: 'silence', gehalten: 's("sd")', status: { nr: 8 } };
  await instanzen.get(1).stoppe();
  assert.equal(feld(1).value, 's("sd*3")');
  await server(1, { text: 's("lt")', status: { nr: 9 } });
  assert.equal(feld(1).value, 's("sd*3")');
  assert.equal(uebernehmen(1).hidden, false);
});
