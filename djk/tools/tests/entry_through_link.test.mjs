// A studio folder reached through a symbolic link (a linked checkout): every program the studio starts must still run.
// A program that compares process.argv[1] with its own file sees two different paths there and ends with code 0 without a word.
// Each one is started with arguments it refuses at once, so nothing listens, plays or is written: what counts is that it answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DJK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const UNKNOWN = ['--no-such-option'];
const PROGRAMS = [
  ['conductor/src/conductor.ts', UNKNOWN, /leitstand: Startfehler: .*--no-such-option/],
  ['conductor/src/incidents_cli.ts', UNKNOWN, /--no-such-option.*usage: incidents/],
  ['conductor/src/incident_replay.ts', [], /usage: incident_replay\.ts/],
  ['announcement/announcement.ts', UNKNOWN, /ansage: .*--no-such-option/],
  ['ui/server.ts', UNKNOWN, /oberflaeche: Startfehler: .*--no-such-option/],
  ['ui/wave_page.ts', UNKNOWN, /Aufruf: welle_seite\.ts/],
  ['cues/server.ts', UNKNOWN, /--no-such-option/],
  ['cues/wave.ts', ['no-such-audio-file', 'no-such-folder/x.welle'], /no-such-audio-file/],
  ['cdj/export_main.ts', UNKNOWN, /usage: export_main\.ts/],
];

test('every program the studio starts answers when the studio folder is a symbolic link', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-link-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));   // removes the link, never what it points to
  const link = path.join(tmp, 'djk');
  fs.symlinkSync(DJK, link);
  for (const [program, args, answer] of PROGRAMS) {
    const r = spawnSync(process.execPath, [path.join(link, program), ...args], { cwd: tmp, encoding: 'utf8', timeout: 60_000 });
    assert.notEqual(r.status, 0, `${program}: ended with code 0 and did nothing`);
    assert.match(r.stderr, answer, `${program}: ${r.stderr}`);
  }
});
