// The Hermes installer must not silently overwrite what the playing agent wrote into its installed skills.
// It runs against a temporary HERMES_HOME and a fake `hermes` on the PATH that replaces each skill folder whole,
// as `hermes profile install --force` does. It never touches a real profile.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const WURZEL = path.resolve(HIER, '..', '..', '..');
const INSTALL = path.join(WURZEL, 'docs', 'veroeffentlichung', 'public', 'hermes', 'install.sh');
const ALLE = ['djk-live', 'djk-jam', 'djk-production', 'track-analysis', 'djk-craft', 'djk-measure', 'djk-set', 'djk-release', 'djk-stage', 'session-to-track'];

const FAKE_HERMES = `#!/bin/sh
# profile install <dir> --name N --force -y: every skill folder is replaced whole, the rest is copied over.
[ "$1 $2" = "profile install" ] || { echo "fake hermes: unexpected $*" >&2; exit 2; }
src="$3"; shift 3
name=music
while [ $# -gt 0 ]; do case "$1" in --name) name="$2"; shift;; esac; shift; done
p="$HERMES_HOME/profiles/$name"
mkdir -p "$p/skills"
for d in "$src"/skills/*/; do b=$(basename "$d"); rm -rf "$p/skills/$b"; cp -r "$d" "$p/skills/$b"; done
for f in SOUL.md config.yaml distribution.yaml; do [ -f "$src/$f" ] && cp "$src/$f" "$p/$f"; done
exit 0
`;

function umgebung() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-hermes-install-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'hermes'), FAKE_HERMES, { mode: 0o755 });
  const home = path.join(dir, 'hermes-home');
  fs.mkdirSync(home);
  const profil = path.join(home, 'profiles', 'music');
  const lauf = () => spawnSync('bash', [INSTALL], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HERMES_HOME: home, HOME: dir },
  });
  return { dir, home, profil, lauf, weg: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const lokalOrdner = (profil) => fs.readdirSync(profil).filter((n) => /^skills-local-\d{4}-\d{2}-\d{2}$/.test(n));
const lies = (...p) => fs.readFileSync(path.join(...p), 'utf8');

test('a first install writes a manifest of the installed files and keeps nothing', () => {
  const u = umgebung();
  const r = u.lauf();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const m = JSON.parse(lies(u.profil, 'skills', '.djk-installed.json'));
  assert.ok(m.dateien['djk-live/SKILL.md'], 'the manifest lists djk-live/SKILL.md');
  assert.match(m.dateien['djk-live/SKILL.md'], /^[0-9a-f]{64}$/, 'with its sha256');
  for (const s of ALLE) assert.ok(Object.keys(m.dateien).some((k) => k.startsWith(`${s}/`)), `${s} is in the manifest`);
  assert.deepEqual(lokalOrdner(u.profil), [], 'nothing was set aside');
  assert.doesNotMatch(r.stdout, /skills-local/);
  u.weg();
});

test('an update drops the stored tool list of the studio and leaves the other servers alone', () => {
  const u = umgebung();
  const list = path.join(u.profil, 'cache', 'mcp_schema_cache.json');
  assert.equal(u.lauf().status, 0, 'without a stored list');
  fs.mkdirSync(path.dirname(list), { recursive: true });
  fs.writeFileSync(list, JSON.stringify({ 'djk-hand': { tools: [1] }, other: { tools: [2] } }));
  const r = u.lauf();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(JSON.parse(fs.readFileSync(list, 'utf8')), { other: { tools: [2] } });
  assert.match(r.stdout, /Restart it once/);
  fs.writeFileSync(list, 'not json');
  assert.equal(u.lauf().status, 0, 'a broken list does not stop the install');
  u.weg();
});

test('an update sets aside an edited file and a new file of the agent, lists them, and installs the new version', () => {
  const u = umgebung();
  assert.equal(u.lauf().status, 0);
  const geliefert = lies(u.profil, 'skills', 'djk-live', 'SKILL.md');
  fs.writeFileSync(path.join(u.profil, 'skills', 'djk-live', 'SKILL.md'), geliefert + '\nA line the agent added.\n');
  fs.writeFileSync(path.join(u.profil, 'skills', 'djk-live', 'references', 'umgebung.md'), '# My notes\nthe agent wrote this\n');
  const r = u.lauf();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const ordner = lokalOrdner(u.profil);
  assert.equal(ordner.length, 1, 'one dated folder next to the skills');
  const ziel = path.join(u.profil, ordner[0]);
  assert.match(lies(ziel, 'djk-live', 'SKILL.md'), /A line the agent added\./, 'the edited file is kept as the agent left it');
  assert.equal(lies(ziel, 'djk-live', 'references', 'umgebung.md'), '# My notes\nthe agent wrote this\n');
  assert.equal(lies(u.profil, 'skills', 'djk-live', 'SKILL.md'), geliefert, 'the new version is installed');
  assert.ok(!fs.existsSync(path.join(u.profil, 'skills', 'djk-live', 'references', 'umgebung.md')), 'the profile holds the shipped files again');
  assert.ok(!fs.existsSync(path.join(ziel, 'djk-jam')), 'an untouched skill is not copied');
  assert.match(r.stdout, /djk-live\/SKILL\.md/);
  assert.match(r.stdout, /djk-live\/references\/umgebung\.md/);
  assert.ok(r.stdout.includes(ordner[0]), 'the output says where it went');
  u.weg();
});

test('an update with no local change sets nothing aside', () => {
  const u = umgebung();
  assert.equal(u.lauf().status, 0);
  const r = u.lauf();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(lokalOrdner(u.profil), []);
  assert.doesNotMatch(r.stdout, /skills-local/);
  u.weg();
});

test('without a manifest every file that differs from the new version is set aside, identical ones are not', () => {
  const u = umgebung();
  assert.equal(u.lauf().status, 0);
  fs.rmSync(path.join(u.profil, 'skills', '.djk-installed.json'));
  const p = path.join(u.profil, 'skills', 'djk-craft', 'SKILL.md');
  fs.writeFileSync(p, 'edited by the agent\n');
  const r = u.lauf();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const ordner = lokalOrdner(u.profil);
  assert.equal(ordner.length, 1);
  assert.equal(lies(u.profil, ordner[0], 'djk-craft', 'SKILL.md'), 'edited by the agent\n');
  assert.ok(!fs.existsSync(path.join(u.profil, ordner[0], 'djk-live')), 'the identical files of djk-live are not copied');
  assert.match(r.stdout, /no manifest/i, 'the output says why every difference counts');
  u.weg();
});

test('a second set-aside on the same day does not overwrite the first one', () => {
  const u = umgebung();
  assert.equal(u.lauf().status, 0);
  const notiz = path.join(u.profil, 'skills', 'djk-live', 'references', 'umgebung.md');
  fs.writeFileSync(notiz, 'first version\n');
  assert.equal(u.lauf().status, 0);
  fs.writeFileSync(notiz, 'second version\n');
  assert.equal(u.lauf().status, 0);
  const ordner = lokalOrdner(u.profil);
  assert.equal(ordner.length, 1);
  const gelesen = fs.readdirSync(path.join(u.profil, ordner[0], 'djk-live', 'references')).map((n) => lies(u.profil, ordner[0], 'djk-live', 'references', n));
  assert.ok(gelesen.includes('first version\n') && gelesen.includes('second version\n'), `both versions survive: ${JSON.stringify(gelesen)}`);
  u.weg();
});

test('the other behaviour stays: the config of an installed profile is kept and the .env points at the checkout', () => {
  const u = umgebung();
  assert.equal(u.lauf().status, 0);
  fs.writeFileSync(path.join(u.profil, 'config.yaml'), 'model: mine\n');
  const r = u.lauf();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(lies(u.profil, 'config.yaml'), 'model: mine\n');
  assert.match(r.stdout, /Kept the existing config\.yaml/);
  assert.match(lies(u.profil, '.env'), new RegExp(`^CYPHER_DJ_HOME=${WURZEL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.equal(fs.statSync(path.join(u.profil, '.env')).mode & 0o777, 0o600);
  u.weg();
});

const NOTIZEN = ['djk-live', 'djk-jam', 'djk-production', 'djk-craft', 'djk-measure', 'djk-set'];
const notizPfad = (profil, s) => path.join(profil, 'skills', s, 'references', 'own-notes.md');

test('every skill that keeps notes ships a template, and the manifest lists it as kept', () => {
  const u = umgebung();
  assert.equal(u.lauf().status, 0);
  const m = JSON.parse(lies(u.profil, 'skills', '.djk-installed.json'));
  for (const s of NOTIZEN) {
    assert.ok(fs.existsSync(notizPfad(u.profil, s)), `${s} ships references/own-notes.md`);
    assert.ok(m.dateien[`${s}/references/own-notes.md`], `${s}: the template is in the manifest`);
    assert.ok(m.behalten.includes(`${s}/references/own-notes.md`), `${s}: the manifest names the file as kept`);
    assert.match(lies(notizPfad(u.profil, s)), /^# Own notes: /, `${s}: it is a template`);
  }
  u.weg();
});

test('an update never overwrites or moves the notes the agent wrote, and does not list them as set aside', () => {
  const u = umgebung();
  assert.equal(u.lauf().status, 0);
  const meine = '# Own notes: djk-live\n\n### 2026-12-05\n- Went wrong: a note the agent wrote.\n';
  fs.writeFileSync(notizPfad(u.profil, 'djk-live'), meine);
  fs.writeFileSync(notizPfad(u.profil, 'djk-craft'), meine.replace('djk-live', 'djk-craft'));
  // an edit of another file is still set aside, so the two rules do not swallow each other
  fs.appendFileSync(path.join(u.profil, 'skills', 'djk-live', 'SKILL.md'), '\nA line the agent added.\n');
  for (let i = 0; i < 2; i++) { // twice: the manifest of the first update must not turn the kept file into "changed"
    const r = u.lauf();
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(lies(notizPfad(u.profil, 'djk-live')), meine, `run ${i + 1}: the notes are untouched`);
    assert.equal(lies(notizPfad(u.profil, 'djk-craft')), meine.replace('djk-live', 'djk-craft'));
    assert.match(r.stdout, /Kept your own notes: skills\/djk-live\/references\/own-notes\.md/);
    assert.doesNotMatch(r.stdout, /own-notes[^\n]*\((changed since|not installed|differs)/, 'not listed as set aside');
    for (const o of lokalOrdner(u.profil)) {
      for (const s of NOTIZEN) assert.ok(!fs.existsSync(path.join(u.profil, o, s, 'references', 'own-notes.md')), `${o}/${s}: the notes are not copied away`);
    }
  }
  const ordner = lokalOrdner(u.profil);
  assert.equal(ordner.length, 1);
  assert.match(lies(u.profil, ordner[0], 'djk-live', 'SKILL.md'), /A line the agent added\./, 'the edited SKILL.md was set aside as before');
  assert.equal(fs.readdirSync(path.join(u.profil, '..', '..')).filter((n) => n.endsWith('.notizen')).length, 0);
  u.weg();
});

test('an untouched template is replaced by the new template, also without a manifest', () => {
  const u = umgebung();
  assert.equal(u.lauf().status, 0);
  const geliefert = lies(notizPfad(u.profil, 'djk-jam'));
  assert.equal(u.lauf().status, 0);
  assert.equal(lies(notizPfad(u.profil, 'djk-jam')), geliefert, 'the template is the shipped file');
  fs.rmSync(path.join(u.profil, 'skills', '.djk-installed.json'));
  fs.writeFileSync(notizPfad(u.profil, 'djk-measure'), 'my own text\n');
  const r = u.lauf();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(lies(notizPfad(u.profil, 'djk-jam')), geliefert, 'an identical file is just the template again');
  assert.equal(lies(notizPfad(u.profil, 'djk-measure')), 'my own text\n', 'without a manifest a differing notes file is still kept');
  u.weg();
});
