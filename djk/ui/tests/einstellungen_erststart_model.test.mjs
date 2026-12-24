// Settings plan task 12: the step state machine of the guide (DOM-free).
import test from 'node:test';
import assert from 'node:assert/strict';
import { neu, setzeMusik, setzeSenke, setzeHeadphones, setzeHeim, weiter, zurueck, schreibPlan, quellenName, fortschritt, SCHRITTE, willkommen } from '../public/einstellungen/erststart_model.js';

const start = (o = {}) => neu({ testinstanz: false, heim: '/h/cypherdj', ...o });

test('three steps in order, then the closing run', () => {
  assert.deepEqual(SCHRITTE, ['musik', 'ausgabe', 'heim', 'abschluss']);
  let s = start();
  assert.equal(s.schritt, 'musik');
  s = setzeMusik(s, '/m/tracks');
  s = weiter(s); assert.equal(s.schritt, 'ausgabe');
  s = setzeSenke(s, 'cypher_stumm');
  s = weiter(s); assert.equal(s.schritt, 'heim');
  s = weiter(s); assert.equal(s.schritt, 'abschluss');
});

test('step 1 does not advance without a folder; a relative path is refused', () => {
  let s = start();
  s = weiter(s);
  assert.equal(s.schritt, 'musik');
  assert.equal(s.fehler, 'musik_fehlt');
  s = setzeMusik(s, 'tracks');
  assert.equal(s.musik, null);
  assert.equal(s.fehler, 'musik_fehlt');
  s = setzeMusik(s, '/m/tracks');
  assert.equal(s.fehler, null);
  assert.equal(weiter(s).schritt, 'ausgabe');
});

test('step 2 needs an output (the silent one counts)', () => {
  let s = weiter(setzeMusik(start(), '/m'));
  s = weiter(s);
  assert.equal(s.schritt, 'ausgabe');
  assert.equal(s.fehler, 'ausgabe_fehlt');
  assert.equal(weiter(setzeSenke(s, 'cypher_stumm')).schritt, 'heim');
});

test('back goes one step and keeps the choices; it stops at the first step', () => {
  let s = weiter(setzeMusik(start(), '/m'));
  s = zurueck(s); assert.equal(s.schritt, 'musik'); assert.equal(s.musik, '/m');
  assert.equal(zurueck(s).schritt, 'musik');
});

test('home: shown as default; keeping it writes nothing, in a test instance as well', () => {
  for (const testinstanz of [false, true]) {
    let s = start({ testinstanz });
    s = setzeSenke(setzeMusik(s, '/m'), 'alsa_out');
    const plan = schreibPlan(s);
    assert.deepEqual(plan.map((p) => p.id ?? p.art), ['quelle', 'audio.master']);
    assert.equal(s.heimWert, '/h/cypherdj');
    assert.equal(s.heimGeaendert, false);
  }
});

test('home: a changed value is written as orte.heim; changing back to the default drops the write', () => {
  let s = setzeSenke(setzeMusik(start(), '/m'), 'alsa_out');
  s = setzeHeim(s, '/data/cypherdj');
  assert.deepEqual(schreibPlan(s).at(-1), { art: 'einstellung', id: 'orte.heim', wert: '/data/cypherdj' });
  s = setzeHeim(s, '/h/cypherdj');
  assert.equal(schreibPlan(s).some((p) => p.id === 'orte.heim'), false);
});

test('write plan: source for the folder, then the output, in that order', () => {
  const s = setzeSenke(setzeMusik(start(), '/m/Meine Musik'), 'alsa_out');
  assert.deepEqual(schreibPlan(s), [
    { art: 'quelle', name: 'Meine Musik', pfad: '/m/Meine Musik', quellenart: 'track' },
    { art: 'einstellung', id: 'audio.master', wert: 'alsa_out' },
  ]);
});

test('quellenName: base name, no slash, 40 characters at most, unique among the existing', () => {
  assert.equal(quellenName('/m/Tracks', []), 'Tracks');
  assert.equal(quellenName('/m/Tracks/', []), 'Tracks');
  assert.equal(quellenName('/m/Tracks', ['Tracks']), 'Tracks-2');
  assert.equal(quellenName('/m/Tracks', ['Tracks', 'Tracks-2']), 'Tracks-3');
  assert.ok(quellenName('/m/' + 'x'.repeat(80), []).length <= 40);
  assert.equal(quellenName('/', []), 'music');
});

test('fortschritt: the server state becomes a line, a done flag and the problems', () => {
  assert.deepEqual(fortschritt({ phase: 'leer' }), { text: 'Waiting to start', fertig: false, problem: false, probleme: [] });
  assert.equal(fortschritt({ phase: 'laeuft', schritt: 'starter', zeilen: [], probleme: [], fertig: false }).text, 'Preparing starter content');
  assert.equal(fortschritt({ phase: 'laeuft', schritt: 'doctor', zeilen: [], probleme: [], fertig: false }).text, 'Checking the system (up to a minute)');
  const f = fortschritt({ phase: 'fertig', schritt: null, zeilen: [], probleme: ['[PROBLEM] x'], fertig: true });
  assert.deepEqual([f.fertig, f.problem, f.text], [true, true, 'Done, with something to look at']);
  assert.equal(fortschritt({ phase: 'fertig', probleme: [], fertig: true }).text, 'All set');
});

test('willkommen: one welcome line on step 1 only, plain English without an em dash', () => {
  const t = willkommen({ schritt: 'musik' });
  assert.match(t, /^Welcome to cypher-dj\. Three short steps, then the studio is ready\.$/);
  assert.doesNotMatch(t, /\u2014/);
  for (const k of ['ausgabe', 'heim', 'abschluss']) assert.equal(willkommen({ schritt: k }), null);
});

test('headphones: automatic is preselected and writes nothing; a choice is written after the output', () => {
  let s = setzeSenke(setzeMusik(start(), '/m'), 'alsa_out');
  assert.equal(s.headphones, '');
  assert.equal(schreibPlan(s).some((p) => p.id === 'audio.cue'), false);
  s = setzeHeadphones(s, 'off');
  assert.deepEqual(schreibPlan(s).slice(1), [{ art: 'einstellung', id: 'audio.master', wert: 'alsa_out' }, { art: 'einstellung', id: 'audio.cue', wert: 'off' }]);
  s = setzeHeadphones(s, '');
  assert.equal(schreibPlan(s).some((p) => p.id === 'audio.cue'), false);
});
