// Find sound part 2 task 5: the path file check, the loader, the placeholders, and the Dub chord path (project/bauweg.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pruefeBauweg, pruefeStation, ladeBauweg, bauwegListe, setzeEin, brauchtFehlt, BAUWEG_ORDNER } from '../project/bauweg.ts';
import { wendeAn } from '../project/graph_umbau.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';

const hier = path.dirname(fileURLToPath(import.meta.url));
const start = () => JSON.parse(fs.readFileSync(path.join(hier, '../../instruments/modular_dsp/demos/sem-house-akkord.json'), 'utf8'));
const weg = () => ladeBauweg('dub-akkord');
const ID = ['hohl', 'bits', 'bandpass', 'wobble', 'chuff', 'echo', 'echofilter', 'raum', 'band', 'duck'];

test('the Dub path passes its check', () => {
  assert.deepEqual(pruefeBauweg(JSON.parse(fs.readFileSync(path.join(BAUWEG_ORDNER, 'dub-akkord.json'), 'utf8'))), []);
  const w = weg();
  assert.ok(w);
  assert.deepEqual(w.stationen.map((s) => s.id), ID);
  assert.equal(w.start_graph, 'sem-house-akkord');
  assert.ok(w.ausnahme);
  assert.deepEqual(bauwegListe().find((b) => b.name === 'dub-akkord'), { name: 'dub-akkord', titel: 'Dub chord', stationen: 10, braucht_kick: true });
});

test('every graph station applies to the start graph in order, and each alternative alone', () => {
  const stationen = weg().stationen.slice(0, 5);
  let g = start();
  for (const s of stationen) {
    assert.ok(s.alternativen.length >= 1 && s.alternativen.length <= 3);
    for (const a of s.alternativen) {
      const allein = wendeAn(start(), a.ops ?? []);
      assert.ok(!('fehler' in allein), `${s.id}/${a.id} alone: ${allein.fehler}`);
    }
    const r = wendeAn(g, s.alternativen[0].ops ?? []);
    assert.ok(!('fehler' in r), `${s.id} in order: ${r.fehler}`);
    g = r.graph;
  }
  assert.equal(g.kanten.find((e) => e.nach === 'vca.a').von, 'bits.aus', 'bit reduction sits before the amp, behind the band-pass');
  assert.ok(g.knoten.some((k) => k.id === 'k_chuff' && k.nr === 8), 'the Chuff knob takes the next free number');
});

test('knob values of the Dub path are 0..1 and match the graph ranges', () => {
  const w = weg();
  const alt = (s, a) => w.stationen.find((x) => x.id === s).alternativen.find((x) => x.id === a);
  assert.equal(alt('bandpass', 'bp-450').werte.k1, 0.252);   // 200..5000 log: 450 Hz
  const echo = alt('echo', 'frei373').befehle[0].werte;
  assert.equal(echo.k1, 1, 'Time on Free');
  assert.equal(echo.k7, 0, 'ping-pong off');
  assert.ok(Math.abs(echo.k2 - 0.5) < 0.01, '373 ms is the centre of Free time (375 ms)');
  assert.ok(Math.abs(echo.k3 - 0.2 / 0.45 * 0.5) < 0.01, 'feedback 20 %: below the 45 % centre');
  assert.equal(alt('echo', 'punkt').befehle[0].werte.k1, 0.2857);
});

test('the Dub path offers only alternatives that differ by measurement, at least two per station (hearing report E4, 2026-12-04)', () => {
  // measured pairs that could not be told apart (fine spectrum under 3 dB, envelope under 1 dB, level under 1 dB): b10 and b8, bp and bp-reso,
  // d30 / d80 / d150, hc1500 / lc400-hc2500 / lc800, wow and wow-drive. One of each pair is kept.
  const ids = Object.fromEntries(weg().stationen.map((s) => [s.id, s.alternativen.map((a) => a.id)]));
  assert.deepEqual(ids.bits, ['b10', 'b6']);
  assert.deepEqual(ids.bandpass, ['bp', 'bp-450']);
  assert.deepEqual(ids.chuff, ['d30', 'd150']);
  assert.deepEqual(ids.echofilter, ['hc1500', 'lc800']);
  assert.deepEqual(ids.band, ['wow', 'drive']);
  for (const s of weg().stationen) {
    if (s.id !== 'duck') assert.ok(s.alternativen.length >= 2, `${s.id} keeps at least two alternatives`);
  }
});

test('echo alternative frei264 stays within 6 dB of its sisters: feedback 60 %, not the 85 % that ran up to +25 dB (hearing report E4)', () => {
  const alt = weg().stationen.find((x) => x.id === 'echo').alternativen.find((x) => x.id === 'frei264');
  assert.match(alt.text, /feedback 60 %/);
  const fb = alt.befehle[0].werte.k3;                       // Feedback knob: 0..95 %, 45 % at 0.5 (linear on both halves)
  const prozent = fb <= 0.5 ? fb * 0.9 : 0.45 + (fb - 0.5) * 1.0;
  assert.ok(Math.abs(prozent - 0.6) < 0.005, `feedback ${prozent}`);
  assert.ok(prozent <= 0.65, 'above about 70 % the saturated loop builds up (measured: 75 % +7 dB, 80 % +17 dB, 85 % +25 dB against the sisters)');
});

test('the commands of every alternative run through the project reducer', () => {
  let p = fuehreListeAus(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio' }, { befehl: 'spur_neu', art: 'audio' }]).projekt;
  const [spur, kick] = p.spuren.map((s) => s.id);
  for (const s of weg().stationen) {
    for (const a of s.alternativen) {
      if (!a.befehle?.length) continue;
      let q = p;
      if (s.braucht?.stufe) {
        q = fuehreListeAus(q, [{ befehl: 'insert_setzen', strang_id: spur, pos: 0, art: 'bk', graph: s.braucht.stufe }]).projekt;
      }
      const r = setzeEin(a.befehle, { spur, kick, projekt: q });
      assert.ok(!('fehler' in r), `${s.id}/${a.id}`);
      assert.doesNotThrow(() => fuehreListeAus(q, r.befehle), `${s.id}/${a.id}`);
    }
  }
  // a station with an insert_setzen lands at the end of the chain, also behind an earlier stage of the round
  p = fuehreListeAus(p, [{ befehl: 'insert_setzen', strang_id: spur, pos: 0, art: 'komp' }]).projekt;
  const r = setzeEin(weg().stationen[5].alternativen[0].befehle, { spur, projekt: p });
  assert.equal(r.befehle[0].pos, 1);
});

test('placeholders: $spur and $kick are replaced', () => {
  const p = neuesProjekt('T');
  const r = setzeEin([{ befehl: 'duck_durch_kick', spur_id: '$spur', kick_id: '$kick' }], { spur: 's1', kick: 's2', projekt: p });
  assert.deepEqual(r, { befehle: [{ befehl: 'duck_durch_kick', spur_id: 's1', kick_id: 's2' }] });
  const ohne = setzeEin([{ befehl: 'duck_durch_kick', spur_id: '$spur', kick_id: '$kick' }], { spur: 's1', projekt: p });
  assert.equal(ohne.fehler, 'station_braucht');
  assert.match(ohne.text, /kick/);
});

test('placeholders: $stufe names the last stage of that graph, or answers station_braucht', () => {
  const p = fuehreListeAus(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio' }]).projekt;
  const befehl = [{ befehl: 'insert_werte_setzen', insert_id: { $stufe: 'fx-echo' }, werte: { k5: 0.3 } }];
  const leer = setzeEin(befehl, { spur: 's1', projekt: p });
  assert.equal(leer.fehler, 'station_braucht');
  assert.match(leer.text, /fx-echo/);
  const eins = fuehreListeAus(p, [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'bk', graph: 'fx-echo' },
    { befehl: 'insert_setzen', strang_id: 's1', pos: 1, art: 'komp' },
    { befehl: 'insert_setzen', strang_id: 's1', pos: 2, art: 'bk', graph: 'fx-echo' }]).projekt;
  const ids = eins.spuren[0].inserts.filter((i) => i.graph === 'fx-echo').map((i) => i.id);
  assert.equal(ids.length, 2);
  assert.equal(setzeEin(befehl, { spur: 's1', projekt: eins }).befehle[0].insert_id, ids[1]);
  assert.equal(JSON.stringify(befehl).includes('$stufe'), true, 'the input is not changed');
});

test('brauchtFehlt gives the sentence of station_braucht', () => {
  const echoStation = weg().stationen.find((s) => s.id === 'echofilter');
  const duck = weg().stationen.find((s) => s.id === 'duck');
  const spur = { id: 's1', name: 'Chord', inserts: [] };
  assert.match(brauchtFehlt(echoStation, { spur }), /fx-echo/);
  assert.equal(brauchtFehlt(echoStation, { spur: { ...spur, inserts: [{ id: 'i1', art: 'bk', graph: 'fx-echo' }] } }), null);
  assert.match(brauchtFehlt(duck, { spur }), /kick/);
  assert.equal(brauchtFehlt(duck, { spur, kick: 's2' }), null);
  assert.equal(brauchtFehlt(weg().stationen[0], { spur }), null);
});

test('refusals name the path to the field', () => {
  const alt = (id = 'a') => ({ id, text: 'x', werte: { k1: 0.5 } });
  const sta = (extra = {}) => ({ id: 's', titel: 'T', entscheidung: 'E', alternativen: [alt()], ...extra });
  assert.deepEqual(pruefeStation(sta(), 'stationen[0]'), []);
  const e1 = pruefeStation(sta({ foo: 1 }), 'stationen[0]');
  assert.ok(e1.some((t) => t.startsWith('stationen[0].foo')), e1.join('|'));
  const e2 = pruefeStation(sta({ alternativen: [alt('a'), alt('b'), alt('c'), alt('d')] }), 'stationen[0]');
  assert.ok(e2.some((t) => t.startsWith('stationen[0].alternativen')), e2.join('|'));
  const e3 = pruefeStation(sta({ alternativen: [{ ...alt(), text: 'x'.repeat(61) }] }), 'stationen[0]');
  assert.ok(e3.some((t) => t.startsWith('stationen[0].alternativen[0].text')), e3.join('|'));
  const e4 = pruefeStation(sta({ alternativen: [{ ...alt(), werte: { k65: 0.5 } }] }), 'stationen[0]');
  assert.ok(e4.some((t) => t.startsWith('stationen[0].alternativen[0].werte.k65')), e4.join('|'));
  const e5 = pruefeStation(sta({ alternativen: [{ ...alt(), werte: { k1: 1.5 } }] }), 'stationen[0]');
  assert.ok(e5.some((t) => t.startsWith('stationen[0].alternativen[0].werte.k1')));
  const e6 = pruefeStation(sta({ alternativen: [{ ...alt(), ops: [{ op: 'nope' }] }] }), 'stationen[0]');
  assert.ok(e6.some((t) => t.startsWith('stationen[0].alternativen[0].ops[0]')));
  const e7 = pruefeStation(sta({ id: 'Bad Id' }), 'stationen[0]');
  assert.ok(e7.some((t) => t.startsWith('stationen[0].id')));
  const e8 = pruefeStation(sta({ alternativen: [] }), 'stationen[0]');
  assert.ok(e8.some((t) => t.startsWith('stationen[0].alternativen')));
  const e9 = pruefeStation(sta({ alternativen: [{ id: 'a', text: 'x' }] }), 'stationen[0]');
  assert.ok(e9.some((t) => t.startsWith('stationen[0].alternativen[0]')), 'an alternative that changes nothing');
  const e10 = pruefeStation(sta({ alternativen: [{ ...alt(), befehle: [{ befehl: 'x', a: { $stufe: 'fx-echo' } }] }] }), 'stationen[0]');
  assert.ok(e10.some((t) => /stufe/.test(t)), '$stufe needs braucht.stufe');
});

test('pruefeBauweg refuses a path with unknown fields, doubled ids and too many stations', () => {
  const w = JSON.parse(JSON.stringify(weg()));
  assert.ok(pruefeBauweg({ ...w, kommentar: 'x' }).some((t) => t.startsWith('kommentar')));
  assert.ok(pruefeBauweg({ ...w, schema: 2 }).some((t) => t.startsWith('schema')));
  assert.ok(pruefeBauweg({ ...w, stationen: [w.stationen[0], w.stationen[0]] }).some((t) => t.startsWith('stationen[1].id')));
  assert.ok(pruefeBauweg({ ...w, stationen: [] }).some((t) => t.startsWith('stationen')));
  const viele = Array.from({ length: 21 }, (_, i) => ({ ...w.stationen[0], id: `s${i}` }));
  assert.ok(pruefeBauweg({ ...w, stationen: viele }).some((t) => t.startsWith('stationen')));
  assert.ok(pruefeBauweg(null).length > 0);
});

test('a broken path file is refused with the field path and never half-loaded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-'));
  const w = JSON.parse(JSON.stringify(weg()));
  w.stationen[2].alternativen[0].text = 'x'.repeat(61);
  fs.writeFileSync(path.join(dir, 'kaputt.json'), JSON.stringify({ ...w, name: 'kaputt' }));
  fs.writeFileSync(path.join(dir, 'schief.json'), '{ not json');
  fs.writeFileSync(path.join(dir, 'anders.json'), JSON.stringify(w));   // name inside differs from the file name
  fs.writeFileSync(path.join(dir, 'gut.json'), JSON.stringify({ ...weg(), name: 'gut' }));
  assert.equal(ladeBauweg('kaputt', dir), null);
  assert.equal(ladeBauweg('schief', dir), null);
  assert.equal(ladeBauweg('anders', dir), null);
  assert.equal(ladeBauweg('fehlt', dir), null);
  assert.equal(ladeBauweg('../x', dir), null);
  assert.equal(ladeBauweg('gut', dir).name, 'gut');
});
