// The BEAT menu of the page (public/drum_pattern.js): which places it offers, the request a press sends and the words for the answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere } from './helpers/pages_mock.mjs';

const answer = { ok: true, bars: 2, counts: { kick: 4, hat: 14 }, strudel: '// drum pattern\nstack(\n  s("bd")\n)' };
const a = installiere({ html: '<body><div id="meldung"></div></body>', antworten: {
  'POST /pattern/notes_from_audio': () => ({ j: { ok: true, count: 3, bars: 2, written: { to: 'seq', letter: 'D', pattern: 'notes' } } }),
  'POST /pattern/from_audio': (body) => ({ j: body.to === 'show' ? answer : { ...answer, written: { to: body.to, place: body.place, letter: 'C', pattern: '1' } } }) } });
const { targetsOf, beatText, beatKey, closeBeatMenu, notesKey, notesText } = await import('../public/drum_pattern.js');
const { zustand } = await import('../public/page_state.js');
const { live } = await import('../public/live_view.js');
const ready = () => new Promise((ok) => setTimeout(ok, 5));
const posts = () => a.anrufe.filter((x) => x.url === '/pattern/from_audio').map((x) => x.koerper);
const menu = () => document.body?.querySelector('.beat-menue') ?? null;

const places = [{ typ: 'track' }, { typ: 'track' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'seq', gruppe: 'g2' }, { typ: 'leer' },
  { typ: 'strudel', gruppe: 'g3' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'loops', gruppe: 'g4' }];

// the live project behind the places: the machine on C is a drum box (six drums-909 tracks), a RAWLINE and a TAKT-16 are not
const track = (group, graph, i) => ({ id: `${group}.${i}`, ausgang: { art: 'gruppe', id: group }, geraet: { art: 'intern', name: 'bk', graph } });
const project = (groups) => ({ live: true, gruppen: Object.entries(groups).map(([id, m]) => ({ id, maschine: { typ: m[0] } })),
  spuren: Object.entries(groups).flatMap(([id, [, graph, count]]) => Array.from({ length: count }, (_, i) => track(id, graph, i))) });
const boxProject = project({ g1: ['frei', 'drums-909', 6], g5: ['rawline', 'rawline-stimme', 1], g6: ['takt16', 'takt-stimme', 16], g7: ['frei', 'drums-808', 6] });

test('places: the drum box or SEQ deck that is there first, then the free ones; a loaded deck, Strudel and the loop player are left alone', () => {
  const decks = { 1: { status: 2 }, 2: { status: 0 } };
  const list = (type, p = places) => targetsOf(p, decks, type, boxProject).map((t) => [t.place, t.has]);
  assert.deepEqual(list('machine'), [[3, true], [2, false], [5, false], [7, false], [8, false]]);
  assert.deepEqual(list('seq'), [[4, true], [2, false], [5, false], [7, false], [8, false]]);
  assert.deepEqual(targetsOf(null, decks, 'seq', boxProject), []);
  const others = [{ typ: 'maschine', gruppe: 'g5' }, { typ: 'maschine', gruppe: 'g6' }, { typ: 'maschine', gruppe: 'g7' }, { typ: 'leer' }];
  assert.deepEqual(list('machine', others), [[4, false]], 'RAWLINE, TAKT-16 and a box of other drums are not offered: the server refuses them');
});

test('the menu asks the live project which machine is a drum box', () => {
  zustand.plaetze = [{ typ: 'maschine', gruppe: 'g5' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'leer' }];
  zustand.decks = { 1: { status: 1 } };
  live.projekt = boxProject;
  const b = beatKey(1);
  b.click();
  const keys = [...document.querySelectorAll('[data-beat-to="machine"]')].map((k) => [k.dataset.place, k.classList.contains('an')]);
  assert.deepEqual(keys, [['2', true], ['3', false]]);
  closeBeatMenu();
});

test('words: what was found and where it went, an empty answer, a refusal', () => {
  assert.equal(beatText({ status: 200, j: answer }), 'Drum pattern, 2 bars: 4 kick, 14 closed hat');
  assert.match(beatText({ status: 200, j: { ...answer, written: { to: 'machine', letter: 'C', pattern: '3' } } }), /Pattern 3 of the machine on C: press its key 3/);
  assert.match(beatText({ status: 200, j: { ...answer, written: { to: 'seq', letter: 'D', pattern: 'beat' } } }), /SEQ deck D/);
  assert.equal(beatText({ status: 200, j: { ok: true, empty: true, counts: {} } }), 'No drums found there.');
  assert.match(beatText({ status: 409, j: { fehler: 'platz_belegt', text: 'place C is in use' } }), /No drum pattern: place C is in use/);
});

test('words for the bass line of a SEQ deck: how many notes and that it is muted, or why there is none', () => {
  const written = (extra, names = { pattern: 'beat', bass: 'bass' }) =>
    beatText({ status: 200, j: { ...answer, written: { to: 'seq', letter: 'D', ...names }, ...extra } });
  assert.equal(written({ notes: { bass: 8 }, bass_state: 'ok' }),
    'Drum pattern, 2 bars: 4 kick, 14 closed hat. Pattern “beat” on the SEQ deck D. Bass: 8 notes in the muted pattern “bass”.');
  assert.match(written({ notes: { bass: 1 }, bass_state: 'ok', bass_unclear: 2 }), /Bass: 1 note in the muted pattern “bass”, 2 unclear ones left out\./);
  assert.match(written({ notes: { bass: 0 }, bass_state: 'none' }, { pattern: 'beat' }), /SEQ deck D\. No bass found there\./);
  assert.match(written({ notes: { bass: 0 }, bass_state: 'unsure' }, { pattern: 'beat' }),
    /SEQ deck D\. Bass not written: its notes cannot be told apart for certain\./);
  assert.equal(beatText({ status: 200, j: { ok: true, bars: 2, counts: {}, notes: { bass: 4 }, bass_state: 'ok',
    written: { to: 'seq', letter: 'D', bass: 'bass 2' } } }), 'No drums found there. Bass: 4 notes in the muted pattern “bass 2” on the SEQ deck D.');
  assert.match(written({ notes: { bass: 4 }, bass_state: 'full' }, { pattern: 'beat' }),
    /SEQ deck D\. Bass not written: no free synth track is left in the studio\./);
  assert.equal(beatText({ status: 200, j: { ok: true, bars: 2, counts: {}, notes: { bass: 1 }, bass_state: 'ok', bass_unclear: 2,
    written: { to: 'seq', letter: 'D', bass: 'bass' } } }),
  'No drums found there. Bass: 1 note in the muted pattern “bass” on the SEQ deck D, 2 unclear ones left out.');
  assert.equal(beatText({ status: 200, j: { ok: true, empty: true, counts: {}, notes: { bass: 0 }, bass_state: 'unsure' } }),
    'No drums found there. Bass not written: its notes cannot be told apart for certain.');
});

test('the BEAT key of a deck: needs a track, opens the menu, a place key sends source, length, target and place', async () => {
  zustand.plaetze = places;
  zustand.decks = {};
  live.projekt = boxProject;
  const b = beatKey(1);
  b.click();
  assert.equal(menu(), null, 'no track: no menu');
  zustand.decks = { 1: { status: 1 } };
  b.click();
  assert.ok(menu());
  assert.equal(posts().length, 0, 'opening sends nothing');
  menu().querySelector('[data-beat-bars="4"]').click();
  menu().querySelector('[data-beat-to="machine"][data-place="3"]').click();
  await ready();
  assert.deepEqual(posts().at(-1), { deck: 1, bars: 4, to: 'machine', place: 3 });
  assert.equal(menu(), null, 'the menu closes when something is written');
  assert.match(document.querySelector('#meldung').textContent, /Pattern 1 of the machine on C/);
});

test('copy text: into the clipboard; where that fails the text stands in the menu', async () => {
  zustand.plaetze = places;
  zustand.decks = { 1: { status: 1 } };
  const written = [];
  navigator.clipboard.writeText = async (t) => { written.push(t); };
  const b = beatKey(1);
  b.click();
  menu().querySelector('[data-beat-to="show"]').click();
  await ready();
  assert.deepEqual(written, [answer.strudel]);
  assert.equal(menu(), null);
  navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  b.click();
  menu().querySelector('[data-beat-to="show"]').click();
  await ready();
  assert.equal(menu().querySelector('textarea').value, answer.strudel);
  closeBeatMenu();
});

test('a page server without the drum model (/lage drum_pattern false): the BEAT keys and the loop cell entry are hidden', async () => {
  const { holeLage } = await import('../public/slots_view.js');
  const body = document.body ?? document.querySelector('body');
  const read = async (lage) => { globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => lage }); await holeLage(); };
  const before = globalThis.fetch;
  try {
    await read({ drum_pattern: false });
    assert.equal(body.classList.contains('no-drum-pattern'), true);
    await read({ drum_pattern: true });
    assert.equal(body.classList.contains('no-drum-pattern'), false);
  } finally { globalThis.fetch = before; }
  const css = fs.readFileSync(new URL('../public/drum_pattern.css', import.meta.url), 'utf8');
  assert.match(css, /\.no-drum-pattern \.beatknopf,\s*\.no-drum-pattern \.ld-beat\s*\{\s*display:\s*none !important;/);
});

test('NOTES: the menu offers SEQ decks only, says that notes may be wrong, and a press asks for a muted pattern', async () => {
  zustand.plaetze = places;
  zustand.decks = { 1: { status: 1 }, 2: { status: 0 } };
  const b = notesKey(1);
  document.body.append(b);
  b.click();
  assert.equal(menu().querySelector('[data-beat-to]'), null);
  assert.match(menu().textContent, /may be wrong or missing: check by ear/);
  menu().querySelector('[data-notes-to="seq"][data-place="4"]').click();
  await ready();
  assert.deepEqual(a.anrufe.filter((x) => x.url === '/pattern/notes_from_audio').map((x) => x.koerper), [{ deck: 1, bars: 4, to: 'seq', place: 4 }], 'the length chosen last, shared with BEAT');
  closeBeatMenu();
});

test('words for the notes: how many, where, the caveat, a key warning, a refusal', () => {
  const j = { ok: true, count: 12, bars: 2, written: { to: 'seq', letter: 'D', pattern: 'notes' }, key_warning: 'Only 40 % of the notes are in the key.' };
  assert.equal(notesText({ status: 200, j }),
    '12 notes, 2 bars in the muted pattern “notes” on the SEQ deck D. Notes may be wrong or missing: check by ear. Only 40 % of the notes are in the key.');
  assert.equal(notesText({ status: 200, j: { ok: true, empty: true, count: 0 } }), 'No chords or melody found there.');
  assert.match(notesText({ status: 409, j: { fehler: 'platz_belegt', text: 'place C is in use' } }), /No notes: place C is in use/);
});
