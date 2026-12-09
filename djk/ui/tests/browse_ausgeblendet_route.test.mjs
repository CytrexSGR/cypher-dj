// Library health (library plan task 21): /stoebern leaves out the hidden tracks of the state folder, and shows them again when they are un-hidden.
// A real server on the test instance; the list lives in the instance's own preparation folder and is removed at the end.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel, hole } from './support/media_library.mjs';
import { baueKatalog, ksha } from './support/catalog.mjs';
import { vorbereitungOrdnerVorgabe } from '../paths.ts';
import { aendereAusgeblendet, AUSGEBLENDET_DATEI } from '../ausgeblendet.ts';

const mid = (n) => ksha(n).slice(0, 16);

async function aufbau(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ausbl-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const datei = baueKatalog(dir, [
    { n: 1, typ: 'track', werk_id: 1, titel: 'Alone', pfad: path.join(dir, 'a.mp3') },
    { n: 2, typ: 'track', werk_id: 2, titel: 'Copy A', mix: 'same audio', pfad: path.join(dir, 'b.mp3') },
    { n: 3, typ: 'track', werk_id: 3, titel: 'Copy B', mix: 'same audio', pfad: path.join(dir, 'c.mp3') },
    { n: 4, typ: 'oneshot', name: 'kick', instrument: 'kick', pfad: path.join(dir, 'k.wav') },
  ]);
  const s = await stapel(t, { katalog: datei });
  // the server sets the instance in the environment: the folder is the instance's own, never the live studio's
  const ordner = vorbereitungOrdnerVorgabe();
  assert.match(ordner, /^\/dev\/shm\/cypherdj-[a-m]\/vorbereitung$/);
  assert.equal(fs.existsSync(path.join(ordner, AUSGEBLENDET_DATEI)), false, 'the test instance must not hold a hidden list of its own');
  t.after(() => fs.rmSync(path.join(ordner, AUSGEBLENDET_DATEI), { force: true }));
  return { s, ordner };
}
const titel = async (s, q = 'typ=track') => (await hole(s.url, `/stoebern?${q}`)).j;

test('/stoebern: a hidden track disappears with its count and comes back with SHOW', async (t) => {
  const { s, ordner } = await aufbau(t);
  assert.deepEqual((await titel(s)).treffer.map((x) => x.titel), ['Alone', 'Copy A', 'Copy B']);
  aendereAusgeblendet(ordner, [mid(3)], true);
  const weg = await titel(s);
  assert.deepEqual(weg.treffer.map((x) => x.titel), ['Alone', 'Copy A']);
  assert.equal(weg.gesamt, 2);
  aendereAusgeblendet(ordner, [mid(3)], false);
  const da = await titel(s);
  assert.deepEqual(da.treffer.map((x) => x.titel), ['Alone', 'Copy A', 'Copy B']);
  assert.equal(da.gesamt, 3);
});

test('/stoebern: the hidden list touches tracks only, not loops or samples', async (t) => {
  const { s, ordner } = await aufbau(t);
  aendereAusgeblendet(ordner, [mid(4)], true);
  assert.equal((await titel(s, 'typ=oneshot')).gesamt, 1);
});

// The real server, a library in which copies share the work of the kept file (as nearly all of them do in a real library) and one copy has a
// row of its own. The care report (a stand-in for the Python seam) is marked from the catalog; hiding what the panel offers changes the list.
test('/vorbereitung/pflege + /stoebern: hiding a copy in the row of the kept file does nothing and is not offered; a copy with its own row goes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ausbl-w-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const datei = baueKatalog(dir, [
    { n: 1, typ: 'track', werk_id: 1, titel: 'One Work', shas: `${ksha(1)} ${ksha(2)}`, pfad: path.join(dir, 'a-keep.flac') },
    { n: 3, typ: 'track', werk_id: 2, titel: 'Kept Elsewhere', pfad: path.join(dir, 'b.flac') },
    { n: 4, typ: 'track', werk_id: 3, titel: 'Own Row Copy', pfad: path.join(dir, 'c.mp3') },
  ]);
  const m = (id, extra) => ({ mid: mid(id), titel: `t${id}`, pfade: [`Root/${id}.mp3`], behalten: false, ...extra });
  const bericht = { ok: true, tracks: 3, zahlen: { gleicher_klang: 2 }, gleicher_klang: { gruppen: 2, dateien: 5, liste: [
    { klang: 'k1', behalten: ksha(1), mitglieder: [m(1, { behalten: true }), m(2)] },
    { klang: 'k2', behalten: ksha(3), mitglieder: [m(3, { behalten: true }), m(4)] },
  ] } };
  const skript = path.join(dir, 'python-pflege.sh');
  fs.writeFileSync(skript, `#!/bin/sh\necho '${JSON.stringify(bericht)}'\n`, { mode: 0o755 });
  const s = await stapel(t, { katalog: datei, python: skript });
  const ordner = vorbereitungOrdnerVorgabe();
  t.after(() => fs.rmSync(path.join(ordner, AUSGEBLENDET_DATEI), { force: true }));
  const r = (await hole(s.url, '/vorbereitung/pflege')).j;
  assert.equal(r.ok, true);
  const wirkt = r.gleicher_klang.liste.flatMap((g) => g.mitglieder).filter((x) => x.behalten !== true).map((x) => [x.mid, x.wirkt]);
  assert.deepEqual(wirkt, [[mid(2), false], [mid(4), true]]);
  aendereAusgeblendet(ordner, [mid(2), mid(4)], true);
  const l = (await titel(s)).treffer.map((x) => x.titel);
  assert.deepEqual(l, ['Kept Elsewhere', 'One Work'], 'the copy with its own row is gone, the row of the shared work stays');
});
