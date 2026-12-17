// W1-E: sound names that the kit of a stream does not know (status.unbekannt of the stream process) show under the editor in `.muster-hinweis`,
// next to the Strudel warnings of the last write, and go away with the pattern that held them.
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
let stand = { text: 's("bd nope")', status: { nr: 4, unbekannt: ['nope'], unbekannt_muster: 4 }, autonom: true };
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

const zeile = (n) => attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === String(n));
const hinweis = (n) => q(zeile(n), '.muster-hinweis');

test('unbekanntText: one name, several names, more than three are cut with +n', () => {
  assert.equal(inst.unbekanntText([]), '');
  assert.equal(inst.unbekanntText(['nope']), 'unknown sound: nope');
  assert.equal(inst.unbekanntText(['nope', 'zzz']), 'unknown sounds: nope, zzz');
  assert.equal(inst.unbekanntText(['a', 'b', 'c', 'd', 'e']), 'unknown sounds: a, b, c +2');
});

test('unbekanntVon: only the names that belong to the playing pattern count', () => {
  assert.deepEqual(inst.unbekanntVon({ nr: 4, unbekannt: ['nope'], unbekannt_muster: 4 }), ['nope']);
  assert.deepEqual(inst.unbekanntVon({ nr: 5, unbekannt: ['nope'], unbekannt_muster: 4 }), [], 'the report of an older pattern is stale');
  assert.deepEqual(inst.unbekanntVon({ nr: 4, unbekannt: ['nope'] }), ['nope'], 'no pattern number in the report: taken as it stands');
  assert.deepEqual(inst.unbekanntVon({ nr: 4, unbekannt: 'nope' }), []);
  assert.deepEqual(inst.unbekanntVon({ nr: 4, unbekannt: ['a', 7, '', 'a', 'b'] }), ['a', 'b'], 'text only, no empty, no repeats');
  assert.deepEqual(inst.unbekanntVon(null), []);
  assert.deepEqual(inst.unbekanntVon({ nr: 4 }), []);
});

test('the status of the stream shows `nope` under the editor and clears when the next pattern has no unknown name', async () => {
  await instanzen.get(1).hole();
  assert.equal(hinweis(1).hidden, false);
  assert.equal(hinweis(1).textContent, 'unknown sound: nope');
  stand = { text: 's("bd")', status: { nr: 5, unbekannt: [], unbekannt_muster: 5 }, autonom: true };
  await instanzen.get(1).hole();
  assert.equal(hinweis(1).hidden, true, 'the next pattern knows every name: the line is gone');
  assert.equal(hinweis(1).textContent, '');
});

test('the unknown names and the Strudel warnings of a write share the line; a refused write clears only its own part', async () => {
  stand = { text: 's("bd nope")', status: { nr: 6, unbekannt: ['nope'], unbekannt_muster: 6 }, autonom: true };
  await instanzen.get(1).hole();
  postAntwort = { j: { ok: true, hinweise: ['Strudel: [warn]: Can\'t do arithmetic on control pattern.'] } };
  await instanzen.get(1).sende();
  postAntwort = null;
  assert.equal(hinweis(1).textContent, 'Can\'t do arithmetic on control pattern. · unknown sound: nope');
  assert.match(hinweis(1).getAttribute('title'), /arithmetic[\s\S]*unknown sound: nope/);
  postAntwort = { code: 400, j: { fehler: 'kaputt', text: 'broken' } };
  await instanzen.get(1).sende();
  postAntwort = null;
  assert.equal(hinweis(1).textContent, 'unknown sound: nope', 'a refusal drops the warnings of the write; the status names stay while that pattern plays');
});
