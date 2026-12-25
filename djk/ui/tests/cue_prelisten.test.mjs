// CUE uses the one pre-listener (ui/prelisten.ts): a readiness check before any rendering, the click number that tells whose sound it is,
// a start position inside the loop, and the handover that swaps the running loop on a bar line without a gap (a second previewer).
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Vorhoeren, VorhoerFehler, STANDBY_NAME, STANDBY_PORT_OFFSET } from '../prelisten.ts';
import { LAUTSPRECHER_PORT_ABSTAND, LAUTSPRECHER_NAME } from '../hoerbank_output.ts';

function klient(log, name, { dauer = 4 } = {}) {
  const k = new EventEmitter(); k.spielt = false;
  k.starte = async () => { log.push(`${name} start`); };
  k.laden = (p) => { log.push(`${name} laden ${path.basename(p)}`); setImmediate(() => k.emit('geladen', { pfad: p, dauer_s: dauer })); };
  k.play = () => { k.spielt = true; log.push(`${name} play`); };
  k.playUm = (ns) => { k.spielt = true; log.push(`${name} play_um ${ns}`); };
  k.pause = () => { k.spielt = false; log.push(`${name} pause`); };
  k.springe = (s) => log.push(`${name} springe ${s}`);
  k.loop = (a, b) => log.push(`${name} loop ${a} ${b}`);
  k.loopAus = () => log.push(`${name} loop_aus`);
  k.geschaetztePosition = () => 0;
  k.stoppe = async () => { log.push(`${name} ende`); };
  return k;
}
function aufbau({ zweit = true, kopf = true, nurCue = true } = {}) {
  const log = [], klienten = [];
  const kd = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cue-vh-')), 'kanten');
  const neu = (name) => () => { const k = klient(log, name); klienten.push(k); return k; };
  const v = new Vorhoeren({ kopfhoererDa: async () => kopf, kernNurCue: () => nurCue, klient: neu('a'), ...(zweit ? { standby: neu('b') } : {}),
    kantenDatei: kd, instanz: '' });
  return { v, log, klienten, kd };
}
const loop = (p) => ({ pfad: p, typ: 'loop', sha: p });
const jetzt = () => Number(process.hrtime.bigint());
const warte = (ms) => new Promise((ok) => setTimeout(ok, ms));

test('bereit: no headphones and a core without the preview channel are refused before anything is started', async () => {
  const a = aufbau({ kopf: false });
  await assert.rejects(a.v.bereit(), (e) => e instanceof VorhoerFehler && e.fehler === 'kein_kopfhoerer' && e.code === 409);
  const b = aufbau({ nurCue: false });
  await assert.rejects(b.v.bereit(), (e) => e instanceof VorhoerFehler && e.fehler === 'kern_ohne_vorhoerkanal');
  await aufbau().v.bereit();
  assert.deepEqual([...a.log, ...b.log], [], 'nothing was started');
});

test('gilt: the click number stays mine until another click or a stop', async () => {
  const { v } = aufbau();
  const nr = v.neuerKlick();
  assert.equal(v.gilt(nr), true);
  await v.spiele(loop('/a.wav'), nr);
  assert.equal(v.gilt(nr), true);
  v.stoppe();
  assert.equal(v.gilt(nr), false);
});

test('spiele with a start position: the loop jumps there before the timed start', async () => {
  const { v, log } = aufbau();
  await v.spiele(loop('/a.wav'), undefined, () => 7_000, (ns) => (ns === 7_000 ? 1.5 : 0));
  assert.deepEqual(log, ['a start', 'a laden a.wav', 'a loop 0 4', 'a springe 1.5', 'a play_um 7000']);
});

// the previewer blends the last pass into what follows the loop end: a file whose loop ends before the file end holds the loop start there
test('a loop that ends before its file does: that part is looped, on a start and on a handover, and no section switch moves it', async () => {
  const { v, log } = aufbau();
  await v.spiele({ ...loop('/a.wav'), loop_to_s: 3.5 });
  assert.deepEqual(log, ['a start', 'a laden a.wav', 'a loop 0 3.5', 'a play']);
  v.switchSection({ from_s: 0.5, to_s: 4 });   // the listening bench switching its side while this sound plays
  assert.equal(log.length, 4);
  log.length = 0;
  await v.uebergib({ ...loop('/b.wav'), loop_to_s: 2 }, v.neuerKlick(), () => jetzt(), () => 0);
  assert.ok(log.includes('b loop 0 2'), log.join(', '));
});

test('uebergib: the second previewer loads and starts on the target, the running one is paused only then', async () => {
  const { v, log, kd } = aufbau();
  await v.spiele(loop('/a.wav'));
  log.length = 0;
  const nr = v.neuerKlick();
  const ns = jetzt() + 60e6;
  const r = await v.uebergib(loop('/neu.wav'), nr, () => ns, () => 0.5);
  assert.equal(r.ziel_ns, ns);
  assert.deepEqual(log, ['b start', 'b laden neu.wav', 'b loop 0 4', 'b springe 0.5', `b play_um ${ns}`], 'the old one still plays');
  await warte(100);
  assert.deepEqual(log.slice(5), ['a pause'], 'paused at the target time');
  const zeilen = fs.readFileSync(kd, 'utf8');
  assert.match(zeilen, /cypherdj-vorhoerer-mt:aus_L\tcypherdj-kern:rueck_erz_8_L/);
  assert.match(zeilen, new RegExp(`${STANDBY_NAME}:aus_L\\tcypherdj-kern:rueck_erz_8_L`), 'the second previewer survives a core restart too');
  assert.equal((await v.stand()).sha, '/neu.wav');
});

test('uebergib twice alternates the two previewers', async () => {
  const { v, log, klienten } = aufbau();
  await v.spiele(loop('/a.wav'));
  await v.uebergib(loop('/b.wav'), v.neuerKlick(), () => jetzt(), () => 0);
  await warte(20);
  log.length = 0;
  await v.uebergib(loop('/c.wav'), v.neuerKlick(), () => jetzt(), () => 0);
  await warte(20);
  assert.equal(klienten.length, 2, 'no third process');
  assert.deepEqual(log.filter((z) => /laden|pause/.test(z)), ['a laden c.wav', 'b pause']);
});

test('stop during a pending handover silences both at once', async () => {
  const { v, log } = aufbau();
  await v.spiele(loop('/a.wav'));
  await v.uebergib(loop('/b.wav'), v.neuerKlick(), () => jetzt() + 5e9, () => 0);
  log.length = 0;
  v.stoppe();
  assert.deepEqual(log.sort(), ['a pause', 'b pause']);
  await warte(20);
  assert.equal(log.length, 2, 'the scheduled pause is gone');
});

test('uebergib without a second previewer, or with nothing playing, reloads the one previewer', async () => {
  const eins = aufbau({ zweit: false });
  await eins.v.spiele(loop('/a.wav'));
  eins.log.length = 0;
  await eins.v.uebergib(loop('/b.wav'), eins.v.neuerKlick(), () => 9, () => 0.25);
  assert.deepEqual(eins.log, ['a laden b.wav', 'a loop 0 4', 'a springe 0.25', 'a play_um 9']);
});

test('an outdated click number hands nothing over', async () => {
  const { v, log } = aufbau();
  await v.spiele(loop('/a.wav'));
  const alt = v.neuerKlick();
  v.neuerKlick();
  log.length = 0;
  await assert.rejects(v.uebergib(loop('/b.wav'), alt, () => 9, () => 0), (e) => e.fehler === 'ueberholt');
  assert.deepEqual(log, []);
});

test('ende stops both previewers and takes their edge lines out', async () => {
  const { v, log, kd } = aufbau();
  await v.spiele(loop('/a.wav'));
  await v.uebergib(loop('/b.wav'), v.neuerKlick(), () => jetzt(), () => 0);
  await warte(20);
  await v.ende();
  assert.deepEqual(log.filter((z) => z.endsWith('ende')).sort(), ['a ende', 'b ende']);
  assert.equal(fs.readFileSync(kd, 'utf8').trim(), '');
});

test('the second previewer has its own JACK name and port', () => {
  assert.notEqual(STANDBY_NAME, LAUTSPRECHER_NAME);
  assert.match(STANDBY_NAME, /^cypherdj-vorhoerer[a-z0-9-]*$/);
  assert.ok(![0, 5, LAUTSPRECHER_PORT_ABSTAND].includes(STANDBY_PORT_OFFSET));
});
