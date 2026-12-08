// Live streaming, task 8: the reason codes of the feature (spec 9). Every code has an English text, is a key of GRUND_TEXT exactly once, and the older
// code `ziel_unbekannt` (routing or automation target) keeps its text: the feature's own code is `sendung_ziel_unbekannt` (plan decision 12).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GRUND_TEXT } from '../http/reasons.ts';
import { SENDUNG_GRUENDE, SENDUNG_STATUS } from '../areas/sendung/area.ts';
import { stapel } from './support/sendung_stack.mjs';

// The codes of spec 9, with `ziel_unbekannt` of the spec spelled `sendung_ziel_unbekannt`; written out here so a code dropped from the table fails.
const SPEC = [
  'sendung_ziel_unbekannt', 'ziel_ungueltig', 'ziel_name_belegt', 'ziel_passwort_fehlt', 'ziel_passwort_doppelpunkt', 'ziel_format_nicht_moeglich',
  'sendung_laeuft_schon', 'sendung_laeuft_nicht', 'sendung_kein_ziel', 'sendung_zu_viele_profile', 'sendung_agent_gesperrt', 'sendung_studio_fehlt',
  'sendung_encoder_fehlt', 'sendung_encoder_abgebrochen', 'quelle_anmeldung_abgelehnt', 'quelle_mount_belegt', 'quelle_server_fehler',
  'quelle_nicht_erreichbar', 'quelle_zeitueberschreitung', 'quelle_titel_nicht_moeglich', 'abgriff_luecke', 'titel_zu_lang', 'obs_nicht_erreichbar',
  'obs_anmeldung_abgelehnt', 'obs_ausgabe_laeuft', 'obs_ausgabe_laeuft_nicht', 'obs_szene_unbekannt', 'obs_version_alt', 'quelle_senke_fehlt',
  'ziel_loeschen_laeuft', 'obs_agent_gesperrt', 'obs_anfrage_abgelehnt',
];
const QUELLE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'http', 'reasons.ts'), 'utf8');
const schluessel = (code) => (QUELLE.match(new RegExp(`^  ${code}:`, 'gm')) ?? []).length;
// English here means printable ASCII and none of the common German words of the server messages (same idea as proj_reasons_text.test.mjs)
const DEUTSCH = /\b(der|die|das|den|dem|und|nicht|kein|keine|ist|sind|mit|ohne|oder|noch|nur|wird|bitte|datei|zahl|schon|unbekannt|ungueltig)\b/i;
const englisch = (t) => typeof t === 'string' && t.trim().length > 3 && /^[\x20-\x7e]+$/.test(t) && !DEUTSCH.test(t);

test('the English checker accepts English and refuses German and empty text (positive and negative control)', () => {
  assert.equal(englisch('the server refused the credentials'), true);
  for (const t of ['der Server hat abgelehnt', 'kein Ziel gewählt', '', undefined, 'Übergröße']) assert.equal(englisch(t), false, String(t));
});

test('SENDUNG_GRUENDE is exactly the list of spec 9, each with an HTTP status', () => {
  assert.deepEqual([...SENDUNG_GRUENDE].sort(), [...SPEC].sort());
  assert.equal(new Set(SENDUNG_GRUENDE).size, SENDUNG_GRUENDE.length, 'no code twice');
  for (const c of SENDUNG_GRUENDE) {
    const s = SENDUNG_STATUS[c];
    assert.ok(Number.isInteger(s) && s >= 400 && s <= 599, `${c}: status ${s}`);
  }
  assert.deepEqual(Object.keys(SENDUNG_STATUS).sort(), [...SPEC].sort());
});

test('every code has an English text in GRUND_TEXT and is defined as a key exactly once', () => {
  for (const c of SENDUNG_GRUENDE) {
    assert.ok(englisch(GRUND_TEXT[c]), `${c}: ${JSON.stringify(GRUND_TEXT[c])}`);
    assert.equal(schluessel(c), 1, `${c} must be defined exactly once in reasons.ts`);
  }
  assert.equal(schluessel('nur_andreas'), 1, 'the page-only refusal is the existing code');
  assert.equal(schluessel('ziel_unbekannt'), 1, 'the older code is still there once');
  assert.equal(schluessel('sendung_ziel_unbekannt'), 1);
});

test('the older ziel_unbekannt still means a routing or automation target', () => {
  assert.match(GRUND_TEXT.ziel_unbekannt, /routing or automation target/);
  assert.match(GRUND_TEXT.sendung_ziel_unbekannt, /broadcast target/);
  assert.notEqual(GRUND_TEXT.ziel_unbekannt, GRUND_TEXT.sendung_ziel_unbekannt);
});

test('the area answers an unknown target with sendung_ziel_unbekannt and the text of the feature, not the routing one', async (t) => {
  const s = await stapel(t);
  const r = await s.post('/sendung/ziel/loeschen', { name: 'nirgends' });
  assert.deepEqual([r.code, r.j.grund, r.j.fehler, r.j.ok], [404, 'sendung_ziel_unbekannt', 'sendung_ziel_unbekannt', false]);
  assert.equal(r.j.text, GRUND_TEXT.sendung_ziel_unbekannt);
  assert.doesNotMatch(r.j.text, /routing/);
});

test('the area answers each of its refusals with the status of the table', async (t) => {
  const s = await stapel(t);
  const faelle = [
    [await s.post('/sendung/ziel/loeschen', { name: 'x' }), 'sendung_ziel_unbekannt'],
    [await s.post('/sendung/ziel', { ziel: { name: 'x' }, neu: true }), 'ziel_ungueltig'],
    [await s.post('/sendung/ziel', { ziel: { name: 'x', typ: 'icecast', host: 'h', port: 1, mount: '/a' }, neu: true }), null],
    [await s.post('/sendung/ziel', { ziel: { name: 'x', typ: 'icecast', host: 'h', port: 1, mount: '/a' }, neu: true }), 'ziel_name_belegt'],
    [await s.post('/sendung/ziel', { ziel: { name: 'y', typ: 'shoutcast', host: 'h', port: 1, profil: { format: 'opus' } }, neu: true }),
      'ziel_format_nicht_moeglich'],
  ];
  for (const [r, grund] of faelle) {
    if (grund === null) { assert.equal(r.code, 200); continue; }
    assert.deepEqual([r.code, r.j.grund], [SENDUNG_STATUS[grund], grund]);
  }
});

// Shoutcast reports an occupied source slot as quelle_mount_belegt too, so the text must not claim the code is Icecast only. The page keeps its own copy
// of the texts (public/sendung/model.js) and has to say the same.
test('quelle_mount_belegt names the mount or the source slot and is not tagged Icecast only, on the server and on the page', () => {
  const WORT = /the mount or source slot is in use or not allowed/;
  assert.match(GRUND_TEXT.quelle_mount_belegt, WORT);
  assert.doesNotMatch(GRUND_TEXT.quelle_mount_belegt, /icecast/i);
  const seite = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sendung', 'model.js'), 'utf8');
  const zeile = seite.match(/^ {2}quelle_mount_belegt: '([^']*)'/m);
  assert.ok(zeile, 'model.js has the text');
  assert.match(zeile[1], WORT);
  assert.doesNotMatch(zeile[1], /icecast/i);
  assert.equal(zeile[1], GRUND_TEXT.quelle_mount_belegt);
});
