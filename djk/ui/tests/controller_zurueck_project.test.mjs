// Controller write-back on the real session: a knob that rests while another project is being opened must not reach that project (both name a track s1).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { DEMO_GRAPHEN } from './support/hoerbank_attrappen.mjs';
import { ReglerZurueck } from '../areas/controller/zurueck.ts';

const bkOrdner = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ctl-bk-')), 'baukasten');
fs.mkdirSync(bkOrdner);
fs.copyFileSync(path.join(DEMO_GRAPHEN, 'amiga.json'), path.join(bkOrdner, 'amiga.json'));
process.env.CYPHERDJ_BK_ORDNER = bkOrdner;
test.after(() => fs.rmSync(path.dirname(bkOrdner), { recursive: true, force: true }));

test('a knob that rests while another project is being opened is not written into that project', async (t) => {
  const z = await aufbau(t, { mitKick: false });
  const s = z.s;
  for (const n of ['A', 'B']) {
    s.projekte.lege(n);
    await s.oeffnen(n.toLowerCase(), 'andreas');
    const r = await s.aendern({ rev: s.offen.projekt.rev, label: 'bk', befehle: [{ befehl: 'spur_neu', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'amiga' } }] }, 'andreas');
    assert.equal(r.code, 200, JSON.stringify(r.j));
  }
  await s.oeffnen('a', 'andreas');
  const log = [];
  let oeffnen = null;
  // the OPEN is queued at the moment the write-back releases the hand, as a click in that instant would
  const ctx = { sende: (adresse) => { if (adresse === '/k/hand/frei') oeffnen = s.oeffnen('b', 'andreas'); return 1; }, warteQuittung: async () => ({ status: 3, grund: '' }),
    log: (x) => log.push(x) };
  const r = new ReglerZurueck(ctx, z.zugang, 10);
  r.ereignis({ pfad: 'spur/1/bk/1', wert: 0.9, halter: 'mensch' });
  for (let i = 0; i < 500 && (oeffnen === null || r.wartet('spur/1/bk/1')); i++) await new Promise((f) => setTimeout(f, 20));
  assert.equal((await oeffnen).code, 200);
  assert.equal(s.offen.slug, 'b');
  assert.equal(s.offen.projekt.spuren[0].geraet.parameter?.k1, undefined, 'project B keeps its knob');
});
