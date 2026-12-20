// The current value of a learned Baukasten knob in GET /lernen (areas/learn/value.ts): a track knob from the project, a live-channel knob from the kern's reports.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wertVon } from '../areas/learn/value.ts';

test('wertVon: track knob from the project (default 0.5, clamped), channel knob from the last report, other paths none', () => {
  const projekt = { spuren: [{ id: 's1', name: 'Lead', nr: 1, geraet: { art: 'intern', name: 'bk', graph: 'g', parameter: { k3: 0.25, k4: 7, k5: 'x' } } },
    { id: 's2', name: 'Audio', nr: 2 }] };
  const ctx = { projekt: () => projekt };
  const gemeldet = new Map([['erz/5/bk/2', 0.75], ['spur/1/bk/3', 0.9]]);
  assert.equal(wertVon(ctx, 'spur/1/bk/3', gemeldet), 0.25, 'the project, not the core row');
  assert.equal(wertVon(ctx, 'spur/1/bk/4', gemeldet), 1);
  assert.equal(wertVon(ctx, 'spur/1/bk/5', gemeldet), 0.5, 'not a number: the default');
  assert.equal(wertVon(ctx, 'spur/1/bk/9', gemeldet), 0.5, 'an untouched knob');
  assert.equal(wertVon(ctx, 'spur/2/bk/3', gemeldet), undefined, 'no bk track on slot 2');
  assert.equal(wertVon({}, 'spur/1/bk/3', gemeldet), undefined, 'no project');
  assert.equal(wertVon(ctx, 'erz/5/bk/2', gemeldet), 0.75);
  assert.equal(wertVon(ctx, 'erz/5/bk/3', gemeldet), undefined, 'the kern has not reported it');
  assert.equal(wertVon(ctx, 'deck/1/filter', gemeldet), undefined);
});

test('wertVon: rack macro row from the project rack on that slot (clamped), none without a strip', () => {
  const rack = (slot, werte) => ({ slot, namen: ['Cutoff', '', '', ''], makros: [{ ziel: [] }, { ziel: [] }, { ziel: [] }, { ziel: [] }], werte });
  const projekt = { spuren: [{ id: 's1', name: 'Lead', nr: 1, rack: rack(2, [0.25, 0, 3, -1]) }], gruppen: [], returns: [] };
  const ctx = { projekt: () => projekt };
  assert.equal(wertVon(ctx, 'rack/2/m1', new Map()), 0.25);
  assert.equal(wertVon(ctx, 'rack/2/m3', new Map()), 1, 'clamped');
  assert.equal(wertVon(ctx, 'rack/2/m4', new Map()), 0, 'clamped');
  assert.equal(wertVon(ctx, 'rack/3/m1', new Map()), undefined, 'no strip on slot 3');
  assert.equal(wertVon({}, 'rack/2/m1', new Map()), undefined, 'no project');
});

test('wertVon: an insert row is the stored stage value scaled onto the core range (slot without a stage: none)', () => {
  const komp = { id: 'i1', art: 'komp', slot: 3, an: true, werte: { schwelle: -30 } };
  const projekt = { spuren: [{ id: 's1', name: 'Lead', nr: 1, inserts: [komp] }], gruppen: [], returns: [] };
  const ctx = { projekt: () => projekt };
  assert.equal(wertVon(ctx, 'ins/komp/3/schwelle', new Map()), 0.5);
  assert.equal(wertVon(ctx, 'ins/komp/3/ratio', new Map()), (4 - 1) / 19, 'not stored yet: the default');
  assert.equal(wertVon(ctx, 'ins/komp/4/schwelle', new Map()), undefined, 'no stage on slot 4');
  komp.werte.schwelle = -99;
  assert.equal(wertVon(ctx, 'ins/komp/3/schwelle', new Map()), 0, 'clamped');
});

// ---- stage 3 task 10: strip rows ----
const streifenProjekt = () => ({
  spuren: [], master: { fader_db: -6 },
  gruppen: [{ id: 'g1', nr: 1, name: 'Drums', fader_db: 0, sends: [{ id: 'r1', db: 6 }] }, { id: 'g2', nr: 2, name: 'Bass', fader_db: -200 }],
  returns: [{ id: 'r1', nr: 1, name: 'Rev A', fader_db: 6, hall: { an: true, decay: 0.7, groesse: 0.3, highcut: 0.9, pre: 0.1, tief: 0.2, fahne: 0.4 } }],
});

test('wertVon: Hall rows are the project value, dB rows go back through the core fader curve (0 dB = 0.501, +6 dB = 1, off = 0)', () => {
  const ctx = { projekt: streifenProjekt };
  const n = (p) => wertVon(ctx, p, new Map());
  assert.equal(n('ret/1/hall/decay'), 0.7);
  assert.equal(n('ret/1/hall/pre'), 0.1);
  assert.ok(Math.abs(n('grp/1/fader') - 10 ** (-6 / 20)) < 1e-12);
  assert.ok(Math.abs(n('grp/1/fader') - 0.501) < 0.001);
  assert.equal(n('grp/1/send/1'), 1, '+6 dB is the top');
  assert.equal(n('grp/1/send/2'), undefined, 'no return 2');
  assert.equal(n('grp/2/fader'), 0, '-200 dB is silent');
  assert.equal(n('ret/1/fader'), 1);
  assert.ok(Math.abs(n('pm/fader') - 10 ** (-12 / 20)) < 1e-12);
  assert.equal(n('grp/3/fader'), undefined, 'no such group');
  assert.equal(wertVon({}, 'pm/fader', new Map()), undefined, 'no project');
});

test('dbZuX is the inverse of the core fader curve: k.max + 20 log10(x)', async () => {
  const { dbZuX } = await import('../areas/learn/value.ts');
  for (const x of [0.01, 0.1, 0.25, 0.5, 0.75, 1]) assert.ok(Math.abs(dbZuX(6 + 20 * Math.log10(x)) - x) < 1e-9, String(x));
  assert.equal(dbZuX(-120), 0);
  assert.equal(dbZuX(40), 1);
});

test('names: "<strip> Level", "<strip> Send <return>", "<return> Size|Decay|High cut|Pre-delay", "Master Level"', async () => {
  const { beschriftung, knopfName } = await import('../areas/learn/beschriftung.ts');
  const ctx = { projekt: streifenProjekt };
  assert.equal(beschriftung(ctx, 'ret/1/hall/decay'), 'Rev A Decay');
  assert.equal(beschriftung(ctx, 'ret/1/hall/groesse'), 'Rev A Size');
  assert.equal(beschriftung(ctx, 'ret/1/hall/highcut'), 'Rev A High cut');
  assert.equal(beschriftung(ctx, 'ret/1/hall/pre'), 'Rev A Pre-delay');
  assert.equal(beschriftung(ctx, 'ret/1/fader'), 'Rev A Level');
  assert.equal(beschriftung(ctx, 'grp/1/fader'), 'Drums Level');
  assert.equal(beschriftung(ctx, 'grp/1/send/1'), 'Drums Send Rev A');
  assert.equal(beschriftung(ctx, 'pm/fader'), 'Master Level');
  assert.equal(knopfName(ctx, 'grp/1/fader'), 'Level (Drums)');
  assert.equal(beschriftung(ctx, 'grp/9/fader'), 'grp/9/fader', 'no such group: the path');
  assert.equal(beschriftung({}, 'pm/fader'), 'pm/fader', 'no project: the path');
});

test('names: no two rows of one return focus share a name; an effect knob called like a strip row carries the effect name (and only on a strip)', async (t) => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { beschriftung, knopfName } = await import('../areas/learn/beschriftung.ts');
  const { zeilenVonZiel } = await import('../areas/controller/vorn_lines.ts');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-namen-'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = d;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; fs.rmSync(d, { recursive: true, force: true }); });
  fs.writeFileSync(path.join(d, 'fx-echo.json'), JSON.stringify({ knoten: [{ art: 'eingang' }], regler_namen: { 1: 'Time', 2: 'Level', 3: 'Send A', 4: 'Feedback' } }));
  const projekt = () => ({ spuren: [{ id: 's1', nr: 1, name: 'Lead', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph: 'x', parameter: {} },
      inserts: [{ id: 'b1', art: 'bk', slot: 1, an: true, werte: {}, graph: 'fx-echo' }] }], master: { fader_db: 0 }, gruppen: [],
    returns: [{ id: 'r5', nr: 1, name: 'Delay5', hall: { an: false }, inserts: [{ id: 'b2', art: 'bk', slot: 2, an: true, werte: {}, graph: 'fx-echo' }] }] });
  const ctx = { projekt };
  const z = zeilenVonZiel(projekt(), 'ret:r5', (g) => ({ front: ['k2', 'k1', 'k3', 'k4'], sections: [{ id: 'a', controls: ['k1', 'k2', 'k3', 'k4'].map((k) => ({ type: 'knob', bind: { param: k } })) }] }));
  assert.deepEqual(z.zeilen, ['ins/bk/2/k2', 'ins/bk/2/k1', 'ins/bk/2/k3', 'ins/bk/2/k4', 'ret/1/fader']);
  const namen = z.zeilen.map((p) => beschriftung(ctx, p));
  assert.deepEqual(namen, ['Delay5 fx-echo Level', 'Delay5 Time', 'Delay5 fx-echo Send A', 'Delay5 Feedback', 'Delay5 Level']);
  assert.equal(new Set(namen).size, namen.length);
  assert.equal(new Set(z.zeilen.map((p) => knopfName(ctx, p))).size, z.zeilen.length);
  assert.equal(beschriftung(ctx, 'ins/bk/1/k2'), 'Lead Level', 'on a track there is no strip row of that name: unchanged');
});

// ---- a project track's strip rows (spur/<nr>/fader, spur/<nr>/send/<r>): the same dB rows as a group's, keyed by the track NUMBER (not the Baukasten slot) ----
const spurStreifenProjekt = () => ({
  master: { fader_db: 0 }, gruppen: [],
  returns: [{ id: 'r1', nr: 1, name: 'Rev A', fader_db: 0, hall: { an: true } }],
  spuren: [{ id: 'a1', nr: 21, name: 'Vocals', art: 'audio', fader_db: 0, sends: [{ id: 'r1', db: 6 }] },
    { id: 'a2', nr: 22, name: 'Pad', art: 'audio', fader_db: -200 },
    { id: 's1', nr: 5, name: 'Lead', art: 'instrument', fader_db: -6, geraet: { art: 'intern', name: 'bk', graph: 'g', parameter: { k1: 0.25 } } }],
});

test('wertVon: a track strip row goes back through the core fader curve like a group row; a Baukasten knob row of the same number is a different row', () => {
  const ctx = { projekt: spurStreifenProjekt };
  const n = (p) => wertVon(ctx, p, new Map());
  assert.ok(Math.abs(n('spur/21/fader') - 0.501) < 0.001, '0 dB');
  assert.equal(n('spur/21/send/1'), 1, '+6 dB is the top');
  assert.equal(n('spur/22/send/1'), 0, 'a send the track does not have is -200 dB: silent');
  assert.equal(n('spur/22/fader'), 0);
  assert.equal(n('spur/21/send/2'), undefined, 'no return 2');
  assert.equal(n('spur/99/fader'), undefined, 'no track with that number');
  assert.ok(Math.abs(n('spur/5/fader') - 10 ** (-12 / 20)) < 1e-12, 'the track with number 5 (slot 1)');
  assert.equal(n('spur/1/bk/1'), 0.25, 'the Baukasten knob row of slot 1 is untouched by the strip rule');
});

test('names: a track strip row is "<track> Level" and "<track> Send <return>", on a display "T<nr> Level"', async () => {
  const { beschriftung, knopfName, anzeigeName } = await import('../areas/learn/beschriftung.ts');
  const ctx = { projekt: spurStreifenProjekt };
  assert.equal(beschriftung(ctx, 'spur/21/fader'), 'Vocals Level');
  assert.equal(beschriftung(ctx, 'spur/21/send/1'), 'Vocals Send Rev A');
  assert.equal(knopfName(ctx, 'spur/21/fader'), 'Level (Vocals)');
  assert.equal(anzeigeName(ctx, 'spur/21/fader'), 'T21 Level');
  assert.equal(anzeigeName(ctx, 'spur/21/send/1'), 'T21 Send Rev A');
  assert.equal(beschriftung(ctx, 'spur/99/fader'), 'spur/99/fader', 'no such track: the path');
});
