// The LISTENING BENCH key of the PRESETS section (public/browser/sektion_presets.js): the real click on the real button. A local name once
// hid the imported preset filter; the click then threw "text.trim is not a function" and the bench never opened.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bauePresetsAbschnitt } from '../public/browser/sektion_presets.js';
import { element } from './support/dom_mock.mjs';

const preset = (slug, geraet, extra = {}) => ({ herkunft: 'werk', geraet, slug, name: slug, tags: [], beschreibung: null, ...extra });
const LIST = [preset('a', 'komp'), preset('b', 'eq'), preset('c', 'komp'), preset('broken', 'komp', { fehler: 'damaged' })];
const DRAFTS = [{ id: 'entwurf:komp/new', herkunft: 'entwurf', geraet: 'komp', name: 'new' }, { id: 'entwurf:eq/other', herkunft: 'entwurf', geraet: 'eq', name: 'other' }];
const BENCH = { ok: true, aktiv: true, spielt: false, index: 0, anzahl: 0, bewertet: 0, zaehlung: { behalten: 0, ueberarbeiten: 0, verwerfen: 0 }, uebersprungen: [], aktuell: null };

// A document that remembers every element it made (to find the button) and what was put into the body (the bench).
function fakeDocument(t) {
  const made = [];
  const create = (tag) => {
    const e = element(tag);
    e.append = (...k) => { for (const x of k) if (typeof x === 'object') { x.eltern = e; e.kinder.push(x); } };   // the section also appends plain text
    made.push(e);
    return e;
  };
  const before = globalThis.document;
  globalThis.document = { createElement: create, body: create('body'), activeElement: null, addEventListener() {}, removeEventListener() {} };
  t.after(() => { globalThis.document = before; });
  return { made, body: globalThis.document.body };
}

async function clickBench(t, { running }) {
  const dom = fakeDocument(t), calls = [], messages = [];
  const answers = { '/presets/hoerbank/stand': running ? BENCH : { ok: true, aktiv: false }, '/presets/hoerbank/entwuerfe': { entwuerfe: DRAFTS },
    '/presets': LIST, '/presets/geraete': [] };   // the last two: the panel reads its list again when the bench closes
  const section = bauePresetsAbschnitt({
    holeGet: async (path) => { calls.push(['GET', path]); return path in answers ? { status: 200, j: answers[path] } : { status: 404, j: {} }; },
    holeJson: async (path, body) => { calls.push(['POST', path, body]); return { status: 200, j: BENCH }; },
    melde: (text) => messages.push(text),
  });
  section.panel.z.liste = LIST;
  section.panel.z.filter.geraet = 'komp';
  const button = dom.made.find((e) => e.textContent === 'LISTENING BENCH' && e.tag === 'button');
  await button.ereignisse.click[0]({ stopPropagation() {} });
  await new Promise((done) => setImmediate(done));   // the bench asks the server after it has opened
  const bench = dom.body.kinder.find((e) => e.className === 'hb-huelle');
  t.after(async () => { for (const e of dom.made) if (e.className === 'hb-zu') for (const f of e.ereignisse.click ?? []) f(); await new Promise((done) => setImmediate(done)); });
  return { button, bench, calls, messages };
}

test('LISTENING BENCH without a running bench: it opens and starts with the filtered ids, the new drafts first', async (t) => {
  const { button, bench, calls, messages } = await clickBench(t, { running: false });
  assert.ok(bench, 'the bench is on the page');
  const start = calls.filter((c) => c[1] === '/presets/hoerbank/start');
  assert.equal(start.length, 1);
  assert.deepEqual(start[0][2], { ids: ['entwurf:komp/new', 'werk:komp/a', 'werk:komp/c'], nur_ungehoert: true });
  assert.equal(button.disabled, false);
  assert.deepEqual(messages, []);
});

test('LISTENING BENCH with a running bench: it opens on that bench and starts no new one', async (t) => {
  const { button, bench, calls, messages } = await clickBench(t, { running: true });
  assert.ok(bench, 'the bench is on the page');
  assert.deepEqual(calls.filter((c) => c[1] === '/presets/hoerbank/start'), []);
  assert.ok(calls.filter((c) => c[1] === '/presets/hoerbank/stand').length >= 2, 'the section asked, then the bench read the running state');
  assert.equal(button.disabled, false);
  assert.deepEqual(messages, []);
});
