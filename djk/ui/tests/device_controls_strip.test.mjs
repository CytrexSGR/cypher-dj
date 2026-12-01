// Device knob drag (bk knobs k1..k64): the writer queue answers slowly (a write of a real project costs ~15 ms on the server plus a ~320 KB answer that the page
// parses and draws), so a send every 30 ms piled up requests and the sound lagged behind the hand. The adapter now keeps at most ONE live write in flight; the newest
// value waits and goes out when the answer is in (intermediate values are dropped), and ende() still delivers the last value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spurAdapter } from '../public/production/device_view.js';

const TABELLE = [{ name: 'k5', min: 20, max: 2000, log: true, vorgabe: 0.5 }];
const spur = { id: 's1', nr: 1, name: 'Kick', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'kick-synth', parameter: {} }, clips: [] };

// fake clock: setTimeout fires when vor() passes it; the slow server answers `antwortMs` after a request left
function welt(antwortMs) {
  let t = 0;
  const wartend = [];
  const zeitgeber = { setTimeout: (f, ms) => { const h = { f, at: t + ms }; wartend.push(h); return h; }, clearTimeout: (h) => { const i = wartend.indexOf(h); if (i >= 0) wartend.splice(i, 1); } };
  const sp = { ...spur, geraet: { ...spur.geraet, parameter: {} } };
  const w = { geschrieben: [], imFlug: 0, maxImFlug: 0, zeitgeber, sp };
  const ctx = {
    st: { projekt: { spuren: [sp] } },
    aendereAus: (rechne) => {
      const x = rechne(ctx.st.projekt);
      if (!x) return Promise.resolve(false);
      const b = x.befehle[0];
      w.geschrieben.push(b.wert); w.imFlug++; w.maxImFlug = Math.max(w.maxImFlug, w.imFlug);
      return new Promise((ok) => {
        const h = { f: () => { w.imFlug--; sp.geraet = { ...sp.geraet, parameter: { ...sp.geraet.parameter, [b.param]: b.wert } }; ok(true); }, at: t + antwortMs };
        wartend.push(h);
      });
    },
  };
  const vor = async (ms) => {
    const ende = t + ms;
    for (;;) {
      wartend.sort((a, b) => a.at - b.at);
      const n = wartend[0];
      if (!n || n.at > ende) break;
      wartend.shift(); t = n.at; n.f();
      await new Promise((r) => setImmediate(r));   // let the answer's promise chain run
    }
    t = ende;
  };
  return { ctx, w, vor };
}

test('a drag of 100 moves over a slow writer: at most one live write in flight, a bounded number of writes, the last value arrives', async () => {
  const { ctx, w, vor } = welt(100);   // every write takes 100 ms to be answered
  const ad = spurAdapter(ctx, w.sp, TABELLE, { zeitgeber: w.zeitgeber });
  for (let i = 1; i <= 100; i++) { ad.set('k5', i / 100); await vor(10); }   // 100 moves in one second
  const ende = ad.ende();
  await vor(1000);
  await ende;
  assert.equal(w.maxImFlug, 1, 'never two writes in flight');
  assert.ok(w.geschrieben.length <= 12, `${w.geschrieben.length} writes for 100 moves`);   // 1 s / 100 ms answers = 10, plus the first and the last
  assert.equal(w.geschrieben.at(-1), 1, 'the last value was sent');
  assert.equal(w.sp.geraet.parameter.k5, 1, 'the project holds the last value');
  assert.equal(ad.get('k5'), 1);
});

test('a release while a write is in flight still delivers the newest value, and a quiet knob sends nothing more', async () => {
  const { ctx, w, vor } = welt(100);
  const ad = spurAdapter(ctx, w.sp, TABELLE, { zeitgeber: w.zeitgeber });
  ad.set('k5', 0.2); await vor(30);   // first write leaves
  ad.set('k5', 0.7); await vor(30);   // waits: the first is still in flight
  assert.deepEqual(w.geschrieben, [0.2]);
  const ende = ad.ende();
  await vor(300);
  assert.equal(await ende, true);
  assert.deepEqual(w.geschrieben, [0.2, 0.7]);
  await vor(500);
  assert.deepEqual(w.geschrieben, [0.2, 0.7], 'nothing after the end');
});

// ---- short answer: a live knob write must not make the server send, and the page parse and draw, the whole project --------------------------------------
import { neuerSchreiber } from '../public/production/writer.js';

test('the live write asks for the short answer and the page takes the knob value into its project without the long answer', async () => {
  const sp = { ...spur, geraet: { ...spur.geraet, parameter: { k1: 0.1 } } };
  const st = { projekt: { rev: 5, spuren: [sp, { id: 's2', geraet: null }] } };
  const anfragen = [], uebernommen = [];
  const schreiber = neuerSchreiber({
    // the server answers a ?antwort=kurz request without `projekt`, like kurzeAntwort in areas/proj/area.ts
    holeJson: async (weg, k) => { anfragen.push(weg); return weg.endsWith('?antwort=kurz') ? { status: 200, j: { rev: k.rev + 1, kern: {} } } : { status: 200, j: { rev: k.rev + 1, kern: {}, projekt: { rev: k.rev + 1, spuren: [] } } }; },
    beiProjekt: (slug, p) => { st.projekt = p; uebernommen.push(p); }, beiFehler: () => assert.fail('no error expected'),
  });
  schreiber.setze('a', 5);
  const ctx = { st, aendereAus: (rechne) => schreiber.aendereMit(() => { const x = rechne(st.projekt); return x ? { ...x, rev: st.projekt.rev } : null; }) };
  const ad = spurAdapter(ctx, sp, TABELLE, { zeitgeber: { setTimeout: () => 1, clearTimeout() {} } });
  ad.set('k5', 0.75);
  assert.equal(await ad.ende(), true);
  assert.deepEqual(anfragen, ['/proj/aendern?antwort=kurz'], 'the live write asks for the short answer');
  assert.equal(uebernommen.length, 1);
  assert.equal(uebernommen[0].rev, 6, 'the page project carries the answered rev');
  assert.equal(uebernommen[0].spuren[0].geraet.parameter.k5, 0.75, 'and the knob value');
  assert.equal(uebernommen[0].spuren[0].geraet.parameter.k1, 0.1, 'the other knobs stay');
  assert.equal(uebernommen[0].spuren.length, 2, 'the other tracks stay');
});

test('the release path (spur_aendern) still asks for the full answer', async () => {
  const anfragen = [];
  const schreiber = neuerSchreiber({
    holeJson: async (weg, k) => { anfragen.push(weg); return { status: 200, j: { rev: k.rev + 1, projekt: { rev: k.rev + 1 } } }; },
    beiProjekt() {}, beiFehler: () => assert.fail('no error expected'),
  });
  schreiber.setze('a', 5);
  await schreiber.aendereMit(() => ({ label: 'x', befehle: [{ befehl: 'spur_aendern', spur_id: 's1', mute: true }], rev: 5 }));
  assert.deepEqual(anfragen, ['/proj/aendern']);
});
