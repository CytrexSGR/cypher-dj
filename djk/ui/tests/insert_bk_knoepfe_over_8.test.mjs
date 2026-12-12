// Finding 11 (demo song production): insert_setzen with art bk takes every knob the graph declares, not only k1..k8. fx-rueck-pitch has 13 knobs
// (Pitch A/B k5/k6, Delay A/B k7/k8, Feedback A/B k9/k10, ...); a new stage and an effect return start on the panel values of the graph for all of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { setzeStartwerteQuelle, setzeVorgabenQuelle } from '../project/modular.ts';
import { startwerteVon } from '../graph_startwerte.ts';
import { vorgabenVon } from '../graphs.ts';
import { insertSchema } from '../project/insert_schema.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const BK = path.resolve(HIER, '..', '..', 'instruments', 'modular_dsp');
const G = 'fx-rueck-pitch';
const ORDNER = fs.mkdtempSync(path.join(os.tmpdir(), 'bk13-'));
fs.mkdirSync(path.join(ORDNER, 'panels'));
fs.copyFileSync(path.join(BK, 'demos', `${G}.json`), path.join(ORDNER, `${G}.json`));
fs.copyFileSync(path.join(BK, 'paneele', `${G}.json`), path.join(ORDNER, 'panels', `${G}.json`));
process.on('exit', () => { try { fs.rmSync(ORDNER, { recursive: true, force: true }); } catch { /* gone */ } });
const art = () => 'effekt';
const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas', graphArt: art }).projekt;
const basis = () => lauf(neuesProjekt('Knobs'), [{ befehl: 'spur_neu', art: 'audio', name: 'A' }]);

test.beforeEach(() => { setzeStartwerteQuelle((n) => startwerteVon(n, ORDNER)); setzeVorgabenQuelle((n) => vorgabenVon(n, ORDNER)); });
test.afterEach(() => { setzeStartwerteQuelle(null); setzeVorgabenQuelle(null); });

test('the graph declares more than 8 knobs (the premise of the finding)', () => {
  const start = startwerteVon(G, ORDNER);
  const bindungen = JSON.parse(fs.readFileSync(path.join(ORDNER, 'panels', `${G}.json`), 'utf8')).sections.flatMap((s) => s.controls).map((c) => c.bind?.param).filter(Boolean);
  assert.ok(bindungen.length >= 13, bindungen.join(','));
  assert.ok(bindungen.includes('k13') || bindungen.includes('k12'), bindungen.join(','));
  assert.ok(start.length >= 13);
});

test('insert_setzen art bk takes every knob up to k64 and refuses k65', () => {
  const p0 = basis();
  const sid = p0.spuren[0].id;
  const p = lauf(p0, [{ befehl: 'insert_setzen', strang_id: sid, pos: 0, art: 'bk', graph: G, werte: { k13: 0.2, k9: 0.9, k8: 0.1, k64: 0.7 } }]);
  const w = p.spuren[0].inserts[0].werte;
  assert.equal(w.k13, 0.2); assert.equal(w.k9, 0.9); assert.equal(w.k8, 0.1); assert.equal(w.k64, 0.7);
  assert.throws(() => lauf(p0, [{ befehl: 'insert_setzen', strang_id: sid, pos: 0, art: 'bk', graph: G, werte: { k65: 0.2 } }]), (e) => e.grund === 'argument_unbekannt');
  assert.throws(() => lauf(p0, [{ befehl: 'insert_setzen', strang_id: sid, pos: 0, art: 'bk', graph: G, werte: { k13: 1.5 } }]), (e) => e.grund === 'argument_ungueltig');
  // insert_param_setzen reaches the same knobs one by one
  const id = p.spuren[0].inserts[0].id;
  const q = lauf(p, [{ befehl: 'insert_param_setzen', insert_id: id, param: 'k12', wert: 0.33 }]);
  assert.equal(q.spuren[0].inserts[0].werte.k12, 0.33);
});

test('a new stage and an effect return start on the panel values of the graph for the knobs beyond k8, a given knob wins', () => {
  const start = startwerteVon(G, ORDNER);
  const abweichend = start.map((w, i) => [i + 1, w]).filter(([i, w]) => i > 8 && w !== 0.5);
  assert.ok(abweichend.length > 0, 'the panel names a start away from 0.5 beyond k8');
  const p0 = basis();
  const stufe = lauf(p0, [{ befehl: 'insert_setzen', strang_id: p0.spuren[0].id, pos: 0, art: 'bk', graph: G, werte: { k13: 0.2 } }]).spuren[0].inserts[0].werte;
  for (const [i, w] of abweichend) assert.equal(stufe[`k${i}`], i === 13 ? 0.2 : w, `k${i}`);
  const r = lauf(p0, [{ befehl: 'return_neu', name: 'Rev', effekt: { graph: G } }]);
  const rw = r.returns[0].inserts?.[0]?.werte ?? r.returns[0].chain?.[0]?.werte;
  assert.ok(rw, JSON.stringify(r.returns[0]).slice(0, 300));
  for (const [i, w] of abweichend) assert.equal(rw[`k${i}`], w, `return k${i}`);
});

test('insert_info lists the knobs of a bk stage up to k64', () => {
  const s = insertSchema('bk', { voll: true });
  const namen = JSON.stringify(s);
  assert.ok(namen.includes('k13') && namen.includes('k64'));
});
