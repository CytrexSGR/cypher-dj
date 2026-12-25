// Set to project, the drum kit of stream 1: the kit that sounded (a combined kit a+b, a change during the recording) and no refusal of the whole set
// for one pattern the project cannot play. Uses the real note function of the route (strudelNotenVon) with kit folders written for the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stromSpur } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { JAM_TAKTE, jamSchleife } from '../project/jam_loop.ts';
import { leseJournal, setZuProjekt } from '../project/set_project.ts';
import { strudelNotenVon } from '../areas/proj/jam_production.ts';
import { kitKlaenge } from '../areas/proj/kits.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';

const kits = fs.mkdtempSync(path.join(os.tmpdir(), 'setkit-'));
process.env.CYPHERDJ_KIT_ORDNER = kits;
function kit(name, klaenge) {
  fs.mkdirSync(path.join(kits, name), { recursive: true });
  fs.writeFileSync(path.join(kits, name, 'kit.json'), JSON.stringify({ name, klaenge: klaenge.map(([n, note]) => ({ name: n, note })) }));
}
kit('minikit', [['bd:0', 0], ['bd:1', 1], ['hh:0', 3]]);
kit('rec', [['vox:0', 0], ['bd:0', 2]]);
kit('other', [['bd:0', 7], ['hh:0', 9]]);

const leer4 = () => [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }];
const liveProjekt = () => fuehreListeAus(livePlayer(leer4()), [
  { befehl: 'platz_setzen', platz: 3, typ: 'strudel' }, { befehl: 'strom_spur_neu', strom: 1 }, { befehl: 'strom_spur_neu', strom: 5 },
]).projekt;
const lies = (a) => musterZuEreignissen({ code: a.code, takte: a.takte });
const loopVon = (code) => jamSchleife(musterZuEreignissen({ code, takte: JAM_TAKTE })).loop_takte;
const deps = (live) => ({ strudelNoten: strudelNotenVon(live, lies), loopVon, kitKlaenge });
const stromRow = (strom, text) => ({ strom, text, versatz: 0, von: 'cypher', bezeichnung: null, nr: 1, ab_beat: 0 });
const kopf = (o) => ({ art: 'kopf', v: 1, datei: '/m/set1.wav', uhr: { beat: 16, bpm: 128, sample: 0 }, taktart: [4, 4], live: { slug: 'live', rev: 3 },
  stroeme: [stromRow(1, o.drums), stromRow(5, 'note("c3 e3")')], graphen: { 'erz/5': 'bass1' }, regler: {}, wirt: {}, kit: o.kit, maschinen: [] });
const ende = { art: 'ende', uhr: { beat: 80, bpm: 128, sample: 0 }, maschinen_verlauf: {} };
const DATEI = { s0: 0, rate: 48000, frames: Math.round(16 * 4 * 60 / 128 * 48000) };
function wandle(o) {
  const live = o.live ?? liveProjekt();
  const zeilen = [kopf({ drums: o.drums ?? 's("bd*4")', kit: o.kit === undefined ? { name: 'minikit' } : o.kit }), ...(o.zeilen ?? []), ende];
  const r = setZuProjekt({ journal: leseJournal(zeilen.map((z) => JSON.stringify(z)).join('\n')), live, endeDatei: DATEI }, deps(live));
  const g = pruefeProjekt(JSON.parse(JSON.stringify({ ...r.projekt, name: 'set' })));
  assert.ok(!('fehler' in g), g.fehler);
  const spuren = (strom) => r.spuren.filter((x) => x.quelle === `strom ${strom}`).map((x) => r.projekt.spuren.find((s) => s.id === x.spur_id));
  return { r, spuren };
}
const toene = (spur) => [...new Set(spur.clips.flatMap((c) => c.noten.map((n) => n.ton)))].sort((a, b) => a - b);

test('a sound the kit does not have silences those hits only, as it did live, with a hint that names it', () => {
  const { r, spuren } = wandle({ drums: 's("bd rim bd:1 rim")' });
  assert.equal(spuren(1).length, 1);
  assert.deepEqual(toene(spuren(1)[0]), [0, 1]);
  assert.ok(r.hinweise.some((h) => /rim/.test(h) && /silent/.test(h)), r.hinweise.join('; '));
  assert.ok(spuren(5)[0].clips.length > 0);
});

test('a combined kit a+b gives one track per part, each with the hits that part played', () => {
  // bd has two variants in minikit and one in rec (which overrides bd:0): "bd" is the one of rec, "bd:1" the one of minikit
  const nr1 = stromSpur(liveProjekt(), 1).nr;
  const { r, spuren } = wandle({ kit: { name: 'minikit+rec' }, drums: 's("bd vox hh bd:1")',
    zeilen: [{ art: 'regler', beat: 24, pfad: `spur/${nr1}/fader`, wert: -6, halter: 'mensch' }] });
  const [a, b] = spuren(1);
  assert.equal(spuren(1).length, 2, r.hinweise.join('; '));
  assert.equal(a.geraet.kit, 'minikit');
  assert.equal(b.geraet.kit, 'rec');
  assert.deepEqual(toene(a), [1, 3]);
  assert.deepEqual(toene(b), [0, 2]);
  for (const s of [a, b]) assert.deepEqual(s.automation.map((x) => [x.ziel, x.punkte.length > 0]), [['fader', true]], s.name);
  assert.ok(!r.hinweise.some((h) => /silent/.test(h)), r.hinweise.join('; '));
  // a part that never plays leaves no track behind
  const nur = wandle({ kit: { name: 'minikit+rec' }, drums: 's("hh*4")' });
  assert.deepEqual(nur.spuren(1).map((s) => s.geraet.kit), ['minikit']);
});

test('a kit change during the recording splits the drum track at that bar', () => {
  const { spuren } = wandle({ zeilen: [{ art: 'kit', beat: 48, strom: 1, name: 'other' }] });
  const [a, b] = spuren(1);
  assert.equal(spuren(1).length, 2);
  assert.equal(a.geraet.kit, 'minikit');
  assert.equal(b.geraet.kit, 'other');
  assert.equal(a.clips.at(-1).start_beat + a.clips.at(-1).laenge_beats, 32);
  assert.equal(b.clips[0].start_beat, 32);
  assert.deepEqual(toene(b), [7]);
});

test('a refusal of one pattern leaves that stretch silent and converts the rest of the set', () => {
  const { r, spuren } = wandle({ kit: { name: 'gone' } });
  assert.ok(spuren(5)[0].clips.some((c) => c.noten.length > 0));
  assert.ok(spuren(1).every((s) => s.clips.every((c) => c.noten.length === 0)));
  assert.ok(r.hinweise.some((h) => /stream 1/.test(h) && /kit_unbekannt/.test(h) && /bar 1\b/.test(h)), r.hinweise.join('; '));
});

test('an old journal without a kit takes the base kit the live project recorded for the stream', () => {
  const live = { ...liveProjekt(), strom_kits: { 1: 'other' } };
  const { r, spuren } = wandle({ kit: null, live });
  assert.equal(spuren(1)[0].geraet.kit, 'other');
  assert.ok(r.hinweise.some((h) => /names no kit/.test(h) && /other/.test(h)), r.hinweise.join('; '));
});
