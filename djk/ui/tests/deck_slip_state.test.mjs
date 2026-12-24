// QN4: the core does not report slip, so the page server keeps what it switched per deck on disk and has it again after its own restart. It is off
// again wherever the core drops it: on a load, and on a core that starts without a state. Servers are built in-process and never started.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Oberflaeche } from '../server.ts';
import { K, TEST_INSTANZ } from './support/instance.mjs';

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

function umgebung(t) {
  const alt = process.env.CYPHERDJ_INSTANZ;
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  const hotcues = tmp('sl-hc-');
  const alle = [];
  t.after(() => {
    for (const o of alle) { for (const z of ['offenerPlanTimer', 'wiederTimer', 'planTimer', 'fassungsFrist']) if (o[z]) clearTimeout(o[z]); try { o.kern.sock.close(); } catch { /* never bound */ } }
    if (alt === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt;
  });
  // a page server that was just (re)started: the same folder on disk, nothing in memory
  return () => {
    const o = new Oberflaeche({ port: 47300 + K, kernPort: 47100 + K, aboPort: 47150 + K, leitstandWs: 47200 + K, bestand: tmp('sl-bestand-'), arbeitsbestand: tmp('sl-ab-'),
      mutationen: [], loops: tmp('sl-loops-'), kits: tmp('sl-kits-'), welleCache: tmp('sl-welle-'), musterOrdner: tmp('sl-muster-'), hotcueOrdner: hotcues,
      rasterOrdner: tmp('sl-raster-'), huellen: path.join(tmp('sl-huellen-'), 'huellen'), wirtOrdner: tmp('sl-wirt-'), sammlungen: tmp('sl-sets-'),
      musterBibliothek: tmp('sl-mb-'), musterSets: tmp('sl-ms-'), mediathek: path.join(tmp('sl-med-'), 'nix.sqlite'), katalog: path.join(tmp('sl-kat-'), 'nix.sqlite'),
      digitalout: path.join(tmp('sl-do-'), 'nix'), kernPruefmodus: true, log: () => {} });
    o.kern.sende = () => {};
    alle.push(o);
    o.ladeNeustartStand();
    return o;
  };
}
const gruss = (o, generation, sample) => o.vomKern({ adresse: '/k/willkommen', felder: { vertrag: 1, generation, sample, kern_version: 'x' } });
const deck = (o, fassung = 1, status = 1) => o.vomKern({ adresse: '/zustand/deck', felder: { deck: 1, status, material_id: 'm', basis_bpm: 128, fassung } });
const antwort = () => ({ writeHead() {}, end(s) { this.j = JSON.parse(s); } });
const schalte = (o, an) => o.deckSlip({ deck: 1, an }, antwort());
const slip = (o) => { const a = antwort(); o.deckSlipAus(1, a); return a.j.an; };
const LAEUFT = 3600 * 48000;   // the sample position of a kern that has run for an hour

test('slip survives a restart of the page server, only for the version it was switched on', (t) => {
  const neu = umgebung(t);
  const a = neu(); gruss(a, 0, LAEUFT); deck(a); schalte(a, true);
  const b = neu(); gruss(b, 0, LAEUFT + 48000); deck(b);
  assert.equal(slip(b), true);
  deck(b, 2);
  assert.equal(slip(b), false, 'another version on the deck');
  const c = neu(); gruss(c, 1, LAEUFT); deck(c);
  assert.equal(slip(c), true, 'the core restarted with its state while the page was down: the core has slip back');
});

test('a load clears slip, as the core does', (t) => {
  const neu = umgebung(t);
  const a = neu(); gruss(a, 0, LAEUFT); deck(a); schalte(a, true);
  a.vomKern({ adresse: '/e/geladen', felder: { deck: 1, material_id: 'm', basis_bpm: 128, fassung: 1 } });
  assert.equal(slip(a), false);
  const b = neu(); gruss(b, 0, LAEUFT + 48000); deck(b);
  assert.equal(slip(b), false, 'also on disk');
});

test('a core that starts without a state has slip off: the studio started anew, or a brake start under the running page', (t) => {
  const neu = umgebung(t);
  const a = neu(); gruss(a, 0, LAEUFT); deck(a); schalte(a, true);
  const b = neu(); gruss(b, 0, 4800); deck(b);
  assert.equal(slip(b), false, 'djk-stop and djk-start: a fresh kern');
  schalte(b, true);
  gruss(b, 0, 100); deck(b);   // the sample counter fell
  assert.equal(slip(b), false, 'a brake start');
});
