// Focus reports of the graph paths: waehleGraph (graphs_view.js), the tab click and the panel press of INSTRUMENTS (instruments_view.js)
// and the instrument window of the live dock (live_dock/graph.js). The page server answers with the attrappe.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe, El } from './helpers/pages_mock.mjs';
import { bindeInstrumente } from '../public/instruments_view.js';

let fokus, waehleGraph, graphenInfo, auf;
const gesendet = [];
const warte = () => new Promise((r) => setImmediate(r));

before(async () => {
  installiere({ html: '' });
  ({ fokus } = await import('../public/controller_fokus.js'));
  ({ waehleGraph, graphenInfo } = await import('../public/graphs_view.js'));
  ({ auf } = await import('../public/live_dock/graph.js'));
  fokus.verbinde(async (d) => { gesendet.push(d); return { status: 200 }; });
  graphenInfo.graphen = [{ name: 'synth-x', art: 'instrument', regler_namen: {} }, { name: 'fx-echo', art: 'effekt', regler_namen: {} }];
});

const antwort = (j) => { attrappe.antworten['POST /graph'] = { j }; };
const neu = () => { gesendet.length = 0; };

test('waehleGraph: a loaded instrument on a stream is reported, once per change', async () => {
  neu(); antwort({ quittung: true });
  await waehleGraph('erz/5', 'synth-x');
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/5' }]);
});
test('waehleGraph: nothing for a removal, a refusal, a missing answer, the sample kit, an effect graph on a strip', async () => {
  neu();
  antwort({ quittung: true }); await waehleGraph('erz/6', '');                       // removal
  antwort({ fehler: 'nope' }); await waehleGraph('erz/6', 'synth-x');                // refused (no quittung)
  antwort({}); await waehleGraph('erz/6', 'synth-x');                                // no answer from the core
  antwort({ quittung: true }); await waehleGraph('erz/1', 'synth-x');                // sample kit
  await waehleGraph('deck/1', 'fx-echo');                                            // effect graph on a strip
  await warte();
  assert.deepEqual(gesendet, []);
  await waehleGraph('deck/1', 'synth-x');                                            // instrument graph on a strip: a synth
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'deck/1' }]);
});
test("waehleGraph: after the load the window focus keeps this synth ('graph' is a registered source while its picker is shown)", async () => {
  neu(); antwort({ quittung: true });
  const platz = new El('div'); platz.setAttribute('data-graphplatz', 'erz/7'); platz.offsetParent = {};
  attrappe.body.append(platz);
  await waehleGraph('erz/7', 'synth-x');
  neu();
  fokus.erneut();
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/7' }], 'an older source (strudel, instrumente) does not pull the focus back');
});

test('waehleGraph: the first instrument of a stream shows no error about panel defaults (no graph is loaded yet; the load itself sets the defaults)', async () => {
  graphenInfo.graphen.push({ name: 'synth-y', art: 'instrument', regler_namen: {} });
  attrappe.antworten['GET /graphen/panel'] = { j: { panel: { sections: [{ id: 's', controls: [{ type: 'knob', bind: { param: '1' }, default: 0.3 }] }] }, regler: {} } };
  attrappe.antworten['POST /regler'] = { code: 409, j: { fehler: 'kein_graph', text: 'no graph is loaded on stream 8' } };
  antwort({ quittung: true });
  attrappe.anrufe.length = 0;
  await waehleGraph('erz/8', 'synth-y');
  assert.deepEqual(attrappe.anrufe.filter((a) => a.methode === 'POST').map((a) => a.url), ['/regler', '/graph'], 'the defaults were sent and refused, the graph was loaded');
  assert.doesNotMatch(document.querySelector('#meldung').textContent, /Panel defaults/);
});
function fakeWurzel() {
  const ls = {};
  return { innerHTML: '', querySelector() { return { id: 'k' }; }, addEventListener(t, f) { (ls[t] ??= []).push(f); }, ls };
}
test('INSTRUMENTS: a tab change reports once (beiWechsel), a click on the chosen tab once more (beiReiter), a panel press reports the chosen channel', () => {
  const w = fakeWurzel();
  const wechsel = [], reiter = [], bedienung = [];
  bindeInstrumente({ kanaele: ['erz/5', 'erz/6'], wurzel: w, dokument: { addEventListener() {} }, graphVon: () => null, bindeKnobs: () => {}, zeigeGraphWahl: () => {}, speicher: null,
    beiWechsel: (a, n) => wechsel.push([a, n]), beiReiter: (k) => reiter.push(k), beiBedienung: (k) => bedienung.push(k) });
  const klick = (k) => w.ls.click[0]({ target: { closest: (sel) => (sel === '[data-instrument]' ? { dataset: { instrument: k } } : null) } });
  klick('erz/6');
  assert.deepEqual([wechsel, reiter], [[['erz/5', 'erz/6']], []], 'a change: only beiWechsel');
  klick('erz/6');
  assert.deepEqual(reiter, ['erz/6'], 'the chosen tab again: beiReiter');
  assert.equal(wechsel.length, 1);
  const druck = (e) => w.ls.pointerdown.forEach((f) => f(e));
  druck({ target: { closest: (sel) => (sel === '.bkliste' ? {} : null) } });
  assert.deepEqual(bedienung, ['erz/6']);
  druck({ target: { closest: () => null } });
  assert.equal(bedienung.length, 1, 'a press outside the knob area reports nothing');
});

test('live dock: opening the instrument window and pressing in it report the synth; an effect window and an empty channel do not; the window is a source while open', async () => {
  const offen = new Set();
  let bauen;
  const ctx = { karte: (id) => ({ id, name: id, untertitel: id }), tick() {}, stand: () => ({}), host: {}, popover: {},
    fenster: { oeffne: (d) => { offen.add(d.id); bauen = d.bauen; return {}; }, offen: () => [...offen] } };
  neu();
  auf(ctx, { id: 'erz/2', art: 'inst' });            // erz/2: a stream, a synth
  auf(ctx, { id: 'fx/3', art: 'ret' });              // a return: effect window
  auf(ctx, { id: 'erz/1', art: 'inst' });            // sample kit
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/2' }]);
  // pressing a knob of the window of erz/2 again after the focus moved elsewhere
  fokus.vomServer({ fokus: { kanal: 'erz/9' } });
  auf(ctx, { id: 'erz/2', art: 'inst' });
  const koerper = new El('div');
  bauen(koerper);
  const zeile = koerper.children[0];
  neu();
  zeile.dispatch('pointerdown');
  await warte();
  assert.deepEqual(gesendet.at(-1), { kanal: 'erz/2' });
  // window focus: the open window of the last synth is the source that spoke last
  neu();
  fokus.erneut();
  await warte();
  assert.deepEqual(gesendet, [{ kanal: 'erz/2' }]);
});
