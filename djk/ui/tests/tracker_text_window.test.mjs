// Tracker TEXT window (public/tracker/text.js): the pure words, and the window against the DOM stand-in: read, copy, apply, refusals with the line number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { bindeTracker } = await import('../public/tracker/tracker.js');
const { textPfad, textFehler, anwendenText, TEXT_TEXT } = await import('../public/tracker/text.js');

const post = (w, k) => fetch(w, { method: 'POST', body: JSON.stringify(k) });
const ruhe = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => setImmediate(ok)); };
const projekt = (rev = 5) => ({
  name: 'Song', rev, tempo_bpm: 120, taktart: [4, 4], loop: { an: false, von_beat: 0, bis_beat: 16 },
  spuren: [{ id: 's1', nr: 1, name: 'Drums', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'kick' }, clips: [{ id: 'c1', art: 'midi', name: 'a', start_beat: 0, laenge_beats: 16, noten: [] }] }],
  tracker: { abschnitte: [{ id: 'a1', name: 'Intro', laenge_beats: 8 }, { id: 'a2', name: 'Verse', laenge_beats: 8 }] },
});
let wurzel, w, $t;
function aufbau(antworten = {}) {
  installiere({ antworten: { 'GET /proj/aktuell': { j: { slug: 'song', projekt: projekt() } }, 'GET /tracker/text': { j: { text: 'A: C-3 ...' } }, ...antworten } });
  wurzel = document.createElement('section');
  w = bindeTracker({ post, wurzel, frage: () => true });
  $t = (n) => wurzel.querySelector(`[data-t="${n}"]`);
}
const POSTS = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/tracker/text');
const GETS = () => attrappe.anrufe.filter((a) => a.methode === 'GET' && a.url.startsWith('/tracker/text'));

test('textPfad, textFehler, anwendenText: the words', () => {
  assert.equal(textPfad('a 1'), '/tracker/text?abschnitt=a%201');
  assert.equal(textFehler({ status: 400, j: { fehler: 'argument_ungueltig', text: 'unknown note', zeile: 4 } }), 'Line 4: unknown note');
  assert.equal(textFehler({ status: 400, j: { fehler: 'argument_ungueltig', text: 'abschnitt: required' } }), 'abschnitt: required');
  assert.match(textFehler({ status: 409, j: { fehler: 'rev_veraltet' } }), /read the section again/);
  assert.match(textFehler({ status: 409, j: { fehler: 'tracker_live' } }), /no tracker view/);
  assert.equal(anwendenText({ ohne_aenderung: true }), TEXT_TEXT.keineAenderung);
  assert.match(anwendenText({ rev: 7 }), /revision 7/);
});

test('the TEXT key is off without a project, on with one; it opens the window and reads the selected section', async () => {
  aufbau();
  assert.equal($t('text').disabled, true);
  w.zeige(); await ruhe();
  assert.equal($t('text').disabled, false);
  assert.equal($t('text-fenster').hidden, true);
  $t('text').dispatch('click'); await ruhe();
  assert.equal($t('text-fenster').hidden, false);
  assert.equal($t('text').getAttribute('aria-expanded'), 'true');
  assert.deepEqual(GETS().map((a) => a.url), ['/tracker/text?abschnitt=a1']);
  assert.equal($t('text-feld').value, 'A: C-3 ...');
  $t('text').dispatch('click');
  assert.equal($t('text-fenster').hidden, true);
});

test('APPLY sends the typed text with the rev of the project and takes the answered project; no change is told as such', async () => {
  const neu = projekt(6);
  aufbau({ 'POST /tracker/text': { j: { rev: 6, projekt: neu } } });
  w.zeige(); await ruhe();
  $t('text').dispatch('click'); await ruhe();
  $t('text-feld').value = 'A: D-3 ...';
  $t('text-anwenden').dispatch('click'); await ruhe();
  assert.deepEqual(POSTS().map((a) => a.koerper), [{ text: 'A: D-3 ...', rev: 5 }]);
  assert.match($t('text-meldung').textContent, /revision 6/);
  assert.equal(w.ctx.st.projekt.rev, 6);
  aufbau({ 'POST /tracker/text': { j: { rev: 5, projekt: projekt(), ohne_aenderung: true } } });
  w.zeige(); await ruhe();
  $t('text').dispatch('click'); await ruhe();
  $t('text-anwenden').dispatch('click'); await ruhe();
  assert.equal($t('text-meldung').textContent, TEXT_TEXT.keineAenderung);
});

test('a line that does not parse is told with its number, the typed text stays; an empty field sends nothing', async () => {
  aufbau({ 'POST /tracker/text': { code: 400, j: { fehler: 'argument_ungueltig', text: 'unknown note "X-9"', zeile: 3 } } });
  w.zeige(); await ruhe();
  $t('text').dispatch('click'); await ruhe();
  $t('text-feld').value = '   ';
  $t('text-anwenden').dispatch('click'); await ruhe();
  assert.equal(POSTS().length, 0);
  assert.equal($t('text-meldung').textContent, TEXT_TEXT.leer);
  $t('text-feld').value = 'A: X-9';
  $t('text-anwenden').dispatch('click'); await ruhe();
  assert.equal($t('text-meldung').textContent, 'Line 3: unknown note "X-9"');
  assert.equal($t('text-feld').value, 'A: X-9');
});

test('READ drops what was typed and reads the section again; a refused read is told', async () => {
  aufbau();
  w.zeige(); await ruhe();
  $t('text').dispatch('click'); await ruhe();
  $t('text-feld').value = 'typed';
  $t('text-lesen').dispatch('click'); await ruhe();
  assert.equal($t('text-feld').value, 'A: C-3 ...');
  assert.equal(GETS().length, 2);
  aufbau({ 'GET /tracker/text': { code: 409, j: { fehler: 'tracker_live' } } });
  w.zeige(); await ruhe();
  $t('text').dispatch('click'); await ruhe();
  assert.match($t('text-meldung').textContent, /no tracker view/);
});

// Audit PS-2: APPLY has to name the rev the text was read at, or the server cannot see that someone else wrote into the section meanwhile.
async function lies(stand) {
  aufbau({ 'GET /tracker/text': () => ({ j: { ...stand } }), 'POST /tracker/text': { code: 409, j: { fehler: 'rev_veraltet' } } });
  w.zeige(); await ruhe();
  $t('text').dispatch('click'); await ruhe();
}
const tippe = (t) => { $t('text-feld').value = t; $t('text-feld').dispatch('input'); };
const wendeAn = async () => { $t('text-anwenden').dispatch('click'); await ruhe(); };

test('APPLY after someone else changed the section sends the rev of the read, so the server refuses', async () => {
  const stand = { text: 'A: C-3', rev: 5 };
  await lies(stand);
  tippe('A: D-3');
  stand.text = 'A: C-3 G-3'; stand.rev = 6;          // the agent adds a note
  w.ctx.uebernimm('song', projekt(6)); await ruhe();
  assert.equal($t('text-feld').value, 'A: D-3', 'typed text stays');
  await wendeAn();
  assert.deepEqual(POSTS().map((a) => a.koerper.rev), [5]);
  assert.match($t('text-meldung').textContent, /read the section again/);
});

test('APPLY after a change that left the section text alone sends the current rev', async () => {
  const stand = { text: 'A: C-3', rev: 5 };
  await lies(stand);
  tippe('A: D-3');
  stand.rev = 6;                                     // something else in the project changed
  w.ctx.uebernimm('song', projekt(6)); await ruhe();
  await wendeAn();
  assert.deepEqual(POSTS().map((a) => a.koerper.rev), [6]);
});

test('an untouched TEXT window reads again when the project changes', async () => {
  const stand = { text: 'A: C-3', rev: 5 };
  await lies(stand);
  stand.text = 'A: C-3 G-3'; stand.rev = 6;
  w.ctx.uebernimm('song', projekt(6)); await ruhe();
  assert.equal($t('text-feld').value, 'A: C-3 G-3');
});

// Holds the answers of one method on /tracker/text back until the returned function is called (the answer itself is made at call time).
function halte(methode) {
  const echt = globalThis.fetch;
  let los;
  const tor = new Promise((ok) => { los = ok; });
  globalThis.fetch = async (url, o = {}) => {
    const r = await echt(url, o);
    if (String(url).startsWith('/tracker/text') && (o.method ?? 'GET') === methode) await tor;
    return r;
  };
  return () => { globalThis.fetch = echt; los(); };
}

test('text typed while the window reads again is not overwritten by the answer', async () => {
  const stand = { text: 'A: C-3', rev: 5 };
  await lies(stand);
  const los = halte('GET');
  stand.text = 'A: C-3 G-3'; stand.rev = 6;
  w.ctx.uebernimm('song', projekt(6)); await ruhe();     // the untouched window reads again ...
  tippe('A: D-3');                                        // ... and the person types before the answer is there
  los(); await ruhe();
  assert.equal($t('text-feld').value, 'A: D-3');
  await wendeAn();
  assert.deepEqual(POSTS().map((a) => a.koerper.rev), [5], 'still the rev the text was read at');
});

test('text typed while APPLY is under way stays, also when the project changes afterwards', async () => {
  const stand = { text: 'A: C-3', rev: 5 };
  aufbau({ 'GET /tracker/text': () => ({ j: { ...stand } }), 'POST /tracker/text': { j: { rev: 6, projekt: projekt(6) } } });
  w.zeige(); await ruhe();
  $t('text').dispatch('click'); await ruhe();
  tippe('A: D-3');
  const los = halte('POST');
  $t('text-anwenden').dispatch('click'); await ruhe();
  tippe('A: D-3 E-3');
  stand.text = 'A: D-3'; stand.rev = 6;
  los(); await ruhe();
  w.ctx.uebernimm('song', projekt(7)); await ruhe();
  assert.equal($t('text-feld').value, 'A: D-3 E-3');
});

test('a project switch drops the old text and reads the new project (no stale text, no stale APPLY)', async () => {
  let text = 'OLD PROJECT TEXT';
  aufbau({ 'GET /tracker/text': () => ({ j: { text } }) });
  w.zeige(); await ruhe();
  $t('text').dispatch('click'); await ruhe();
  assert.equal($t('text-feld').value, 'OLD PROJECT TEXT');
  text = 'NEW PROJECT TEXT';
  w.ctx.uebernimm('other', projekt(2));
  await ruhe();
  assert.equal(w.ctx.st.slug, 'other');
  assert.equal($t('text-feld').value, 'NEW PROJECT TEXT');
  assert.equal(GETS().length, 2);
});
