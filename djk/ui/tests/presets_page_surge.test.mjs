// The page side of Surge presets (D30): APPLY on the DJ view sends one klang lade, SAVE CURRENT has the bass and melody instrument and
// the Surge tracks of the open project as sources, a preset can be dragged onto a Surge track, and a loud saved state is said.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostWechsel, kanalAnwenden, speicherText, surgeZiele } from '../public/presets.js';
import { presetZiel, speicherZiele } from '../public/production/preset_target.js';

const SPUREN = { spuren: [
  { id: 's1', nr: 1, name: 'Bass', art: 'instrument', geraet: { art: 'wirt', name: 'surge', slot: 1 } },
  { id: 's2', nr: 2, name: 'Acid', art: 'instrument', geraet: { art: 'intern', name: 'rb338' } },
  { id: 's3', nr: 3, name: 'Vst', art: 'instrument', geraet: { art: 'wirt', name: 'plugin', slot: 2 } },
] };

test('APPLY to the bass instrument sends the plan request and then one klang lade, no knob', async () => {
  const gesendet = [], regler = [];
  const senden = async (pfad, daten) => {
    gesendet.push([pfad, daten]);
    if (pfad === '/presets/anwenden') return { code: 200, j: { weg: 'klang', gruppe: 'bass', name: 'preset/deep-0123abcd', uebersprungen: [] } };
    return { code: 200, j: { ok: true, text: 'loaded', hinweise: ['the instrument graph x sits on erz/2: the patch is loaded but will not be heard.'] } };
  };
  const r = await kanalAnwenden({ senden, regler: async (...a) => { regler.push(a); return { ok: true }; }, id: 'nutzer:surge/deep', kanal: 'erz/2', kanalName: 'Bass' });
  assert.equal(r.ok, true);
  assert.deepEqual(gesendet[1], ['/klang', { gruppe: 'bass', aktion: 'lade', name: 'preset/deep-0123abcd' }]);
  assert.deepEqual(regler, []);
  assert.match(r.text, /Bass/);
  assert.match(r.text, /will not be heard/);
});

test('a refused klang lade is a refusal with the server text', async () => {
  const senden = async (pfad) => (pfad === '/presets/anwenden'
    ? { code: 200, j: { weg: 'klang', gruppe: 'melodie', name: 'preset/deep-0123abcd', uebersprungen: [] } }
    : { code: 409, j: { fehler: 'auto_aus', text: 'the human holds this stream' } });
  const r = await kanalAnwenden({ senden, regler: async () => ({ ok: true }), id: 'nutzer:surge/deep', kanal: 'erz/3' });
  assert.deepEqual(r, { ok: false, text: 'the human holds this stream' });
});

test('SAVE CURRENT on the DJ view takes a Surge preset from the bass or melody instrument, every other device as before', () => {
  assert.deepEqual(surgeZiele('surge').map((z) => [z.wert, z.ziel]), [['erz/2', { art: 'kanal', kanal: 'erz/2' }], ['erz/3', { art: 'kanal', kanal: 'erz/3' }]]);
  assert.equal(surgeZiele('komp'), null);
  const dj = { ziele: surgeZiele, aktuell: () => null };
  assert.equal(hostWechsel(dj, () => null, () => false).ziele('surge').length, 2);
  assert.equal(hostWechsel(dj, () => null, () => false).ziele('komp'), null);
});

test('PRODUCTION: a Surge preset goes on a Surge track only, and SAVE CURRENT lists the Surge tracks', () => {
  const n = { id: 'nutzer:surge/deep', geraet: 'surge', name: 'Deep' };
  assert.deepEqual(presetZiel(SPUREN, { spurIndex: 0 }, n), { ziel: { art: 'spur', spur_id: 's1' } });
  assert.equal(presetZiel(SPUREN, { spurIndex: 1 }, n).fehler, 'geraet_passt_nicht');
  assert.equal(presetZiel(SPUREN, { spurIndex: 2 }, n).fehler, 'geraet_passt_nicht');
  assert.deepEqual(speicherZiele(SPUREN, 'surge'), [{ wert: 'spur:s1', text: 'Track 1 Bass', ziel: { art: 'spur', spur_id: 's1' } }]);
});

test('a saved state that passes -1 dBFS is named with its peak', () => {
  assert.equal(speicherText('Deep', { slug: 'deep' }), 'Saved Deep');
  assert.match(speicherText('Deep', { slug: 'deep', spitze_db: 2.34, hinweise: ['pegel_spitze'] }), /^Saved Deep.*\+2\.3 dBFS/);
});
