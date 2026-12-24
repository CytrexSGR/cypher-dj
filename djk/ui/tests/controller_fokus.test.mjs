// Controller focus (page side): which selection yields which message, and the sender (dedupe, window focus, a server without the route).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fokusVon, neuerFokusSender, waehleQuelle, istSynthKanal, neueStimmenQuelle, neueKanalQuelle, SYNTH_STROEME } from '../public/controller_fokus.js';
import { STROEME } from '../public/kanaele.js';
import { pultContainerPfad } from '../public/pult.js';

test('fokusVon: a channel, a project track, nothing', () => {
  assert.deepEqual(fokusVon({ kanal: 'erz/5' }), { kanal: 'erz/5' });
  assert.deepEqual(fokusVon({ spur_id: 's3' }), { spur_id: 's3' });
  assert.deepEqual(fokusVon({ spurId: 's3' }), { spur_id: 's3' }, 'the page spells it spurId in places');
  assert.deepEqual(fokusVon('erz/6'), { kanal: 'erz/6' });
  assert.deepEqual(fokusVon('s12'), { spur_id: 's12' });
  assert.deepEqual(fokusVon({ kanal: 'pad/1' }), { kanal: 'pad/1' });
  for (const leer of [null, undefined, '', '  ', {}, { kanal: '' }, { spur_id: null }, 5, [], { kanal: 3 }]) assert.equal(fokusVon(leer), null, JSON.stringify(leer));
});
test('fokusVon: a channel wins when both are given, the id is trimmed', () => {
  assert.deepEqual(fokusVon({ kanal: 'erz/5', spur_id: 's1' }), { kanal: 'erz/5' });
  assert.deepEqual(fokusVon({ spur_id: ' s2 ' }), { spur_id: 's2' });
});

const bereit = () => { const gesendet = []; const s = neuerFokusSender({ senden: async (d) => { gesendet.push(d); return { status: 200 }; } }); return { s, gesendet }; };
const warte = () => new Promise((r) => setImmediate(r));

test('sender: the same focus is not sent twice in a row, a changed one is', async () => {
  const { s, gesendet } = bereit();
  assert.equal(s.melde({ kanal: 'erz/5' }), true);
  assert.equal(s.melde({ kanal: 'erz/5' }), false);
  assert.equal(s.melde({ spur_id: 's3' }), true);
  assert.equal(s.melde({ kanal: 'erz/5' }), true, 'back to the first one is a change');
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/5' }, { spur_id: 's3' }, { kanal: 'erz/5' }]);
});
test('sender: a selection that is no synth sends nothing and keeps the last one', async () => {
  const { s, gesendet } = bereit();
  s.melde({ kanal: 'erz/5' });
  assert.equal(s.melde(null), false);
  assert.equal(s.melde({}), false);
  assert.equal(s.melde({ kanal: 'erz/5' }), false, 'the last synth is still in front: no resend');
  await warte();
  assert.equal(gesendet.length, 1);
});
test('sender: what the server reports counts as the last focus (another window moved it)', async () => {
  const { s, gesendet } = bereit();
  s.melde({ kanal: 'erz/5' });
  s.vomServer({ fokus: { kanal: 'erz/6', graph: 'synth-poly', basis: 'erz/6/bk/' }, plaetze: [] });
  assert.equal(s.melde({ kanal: 'erz/6' }), false, 'the server has it already');
  assert.equal(s.melde({ kanal: 'erz/5' }), true, 'this page selected it again');
  s.vomServer({ fokus: { spur_id: 's2', graph: null, basis: null, grund: 'kein_graph' }, plaetze: [] });
  assert.equal(s.melde({ spur_id: 's2' }), false);
  s.vomServer({ fokus: null, plaetze: [] });
  assert.equal(s.melde({ spur_id: 's2' }), true, 'no focus on the server: send it');
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/5' }, { kanal: 'erz/5' }, { spur_id: 's2' }]);
});
test('sender: window focus sends the selection of the page again, also when it is the last one this page sent', async () => {
  const { s, gesendet } = bereit();
  s.registriere('instrumente', () => ({ kanal: 'erz/5' }));
  s.melde({ kanal: 'erz/5' }, 'instrumente');
  s.erneut();
  s.erneut();
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/5' }, { kanal: 'erz/5' }, { kanal: 'erz/5' }]);
});
test('sender: window focus without a visible selection sends nothing', async () => {
  const { s, gesendet } = bereit();
  s.registriere('a', () => null);
  s.registriere('b', () => undefined);
  assert.equal(s.erneut(), false);
  await warte();
  assert.deepEqual(gesendet, []);
});
test('waehleQuelle: the source that spoke last first, then the others in order; invisible ones are skipped', () => {
  const q = [['a', () => ({ kanal: 'erz/2' })], ['b', () => ({ spur_id: 's1' })], ['c', () => null]];
  assert.deepEqual(waehleQuelle(q, null), { kanal: 'erz/2' });
  assert.deepEqual(waehleQuelle(q, 'b'), { spur_id: 's1' });
  assert.deepEqual(waehleQuelle(q, 'c'), { kanal: 'erz/2' }, 'the last speaker has nothing visible now');
  assert.equal(waehleQuelle([['c', () => null]], 'c'), null);
  assert.equal(waehleQuelle([['x', () => { throw new Error('boom'); }], ['b', () => ({ spur_id: 's1' })]], null) !== undefined, true, 'a failing source does not stop the others');
});
test('sender: a server without the route (404) stops the automatic sends, window focus tries again', async () => {
  const antworten = [{ status: 404 }, { status: 200 }];
  const gesendet = [];
  const s = neuerFokusSender({ senden: async (d) => { gesendet.push(d); return antworten.shift() ?? { status: 200 }; } });
  s.registriere('i', () => ({ kanal: 'erz/5' }));
  s.melde({ kanal: 'erz/5' });
  await warte();
  assert.equal(s.fehlt(), true);
  assert.equal(s.melde({ kanal: 'erz/6' }), false, 'no spam against a server that does not know the route');
  await warte();
  assert.equal(gesendet.length, 1);
  s.erneut();
  await warte();
  assert.equal(gesendet.length, 2);
  assert.equal(s.fehlt(), false, 'it answered this time');
});
test('sender: a thrown or refused send does not throw out of melde and is retried at the next change', async () => {
  let n = 0;
  const gesendet = [];
  const s = neuerFokusSender({ senden: async (d) => { gesendet.push(d); n++; if (n === 1) throw new Error('offline'); return { status: n === 2 ? 403 : 200 }; } });
  assert.doesNotThrow(() => s.melde({ kanal: 'erz/5' }));
  await warte();
  assert.equal(s.melde({ kanal: 'erz/5' }), true, 'the first send failed: the same focus goes out again');
  await warte();
  assert.equal(gesendet.length, 2);
  assert.equal(s.fehlt(), false, '403 is not "route missing"');
});
test('sender: before a send function is connected the latest selection waits and goes out on connect', async () => {
  const s = neuerFokusSender({});
  s.melde({ kanal: 'erz/2' });
  s.melde({ kanal: 'erz/3' });
  const gesendet = [];
  s.verbinde(async (d) => { gesendet.push(d); return { status: 200 }; });
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/3' }]);
});

test('fokusVon: a target (ziel) is passed before a channel; a long or empty one is not a target', () => {
  assert.deepEqual(fokusVon({ ziel: 'ins:i7' }), { ziel: 'ins:i7' });
  assert.deepEqual(fokusVon({ ziel: ' ins:i7 ', seite: 'main' }), { ziel: 'ins:i7', seite: 'main' });
  assert.deepEqual(fokusVon({ ziel: 'ins:i7', kanal: 'erz/5' }), { ziel: 'ins:i7' });
  assert.deepEqual(fokusVon({ ziel: '', kanal: 'erz/5' }), { kanal: 'erz/5' });
  assert.equal(fokusVon({ ziel: 'x'.repeat(65) }), null);
  assert.deepEqual(fokusVon({ ziel: 'x'.repeat(64) }), { ziel: 'x'.repeat(64) });
  assert.deepEqual(fokusVon('ins:i7'), { spur_id: 'ins:i7' }, 'a plain string stays as it was');
});
test('sender: the server state with a target is the last focus, so the same target is not sent again', async () => {
  const { s, gesendet } = bereit();
  s.vomServer({ fokus: { ziel: 'ins:i7', basis: 'ins/komp/3/' } });
  assert.equal(s.melde({ ziel: 'ins:i7' }), false);
  assert.equal(s.melde({ ziel: 'ins:i8' }), true);
  await warte();
  assert.deepEqual(gesendet, [{ ziel: 'ins:i8' }]);
});

test('fokusVon: the live master is the object form { kanal: master }; the plain string master stays a track id', () => {
  assert.deepEqual(fokusVon({ kanal: 'master' }), { kanal: 'master' });
  assert.deepEqual(fokusVon({ kanal: 'fx/3' }), { kanal: 'fx/3' });
  assert.deepEqual(fokusVon('master'), { spur_id: 'master' }, 'a plain string is a track id, as before');
  assert.deepEqual(fokusVon({ kanal: 'master', seite: 'main' }), { kanal: 'master', seite: 'main' });
});

test('istSynthKanal: the instrument streams, a strip only with a graph loaded, never the sample kit', () => {
  assert.deepEqual(SYNTH_STROEME, STROEME.filter((n) => n !== 1 && n !== 4 && n !== 8), 'bound to the streams of the contract: all but the kit, the production and the unused one');
  for (const n of [2, 3, 5, 6, 7, 9, 10]) assert.equal(istSynthKanal(`erz/${n}`), true, `erz/${n}`);
  for (const k of ['erz/1', 'erz/4', 'erz/8', 'erz/11', 'erz/', 'erz/x', 'fx/3', 'master', '', null, undefined, 5, {}]) assert.equal(istSynthKanal(k), false, String(k));
  assert.equal(istSynthKanal('deck/1'), false);
  assert.equal(istSynthKanal('deck/1', {}), false);
  assert.equal(istSynthKanal('deck/1', { 'deck/1': 'synth-kraken' }), true);
  assert.equal(istSynthKanal('pad/2', { 'pad/2': 'drum-synth' }), true);
  assert.equal(istSynthKanal('pad/2', { 'pad/1': 'drum-synth' }), false, 'another strip has the graph');
  assert.equal(istSynthKanal(' erz/5 '), true, 'trimmed like fokusVon');
  for (const k of pultContainerPfad) {
    assert.equal(istSynthKanal(k, { [k]: 'synth-kraken' }), true, `${k}: every strip of the console takes a graph`);
    assert.equal(istSynthKanal(k, {}), false, k);
  }
});
test('sender: erzwingen sends the same focus again (a click on the chosen tab), melde alone does not', async () => {
  const { s, gesendet } = bereit();
  s.melde({ kanal: 'erz/5' }, 'instrumente');
  assert.equal(s.melde({ kanal: 'erz/5' }, 'instrumente'), false);
  assert.equal(s.melde({ kanal: 'erz/5' }, 'instrumente', { erzwingen: true }), true);
  await warte();
  assert.equal(gesendet.length, 2);
});
test("source 'strudel': the voice touched last while its element is shown; a hidden element, a missing one or no touch gives null", () => {
  const stimme = (kanal, sichtbar) => ({ dataset: { sound: kanal }, offsetParent: sichtbar ? {} : null });
  let liste = [stimme('erz/5', true), stimme('erz/6', true)];
  const dok = { querySelectorAll: (sel) => (sel === '.sound-stimme' ? liste : []) };
  const q = neueStimmenQuelle(dok);
  assert.equal(q.auswahl(), null, 'nothing touched yet');
  q.merke('erz/5');
  assert.deepEqual(q.auswahl(), { kanal: 'erz/5' });
  q.merke('erz/6');
  assert.deepEqual(q.auswahl(), { kanal: 'erz/6' }, 'the last touch wins');
  liste = [stimme('erz/5', true), stimme('erz/6', false)];
  assert.equal(q.auswahl(), null, 'in the DOM but not shown (the place shows something else): null');
  liste = [stimme('erz/5', true)];
  assert.equal(q.auswahl(), null, 'the row is gone');
  // as a source of the sender: window focus falls through to the next source when the voice is hidden
  const s = neuerFokusSender({ senden: async () => ({ status: 200 }) });
  s.registriere('strudel', () => q.auswahl());
  s.registriere('instrumente', () => ({ kanal: 'erz/2' }));
  assert.deepEqual(waehleQuelle([['strudel', () => q.auswahl()], ['instrumente', () => ({ kanal: 'erz/2' })]], 'strudel'), { kanal: 'erz/2' });
});
test("neueKanalQuelle: the channel reported last while its place is shown; without a source of its own, an older source would pull the focus back", async () => {
  let da = true;
  const q = neueKanalQuelle((k) => da && k !== 'erz/9');
  assert.equal(q.auswahl(), null, 'nothing reported yet');
  q.merke('erz/5');
  assert.deepEqual(q.auswahl(), { kanal: 'erz/5' });
  da = false;
  assert.equal(q.auswahl(), null, 'place gone');
  da = true; q.merke('erz/9');
  assert.equal(q.auswahl(), null, 'the predicate decides per channel');
  // the case of the finding: melde(.., 'graph') sets the source that spoke last; with a registered source the window focus keeps that synth, an older source does not win
  const alt = { kanal: 'erz/2' };
  const gesendet = [];
  const s2 = neuerFokusSender({ senden: async (b) => { gesendet.push(b); return { status: 200 }; } });
  const g = neueKanalQuelle(() => true);
  s2.registriere('strudel', () => alt);
  s2.registriere('graph', () => g.auswahl());
  g.merke('erz/5'); s2.melde({ kanal: 'erz/5' }, 'graph');
  await warte();
  s2.erneut();
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/5' }, { kanal: 'erz/5' }], 'window focus after a graph load: the loaded synth stays in front');
});

test('sender: a ring step of the controller (fokus.schritt) is not pulled back by the window focus; a selection of this page sends again', async () => {
  const { s, gesendet } = bereit();
  s.registriere('instrumente', () => ({ kanal: 'erz/5' }));
  s.melde({ kanal: 'erz/5' }, 'instrumente');
  s.vomServer({ fokus: { kanal: 'erz/6', graph: 'bass-mono', basis: 'erz/6/bk/', schritt: true }, plaetze: [] });
  assert.equal(s.erneut(), false, 'the window gets the focus: the stepped synth stays');
  assert.equal(s.erneut(), false);
  assert.equal(s.melde({ kanal: 'erz/6' }), false, 'the server has it already');
  assert.equal(s.melde({ kanal: 'erz/5' }), true, 'a click on the page moves the focus again');
  assert.equal(s.erneut(), true, 'after that the window focus works as before');
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/5' }, { kanal: 'erz/5' }, { kanal: 'erz/5' }]);
});
test('sender: a focus the server took by a step and then another window moved is not held back', async () => {
  const { s, gesendet } = bereit();
  s.registriere('instrumente', () => ({ kanal: 'erz/5' }));
  s.vomServer({ fokus: { kanal: 'erz/6', graph: 'x', basis: 'erz/6/bk/', schritt: true }, plaetze: [] });
  s.vomServer({ fokus: { kanal: 'erz/2', graph: 'x', basis: 'erz/2/bk/' }, plaetze: [] });   // a page told it: no longer a step
  assert.equal(s.erneut(), true);
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/5' }]);
});
