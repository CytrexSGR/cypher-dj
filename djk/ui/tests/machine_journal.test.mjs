// What the machine area tells the set journal (areas/live/machine_journal.ts): every knob value whoever turned it, run changes, the content of a
// machine that goes away, and the head state at the start of a recording.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';

const Z = (extra = {}) => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }], ...extra });

async function aufbau(t, { kaputt = false } = {}) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  for (const n of ['lowline-stimme']) fs.copyFileSync(new URL(`../../instruments/modular_dsp/demos/${n}.json`, import.meta.url), path.join(bk, `${n}.json`));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  let id = 1000;
  const ctx = { ...z.ctx, sende: () => ++id, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas' };
  ctx.verteile = () => {};
  const werte = [], laeufe = [], inhalte = [];
  const wirf = () => { if (kaputt) throw new Error('journal broken'); };
  const journal = {
    maschineWert: (platz, spur, nr, w) => { wirf(); werte.push({ platz, spur, nr, werte: w }); },
    maschineLauf: (platz, lauf) => { wirf(); laeufe.push({ platz, lauf }); },
    vermerke: (art, f) => { wirf(); inhalte.push({ art, ...f }); },
  };
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, journal: () => journal });
  const uhr = (beat) => bereich.ereignis('/uhr', { beat, bpm: 120 });
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  const zelleEv = (sp, f) => bereich.ereignis('/zustand/zelle', { spur: spuren()[sp - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, ...f });
  const ok = async (p) => { const a = await p; assert.equal(a.code, 200, JSON.stringify(a.j)); return a; };
  const neu = () => ok(bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas'));
  const zelle = (slot, extra) => ok(bereich.zelle({ platz: 1, spur: 1, slot, zelle: Z(extra) }, 'andreas'));
  uhr(8);
  return { ...z, bereich, werte, laeufe, inhalte, uhr, spuren, zelleEv, neu, zelle, ok };
}

test('a knob moved on the page and by a controller produces one value each, with place, track and unit', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  z.werte.length = 0;
  await z.ok(z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: 0.7 }, 'andreas'));
  const s = z.spuren()[0].id;
  assert.deepEqual(z.werte, [{ platz: 1, spur: s, nr: 1, werte: { cutoff: 0.7 } }]);
  z.werte.length = 0;
  assert.equal(await z.zugang.maschinenWerte.schreibeHand(s, 'resonanz', 0.3), true);
  assert.deepEqual(z.werte, [{ platz: 1, spur: s, nr: 1, werte: { resonanz: 0.3 } }]);
  z.werte.length = 0;
  z.zugang.maschinenWerte.zeigeHand(s, 'env_mod', 0.9);   // the grip sounds through its core row while it moves
  assert.deepEqual(z.werte, [{ platz: 1, spur: s, nr: 1, werte: { env_mod: 0.9 } }]);
});

test('a kit launch and a value held for a waiting start reach the journal when they sound', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  await z.zelle(1, { regler: { cutoff: 0.2 } });
  await z.zelle(2, { regler: { cutoff: 0.8 } });
  z.werte.length = 0;
  const a = await z.ok(z.bereich.start({ platz: 1, muster: 1 }, 'andreas'));
  assert.deepEqual(z.werte.filter((w) => w.nr === 1).map((w) => w.werte), [{ cutoff: 0.2 }]);
  z.zelleEv(1, { zelle: 1, ab_beat: a.j.ab_beat });
  z.uhr(a.j.ab_beat + 1);
  z.werte.length = 0;
  const b = await z.ok(z.bereich.start({ platz: 1, muster: 2 }, 'andreas'));
  await z.ok(z.bereich.live({ platz: 1, spur: 1, param: 'resonanz', wert: 0.4 }, 'andreas', false, b.j.ab_beat));
  assert.equal(z.werte.length, 0, 'nothing sounds before the start lands');
  z.zelleEv(1, { zelle: 2, ab_beat: b.j.ab_beat });
  assert.deepEqual(z.werte.map((w) => w.werte), [{ cutoff: 0.8, resonanz: 0.4 }]);
});

test('a device value that a project write changes (load, undo) is a value of the journal too', async (t) => {
  const z = await aufbau(t);
  await z.ok(z.bereich.neu({ platz: 1, typ: 'lowline' }, 'andreas'));   // Cypher Modular tracks: their knobs are values of the project
  const s = z.spuren()[0].id;
  z.werte.length = 0;
  await z.zugang.aendern({ rev: z.projekt().rev, label: 'x', befehle: [{ befehl: 'geraet_param_setzen', spur_id: s, param: 'k3', wert: 0.25 }] }, 'andreas');
  assert.deepEqual(z.werte.map((w) => [w.spur, w.werte.k3]), [[s, 0.25]]);
  z.werte.length = 0;
  await z.zugang.aendern({ rev: z.projekt().rev, label: 'x', befehle: [{ befehl: 'geraet_param_setzen', spur_id: s, param: 'k3', wert: 0.75 }] }, 'andreas');
  assert.deepEqual(z.werte.map((w) => w.werte), [{ k3: 0.75 }]);
});

test('launch and stop report the run entry of the place', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  await z.zelle(1);
  z.laeufe.length = 0;
  await z.ok(z.bereich.start({ platz: 1, muster: 1 }, 'andreas'));
  assert.equal(z.laeufe.at(-1).platz, 1);
  assert.equal(z.laeufe.at(-1).lauf.eintraege.at(-1).muster, 1);
  assert.equal(z.laeufe.at(-1).lauf.stopp_beat, undefined);
  z.uhr(40);
  await z.ok(z.bereich.stopp({ platz: 1 }, 'andreas'));
  assert.ok(z.laeufe.at(-1).lauf.stopp_beat > 0);
});

test('a machine that is removed leaves its notes and kit in the journal', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  await z.zelle(3, { regler: { cutoff: 0.6 } });
  const ids = z.spuren().map((s) => s.id);
  assert.equal(z.inhalte.length, 0);
  await z.ok(z.bereich.leeren({ platz: 1 }, 'andreas'));
  assert.equal(z.inhalte.length, 1);
  const i = z.inhalte[0];
  assert.deepEqual([i.art, i.platz, i.maschine.typ], ['maschine_inhalt', 1, 'rb338']);
  assert.deepEqual(i.spuren.map((s) => s.id), ids);
  assert.equal(i.spuren[0].mzellen[2].noten[0].ton, 36);
  assert.equal(i.spuren[0].mzellen[2].regler.cutoff, 0.6);
});

test('the head state holds the knob values per track and the open run', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  await z.zelle(1, { regler: { cutoff: 0.2 } });
  await z.ok(z.bereich.start({ platz: 1, muster: 1 }, 'andreas'));
  await z.ok(z.bereich.live({ platz: 1, spur: 2, param: 'resonanz', wert: 0.9 }, 'andreas'));
  const k = z.bereich.journal.kopf(z.projekt(), 1);
  assert.equal(k.typ, 'rb338');
  assert.deepEqual(k.spuren.map((s) => [s.nr, s.spur]), z.spuren().map((s, i) => [i + 1, s.id]));
  assert.equal(k.spuren[0].werte.cutoff, 0.2);
  assert.equal(k.spuren[1].werte.resonanz, 0.9);
  assert.equal(k.lauf.eintraege[0].muster, 1);
});

test('a journal that throws never breaks a knob, a launch or a write', async (t) => {
  const z = await aufbau(t, { kaputt: true });
  await z.neu();
  await z.zelle(1, { regler: { cutoff: 0.2 } });
  await z.ok(z.bereich.start({ platz: 1, muster: 1 }, 'andreas'));
  await z.ok(z.bereich.live({ platz: 1, spur: 1, param: 'cutoff', wert: 0.7 }, 'andreas'));
  await z.ok(z.bereich.leeren({ platz: 1 }, 'andreas'));
});

test('editing the only pattern of a machine writes no content line; a machine swapped for the same kind does', async (t) => {
  const z = await aufbau(t);
  await z.neu();
  const zelle = (spur, i) => z.ok(z.bereich.zelle({ platz: 1, spur, slot: 1,
    zelle: Z({ noten: Array.from({ length: i }, (_, k) => ({ beat: k * 0.25, laenge: 0.25, ton: 36, vel: 100 })) }) }, 'andreas'));
  for (let i = 1; i <= 8; i++) await zelle(1, i);
  await zelle(2, 1);
  await zelle(1, 1);
  await z.ok(z.bereich.muster({ platz: 1, aktion: 'leeren', muster: 1 }, 'andreas'));   // one write changes every filled cell
  assert.equal(z.inhalte.length, 0);
  await zelle(1, 3);
  const ids = z.spuren().map((s) => s.id);
  await z.ok(z.bereich.neu({ platz: 1, typ: 'rb338', ersetzen: true }, 'andreas'));
  assert.deepEqual(z.inhalte.map((i) => i.spuren.map((s) => s.id)), [ids]);
  assert.equal(z.inhalte[0].spuren[0].mzellen[0].noten.length, 3);
});
