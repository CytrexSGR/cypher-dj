// Plan 2026-12-16 W1-B: the kit of a kit stream is a file. `kit_ziel` beside strom1.js names it (kit:<a> or kit:<a>+<b>); a change
// sends /erz/strom with the new target and the plan continues with the new kit's names. A broken file or an unreadable kit keeps the old
// kit. The base kit's or the extra kit's kit.json mtime triggers a reload too. Unknown sound names land in status.json (unbekannt).
import test from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { kodiere, dekodiere } from '../../contract/mock_core/osc.mjs';
import { parseKitZiel, kitZielText, leseKitZiel, KIT_ZIEL_DATEI } from '../src/kit_target.mjs';
import { ladeKit, varianten } from '../src/kit.mjs';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

const kitJson = (name, klaenge) => JSON.stringify({ schema: 1, name, klaenge: klaenge.map(([note, n]) => ({ note, name: n, datei: `${n.replace(':', '_')}.f32`, frames: 1 })) });
const schreibeKit = (tmp, name, klaenge) => {
  fs.mkdirSync(path.join(tmp, 'kits', name), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'kits', name, 'kit.json'), kitJson(name, klaenge));
};
const atomar = (datei, text) => { fs.writeFileSync(`${datei}.neu`, text); fs.renameSync(`${datei}.neu`, datei); };

// t: bd -> 0, hh -> 1.  u: sd -> 0, bd -> 3.  r (extra, +128): rec -> 0.
async function starte(t, { pattern = 's("bd*4")', kit = 't', zusatz = [], vorab = null } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'erz-kz-'));
  schreibeKit(tmp, 't', [[0, 'bd:0'], [1, 'hh:0']]);
  schreibeKit(tmp, 'u', [[0, 'sd:0'], [3, 'bd:0']]);
  schreibeKit(tmp, 'r', [[0, 'rec:0']]);
  const muster = path.join(tmp, 'strom1.js');
  fs.writeFileSync(muster, pattern);
  if (vorab !== null) fs.writeFileSync(path.join(tmp, KIT_ZIEL_DATEI), vorab);
  const kern = dgram.createSocket('udp4');
  await new Promise((r) => kern.bind(0, '127.0.0.1', r));
  const eingang = [];
  let abo = null;
  kern.on('message', (b) => { const m = dekodiere(b); eingang.push(m); if (m.adresse === '/k/hallo') abo = m.werte[1]; });
  const p = spawn(process.execPath, ['--permission', `--allow-fs-read=${path.resolve(HIER, '../..')}`,
    `--allow-fs-read=${process.env.HOME}/strudel`, `--allow-fs-read=${tmp}`, `--allow-fs-write=${tmp}`,
    path.join(HIER, '../generator.mjs'), '--kern-port', String(kern.address().port), '--abo-port', '0',
    '--kit-ordner', path.join(tmp, 'kits'), '--kit', kit, ...zusatz, '--muster', muster], { stdio: ['ignore', 'ignore', 'pipe'] });
  const h = { tmp, muster, eingang, log: () => log };
  let log = '';
  p.stderr.on('data', (d) => { log += d; });
  t.after(() => { p.kill('SIGTERM'); kern.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  for (let i = 0; i < 100 && !abo; i++) await warte(50);
  assert.ok(abo, `no /k/hallo: ${log}`);
  kern.send(kodiere('/uhr', 'hhddd', [0n, process.hrtime.bigint(), 6.0, 128, 0]), abo, '127.0.0.1');
  h.strome = () => eingang.filter((m) => m.adresse === '/erz/strom').map((m) => m.werte[3]);
  // notes of all event windows after the first `ab` messages (index into eingang)
  h.noten = (ab = 0) => eingang.slice(ab).filter((m) => m.bundle).flatMap((b) => b.elemente.slice(1).map((e) => e.werte[3]));
  h.status = () => JSON.parse(fs.readFileSync(path.join(tmp, 'status.json'), 'utf8'));
  h.bis = async (f, ms = 6000) => { for (let i = 0; i < ms / 50 && !f(); i++) await warte(50); return f(); };
  h.ziel = path.join(tmp, KIT_ZIEL_DATEI);
  assert.ok(await h.bis(() => h.noten().length), `no first window: ${log}`);
  return h;
}

test('parseKitZiel: kit:<a> and kit:<a>+<b> with the kit name rule, trailing newline allowed, everything else null', () => {
  assert.deepEqual(parseKitZiel('kit:battery\n'), { basis: 'battery', zusatz: '' });
  assert.deepEqual(parseKitZiel('kit:battery+rec'), { basis: 'battery', zusatz: 'rec' });
  assert.deepEqual(parseKitZiel('  kit:a_1-2+b-f1a2b3 \r\n'), { basis: 'a_1-2', zusatz: 'b-f1a2b3' });
  for (const schlecht of ['', 'kit:', 'kit:+rec', 'kit:a+', 'kit:a+b+c', 'kit:A', 'kit:a b', 'kit:../x', 'kit:a/b', 'midi:1:1', 'bk:x', 'battery', 'kit:a+a',
    `kit:${'x'.repeat(33)}`, 'kit:a\nkit:b']) assert.equal(parseKitZiel(schlecht), null, JSON.stringify(schlecht));
  assert.deepEqual(parseKitZiel(`kit:${'x'.repeat(32)}`), { basis: 'x'.repeat(32), zusatz: '' });
  assert.equal(kitZielText({ basis: 'a', zusatz: '' }), 'kit:a');
  assert.equal(kitZielText({ basis: 'a', zusatz: 'b' }), 'kit:a+b');
});

test('leseKitZiel: absent file is no target and no error, a broken one is an error and no target', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'erz-kz-lese-'));
  try {
    assert.deepEqual(leseKitZiel(tmp), { ziel: null, fehler: null });
    fs.writeFileSync(path.join(tmp, KIT_ZIEL_DATEI), 'kit:x+y\n');
    assert.deepEqual(leseKitZiel(tmp), { ziel: { basis: 'x', zusatz: 'y' }, fehler: null });
    fs.writeFileSync(path.join(tmp, KIT_ZIEL_DATEI), 'nonsense');
    const r = leseKitZiel(tmp);
    assert.equal(r.ziel, null);
    assert.match(r.fehler, /nonsense/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('varianten: variants per bank of a loaded kit for the chips, sorted by bank name', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'erz-kz-var-'));
  try {
    schreibeKit(tmp, 'k', [[0, 'hh:0'], [1, 'bd:0'], [2, 'hh:1'], [3, 'hh:2']]);
    assert.deepEqual(varianten(ladeKit(path.join(tmp, 'kits/k'))), { bd: 1, hh: 3 });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('kit_ziel = kit:u+r: /erz/strom with that target, the following windows use the names of u (bd = note 3)', { timeout: 30000 }, async (t) => {
  const h = await starte(t);
  assert.deepEqual(h.strome(), ['kit:t']);
  assert.ok(h.noten().every((n) => n === 0));
  const marke = h.eingang.length;
  atomar(h.ziel, 'kit:u+r\n');
  assert.ok(await h.bis(() => h.strome().length === 2), `no second /erz/strom: ${h.log()}`);
  assert.deepEqual(h.strome(), ['kit:t', 'kit:u+r']);
  assert.ok(await h.bis(() => h.noten(marke).includes(3)), `no window with the new names: ${h.log()}`);
  // the window the new kit plays from is replaced: after the switch message no window carries the old note any more
  const nachStrom = h.eingang.findIndex((m, i) => i >= marke && m.adresse === '/erz/strom');
  assert.deepEqual([...new Set(h.noten(nachStrom))], [3]);
  assert.match(h.log(), /kit:u\+r/);
});

test('a broken kit_ziel keeps the old kit, logs it once, and a later good file applies', { timeout: 30000 }, async (t) => {
  const h = await starte(t);
  for (const schlecht of ['kit:', 'midi:1:1', 'kit:u+', 'kit:A B']) {
    atomar(h.ziel, schlecht);
    await warte(300);
  }
  atomar(h.ziel, 'kit:A B');   // the same text again: no second log line
  await warte(2500);        // more than one bar at 128 BPM
  assert.deepEqual(h.strome(), ['kit:t'], h.log());
  assert.ok(h.noten().every((n) => n === 0), 'the old names keep playing');
  assert.equal((h.log().match(/kit_ziel/g) ?? []).length, 4, h.log());   // one line per distinct bad text
  atomar(h.ziel, 'kit:u');
  assert.ok(await h.bis(() => h.strome().length === 2), h.log());
  assert.equal(h.strome()[1], 'kit:u');
});

test('a target whose kit is missing keeps the old kit and applies once the kit exists (its kit.json mtime changes)', { timeout: 30000 }, async (t) => {
  const h = await starte(t);
  atomar(h.ziel, 'kit:later');
  await warte(2500);
  assert.deepEqual(h.strome(), ['kit:t']);
  assert.match(h.log(), /later/);
  assert.equal((h.log().match(/nicht lesbar/g) ?? []).length, 1, 'logged once, not every bar');
  schreibeKit(h.tmp, 'later', [[7, 'bd:0']]);
  assert.ok(await h.bis(() => h.strome().length === 2), `no switch after the kit appeared: ${h.log()}`);
  assert.equal(h.strome()[1], 'kit:later');
  assert.ok(await h.bis(() => h.noten().includes(7)), 'plans with the names of the new kit');
});

test('the same kit_ziel written again changes nothing (no second /erz/strom)', { timeout: 30000 }, async (t) => {
  const h = await starte(t);
  atomar(h.ziel, 'kit:u');
  assert.ok(await h.bis(() => h.strome().length === 2));
  atomar(h.ziel, 'kit:u\n');
  atomar(h.ziel, 'kit:u');
  await warte(2500);
  assert.equal(h.strome().length, 2, h.log());
});

test('base kit.json mtime change: one /erz/strom and the plan uses the new notes', { timeout: 30000 }, async (t) => {
  const h = await starte(t);
  assert.deepEqual(h.strome(), ['kit:t']);
  const datei = path.join(h.tmp, 'kits/t/kit.json');
  fs.writeFileSync(datei, kitJson('t', [[5, 'bd:0'], [1, 'hh:0']]));
  const spaeter = new Date(Date.now() + 10000);
  fs.utimesSync(datei, spaeter, spaeter);
  assert.ok(await h.bis(() => h.strome().length === 2), `no reload: ${h.log()}`);
  assert.equal(h.strome()[1], 'kit:t');
  assert.ok(await h.bis(() => h.noten().includes(5)), h.log());
  await warte(2500);
  assert.equal(h.strome().length, 2, 'exactly one reload for one change');
});

test('extra kit kit.json mtime change reloads too (kit_ziel = kit:t+r)', { timeout: 30000 }, async (t) => {
  const h = await starte(t, { pattern: 's("bd*2 rec*2")' });
  atomar(h.ziel, 'kit:t+r');
  assert.ok(await h.bis(() => h.strome().length === 2));
  assert.ok(await h.bis(() => h.noten().includes(128)), 'rec plays as extra note 128');
  const datei = path.join(h.tmp, 'kits/r/kit.json');
  fs.writeFileSync(datei, kitJson('r', [[4, 'rec:0']]));
  const spaeter = new Date(Date.now() + 10000);
  fs.utimesSync(datei, spaeter, spaeter);
  assert.ok(await h.bis(() => h.strome().length === 3), `no reload: ${h.log()}`);
  assert.deepEqual(h.strome().slice(1), ['kit:t+r', 'kit:t+r']);
  assert.ok(await h.bis(() => h.noten().includes(132)), 'rec now plays as 128 + 4');
});

test('unknown sound names go into status.json (unbekannt + unbekannt_muster) and follow the kit', { timeout: 30000 }, async (t) => {
  const h = await starte(t, { pattern: 's("bd sd")' });
  assert.ok(await h.bis(() => h.status().unbekannt), `no unbekannt: ${JSON.stringify(h.status())}`);
  let s = h.status();
  assert.deepEqual(s.unbekannt, ['sd']);
  assert.equal(s.unbekannt_muster, s.nr);
  assert.ok(s.nr >= 1);
  atomar(h.ziel, 'kit:u');   // u has sd
  assert.ok(await h.bis(() => h.status().unbekannt?.length === 0), `still reported: ${JSON.stringify(h.status())}`);
  s = h.status();
  assert.equal(s.unbekannt_muster, s.nr);
  // a new pattern with another unknown name replaces the list
  atomar(h.muster, 's("bd xx")');
  assert.ok(await h.bis(() => h.status().unbekannt?.includes('xx')), JSON.stringify(h.status()));
  s = h.status();
  assert.deepEqual(s.unbekannt, ['xx']);
  assert.equal(s.unbekannt_muster, s.nr);
});

test('a kit stream without unknown names reports an empty list, checked for the playing pattern', { timeout: 30000 }, async (t) => {
  const h = await starte(t);
  assert.ok(await h.bis(() => Array.isArray(h.status().unbekannt)), JSON.stringify(h.status()));
  const s = h.status();
  assert.deepEqual(s.unbekannt, []);
  assert.equal(s.unbekannt_muster, s.nr);
});

test('a kit_ziel present at start applies from the first clock (a restarted process keeps the live target)', { timeout: 30000 }, async (t) => {
  const h = await starte(t, { vorab: 'kit:u' });
  assert.deepEqual(h.strome(), ['kit:u']);
  assert.ok(h.noten().every((n) => n === 3), 'plans with u from the first window');
});

test('a bad kit_ziel present at start leaves the --kit of the command line', { timeout: 30000 }, async (t) => {
  const h = await starte(t, { vorab: 'kit:nope' });
  assert.deepEqual(h.strome(), ['kit:t']);
  assert.ok(h.noten().every((n) => n === 0));
});
