// LOAD SOUND (graphs_view.js ladeSound): posts the saved sound of ONE channel back (POST /proj/bk/laden {kanaele:[kanal]}), says what happened, refreshes the marker.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let ladeSound;
before(async () => {
  installiere({ html: '<div id="meldung"></div>' });
  ({ ladeSound } = await import('../public/graphs_view.js'));
});
const laden = () => attrappe.anrufe.filter((a) => a.url === '/proj/bk/laden');

test('ladeSound: one POST /proj/bk/laden with the channel, then the marker is read again; the answer is told', async () => {
  attrappe.anrufe.length = 0;
  attrappe.antworten['POST /proj/bk/laden'] = { j: { slug: 'p', baukasten: [{ kanal: 'erz/2', graph: 'a', ok: true, regler_gesendet: 8 }] } };   // the real shape of bkLaden/wiederherstellen
  await ladeSound('erz/2');
  assert.deepEqual(laden().map((a) => a.koerper), [{ kanaele: ['erz/2'] }]);
  assert.ok(attrappe.anrufe.some((a) => a.url.startsWith('/proj/aktuell')), 'the saved/differs marker is read again after the load');
  assert.ok(window.djkGesendet.some((g) => g.bk_laden?.kanal === 'erz/2' && g.code === 200), 'the send is logged like SAVE SOUND');
});

test('ladeSound: a refusal is shown with the sentence of the server (the line turns red)', async () => {
  attrappe.antworten['POST /proj/bk/laden'] = { code: 409, j: { text: 'no project is open' } };
  await ladeSound('erz/2');
  const m = document.querySelector('#meldung');
  assert.match(m.textContent, /Load sound refused: no project is open/);
  assert.equal(m.className, 'fehler');
});

const meldung = () => document.querySelector('#meldung');
const lade = async (baukasten) => { attrappe.antworten['POST /proj/bk/laden'] = { j: { slug: 'p', baukasten } }; await ladeSound('erz/2'); };

test('ladeSound: a slot that failed (ok:false, 200 answer) is shown with the text of the server, red', async () => {
  // the real answers of Baukasten.wiederherstellen: kein_kern, bk_frist, bk_abgelehnt, kein_baukasten carry grund + text
  await lade([{ kanal: 'erz/2', graph: 'a', ok: false, regler_gesendet: 0, grund: 'bk_frist', text: 'the restore did not finish within its time limit; the channel may still be loading' }]);
  assert.match(meldung().textContent, /Load sound failed on erz\/2: the restore did not finish within its time limit/);
  assert.equal(meldung().className, 'fehler');
});

test('ladeSound: a missing graph file (ok:false with only a hint) is shown through hinweis_text', async () => {
  await lade([{ kanal: 'erz/2', graph: 'a', ok: false, regler_gesendet: 0, hinweis: 'bk_graph_fehlt', hinweis_text: 'the saved graph file is missing from the graph folder; the channel was left as it is' }]);
  assert.match(meldung().textContent, /Load sound failed on erz\/2: the saved graph file is missing/);
  assert.equal(meldung().className, 'fehler');
});

test('ladeSound: the hint of an ok slot (graph file changed) is not swallowed', async () => {
  await lade([{ kanal: 'erz/2', graph: 'a', ok: true, regler_gesendet: 8, hinweis: 'bk_graph_geaendert', hinweis_text: 'the graph file changed since the sound was saved; it was loaded anyway' }]);
  assert.match(meldung().textContent, /Sound loaded, but: the graph file changed since the sound was saved/);
});

test('ladeSound: nothing saved for the channel (empty list) says so', async () => {
  await lade([]);
  assert.match(meldung().textContent, /nothing saved for erz\/2/);
  assert.equal(meldung().className, 'fehler');
});

test('ladeSound: a clean ok slot adds no message of its own', async () => {
  meldung().textContent = '';
  await lade([{ kanal: 'erz/2', graph: 'a', ok: true, regler_gesendet: 8 }]);
  assert.equal(meldung().textContent, '');
});
