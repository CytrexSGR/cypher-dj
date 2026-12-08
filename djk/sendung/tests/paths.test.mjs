import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import * as P from '../paths_sendung.ts';

// CYPHERDJ_INSTANZ is set only to compute and assert path strings here; nothing is created under /dev/shm.
function mitInstanz(i, f) {
  const alt = process.env.CYPHERDJ_INSTANZ;
  process.env.CYPHERDJ_INSTANZ = i;
  try { return f(); } finally { if (alt === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt; }
}

test('a test instance keeps every folder under its own shm folder', () => {
  mitInstanz('c', () => {
    assert.equal(P.konfigOrdner(), '/dev/shm/cypherdj-c/sendung-konfig');
    assert.equal(P.shmSendung(), '/dev/shm/cypherdj-c/sendung');
    for (const f of [P.standDatei, P.titelDatei, P.steuerDatei, P.startDatei]) assert.ok(f().startsWith('/dev/shm/cypherdj-c/'), f());
  });
});

test('the state files sit inside the shm folder and carry the documented names', () => {
  mitInstanz('c', () => {
    const d = P.shmSendung();
    assert.equal(P.standDatei(), path.join(d, 'stand.json'));
    assert.equal(P.titelDatei(), path.join(d, 'titel.json'));
    assert.equal(P.steuerDatei(), path.join(d, 'steuer.json'));
    assert.equal(P.startDatei(), path.join(d, 'start.json'));
  });
});

test('the real instance keeps its configuration in the user config folder and its state in the plain shm folder', () => {
  mitInstanz('', () => {
    assert.ok(P.konfigOrdner().endsWith('.config/cypherdj/sendung'), P.konfigOrdner());
    assert.equal(P.konfigOrdner(), path.join(os.homedir(), '.config', 'cypherdj', 'sendung'));
    assert.equal(P.shmSendung(), '/dev/shm/cypherdj/sendung');
  });
});

test('an explicit instance argument wins over the environment', () => {
  mitInstanz('c', () => {
    assert.equal(P.shmSendung('d'), '/dev/shm/cypherdj-d/sendung');
    assert.equal(P.konfigOrdner('d'), '/dev/shm/cypherdj-d/sendung-konfig');
    assert.equal(P.standDatei('d'), '/dev/shm/cypherdj-d/sendung/stand.json');
  });
});

test('the unit name carries the instance suffix', () => {
  assert.equal(P.einheitName('c'), 'cypherdj-sendung-c');
  assert.equal(P.einheitName(''), 'cypherdj-sendung');
});

test('program paths: environment first, then the build folder / the system name', () => {
  const a = process.env.CYPHERDJ_ABGRIFF, f = process.env.CYPHERDJ_FFMPEG;
  try {
    delete process.env.CYPHERDJ_ABGRIFF; delete process.env.CYPHERDJ_FFMPEG;
    assert.ok(P.abgriffProgramm().endsWith(path.join('djk', 'core', 'build', 'cypherdj-abgriff')), P.abgriffProgramm());
    assert.equal(P.ffmpegProgramm(), 'ffmpeg');
    process.env.CYPHERDJ_ABGRIFF = '/x/tap'; process.env.CYPHERDJ_FFMPEG = '/x/ff';
    assert.equal(P.abgriffProgramm(), '/x/tap');
    assert.equal(P.ffmpegProgramm(), '/x/ff');
    process.env.CYPHERDJ_ABGRIFF = ''; process.env.CYPHERDJ_FFMPEG = '';
    assert.equal(P.ffmpegProgramm(), 'ffmpeg', 'an empty value counts as unset');
  } finally {
    if (a === undefined) delete process.env.CYPHERDJ_ABGRIFF; else process.env.CYPHERDJ_ABGRIFF = a;
    if (f === undefined) delete process.env.CYPHERDJ_FFMPEG; else process.env.CYPHERDJ_FFMPEG = f;
  }
});
