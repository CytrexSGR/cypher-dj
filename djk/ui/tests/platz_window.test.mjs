// Windows of one place (screens wish 2026-12-23): the address, the storage guard, the opener, the type a window shows, the focus sources it may speak
// with, and the APC20 grid while a loop player window lives.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { platzAusHash, schuetzeSpeicher, NICHT_SCHREIBEN, fensterTyp, FOKUS_QUELLEN } from '../public/platz_target.js';
import { oeffnePlatzFenster } from '../public/platz_open.js';
import { neuerFokusSender } from '../public/controller_fokus.js';
import { pultPlaceIds, pultFixedPlaces, pultPageBanks } from '../public/pult.js';

const fest = pultFixedPlaces[0], e = pultPageBanks[1][0];
const wort = (n) => pultPlaceIds[n - 1];

test('address: a place letter, nothing else', () => {
  assert.deepEqual(platzAusHash(`#platz=${wort(e)}`), { key: wort(e), platz: e });
  assert.deepEqual(platzAusHash(`#platz=${wort(fest)}`), { key: wort(fest), platz: fest });
  for (const h of ['', '#platz=', '#platz=Z', '#platz=1', '#platz=AB', '#remix', undefined]) assert.equal(platzAusHash(h), null, String(h));
});

test('storage guard: the view of the main page is never written by a window, everything else is', () => {
  const geschrieben = [];
  class Speicher { setItem(k, v) { geschrieben.push([k, v, this.name]); } }
  schuetzeSpeicher(Speicher.prototype);
  const s = new Speicher(); s.name = 'mein';
  for (const k of NICHT_SCHREIBEN) s.setItem(k, 'x');
  s.setItem('djk-seq-zu', 'y');
  assert.deepEqual(geschrieben, [['djk-seq-zu', 'y', 'mein']]);
});

// The list above has to name every view preference the page writes about its layout: a new one in these modules has to be judged.
test('storage guard: every layout preference of the page modules is on the list', () => {
  const ORTE = ['bank_switch.js', 'platz_mini.js', 'seitenrahmen.js', 'effects_gemeinsam.js', 'strudel_gross_logic.js', 'seq_field.js', 'session/unten.js', 'strudel_module.js'];
  // shared on purpose: the DJ FX fold of the other views (no such key in a window), the folded patterns of a SEQ deck
  const BEKANNT = new Set([...NICHT_SCHREIBEN, 'djk-wb-djfx', 'djk-seq-zu', 'djk-seq-unbenutzt']);
  for (const f of ORTE) {
    const text = fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
    for (const [, k] of text.matchAll(/(?:SCHLUESSEL\w* = |ALTE_BANK = |Item\()'(djk-[a-z0-9-]+)'/g)) assert.ok(BEKANNT.has(k), `${f}: ${k} is not judged`);
  }
});

// A window with an opener shares the opener's main thread: with four of them the main page showed the state many seconds late.
test('opener: a window of its own thread (noopener), one address per place', () => {
  const aufrufe = [];
  const fenster = { open: (...a) => { aufrufe.push(a); return null; } };
  oeffnePlatzFenster(wort(e), { fenster, schirm: { availWidth: 2560, availHeight: 1400 } });
  assert.deepEqual(aufrufe[0], [`/#platz=${wort(e)}`, `djk-platz-${wort(e)}`, 'popup,width=1600,height=1000,left=480,top=200,noopener']);
});

test('the type a window shows: the type of its place, the loop player for the fixed place, nothing before /lage answered', () => {
  const plaetze = pultPlaceIds.map((_i, i) => ({ typ: i + 1 === e ? 'maschine' : 'leer' }));
  assert.equal(fensterTyp({ platz: e }, plaetze), 'maschine');
  assert.equal(fensterTyp({ platz: e }, null), null);
  assert.equal(fensterTyp({ platz: fest }, null), 'loops');
});

test('controller focus of a window: only its own views speak, only while it has the focus; a click takes the focus back from a ring step', async () => {
  const gesendet = [];
  let vorn = false, gewaehlt = { spur_id: 's1' };
  const f = neuerFokusSender({ senden: async (b) => { gesendet.push(b); return { status: 200 }; } });
  f.registriere('instrumente', () => ({ kanal: 'erz/2' }));
  f.registriere('platz', () => gewaehlt);
  f.nur(FOKUS_QUELLEN, () => vorn);
  assert.equal(f.melde({ kanal: 'erz/2' }, 'instrumente'), false, 'a view the window does not show');
  assert.equal(f.klick(), false, 'not in front');
  assert.equal(f.erneut(), false);
  vorn = true;
  assert.equal(f.melde({ kanal: 'erz/3' }, 'instrumente'), false);
  assert.equal(f.klick(), true);
  await Promise.resolve();
  assert.deepEqual(gesendet, [{ spur_id: 's1' }]);
  assert.equal(f.klick(), false, 'the server has it already');
  f.vomServer({ fokus: { spur_id: 's9', schritt: true } });   // Track left / right on the controller
  assert.equal(f.erneut(), false, 'the step stays against a mere window focus');
  assert.equal(f.klick(), true, 'a click into the window takes it back');
  gewaehlt = null;
  f.vomServer({ fokus: { spur_id: 's9' } });
  assert.equal(f.klick(), false, 'a window without a synth leaves the focus alone');
});
