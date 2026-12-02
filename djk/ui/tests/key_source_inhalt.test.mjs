// Content model slice 2, task 5 (D2, D5): one key for the live side. `tonartVon` asks the content store first (dominant key as Camelot), then the
// library's own analysis (bestand), then the catalogue tag. masterTonart, moduleHerkunft, /lage decks, /bestand and modul_tonart follow.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { InhaltAblage } from '../inhalt/storage.ts';
import { InhaltZugang } from '../inhalt/access.ts';
import { tonartVon, tonartQuelleVon, masterTonart, moduleHerkunft } from '../areas/live/deck.ts';
import { tonartWahl, ModulTonart } from '../areas/live/key.ts';
import { neuesProjekt } from '../project/model.ts';
import { baueModul } from '../project/live.ts';

const SHA = 'cd' + '0123456789abcdef'.repeat(3) + '0123456789abcd';
const MID = SHA.slice(0, 16);
const DUR = [255, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1];
const MOLL = [255, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0];
const umschlag = (eintraege) => ({ format: 'cypherdj-inhalt/1', art: 'tonarten', quelle_sha: SHA, ara: true, erzeuger: { name: 'test', version: '1' },
  grad: 'erkannt', erzeugt: '2026-12-02T07:00:00Z', eintraege });
const eintrag = (grundton, intervalle, name) => ({ grundton, intervalle, name, s: 0, viertel: 0 });

async function mitWelt(f, { bestandKey = '8A', katalogKey = '9A', ablegen = true } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tonart-quelle-'));
  try {
    const inhaltDir = path.join(d, 'inhalt'), bestandDir = path.join(d, 'bestand');
    fs.mkdirSync(bestandDir);
    const db = new DatabaseSync(path.join(bestandDir, 'index.sqlite'));
    db.exec('CREATE TABLE material (material_id TEXT, titel TEXT, camelot TEXT, quelle_bpm REAL, dauer_s REAL, lufs REAL)');
    db.exec('CREATE TABLE fassung (material_id TEXT, basis_bpm REAL, fassung INTEGER, lufs REAL, tore_ok INTEGER)');
    db.prepare('INSERT INTO material VALUES (?,?,?,?,?,?)').run(MID, 'Song', bestandKey, 120, 100, -14);
    db.prepare('INSERT INTO fassung VALUES (?,?,?,?,?)').run(MID, 128, 1, -14, 1);
    db.close();
    const z = new InhaltZugang({ ablage: new InhaltAblage({ ordner: inhaltDir }), jetzt: () => new Date('2026-12-02T08:00:00Z') });
    if (ablegen) await z.schreibeErkannt(umschlag([eintrag(-1, DUR, 'F major')]));   // F major is 7B
    const welt = {
      opt: { bestand: bestandDir }, inhaltZugang: z,
      katalogEintrag: (mid) => (mid === MID ? { sha: SHA, camelot: katalogKey, dauer_s: 100, titel: 'Song' } : null),
      pegelPuffer: { lies: () => ({}) },
      stand: { decks: { 1: { status: 2, material_id: MID } }, regler: { 'deck/1/fader': 0 } },
    };
    welt.tonartVon = (mid) => tonartVon.call(welt, mid);
    welt.tonartQuelleVon = (mid) => tonartQuelleVon.call(welt, mid);
    await f(welt, z);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
}

test('tonartVon of a material whose sha has store tonarten answers the dominant key as Camelot', async () => {
  await mitWelt((w) => {
    assert.equal(w.tonartVon(MID), '7B');
    assert.deepEqual(w.tonartQuelleVon(MID), { tonart: '7B', quelle: { grad: 'erkannt', erzeuger: { name: 'test', version: '1' } } });
  });
});

test('a corrected key (justiert) wins over bestand and catalogue', async () => {
  await mitWelt(async (w, z) => {
    await z.schreibeKorrektur(SHA, 'tonarten', { bereich: [0, 100], eintraege: [eintrag(2, MOLL, 'D minor')], grad: 'justiert', von: 'andreas' });
    const r = w.tonartQuelleVon(MID);
    assert.equal(r.tonart, '7A');
    assert.equal(r.quelle.grad, 'justiert');
  });
});

test('without store content the old order holds (bestand, then catalogue tag)', async () => {
  await mitWelt((w) => {
    assert.equal(w.tonartVon(MID), '8A');
    assert.deepEqual(w.tonartQuelleVon(MID), { tonart: '8A', quelle: { alt: 'bestand' } });
  }, { ablegen: false });
  await mitWelt((w) => {
    assert.deepEqual(w.tonartQuelleVon(MID), { tonart: '9A', quelle: { alt: 'katalog' } });
  }, { ablegen: false, bestandKey: null });
  await mitWelt((w) => {
    assert.deepEqual(w.tonartQuelleVon('f'.repeat(16)), { tonart: null, quelle: null });   // unknown to the catalogue and the library
  }, { ablegen: false });
  assert.deepEqual(tonartWahl(null, '8A', '9A'), { tonart: '8A', quelle: { alt: 'bestand' } });
  assert.deepEqual(tonartWahl(null, null, null), { tonart: null, quelle: null });
});

test('a store entry that uses no interval, or a broken store file, does not hide the old key', async () => {
  await mitWelt(async (w) => {
    fs.writeFileSync(path.join(w.inhaltZugang.ablage.ordnerVon(SHA), 'tonarten.json'), '{ not json');
    assert.deepEqual(w.tonartQuelleVon(MID), { tonart: '8A', quelle: { alt: 'bestand' } });
  }, { ablegen: true });
});

test('masterTonart and moduleHerkunft follow the store key', async () => {
  await mitWelt((w) => {
    assert.deepEqual(masterTonart.call(w), { deck: 1, tonart: '7B' });
    assert.equal(moduleHerkunft.call(w, MID).camelot, '7B');
    assert.equal(moduleHerkunft.call(w, 'f'.repeat(16)), null);
  });
  await mitWelt((w) => {
    assert.deepEqual(masterTonart.call(w), { deck: 1, tonart: '8A' });
    assert.equal(moduleHerkunft.call(w, MID).camelot, '8A');
  }, { ablegen: false });
});

test('modul_tonart adapts to the corrected key (module 8A, store says 7A = D minor: A to D is +5 semitones)', async () => {
  await mitWelt(async (w, z) => {
    await z.schreibeKorrektur(SHA, 'tonarten', { bereich: [0, 100], eintraege: [eintrag(2, MOLL, 'D minor')], grad: 'justiert', von: 'andreas' });
    const p = neuesProjekt('x'); p.live = true; p.plaetze = [{ typ: 'track' }, { typ: 'track' }, { typ: 'track' }, { typ: 'track' }];
    const D = (n) => ({ sha256: n.repeat(64), pfad: `/x/${n}.wav` });
    const herkunft = { quelle_sha256: 'c'.repeat(64), titel: 'Song', kuenstler: 'Art', fassung: '1', basis_bpm: 120, von_beat: 4, laenge_beats: 16, bpm: 120, tonart: '8A', datum: '2026-11-12' };
    const proj = baueModul(p, 'A', { ...D('e'), beats: 16, frames: 16 * 24000 }, { drums: D('1'), bass: D('2'), other: D('3'), vocals: D('4') }, herkunft);
    const gid = proj.gruppen.find((g) => g.modul).id;
    const zugang = { offen: () => ({ projekt: proj }) };
    const stand = new ModulTonart({}, zugang, () => masterTonart.call(w)).stand(gid);
    assert.equal(stand.deck_tonart, '7A');
    assert.equal(stand.tonart_abstand, 5);
  });
});

test('T9: the library index is not consulted when the store has the key (a broken index changes nothing)', async () => {
  await mitWelt((w) => {
    fs.writeFileSync(path.join(w.opt.bestand, 'index.sqlite'), 'not a database');
    assert.deepEqual(w.tonartQuelleVon(MID), { tonart: '7B', quelle: { grad: 'erkannt', erzeuger: { name: 'test', version: '1' } } });
    assert.equal(w.tonartVon(MID), '7B');
  });
});

test('T9: the library index is still read when the store has no key', async () => {
  await mitWelt((w) => {
    assert.deepEqual(w.tonartQuelleVon(MID), { tonart: '8A', quelle: { alt: 'bestand' } });
  }, { ablegen: false });
});
