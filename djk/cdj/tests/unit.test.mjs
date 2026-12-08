// The plan and export units and the music gate (plan task 21, spec 4.5.3). A fake seam records what would be started; one test starts a real transient
// user unit against a stub (`sleep`) and reads its properties back, and skips without a user manager.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EINHEIT_EIGENSCHAFTEN, laufzeitMax, starteEinheit, wacheMusik, systemdNaht } from '../unit.ts';

const fehler = (code) => (e) => e?.name === 'CdjFehler' && e.code === code;
const warte = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function bis(bed, ms = 3000) {
  const ende = Date.now() + ms;
  while (!bed()) {
    if (Date.now() > ende) throw new Error('timed out waiting for a condition');
    await warte(5);
  }
}

/** A fake systemd: remembers every start, `aktiv` follows `laufend`, `stopp` ends the unit. */
function fake() {
  const f = { starts: [], stopps: [], laufend: new Set(),
    async start(unit, programm, args, eigenschaften, umgebung, logDatei) {
      f.starts.push({ unit, programm, args, eigenschaften, umgebung, logDatei });
      f.laufend.add(unit);
    },
    async aktiv(unit) { return f.laufend.has(unit); },
    async stopp(unit) { f.stopps.push(unit); f.laufend.delete(unit); } };
  return f;
}
const ID = 'stick-0123456789abcdef';
const ein = (f, o = {}) => ({ art: 'plan', stickId: ID, register: '/reg', ordner: '/mnt/stick', cache: '/cache', musikLaeuft: () => false, erzwingen: false,
  systemd: f, intervallMs: 5, ...o });

test('the caps of the unit are the specified list, the time cap depends on the kind', () => {
  assert.deepEqual(EINHEIT_EIGENSCHAFTEN, ['MemoryMax=1G', 'MemorySwapMax=0', 'CPUWeight=20', 'Nice=15', 'IOSchedulingClass=idle']);
  assert.equal(laufzeitMax('plan'), 1800);
  assert.equal(laufzeitMax('lauf'), 14400);
  assert.throws(() => laufzeitMax('anderes'), RangeError);
});

test('the seam gets exactly the property list for each kind, the plan unit 1800 s, the run unit 14400 s, all other caps equal', async () => {
  const fp = fake();
  const fl = fake();
  const p = await starteEinheit(ein(fp, { art: 'plan' }));
  const l = await starteEinheit(ein(fl, { art: 'lauf', planId: 'abc123', erzwingen: true }));
  assert.equal(p.unit, `cypherdj-cdj-plan-${ID}`);
  assert.equal(l.unit, `cypherdj-cdj-lauf-${ID}`);
  const [sp, sl] = [fp.starts[0], fl.starts[0]];
  assert.deepEqual(sp.eigenschaften, [...EINHEIT_EIGENSCHAFTEN, 'RuntimeMaxSec=1800']);
  assert.deepEqual(sl.eigenschaften, [...EINHEIT_EIGENSCHAFTEN, 'RuntimeMaxSec=14400']);
  assert.deepEqual(sp.eigenschaften.slice(0, 5), sl.eigenschaften.slice(0, 5));
});

test('the child is a node process with a heap below the unit cap and the arguments of the process entry', async () => {
  const fp = fake();
  const fl = fake();
  await starteEinheit(ein(fp, { art: 'plan' }));
  await starteEinheit(ein(fl, { art: 'lauf', planId: 'abc123', erzwingen: true }));
  const [sp, sl] = [fp.starts[0], fl.starts[0]];
  assert.equal(sp.programm, process.execPath);
  assert.equal(sp.args[0], '--max-old-space-size=768');
  assert.match(sp.args[1], /export_main\.ts$/);
  assert.deepEqual(sp.args.slice(2), ['--plan', '--stick', ID, '--register', '/reg', '--ordner', '/mnt/stick', '--cache', '/cache']);
  assert.deepEqual(sl.args.slice(2), ['--lauf', '--stick', ID, '--plan', 'abc123', '--register', '/reg', '--ordner', '/mnt/stick', '--cache', '/cache',
    '--unit', `cypherdj-cdj-lauf-${ID}`]);
});

test('without a cache folder the option is left out; a run without a plan id and an unusable stick id are refused before anything starts', async () => {
  const f = fake();
  await starteEinheit(ein(f, { cache: null }));
  assert.ok(!f.starts[0].args.includes('--cache'));
  await assert.rejects(starteEinheit(ein(f, { art: 'lauf' })), fehler('plan_fehlt'));
  await assert.rejects(starteEinheit(ein(f, { art: 'lauf', planId: 'x y' })), fehler('plan_fehlt'));
  await assert.rejects(starteEinheit(ein(f, { stickId: '../x' })), fehler('kein_stick'));
  await assert.rejects(starteEinheit(ein(f, { art: 'wild' })), RangeError);
  assert.equal(f.starts.length, 1);
});

test('music at the start refuses with musik_laeuft and starts nothing; the owner may force it, and a forced unit is not watched', async () => {
  const f = fake();
  await assert.rejects(starteEinheit(ein(f, { musikLaeuft: () => true })), fehler('musik_laeuft'));
  await assert.rejects(starteEinheit(ein(f, { art: 'lauf', planId: 'p1', musikLaeuft: () => true })), fehler('musik_laeuft'));
  assert.equal(f.starts.length, 0);
  const r = await starteEinheit(ein(f, { musikLaeuft: () => true, erzwingen: true }));
  assert.equal(f.starts.length, 1);
  await warte(40);
  assert.deepEqual(f.stopps, []);
  assert.ok(f.laufend.has(r.unit));
});

test('a plan or run unit of the same stick that is still active refuses a second start with export_laeuft', async () => {
  const f = fake();
  await starteEinheit(ein(f, { art: 'plan' }));
  await assert.rejects(starteEinheit(ein(f, { art: 'plan' })), fehler('export_laeuft'));
  await assert.rejects(starteEinheit(ein(f, { art: 'lauf', planId: 'p1' })), fehler('export_laeuft'));
  await starteEinheit(ein(f, { art: 'plan', stickId: 'other-stick' }));
  assert.equal(f.starts.length, 2);
});

test('the watch stops the unit once when music begins, tells the caller and ends itself', async () => {
  const f = fake();
  const unit = 'cypherdj-cdj-lauf-x';
  f.laufend.add(unit);
  let musik = false;
  const gemeldet = [];
  wacheMusik(unit, () => musik, async (u) => { await f.stopp(u); }, { intervallMs: 5, aktiv: () => f.aktiv(unit), beiMusik: (u) => gemeldet.push(u) });
  await warte(30);
  assert.deepEqual(f.stopps, []);
  musik = true;
  await bis(() => f.stopps.length > 0);
  await warte(40);
  assert.deepEqual(f.stopps, [unit]);
  assert.deepEqual(gemeldet, [unit]);
});

test('the watch ends without a stop when the unit ends by itself, and the returned function cancels it', async () => {
  const f = fake();
  const unit = 'cypherdj-cdj-plan-y';
  f.laufend.add(unit);
  let musik = false;
  let abfragen = 0;
  wacheMusik(unit, () => { abfragen++; return musik; }, (u) => f.stopp(u), { intervallMs: 5, aktiv: () => f.aktiv(unit) });
  await warte(30);
  f.laufend.delete(unit);
  await warte(30);
  const nachEnde = abfragen;
  musik = true;
  await warte(40);
  assert.deepEqual(f.stopps, []);
  assert.equal(abfragen, nachEnde);

  f.laufend.add(unit);
  const ab = wacheMusik(unit, () => musik, (u) => f.stopp(u), { intervallMs: 5, aktiv: () => f.aktiv(unit) });
  ab();
  await warte(40);
  assert.deepEqual(f.stopps, []);
});

test('music that flips during a started unit stops it through the seam and a rerun can start the same unit again', async () => {
  const f = fake();
  let musik = false;
  const gemeldet = [];
  const r = await starteEinheit(ein(f, { art: 'lauf', planId: 'p1', musikLaeuft: () => musik, beiMusik: (u) => gemeldet.push(u) }));
  await warte(30);
  assert.deepEqual(f.stopps, []);
  musik = true;
  await bis(() => f.stopps.length > 0);
  assert.deepEqual(f.stopps, [r.unit]);
  assert.deepEqual(gemeldet, [r.unit]);
  musik = false;
  const wieder = await starteEinheit(ein(f, { art: 'lauf', planId: 'p1', musikLaeuft: () => musik }));
  assert.equal(wieder.unit, r.unit);
  assert.equal(f.starts.length, 2);
  assert.deepEqual(f.starts[1].args, f.starts[0].args);
});

// ---- a real transient unit --------------------------------------------------------------------------------------------------------------

const systemctl = (...a) => spawnSync('systemctl', ['--user', ...a], { encoding: 'utf8', timeout: 10000 });
const managerDa = (() => {
  try {
    return systemctl('show', '--property=Version', '--value').status === 0 && spawnSync('systemd-run', ['--version']).status === 0;
  } catch { return false; }
})();

test('a real transient unit carries the properties and the manager reads them back', { skip: !managerDa && 'no systemd user manager' }, async () => {
  const stickId = `t${randomBytes(6).toString('hex')}`;
  const unit = `cypherdj-cdj-plan-${stickId}`;
  const naht = systemdNaht();
  try {
    const r = await starteEinheit({ ...ein(naht, { stickId }), programm: { programm: '/bin/sleep', args: ['30'] } });
    assert.equal(r.unit, unit);
    assert.equal(await naht.aktiv(unit), true);
    const zeigen = (p) => systemctl('show', unit, '-p', p, '--value').stdout.trim();
    assert.equal(zeigen('MemoryMax'), String(1024 ** 3));
    assert.equal(zeigen('MemorySwapMax'), '0');
    assert.equal(zeigen('CPUWeight'), '20');
    assert.equal(zeigen('Nice'), '15');
    assert.match(zeigen('IOSchedulingClass'), /^(idle|3)$/);
    assert.equal(zeigen('RuntimeMaxUSec'), '30min');
  } finally {
    await naht.stopp(unit);
    systemctl('reset-failed', unit);
  }
  assert.equal(await naht.aktiv(unit), false);
});
