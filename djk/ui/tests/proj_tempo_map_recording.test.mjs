// Tempo map task 13: recording under a map. A start before the last tempo change is refused (tempo_karte); a start behind it records at the
// local constant tempo (the run file, the take's beats, offset, comp equality); the receipt deadline counts with the slowest tempo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { projBereich } from '../areas/proj/area.ts';
import { aufnahmeBereich } from '../areas/proj/recording.ts';
import { laufDateiPfad } from '../areas/proj/recording_rettung.ts';
import { KARTEN_TEXT } from './support/tempo_texte.mjs';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { nehmeTakeAuf } from '../project/recording.ts';
import { pruefKontext } from './support/proj_context.mjs';
import { tmpOrdner } from './support/project.mjs';

const ergebnis = async (p) => { try { const r = await p; return { code: r.code, j: r.j }; } catch (x) { return { code: x.code, fehler: x.fehler, text: x.extra?.text }; } };
const KARTE = [{ beat: 32, bpm: 140 }];            // base 120, a step to 140 on beat 32 (ends on 33)

async function bereit(t, { karte = KARTE, vorzaehler = 0, base = 120, uhr = base } = {}) {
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
  const br = aufnahmeBereich(k, b.zugang, { fristMs: 60 });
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

test('a start before the last tempo change is refused with tempo_karte and the text; nothing goes to the core', async (t) => {
  const e = await bereit(t);
  const r = await ergebnis(e.a.start({ von_beat: 16 }, 'andreas'));
  assert.deepEqual([r.code, r.fehler, r.text], [409, 'tempo_karte', KARTEN_TEXT.aufnahme]);
  assert.equal(e.k.an('/k/rec/start').length, 0);
  assert.equal(e.a.lage().j.lauf, null);
  const mitte = await ergebnis(e.a.start({ von_beat: 32.5 }, 'andreas'));   // inside the ramp
  assert.equal(mitte.fehler, 'tempo_karte');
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

test('with the loop on, a change inside the looped stretch is refused even when the start lies behind it', async (t) => {
  const e = await bereit(t);
  const pr = e.aktuellProjekt();
  await e.aendern({ rev: pr.rev, label: 'Loop', befehle: [{ befehl: 'loop_setzen', an: true, von_beat: 16, bis_beat: 48 }] });
  e.k.leere();
  const r = await ergebnis(e.a.start({ von_beat: 40 }, 'andreas'));
  assert.deepEqual([r.code, r.fehler], [409, 'tempo_karte']);
  assert.equal(e.k.an('/k/rec/start').length, 0);
});

test('with the loop on behind the last change the start is accepted', async (t) => {
  const e = await bereit(t, { uhr: 140 });
  const pr = e.aktuellProjekt();
  await e.aendern({ rev: pr.rev, label: 'Loop', befehle: [{ befehl: 'loop_setzen', an: true, von_beat: 36, bis_beat: 48 }] });
  e.k.leere();
  const r = await ergebnis(e.a.start({ von_beat: 40 }, 'andreas'));
  assert.equal(r.code, 200, JSON.stringify(r));
});
