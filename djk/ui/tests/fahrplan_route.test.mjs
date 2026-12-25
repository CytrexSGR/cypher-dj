// The visible plan on a real page server: GET and POST /fahrplan, the owner's NOT (POST /fahrplan/taste and the learn page target modul/cypher/not),
// the halts, and that the runner really lays a block as an automation track of the AI. No core behind it: the clock is set by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { innen } from './support/inside.mjs';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const fahrten = (nach) => [{ ziel: 'deck/1/filter', ab_takt: 1, takte: 2, nach }];
const eintrag = (text, mehr = {}) => ({ akt: 'open', takte: 16, energie: 2, text, fahrten: fahrten(0.5), ...mehr });
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

async function server(t, versatz, ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'fahrplan-'))) {
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const s = await echterServer(t, 'fp', versatz);
  s.o.opt.preparedDir = path.join(ordner, 'spuren');
  s.o.opt.fahrplanDatei = path.join(ordner, 'fahrplan.json');
  s.bei = (bar) => { s.o.kern.uhr = { beat: (bar - 1) * 4, bpm: 120, mono_ns: 0 }; };
  s.bei(5);
  s.o.warteQuittung = async () => ({ status: 1, grund: '' });
  s.an = (adresse) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === adresse).map((z) => z.felder);
  s.plan = async (frage = '') => (await fetch(`${s.url}/fahrplan${frage}`, { headers: { connection: 'close' } })).json();
  s.ai = (d) => s.post('/fahrplan', d, CYPHER);
  s.er = (d) => s.post('/fahrplan', d);
  s.bis = async (pruefe, was) => {
    for (let i = 0; i < 100; i++) { if (await pruefe()) return; await warte(50); }
    assert.fail(`never: ${was}`);
  };
  return s;
}

test('the AI lays steps, a bad one is refused with its reason; the block is armed as her track fp-<nr> and a prepared track can be used twice', async (t) => {
  const s = await server(t, 30);
  assert.deepEqual([(await s.plan()).zustand, (await s.plan()).offen], ['bereit', 0]);
  assert.equal((await s.post('/spur', { prepare: true, spur: { name: 'hats', fahrten: fahrten(0.3) } }, CYPHER)).code, 200);
  const r = await s.ai({ aktion: 'dazu', eintraege: [
    eintrag('open the hats', { fahrten: undefined, spur: 'hats' }),
    eintrag('open them again', { fahrten: undefined, spur: 'hats' }),
    eintrag('move a ghost', { fahrten: [{ ziel: 'nirgends/x', ab_takt: 1, nach: 1 }] }),
    eintrag('far too long a sentence for the row, far too long a sentence for the row'),
    eintrag('ten bars', { takte: 10 }),
    eintrag('unknown track', { fahrten: undefined, spur: 'nix' }),
  ] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.dazu.map((x) => x.nr), [1, 2]);
  assert.deepEqual(r.j.abgelehnt.map((x) => x.index), [2, 3, 4, 5]);
  assert.ok(r.j.abgelehnt.every((x) => typeof x.grund === 'string' && x.grund.length > 5), JSON.stringify(r.j.abgelehnt));
  assert.equal(s.an('/k/teil').length, 0, 'laying steps sends nothing');
  assert.equal((await s.ai({ aktion: 'los' })).code, 200);
  s.bei(7);
  await s.bis(() => s.an('/k/teil').length === 1, 'the first block armed');
  assert.deepEqual([s.an('/k/teil')[0].plan, s.an('/k/teil')[0].quelle, s.an('/k/teil')[0].ab_beat], ['spur:fp-1', 'cypher', 32]);
  s.bei(9);
  await s.bis(async () => (await s.plan()).laeuft?.nr === 1, 'the first block running');
  s.bei(23);
  await s.bis(() => s.an('/k/teil').length === 2, 'the same prepared track again');
  assert.equal(s.an('/k/teil')[1].plan, 'spur:fp-2');
});

test('NOT is the owner\'s: the AI is refused, an armed block is taken back, and she learns of it', async (t) => {
  const s = await server(t, 31);
  await s.ai({ aktion: 'dazu', eintraege: [eintrag('open the hats', { statt: { text: 'ride the filter', fahrten: fahrten(-0.5) } }), eintrag('bring the bass')] });
  await s.ai({ aktion: 'los' });
  const nein = await s.post('/fahrplan/taste', { taste: 'not' }, CYPHER);
  assert.equal(nein.code, 403);
  s.bei(8);
  await s.bis(() => s.an('/k/teil').length === 1, 'armed');
  const vorher = (await s.plan()).ereignis_nr;
  const r = await s.post('/fahrplan/taste', { taste: 'not' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  await s.bis(() => s.an('/k/abbruch').some((f) => f.plan === 'spur:fp-1'), 'the run taken back');
  const p = await s.plan(`?seit=${vorher}`);
  assert.equal(p.voraus[0].text, 'ride the filter');
  assert.deepEqual(p.ereignisse.map((e) => [e.art, e.text]), [['not', 'open the hats']]);
});

test('the learned target modul/cypher/not acts once per press and never reaches the blend', async (t) => {
  const s = await server(t, 32);
  await s.ai({ aktion: 'dazu', eintraege: [eintrag('open the hats', { statt: { text: 'ride the filter', fahrten: fahrten(-0.5) } })] });
  innen(s.o).vomKern('/e/seitenziel', { ziel: 'modul/cypher/not', wert: 1, quelle: 'andreas' });
  innen(s.o).vomKern('/e/seitenziel', { ziel: 'modul/cypher/not', wert: 0, quelle: 'andreas' });
  await s.bis(async () => (await s.plan()).voraus[0]?.text === 'ride the filter', 'the spare moved in');
  await warte(500);
  innen(s.o).vomKern('/e/seitenziel', { ziel: 'modul/cypher/not', wert: 0, quelle: 'andreas' });
  assert.equal((await s.plan()).voraus.length, 1, 'the release does nothing');
  assert.equal(s.log.filter((z) => String(z.typ).startsWith('blend')).length, 0);
});

test('Stop Cypher, abbrechen and stille halt the plan; releasing starts nothing; the file comes back held', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'fahrplan-neu-'));
  const s = await server(t, 33, ordner);
  await s.ai({ aktion: 'dazu', eintraege: [eintrag('open the hats')] });
  await s.er({ aktion: 'los' });
  innen(s.o).vomKern('/e/ki', { gestoppt: 1 });   // no core behind this server: its event is fed in
  await s.bis(async () => (await s.plan()).zustand === 'gehalten', 'held by Stop Cypher');
  assert.equal((await s.plan()).halt_grund, 'stopp_cypher');
  assert.equal((await s.ai({ aktion: 'los' })).code, 409);
  innen(s.o).vomKern('/e/ki', { gestoppt: 0 });
  await warte(500);
  assert.equal((await s.plan()).zustand, 'gehalten');
  assert.equal(s.an('/k/teil').length, 0);
  s.bei(5);
  await s.er({ aktion: 'los' });
  assert.equal((await s.post('/abbruch', {}, CYPHER)).code, 200);
  assert.deepEqual([(await s.plan()).zustand, (await s.plan()).halt_grund], ['gehalten', 'abbruch']);
  await s.er({ aktion: 'los' });
  await s.ai({ aktion: 'halt', grund: 'stille' });
  assert.equal((await s.plan()).halt_grund, 'stille');
  await s.er({ aktion: 'los' });
  const gespeichert = JSON.parse(fs.readFileSync(path.join(ordner, 'fahrplan.json'), 'utf8'));
  assert.equal(gespeichert.zustand, 'laeuft');
  await s.o.stoppe();
  const b = await server(t, 34, ordner);
  assert.deepEqual([(await b.plan()).zustand, (await b.plan()).halt_grund, (await b.plan()).offen], ['gehalten', 'neustart', 1]);
});

test('the AI cannot take out what starts in less than 16 bars', async (t) => {
  const s = await server(t, 35);
  await s.ai({ aktion: 'dazu', eintraege: [eintrag('open the hats'), eintrag('bring the bass')] });
  await s.ai({ aktion: 'los' });
  const r = await s.ai({ aktion: 'weg', nr: 1 });
  assert.deepEqual([r.code, r.j.fehler], [409, 'zu_nah']);
  assert.equal((await s.ai({ aktion: 'weg', nr: 2 })).code, 200);
  assert.equal((await s.er({ aktion: 'leer' })).code, 200);
  assert.equal((await s.plan()).offen, 0);
});

test('a restart while a block is armed takes its stored run back: it must not start by itself', async (t) => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'fahrplan-scharf-'));
  const s = await server(t, 37, ordner);
  await s.ai({ aktion: 'dazu', eintraege: [eintrag('open the hats')] });
  await s.ai({ aktion: 'los' });
  s.bei(7);
  await s.bis(() => s.an('/k/teil').length === 1, 'armed');
  const spuren = fs.readFileSync(path.join(s.o.wirtBasis(), 'spuren.json'), 'utf8');
  const plan = fs.readFileSync(path.join(ordner, 'fahrplan.json'), 'utf8');
  await s.o.stoppe();
  const b = await server(t, 38, ordner);
  fs.writeFileSync(path.join(ordner, 'fahrplan.json'), plan);
  fs.writeFileSync(path.join(b.o.wirtBasis(), 'spuren.json'), spuren);
  b.o.spurenLaden();   // what the start of the page server does, in this order
  b.o.planNachNeustart();
  await b.bis(() => b.an('/k/abbruch').some((f) => f.plan === 'spur:fp-1'), 'the stored run taken back');
  assert.equal(b.o.spurListe().length, 0);
  assert.equal((await b.plan()).zustand, 'gehalten');
});
