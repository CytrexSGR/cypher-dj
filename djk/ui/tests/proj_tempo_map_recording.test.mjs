// Tempo map task 13 and 16: recording under a map. A take may cross a tempo change; loop recording needs equal tempo at the loop ends; a start behind it records at the
// local constant tempo (the run file, the take's beats, offset, comp equality); the receipt deadline counts with the slowest tempo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { projBereich } from '../areas/proj/area.ts';
import { aufnahmeBereich } from '../areas/proj/recording.ts';
import { laufDateiPfad } from '../areas/proj/recording_rettung.ts';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { nehmeTakeAuf } from '../project/recording.ts';
import { pruefKontext } from './support/proj_context.mjs';
import { tmpOrdner } from './support/project.mjs';

const ergebnis = async (p) => { try { const r = await p; return { code: r.code, j: r.j }; } catch (x) { return { code: x.code, fehler: x.fehler, text: x.extra?.text }; } };
const KARTE = [{ beat: 32, bpm: 140 }];            // base 120, a step to 140 on beat 32 (ends on 33)

async function bereit(t, { karte = KARTE, vorzaehler = 0, base = 120, uhr = base, kartenZustand } = {}) {
  const k = pruefKontext();
  const fristen = [];
  const roh = k.warteQuittung.bind(k);
  k.warteQuittung = async (id, ab, bisEnde, rest) => {
    const g = k.gesendet.find((x) => x.id === id);
    if (g?.adresse !== '/k/rec/start') return roh(id);
    if (rest !== undefined) fristen.push(rest);
    return { status: 2, grund: '' };
  };
  const d = tmpOrdner(t, 'djk-tkauf-');
  const b = projBereich(k, { wurzel: path.join(d, 'projekte'), arbeitsordner: path.join(d, 'arr'), arrFristMs: 30 });
  t.after(() => b.sitzung.schliesse());
  const br = aufnahmeBereich(k, b.zugang, { fristMs: 60, ...(kartenZustand ? { kartenZustand } : {}) });
  t.after(() => br.aufnahme.schliesse());
  const s = b.sitzung;
  await s.neu('R', 'andreas');
  s.ereignis('/uhr', { beat: 2, bpm: uhr });   // the master the run finds: the local tempo, so no ramp is needed
  await s.aendern({ rev: 0, label: 'Spur', befehle: [{ befehl: 'tempo_setzen', bpm: base }, { befehl: 'spur_neu', art: 'audio', name: 'G' }] }, 'andreas');
  const pr = s.aktuell().j.projekt;
  const befehle = [{ befehl: 'spur_aendern', spur_id: pr.spuren[0].id, eingang: { art: 'intern', name: 'erz/1' }, arm: true },
    { befehl: 'tempo_karte_setzen', eintraege: karte }];
  if (vorzaehler > 0) befehle.push({ befehl: 'aufnahme_setzen', vorzaehler_takte: vorzaehler });
  await s.aendern({ rev: pr.rev, label: 'Arm', befehle }, 'andreas');
  k.leere();
  const o = b.zugang.offen();
  return { k, a: br.aufnahme, aktuellProjekt: () => s.aktuell().j.projekt, aendern: (x) => s.aendern(x, 'andreas'), fristen, ordner: o.ordner, kern: (adr, f) => { b.ereignis(adr, f); br.aufnahme.ereignis(adr, f); } };
}
const laufBpm = (e) => {
  const dir = path.join(e.ordner, 'aufnahmen');
  const f = fs.readdirSync(dir).find((x) => x.startsWith('.laufend-'));
  return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).tempo_bpm;
};

test('a start before the last tempo change is accepted: the core gets /k/rec/start and the run holds the map', async (t) => {
  const e = await bereit(t);
  const r = await ergebnis(e.a.start({ von_beat: 16 }, 'andreas'));
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.equal(e.k.an('/k/rec/start').length, 1);
  assert.deepEqual(e.a.lauf.karte, { tempo_bpm: 120, tempo_karte: KARTE });
  const mitte = await ergebnis(e.a.stopp('andreas'));   // a start inside the ramp is not refused either
  assert.ok(mitte.code === 200 || mitte.code === 409 || mitte.code === 503, JSON.stringify(mitte));
});

test('the run holds a copy of the map, not the project object', async (t) => {
  const e = await bereit(t);
  assert.equal((await ergebnis(e.a.start({ von_beat: 16 }, 'andreas'))).code, 200);
  assert.notEqual(e.a.lauf.karte.tempo_karte, e.aktuellProjekt().tempo_karte);
  assert.deepEqual(e.a.lauf.karte.tempo_karte, e.aktuellProjekt().tempo_karte);
});

test('a run inside a running transport under the map is accepted and holds the map', async (t) => {
  const e = await bereit(t);
  e.kern('/zustand/arr', { status: 2, nr: 1 });
  const r = await ergebnis(e.a.start({}, 'andreas'));
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.equal(e.a.lauf.laufend, true);
  assert.deepEqual(e.a.lauf.karte, { tempo_bpm: 120, tempo_karte: KARTE });
});

test('without a map the run holds no map', async (t) => {
  const e = await bereit(t, { karte: [] });
  assert.equal((await ergebnis(e.a.start({ von_beat: 4 }, 'andreas'))).code, 200);
  assert.equal(e.a.lauf.karte, null);
});

test('a start behind the last change records at 140: the run file keeps 140', async (t) => {
  const e = await bereit(t, { uhr: 140 });
  const r = await ergebnis(e.a.start({ von_beat: 40 }, 'andreas'));
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.equal(laufBpm(e), 140, 'the rescue record stores the local tempo');
});

test('without a map the run keeps the base tempo (old path)', async (t) => {
  const e = await bereit(t, { karte: [] });
  const r = await ergebnis(e.a.start({ von_beat: 4 }, 'andreas'));
  assert.equal(r.code, 200, JSON.stringify(r));
  assert.equal(laufBpm(e), 120);
});

test('the receipt deadline counts with the slowest tempo (60 instead of the base 120)', async (t) => {
  const lang = await bereit(t, { karte: [{ beat: 8, bpm: 60 }], vorzaehler: 1, uhr: 60 });
  assert.equal((await ergebnis(lang.a.start({ von_beat: 16 }, 'andreas'))).code, 200);
  const ohne = await bereit(t, { karte: [], vorzaehler: 1 });
  assert.equal((await ergebnis(ohne.a.start({ von_beat: 16 }, 'andreas'))).code, 200);
  // quant 2 (4 beats) plus one bar count-in (4 beats) = 8 beats: 8 s at 60 BPM against 4 s at 120, plus the same 4 s rest
  assert.ok(lang.fristen[0] - ohne.fristen[0] > 3900 && lang.fristen[0] - ohne.fristen[0] < 4100, `${lang.fristen[0]} vs ${ohne.fristen[0]}`);
});

test('the take lies on the right beats at the local tempo: 2 s at 140 are 4.6667 beats, offset and comp copy use 140', () => {
  const gerat = (p) => fuehreListeAus(p, [{ befehl: 'spur_neu', art: 'audio', name: 'G' }, { befehl: 'tempo_karte_setzen', eintraege: KARTE }]).projekt;
  const p = gerat(neuesProjekt('x'));
  const spurId = p.spuren[0].id;
  const q = nehmeTakeAuf(structuredClone(p), { spurId, startBeat: 40, laengeBeats: (96000 / 48000) * (140 / 60), sha256: 'a'.repeat(64), pfadHinweis: 'x.wav',
    name: 'T', versatzSamples: 480, nachlaufSamples: 480, punch: { von_beat: 41, bis_beat: 43 } });
  const c = q.spuren[0].clips[0];
  assert.ok(Math.abs(c.laenge_beats - 2) < 1e-9, `length ${c.laenge_beats}`);
  assert.ok(Math.abs(c.offset_s - (480 / 48000 + 60 / 140)) < 1e-12, `offset ${c.offset_s}: the punch-in part before the clip is 1 beat at 140`);
  // the same take without a map at 120 gives another length: the local tempo is what decides
  const p0 = fuehreListeAus(neuesProjekt('x'), [{ befehl: 'spur_neu', art: 'audio', name: 'G' }]).projekt;
  const q0 = nehmeTakeAuf(structuredClone(p0), { spurId: p0.spuren[0].id, startBeat: 40, laengeBeats: 4, sha256: 'a'.repeat(64), pfadHinweis: 'x.wav', name: 'T',
    versatzSamples: 480, nachlaufSamples: 480, punch: { von_beat: 41, bis_beat: 43 } });
  assert.ok(Math.abs(q0.spuren[0].clips[0].offset_s - (480 / 48000 + 60 / 120)) < 1e-12);
});

test('a start behind the last change brings the master to 140, not the base 120', async (t) => {
  const e = await bereit(t);                                               // the master stands on 120
  const r = await ergebnis(e.a.start({ von_beat: 40 }, 'andreas'));
  assert.equal(r.code, 503, 'the test core answers no ramp: the start stops there');
  const rampen = e.k.an('/k/tempo/rampe');
  assert.equal(rampen.length, 1, 'the master tempo way was used');
  assert.equal(rampen[0].felder.ziel_bpm, 140);
});

test('with the loop on, different tempi at its two ends are refused with the text naming both', async (t) => {
  const e = await bereit(t);
  const pr = e.aktuellProjekt();
  await e.aendern({ rev: pr.rev, label: 'Loop', befehle: [{ befehl: 'loop_setzen', an: true, von_beat: 16, bis_beat: 48 }] });
  e.k.leere();
  const r = await ergebnis(e.a.start({ von_beat: 40 }, 'andreas'));
  assert.deepEqual([r.code, r.fehler], [409, 'tempo_karte']);
  assert.equal(r.text, 'Loop recording needs the same tempo at both loop ends; the tempo map plays 120 BPM at the loop start and 140 BPM at its end: '
    + 'make them equal, or switch the loop off to record across the change.');
  assert.equal(e.k.an('/k/rec/start').length, 0);
});

test('with the loop on, equal tempi at both ends are accepted although the tempo dips between them (map B, loop 56..104)', async (t) => {
  const e = await bereit(t, { karte: [{ beat: 64, bpm: 140 }, { beat: 96, bpm: 120 }] });
  const pr = e.aktuellProjekt();
  await e.aendern({ rev: pr.rev, label: 'Loop', befehle: [{ befehl: 'loop_setzen', an: true, von_beat: 56, bis_beat: 104 }] });
  e.k.leere();
  const r = await ergebnis(e.a.start({ von_beat: 56 }, 'andreas'));
  assert.equal(r.code, 200, JSON.stringify(r));
});

test('with the loop on, a loop end inside a ramp is refused even when the tempi match', async (t) => {
  const e = await bereit(t, { karte: [{ beat: 64, bpm: 140, rampe_beats: 8 }, { beat: 72, bpm: 120 }] });
  const pr = e.aktuellProjekt();
  await e.aendern({ rev: pr.rev, label: 'Loop', befehle: [{ befehl: 'loop_setzen', an: true, von_beat: 56, bis_beat: 68 }] });
  e.k.leere();
  const r = await ergebnis(e.a.start({ von_beat: 56 }, 'andreas'));
  assert.deepEqual([r.code, r.fehler], [409, 'tempo_karte']);
});

test('with the loop on behind the last change the start is accepted', async (t) => {
  const e = await bereit(t, { uhr: 140 });
  const pr = e.aktuellProjekt();
  await e.aendern({ rev: pr.rev, label: 'Loop', befehle: [{ befehl: 'loop_setzen', an: true, von_beat: 36, bis_beat: 48 }] });
  e.k.leere();
  const r = await ergebnis(e.a.start({ von_beat: 40 }, 'andreas'));
  assert.equal(r.code, 200, JSON.stringify(r));
});

// review follow-up N1: the core plays the map only in its state aktiv (1); under uebersteuert (2) and aus (3) a take would get beats and a stamp of a map that was
// not played. The state is the one the output area mirrors (/zustand/arr/tempo_karte); the recording area reads it through the option, no listener of its own.
const NICHT_AKTIV = 'tempo_karte_nicht_aktiv';
for (const [zustand, name] of [[2, 'overridden by a hand ramp'], [3, 'switched off']]) {
  for (const laufend of [false, true]) {
    test(`a start under a map the core has ${name}${laufend ? ' inside a running transport' : ''} is refused ${NICHT_AKTIV} and sends nothing`, async (t) => {
      const z = { v: zustand };
      const e = await bereit(t, { kartenZustand: () => z.v });
      if (laufend) e.kern('/zustand/arr', { status: 2, nr: 1 });
      const r = await ergebnis(e.a.start({ von_beat: 16 }, 'andreas'));
      assert.deepEqual([r.code, r.fehler], [409, NICHT_AKTIV], JSON.stringify(r));
      assert.equal(r.text, `the core does not play the tempo map (${name}), so a take would get beats and a stamp of a map that was not played; `
        + 'switch the map on again (Map on again in the tempo lane; tool action tempo_karte_an), then record again');
      assert.equal(e.k.gesendet.length, 0, `nothing went to the core: ${JSON.stringify(e.k.gesendet.map((g) => g.adresse))}`);
      assert.equal(e.a.lauf, null);
      z.v = 1;                                                            // the map is on again: the same start runs
      assert.equal((await ergebnis(e.a.start({ von_beat: 16 }, 'andreas'))).code, 200);
    });
  }
}

for (const [zustand, name] of [[0, 'no map in the core'], [1, 'aktiv'], [undefined, 'not reported']]) {
  test(`a start under a map with the core state ${name} is accepted`, async (t) => {
    const e = await bereit(t, { kartenZustand: () => zustand });
    assert.equal((await ergebnis(e.a.start({ von_beat: 16 }, 'andreas'))).code, 200);
  });
}

test('a start without a map is accepted whatever the core state says', async (t) => {
  for (const zustand of [2, 3]) {
    const e = await bereit(t, { karte: [], kartenZustand: () => zustand });
    assert.equal((await ergebnis(e.a.start({ von_beat: 4 }, 'andreas'))).code, 200, `state ${zustand}`);
  }
});
