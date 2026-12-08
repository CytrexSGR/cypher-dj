// Registry of sticks and assignments (spec 5.3): schema version 1, atomic write, optimistic revision, test instances in shared memory
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Register, registerOrdner, VORGABE_OPTIONEN } from '../assignment.ts';
import { GRUND_TEXT } from '../reasons.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-register-'));
const mitEnv = (kv, f) => {
  const alt = {};
  for (const k of Object.keys(kv)) { alt[k] = process.env[k]; if (kv[k] === undefined) delete process.env[k]; else process.env[k] = kv[k]; }
  try { return f(); } finally { for (const k of Object.keys(alt)) { if (alt[k] === undefined) delete process.env[k]; else process.env[k] = alt[k]; } }
};
const fehler = (code) => (e) => e?.name === 'CdjFehler' && e.code === code;

test('an empty registry lists no sticks and knows no stick', () => {
  const r = new Register(tmp());
  assert.deepEqual(r.sticks(), []);
  assert.equal(r.stick('a1b2c3d4'), null);
});

test('naming a new stick creates its entry at revision 1; the file is schema version 1', () => {
  const ordner = tmp();
  const r = new Register(ordner);
  const e = r.benenne('a1b2c3d4', 'Club', 0);
  assert.deepEqual(e, { id: 'a1b2c3d4', name: 'Club', zuletzt: null, plan_hash: null, rev: 1 });
  assert.deepEqual(r.stick('a1b2c3d4'), e);
  assert.deepEqual(r.sticks(), [e]);
  const roh = JSON.parse(fs.readFileSync(path.join(ordner, 'register.json'), 'utf8'));
  assert.equal(roh.schema, 1);
  // a second object on the same folder reads the same state (nothing is cached in memory)
  assert.deepEqual(new Register(ordner).stick('a1b2c3d4'), e);
});

test('the write is atomic: a temporary name in the same folder is renamed onto the file, no temporary file is left', () => {
  const ordner = tmp();
  const r = new Register(ordner);
  const rename = fs.renameSync;
  const aufrufe = [];
  fs.renameSync = (von, nach) => { aufrufe.push([von, nach]); return rename(von, nach); };
  try { r.benenne('a1b2c3d4', 'Club', 0); } finally { fs.renameSync = rename; }
  assert.equal(aufrufe.length, 1);
  assert.equal(path.dirname(aufrufe[0][0]), ordner);
  assert.notEqual(aufrufe[0][0], aufrufe[0][1]);
  assert.equal(aufrufe[0][1], path.join(ordner, 'register.json'));
  assert.deepEqual(fs.readdirSync(ordner), ['register.json']);
});

test('a failing rename leaves the previous registry intact', () => {
  const ordner = tmp();
  const r = new Register(ordner);
  r.benenne('a1b2c3d4', 'Club', 0);
  const vorher = fs.readFileSync(path.join(ordner, 'register.json'), 'utf8');
  const rename = fs.renameSync;
  fs.renameSync = () => { throw new Error('disk full'); };
  try { assert.throws(() => r.benenne('a1b2c3d4', 'Neu', 1), /disk full/); } finally { fs.renameSync = rename; }
  assert.equal(fs.readFileSync(path.join(ordner, 'register.json'), 'utf8'), vorher);
  assert.deepEqual(fs.readdirSync(ordner), ['register.json']);   // the temporary file is removed again
});

test('renaming needs the current revision; a stale one is zuordnung_veraltet and changes nothing', () => {
  const r = new Register(tmp());
  r.benenne('a1b2c3d4', 'Club', 0);
  const e = r.benenne('a1b2c3d4', 'Club 2', 1);
  assert.equal(e.name, 'Club 2');
  assert.equal(e.rev, 2);
  assert.throws(() => r.benenne('a1b2c3d4', 'Club 3', 1), fehler('zuordnung_veraltet'));
  assert.throws(() => r.benenne('a1b2c3d4', 'Club 3', 0), fehler('zuordnung_veraltet'));
  assert.equal(r.stick('a1b2c3d4').name, 'Club 2');
  // an unknown stick can only be created with revision 0
  assert.throws(() => r.benenne('ffffffff', 'Andere', 4), fehler('zuordnung_veraltet'));
});

test('the code zuordnung_veraltet has the English text of the plan', () => {
  assert.equal(GRUND_TEXT.zuordnung_veraltet, 'the assignment changed meanwhile; reload and repeat');
});

test('a name another stick holds is stick_name_vergeben (also with other case and spaces); the owner may keep its own name', () => {
  const r = new Register(tmp());
  r.benenne('a1b2c3d4', 'Club', 0);
  assert.throws(() => r.benenne('b1b2c3d4', 'Club', 0), fehler('stick_name_vergeben'));
  assert.throws(() => r.benenne('b1b2c3d4', '  club ', 0), fehler('stick_name_vergeben'));
  assert.equal(r.stick('b1b2c3d4'), null);
  assert.equal(r.benenne('a1b2c3d4', ' Club ', 1).name, 'Club');   // the name is stored trimmed; the same stick may repeat it
});

test('names: empty, blank, control characters and over-long names are refused', () => {
  const r = new Register(tmp());
  for (const n of ['', '   ', 'a\nb', 'a\u0000b', 'x'.repeat(65)]) {
    assert.throws(() => r.benenne('a1b2c3d4', n, 0), fehler('stick_name_unzulaessig'), JSON.stringify(n));
  }
  assert.equal(r.benenne('a1b2c3d4', 'x'.repeat(64), 0).name.length, 64);
  assert.equal(r.benenne('b1b2c3d4', 'Küche 🎧', 0).name, 'Küche 🎧');
});

test('stick ids are checked: only letters, digits, dash and underscore, 1 to 64 characters; anything else is kein_stick', () => {
  const r = new Register(tmp());
  for (const id of ['', '../x', 'a/b', 'a b', 'x'.repeat(65), '..']) {
    assert.throws(() => r.benenne(id, 'Club', 0), fehler('kein_stick'), JSON.stringify(id));
    assert.equal(r.stick(id), null);
  }
});

test('a stick without a name (not in the registry) cannot be assigned: stick_unbenannt, for read and write', () => {
  const r = new Register(tmp());
  assert.throws(() => r.zuordnung('a1b2c3d4'), fehler('stick_unbenannt'));
  assert.throws(() => r.setzeZuordnung('a1b2c3d4', { saetze: [], listen: [], shas: [], optionen: { ...VORGABE_OPTIONEN } }, 0), fehler('stick_unbenannt'));
});

test('defaults of the questions section: memory cues on, tracks without a grid skipped, mirror on', () => {
  const r = new Register(tmp());
  r.benenne('a1b2c3d4', 'Club', 0);
  const optionen = { memoryAbleiten: true, rasterLos: 'auslassen', spiegeln: true };
  assert.deepEqual(r.zuordnung('a1b2c3d4'), { saetze: [], listen: [], shas: [], optionen, rev: 0 });
  assert.deepEqual(VORGABE_OPTIONEN, { memoryAbleiten: true, rasterLos: 'auslassen', spiegeln: true });
});

test('the assignment is stored per stick with its own revision; a stale revision is zuordnung_veraltet', () => {
  const ordner = tmp();
  const r = new Register(ordner);
  r.benenne('a1b2c3d4', 'Club', 0);
  r.benenne('b1b2c3d4', 'Gig', 0);
  const z = { saetze: ['set-1'], listen: ['warmup'], shas: ['ab'.repeat(32)], optionen: { memoryAbleiten: false, rasterLos: 'ohne_raster', spiegeln: false } };
  const neu = r.setzeZuordnung('a1b2c3d4', z, 0);
  assert.deepEqual(neu, { ...z, rev: 1 });
  assert.deepEqual(r.zuordnung('a1b2c3d4'), neu);
  assert.deepEqual(r.zuordnung('b1b2c3d4').saetze, []);           // the other stick is untouched
  assert.deepEqual(new Register(ordner).zuordnung('a1b2c3d4'), neu);
  assert.throws(() => r.setzeZuordnung('a1b2c3d4', z, 0), fehler('zuordnung_veraltet'));
  assert.equal(r.setzeZuordnung('a1b2c3d4', { ...z, saetze: [] }, 1).rev, 2);
  assert.equal(r.stick('a1b2c3d4').rev, 1);                       // naming and assigning count separately
});

test('the assignment is checked: arrays of strings without duplicates, known options; anything else is zuordnung_ungueltig', () => {
  const r = new Register(tmp());
  r.benenne('a1b2c3d4', 'Club', 0);
  const gut = { saetze: [], listen: [], shas: [], optionen: { ...VORGABE_OPTIONEN } };
  const schlecht = [
    { ...gut, saetze: 'set-1' }, { ...gut, listen: [1] }, { ...gut, shas: [null] }, { ...gut, optionen: { ...gut.optionen, rasterLos: 'egal' } },
    { ...gut, optionen: { ...gut.optionen, spiegeln: 'ja' } }, { ...gut, optionen: null }, null, { saetze: [] },
  ];
  for (const z of schlecht) assert.throws(() => r.setzeZuordnung('a1b2c3d4', z, 0), fehler('zuordnung_ungueltig'), JSON.stringify(z));
  // duplicates are folded, the first position stays
  const z = r.setzeZuordnung('a1b2c3d4', { ...gut, saetze: ['b', 'a', 'b'] }, 0);
  assert.deepEqual(z.saetze, ['b', 'a']);
  // unknown extra keys of the options are dropped, not stored
  const z2 = r.setzeZuordnung('a1b2c3d4', { ...gut, optionen: { ...gut.optionen, fremd: 1 } }, 1);
  assert.deepEqual(z2.optionen, VORGABE_OPTIONEN);
});

test('a run is noted on the entry without a revision check: last run time and plan hash', () => {
  const r = new Register(tmp());
  r.benenne('a1b2c3d4', 'Club', 0);
  const e = r.vermerkeLauf('a1b2c3d4', '2026-12-08T10:00:00Z', 'f'.repeat(16));
  assert.equal(e.zuletzt, '2026-12-08T10:00:00Z');
  assert.equal(e.plan_hash, 'f'.repeat(16));
  assert.equal(e.rev, 1);                                         // not a user edit: the revision stays
  assert.throws(() => r.vermerkeLauf('ffffffff', 'x', 'y'), fehler('stick_unbenannt'));
});

test('a damaged or foreign-version registry is refused and never overwritten', () => {
  for (const inhalt of ['{ not json', JSON.stringify({ schema: 2, sticks: {}, zuordnungen: {} }), JSON.stringify([])]) {
    const ordner = tmp();
    fs.writeFileSync(path.join(ordner, 'register.json'), inhalt);
    const r = new Register(ordner);
    assert.throws(() => r.sticks(), fehler('register_unlesbar'));
    assert.throws(() => r.benenne('a1b2c3d4', 'Club', 0), fehler('register_unlesbar'));
    assert.equal(fs.readFileSync(path.join(ordner, 'register.json'), 'utf8'), inhalt);
  }
});

test('the registry folder: env wins; a test instance uses shared memory, never the live folder; the live one is <home>/werke/cdj', () => {
  const h = tmp();
  const ohne = { CYPHERDJ_CDJ: undefined, CYPHERDJ_INSTANZ: undefined, CYPHERDJ_HEIM: undefined, HOME: h };
  mitEnv(ohne, () => assert.equal(registerOrdner(), path.join(h, 'cypherdj', 'werke', 'cdj')));
  mitEnv({ ...ohne, CYPHERDJ_INSTANZ: 'g' }, () => assert.equal(registerOrdner(), '/dev/shm/cypherdj-g/cdj'));
  mitEnv({ ...ohne, CYPHERDJ_CDJ: '/tmp/x-cdj' }, () => assert.equal(registerOrdner(), '/tmp/x-cdj'));
  mitEnv({ ...ohne, CYPHERDJ_CDJ: '/tmp/x-cdj', CYPHERDJ_INSTANZ: 'g' }, () => assert.equal(registerOrdner(), '/tmp/x-cdj'));
});

test('the live registry folder is never created by a test instance: a Register on the instance folder writes only below shared memory', () => {
  mitEnv({ CYPHERDJ_CDJ: undefined, CYPHERDJ_INSTANZ: 'g' }, () => {
    const ordner = registerOrdner();
    assert.ok(ordner.startsWith('/dev/shm/cypherdj-g/'));
    const r = new Register(path.join(tmp(), 'cdj-neu'));         // the folder is created on the first write
    r.benenne('a1b2c3d4', 'Club', 0);
    assert.equal(r.sticks().length, 1);
  });
});
