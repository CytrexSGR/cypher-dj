// Settings plan task 7: the settings service on temp folders with a stub runner and a stub core program.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { EinstellungenDienst, EinstellungFehler, echteAusfuehrung } from '../einstellungen/dienst.ts';

const e = (id, typ, speicher, extra = {}) => ({
  id, gruppe: 'orte', titel: id, hilfe: id, typ, vorgabe: null, speicher, leser: ['start'], wirkung: 'neustart_studio', sicht: 'nutzer', ...extra,
});
const REG = [
  e('orte.heim', 'ordner', { art: 'env', name: 'CYPHERDJ_HEIM' }, { vorgabe: '{HOME}/cypherdj', leser: ['seite', 'start'], grenzen: { beschreibbar: true } }),
  e('audio.master', 'senke', { art: 'env', name: 'CYPHERDJ_MASTER' }, { gruppe: 'audio' }),
  e('programme.zahl', 'ganzzahl', { art: 'env', name: 'DJK_ZAHL' }, { leser: ['seite'], wirkung: 'neustart_seite', vorgabe: 7, grenzen: { min: 1, max: 10 } }),
  e('programme.sofort', 'ganzzahl', { art: 'env', name: 'DJK_SOFORT' }, { leser: ['werkzeug'], wirkung: 'sofort', vorgabe: 1 }),
  e('programme.player', 'programm', { art: 'env', name: 'DJK_PLAYER' }, { gruppe: 'programme', leser: ['werkzeug'], wirkung: 'sofort' }),
  e('programme.schluessel', 'geheim', { art: 'env', name: 'DJK_SCHLUESSEL' }, { gruppe: 'programme', leser: ['werkzeug'], wirkung: 'sofort' }),
  e('zugriff.text', 'text', { art: 'env', name: 'DJK_ZUGRIFF' }, { gruppe: 'zugriff', leser: ['werkzeug'], wirkung: 'sofort' }),
  e('leistung.speicher', 'ganzzahl', { art: 'toml', datei: 'kern.toml', schluessel: 'speicher_budget_mib' }, { gruppe: 'leistung', leser: ['kern'], vorgabe: 3800, sicht: 'experte' }),
  e('leistung.arr', 'ganzzahl', { art: 'toml', datei: 'kern.toml', schluessel: 'arr_budget_mib' }, { gruppe: 'leistung', leser: ['kern'], vorgabe: 1024, sicht: 'experte' }),
  e('leistung.ls', 'ganzzahl', { art: 'toml', datei: 'leitstand.toml', schluessel: 'fenster' }, { gruppe: 'leistung', leser: ['start'], vorgabe: 4 }),
  e('entwicklung.geheimtipp', 'text', { art: 'env', name: 'DJK_INTERN' }, { gruppe: 'entwicklung', sicht: 'intern', leser: ['werkzeug'], wirkung: 'sofort' }),
  e('leistung.stems_cpus', 'text', { art: 'env', name: 'CYPHERDJ_STEMS_CPUS' }, { gruppe: 'leistung', leser: ['start', 'seite'], sicht: 'experte' }),
  e('orte.werke', 'ordner', { art: 'env', name: 'DJK_WERKE' }, { vorgabe: '{HEIM}/werke/sets', leser: ['werkzeug'], wirkung: 'sofort', grenzen: { beschreibbar: true } }),
  e('bausteine.autostart_pult', 'schalter', { art: 'systemd_enable', unit: 'cypherdj-pult.service' }, { gruppe: 'bausteine', leser: ['werkzeug'], wirkung: 'sofort' }),
  e('programme.werk_threads', 'ganzzahl', { art: 'toml', datei: 'werkstatt.toml', schluessel: 'threads' }, { gruppe: 'programme', leser: ['werkzeug'], wirkung: 'sofort', vorgabe: 4, grenzen: { min: 1, max: 64 } }),
  e('programme.werk_luft', 'zahl', { art: 'toml', datei: 'werkstatt.toml', schluessel: 'luft_db' }, { gruppe: 'programme', leser: ['werkzeug'], wirkung: 'sofort', vorgabe: -12, grenzen: { min: -60, max: 0 } }),
  e('orte.editor', 'ordner', { art: 'editor', route: '/quellen' }, { leser: ['seite'], wirkung: 'sofort' }),
];

// stub core: exits 1 with a reason when arr_budget_mib is above speicher_budget_mib, 2 when CYPHERDJ_INSTANZ is set (as the real core does)
const KERN_STUB = `#!/bin/bash
[ "$1" = --konfig-pruefen ] || exit 3
[ -n "\${CYPHERDJ_INSTANZ+x}" ] && { echo "bad instance" >&2; exit 2; }
echo "$2" >> "$(dirname "$0")/kern-aufrufe.txt"
s=$(sed -n 's/^speicher_budget_mib *= *//p' "$2"); a=$(sed -n 's/^arr_budget_mib *= *//p' "$2")
s=\${s:-3800}; a=\${a:-1024}
[ "$a" -le "$s" ] || { echo "arr_budget_mib $a is above speicher_budget_mib $s" >&2; exit 1; }
exit 0
`;

function bau(t, opt = {}) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'einst-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfig = path.join(d, 'konfig'), lauf = path.join(d, 'lauf'), bei = path.join(lauf, 'bei_start');
  fs.mkdirSync(konfig); fs.mkdirSync(lauf);
  const kernProgramm = path.join(d, 'cypherdj-kern');
  fs.writeFileSync(kernProgramm, KERN_STUB, { mode: 0o755 });
  const aufrufe = [];
  const o = {
    register: REG, umgebungsDatei: path.join(konfig, 'umgebung.env'), kernToml: path.join(konfig, 'kern.toml'), leitstandToml: path.join(konfig, 'leitstand.toml'), werkstattToml: path.join(konfig, 'werkstatt.toml'),
    startEnv: path.join(lauf, 'start.env'), beiStart: bei, seitenUmwelt: { CYPHERDJ_INSTANZ: 'b', PATH: process.env.PATH },
    kernProgramm, klingt: () => false, instanz: '', djk: path.join(d, 'djk'), home: d,
    fuehreAus: async (cmd, env) => {
      if (cmd[0] === kernProgramm) return echteAusfuehrung(cmd, env);
      if (cmd[1] === 'heim-anlegen') return { code: 0, aus: '' };   // the home step of an orte.heim write: not the restart these tests count
      aufrufe.push({ cmd, env });
      return { code: 0, aus: '' };
    },
    ...opt,
  };
  return { d, konfig, lauf, bei, o, aufrufe, dienst: new EinstellungenDienst(o), env: o.umgebungsDatei, kern: o.kernToml };
}
const sicht = (s, id) => s.dienst.liste().find((x) => x.id === id);
const startEnv = (s, text) => fs.writeFileSync(s.o.startEnv, text);
// the page process starts again: the service is built anew and takes the file as the page's own startup state
const neuStart = (s) => { s.dienst = new EinstellungenDienst(s.o); return s.dienst; };
const skriptVon = (cmd) => cmd[cmd.length - 1];
const fehler = async (p) => { try { await p; } catch (x) { assert.ok(x instanceof EinstellungFehler, String(x)); return x; } assert.fail('no refusal'); };

test('liste: only non-intern entries, with default, quelle vorgabe, no restart pending', (t) => {
  const s = bau(t);
  const l = s.dienst.liste();
  assert.ok(!l.some((x) => x.id === 'entwicklung.geheimtipp'));
  const z = sicht(s, 'programme.zahl');
  assert.deepEqual([z.wert, z.quelle, z.gesperrt, z.ausstehend, z.fehler], ['7', 'vorgabe', null, null, null]);
  assert.equal(z.titel, 'programme.zahl');
  assert.equal(sicht(s, 'audio.master').wert, null);
});

test('precedence: environment > file > default, with quelle', (t) => {
  const s = bau(t);
  fs.writeFileSync(s.env, 'DJK_ZAHL="3"\nCYPHERDJ_MASTER="alsa_x"\n');
  neuStart(s);
  assert.deepEqual([sicht(s, 'programme.zahl').wert, sicht(s, 'programme.zahl').quelle], ['3', 'datei']);
  // the page process holds a value the file never had (set by whoever started it): environment wins and locks
  s.o.seitenUmwelt.DJK_ZAHL = '5';
  const z = sicht(s, 'programme.zahl');
  assert.deepEqual([z.wert, z.quelle], ['5', 'umgebung']);
  assert.match(z.gesperrt, /environment/);
});

test('page reader: the value the page process got from the file is not a caller variable', (t) => {
  const s = bau(t);
  fs.writeFileSync(s.env, 'DJK_ZAHL="3"\n');
  fs.mkdirSync(s.bei, { recursive: true });
  fs.copyFileSync(s.env, path.join(s.bei, 'umgebung.env'));
  s.o.seitenUmwelt.DJK_ZAHL = '3';
  neuStart(s);
  const z = sicht(s, 'programme.zahl');
  assert.deepEqual([z.quelle, z.gesperrt, z.ausstehend], ['datei', null, null]);
});

test('start reader: gesperrt comes from GESPERRT of start.env', (t) => {
  const s = bau(t);
  fs.writeFileSync(s.env, 'CYPHERDJ_MASTER="alsa_x"\n');
  startEnv(s, "MASTER=x\nARGS=(--instanz b )\nUMGEBUNG='/x'\nGESPERRT='CYPHERDJ_MASTER CYPHERDJ_UMGEBUNG'\n");
  const m = sicht(s, 'audio.master');
  assert.equal(m.quelle, 'umgebung');
  assert.match(m.gesperrt, /environment/);
  assert.equal(sicht(s, 'orte.heim').gesperrt, null);
});

test('ausstehend: set after a write, cleared when bei_start equals the file', async (t) => {
  const s = bau(t);
  fs.mkdirSync(s.bei, { recursive: true });
  fs.writeFileSync(path.join(s.bei, 'umgebung.env'), 'CYPHERDJ_MASTER="cypher_stumm"\n');
  fs.writeFileSync(s.env, 'CYPHERDJ_MASTER="cypher_stumm"\n');
  assert.equal(sicht(s, 'audio.master').ausstehend, null);
  s.o.senken = () => ['alsa_a'];
  const r = await s.dienst.setze('audio.master', 'alsa_a', 'andreas');
  assert.equal(r.wert, 'alsa_a');
  assert.equal(r.ausstehend, 'neustart_studio');
  assert.equal(fs.readFileSync(s.env, 'utf8'), 'CYPHERDJ_MASTER="alsa_a"\n');
  fs.copyFileSync(s.env, path.join(s.bei, 'umgebung.env'));
  assert.equal(sicht(s, 'audio.master').ausstehend, null);
});

test('ausstehend: a page reader compares with the value the page started with', async (t) => {
  const s = bau(t);
  s.o.seitenUmwelt.DJK_ZAHL = '3';
  fs.writeFileSync(s.env, 'DJK_ZAHL="3"\n');
  fs.mkdirSync(s.bei, { recursive: true });
  fs.copyFileSync(s.env, path.join(s.bei, 'umgebung.env'));
  neuStart(s);
  const r = await s.dienst.setze('programme.zahl', 4, 'andreas');
  assert.deepEqual([r.wert, r.ausstehend, r.quelle], ['4', 'neustart_seite', 'datei']);
});

test('ausstehend: toml entries compare with the copy at start; a sofort entry is never pending', async (t) => {
  const s = bau(t);
  fs.mkdirSync(s.bei, { recursive: true });
  fs.writeFileSync(path.join(s.bei, 'kern.toml'), 'version = 1\nspeicher_budget_mib = 3800\n');
  fs.writeFileSync(s.kern, 'version = 1\nspeicher_budget_mib = 3800\n');
  const r = await s.dienst.setze('leistung.speicher', 4000, 'andreas');
  assert.deepEqual([r.wert, r.ausstehend, r.quelle], ['4000', 'neustart_studio', 'datei']);
  assert.match(fs.readFileSync(s.kern, 'utf8'), /speicher_budget_mib = 4000/);
  const so = await s.dienst.setze('programme.sofort', 2, 'andreas');
  assert.equal(so.ausstehend, null);
});

test('refusals: unbekannt (unknown and intern), gesperrt, ungueltig, ordner_fehlt, nicht_beschreibbar', async (t) => {
  const s = bau(t);
  let x = await fehler(s.dienst.setze('gibt.es.nicht', 1, 'andreas'));
  assert.deepEqual([x.code, x.grund], [404, 'unbekannt']);
  x = await fehler(s.dienst.setze('entwicklung.geheimtipp', 'a', 'andreas'));
  assert.deepEqual([x.code, x.grund], [404, 'unbekannt']);
  x = await fehler(s.dienst.setze('programme.zahl', 99, 'andreas'));
  assert.deepEqual([x.code, x.grund], [400, 'ungueltig']);
  assert.match(x.detail, /maximum/);
  x = await fehler(s.dienst.setze('orte.editor', '/x', 'andreas'));
  assert.deepEqual([x.code, x.grund], [400, 'ungueltig']);
  // gesperrt
  startEnv(s, "GESPERRT='CYPHERDJ_HEIM CYPHERDJ_UMGEBUNG'\n");
  x = await fehler(s.dienst.setze('orte.heim', path.join(s.d, 'h'), 'andreas'));
  assert.deepEqual([x.code, x.grund], [409, 'gesperrt']);
  startEnv(s, "GESPERRT='CYPHERDJ_UMGEBUNG'\n");
  // ordner_fehlt needs muss_existieren: use a registry copy
  const reg2 = REG.map((r) => (r.id === 'orte.heim' ? { ...r, grenzen: { muss_existieren: true } } : r));
  const s2 = bau(t, { register: reg2 });
  x = await fehler(s2.dienst.setze('orte.heim', path.join(s2.d, 'fehlt'), 'andreas'));
  assert.deepEqual([x.code, x.grund], [400, 'ordner_fehlt']);
  x = await fehler(s.dienst.setze('orte.heim', '/proc/nicht/da', 'andreas'));
  assert.deepEqual([x.code, x.grund], [400, 'nicht_beschreibbar']);
  assert.ok(!fs.existsSync(s.env), 'nothing written on a refusal');
});

test('nur_mensch (D10): the owner may set everything, another caller only plain user settings', async (t) => {
  const s = bau(t);
  s.o.senken = () => [];
  for (const id of ['programme.player', 'programme.schluessel', 'zugriff.text', 'audio.master', 'leistung.speicher']) {
    const x = await fehler(s.dienst.setze(id, id === 'programme.player' ? '/bin/true' : 'a', 'cypher'));
    assert.deepEqual([x.code, x.grund], [403, 'nur_mensch'], id);
  }
  assert.ok(!fs.existsSync(s.env));
  const ok = await s.dienst.setze('programme.zahl', 2, 'cypher');
  assert.equal(ok.wert, '2');
  const mensch = await s.dienst.setze('programme.player', '/bin/true', 'andreas');
  assert.equal(mensch.wert, '/bin/true');
});

test('geheim: the value never comes back through liste', async (t) => {
  const s = bau(t);
  await s.dienst.setze('programme.schluessel', 'topsecret', 'andreas');
  assert.equal(sicht(s, 'programme.schluessel').wert, '(set)');
  assert.match(fs.readFileSync(s.env, 'utf8'), /topsecret/);
});

test('reset: wert null removes the line and falls back to the default', async (t) => {
  const s = bau(t);
  await s.dienst.setze('programme.zahl', 4, 'andreas');
  const r = await s.dienst.setze('programme.zahl', null, 'andreas');
  assert.deepEqual([r.wert, r.quelle], ['7', 'vorgabe']);
  assert.equal(fs.readFileSync(s.env, 'utf8'), '');
});

test('env write keeps other lines and quotes the value; a folder value is stored resolved', async (t) => {
  const s = bau(t);
  fs.writeFileSync(s.env, '# mine\nOTHER=1\n');
  const ziel = path.join(s.d, 'mit leer $x');
  const r = await s.dienst.setze('orte.heim', ziel, 'andreas');
  assert.equal(r.wert, ziel);
  const text = fs.readFileSync(s.env, 'utf8');
  assert.ok(text.startsWith('# mine\nOTHER=1\n'));
  assert.ok(text.includes(`CYPHERDJ_HEIM="${ziel.replace('$', '\\$')}"`));
});

test('kern.toml: a value valid alone but breaking a cross-field rule is refused with the core reason; the real file is untouched', async (t) => {
  const s = bau(t);
  const vorher = 'version = 1\nspeicher_budget_mib = 2000\n';
  fs.writeFileSync(s.kern, vorher);
  const x = await fehler(s.dienst.setze('leistung.arr', 3000, 'andreas'));
  assert.deepEqual([x.code, x.grund], [400, 'kern_konfig_abgelehnt']);
  assert.match(x.detail, /arr_budget_mib 3000 is above speicher_budget_mib 2000/);
  assert.equal(fs.readFileSync(s.kern, 'utf8'), vorher, 'real file unchanged');
  const ok = await s.dienst.setze('leistung.arr', 1500, 'andreas');
  assert.equal(ok.wert, '1500');
  assert.match(fs.readFileSync(s.kern, 'utf8'), /arr_budget_mib = 1500/);
  // the check ran on a candidate file, never on the real one, and without CYPHERDJ_INSTANZ (the stub exits 2 otherwise)
  const log = fs.readFileSync(path.join(s.d, 'kern-aufrufe.txt'), 'utf8').trim().split('\n');
  assert.ok(log.length >= 2 && log.every((p) => p !== s.kern));
});

test('kern.toml: when the core cannot be run the write is refused', async (t) => {
  const s = bau(t, { kernProgramm: '/nonexistent/cypherdj-kern', fuehreAus: echteAusfuehrung2 });
  const x = await fehler(s.dienst.setze('leistung.speicher', 4000, 'andreas'));
  assert.deepEqual([x.code, x.grund], [400, 'kern_konfig_abgelehnt']);
  assert.ok(!fs.existsSync(s.kern));
});
async function echteAusfuehrung2(cmd, env) { return echteAusfuehrung(cmd, env); }

test('leitstand.toml is written without the core check', async (t) => {
  const s = bau(t, { kernProgramm: '/nonexistent/cypherdj-kern', fuehreAus: echteAusfuehrung2 });
  const r = await s.dienst.setze('leistung.ls', 6, 'andreas');
  assert.equal(r.wert, '6');
  assert.equal(fs.readFileSync(s.o.leitstandToml, 'utf8'), 'version = 1\nfenster = 6\n');
});

test('two quick PUTs to different entries of the same file: both values are present afterwards', async (t) => {
  const s = bau(t);
  const ziel = path.join(s.d, 'h');
  await Promise.all([s.dienst.setze('programme.zahl', 4, 'andreas'), s.dienst.setze('orte.heim', ziel, 'andreas'), s.dienst.setze('programme.sofort', 9, 'andreas')]);
  const text = fs.readFileSync(s.env, 'utf8');
  assert.match(text, /DJK_ZAHL="4"/);
  assert.ok(text.includes(`CYPHERDJ_HEIM="${ziel}"`));
  assert.match(text, /DJK_SOFORT="9"/);
});

test('anwenden: nothing pending does nothing', async (t) => {
  const s = bau(t);
  assert.deepEqual(await s.dienst.anwenden(), { seite: false, studio: false });
  assert.equal(s.aufrufe.length, 0);
});

test('anwenden: a page restart goes through systemctl --user', async (t) => {
  const s = bau(t, { instanz: 'b' });
  s.o.seitenUmwelt.DJK_ZAHL = '3';
  fs.writeFileSync(s.env, 'DJK_ZAHL="3"\n');
  fs.mkdirSync(s.bei, { recursive: true }); fs.copyFileSync(s.env, path.join(s.bei, 'umgebung.env'));
  neuStart(s);
  await s.dienst.setze('programme.zahl', 4, 'andreas');
  const r = await s.dienst.anwenden();
  assert.deepEqual(r, { seite: true, studio: false });
  assert.equal(s.aufrufe.length, 1);
  assert.deepEqual(s.aufrufe[0].cmd, ['systemctl', '--user', '--no-block', 'restart', 'cypherdj-oberflaeche-b.service']);
});

function studioStand(s, args) {
  fs.mkdirSync(s.bei, { recursive: true });
  const alt = 'CYPHERDJ_MASTER="cypher_stumm"\nCYPHERDJ_HEIM="/alt"\n';
  fs.writeFileSync(path.join(s.bei, 'umgebung.env'), alt);
  fs.writeFileSync(s.env, alt);
  s.o.seitenUmwelt.CYPHERDJ_HEIM = '/alt';   // the page process still holds the old value its EnvironmentFile gave it
  startEnv(s, `MASTER=cypher_stumm\nARGS=(${args})\nUMGEBUNG='${s.env}'\nGESPERRT='CYPHERDJ_UMGEBUNG'\n`);
}

test('anwenden: studio restart is djk-stop then djk-start with the stored arguments in a transient unit; the unit env is only CYPHERDJ_UMGEBUNG', async (t) => {
  const s = bau(t, { instanz: 'b', senken: () => ['alsa_a'] });
  studioStand(s, "--instanz b --strudel --kit with\\ space --tempo 128 ");
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  const r = await s.dienst.anwenden();
  assert.deepEqual(r, { seite: false, studio: true, unit: 'cypherdj-anwenden-b' });
  assert.equal(s.aufrufe.length, 1);
  const { cmd, env } = s.aufrufe[0];
  assert.deepEqual(cmd.slice(0, 5), ['systemd-run', '--user', '--collect', '--unit=cypherdj-anwenden-b', `--setenv=CYPHERDJ_UMGEBUNG=${s.env}`]);
  assert.deepEqual(env, { CYPHERDJ_UMGEBUNG: s.env });
  assert.deepEqual(cmd.slice(-3, -1), ['/bin/bash', '-c']);
  const k = path.join(s.o.djk, 'start');
  assert.ok(skriptVon(cmd).includes(`'${k}/djk-stop' --instanz b`), skriptVon(cmd));
  assert.ok(skriptVon(cmd).includes(`'${k}/djk-start' --instanz b --strudel --kit with\\ space --tempo 128`), skriptVon(cmd));
});

test('anwenden: --master is dropped from the stored arguments when audio.master is pending (both forms)', async (t) => {
  for (const form of ['--master playback_FL ', '--master=x:playback_F ']) {
    const s = bau(t, { senken: () => ['alsa_a'] });
    studioStand(s, `--strudel ${form}--tempo 128 `);
    await s.dienst.setze('audio.master', 'alsa_a', 'andreas');
    await s.dienst.anwenden();
    const script = skriptVon(s.aufrufe[0].cmd);
    assert.ok(!script.includes('--master'), script);
    assert.ok(script.includes(`djk-start' --strudel --tempo 128`), script);
    assert.ok(!script.includes('--instanz'), 'main instance: no --instanz');
  }
});

test('anwenden: --master stays when audio.master is not pending', async (t) => {
  const s = bau(t, { senken: () => ['alsa_a'] });
  studioStand(s, '--master playback_FL --kit 4 ');
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  await s.dienst.anwenden();
  assert.ok(skriptVon(s.aufrufe.at(-1).cmd).includes('--master playback_FL'));
});

test('anwenden: without start.env the studio cannot be restarted (start_stand_fehlt)', async (t) => {
  const s = bau(t);
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  // no bei_start either: nothing counts as pending for a studio that was never started through djk-start
  assert.deepEqual(await s.dienst.anwenden(), { seite: false, studio: false });
  fs.mkdirSync(s.bei, { recursive: true });
  const x = await fehler(s.dienst.anwenden());
  assert.deepEqual([x.code, x.grund], [409, 'start_stand_fehlt']);
});

test('anwenden: refused with musik_laeuft while music sounds, nothing run', async (t) => {
  let klingt = true;
  const s = bau(t, { klingt: () => klingt });
  studioStand(s, '--strudel ');
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  const x = await fehler(s.dienst.anwenden());
  assert.deepEqual([x.code, x.grund], [409, 'musik_laeuft']);
  assert.equal(s.aufrufe.length, 0);
  klingt = false;
  assert.equal((await s.dienst.anwenden()).studio, true);
});

test('anwenden: a failing unit start is reported', async (t) => {
  const s = bau(t, { fuehreAus: async (cmd) => (cmd[1] === 'heim-anlegen' ? { code: 0, aus: '' } : { code: 1, aus: 'Failed to start' }) });
  studioStand(s, '--strudel ');
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  const x = await fehler(s.dienst.anwenden());
  assert.deepEqual([x.code, x.grund], [500, 'anwenden_fehlgeschlagen']);
  assert.match(x.detail, /Failed to start/);
});

// ---- review round: I1 to I4, ton-frei, M5, vorgabe_anzeige ----

test('I1: after a write and a page restart the entry is not locked (page env equals the new file value, bei_start still old)', async (t) => {
  const s = bau(t);
  fs.writeFileSync(s.env, 'DJK_ZAHL="3"\n');
  fs.mkdirSync(s.bei, { recursive: true }); fs.copyFileSync(s.env, path.join(s.bei, 'umgebung.env'));
  startEnv(s, "ARGS=()\nUMGEBUNG='x'\nGESPERRT='CYPHERDJ_UMGEBUNG'\n");
  s.o.seitenUmwelt.DJK_ZAHL = '3';
  neuStart(s);
  await s.dienst.setze('programme.zahl', 4, 'andreas');
  assert.equal((await s.dienst.anwenden()).seite, true);
  // the page process restarted: it got 4 from the file, the studio files of bei_start are still the old ones
  s.o.seitenUmwelt.DJK_ZAHL = '4';
  neuStart(s);
  const z = sicht(s, 'programme.zahl');
  assert.deepEqual([z.wert, z.quelle, z.gesperrt, z.ausstehend], ['4', 'datei', null, null]);
  const r = await s.dienst.setze('programme.zahl', 5, 'andreas');
  assert.deepEqual([r.wert, r.ausstehend], ['5', 'neustart_seite']);
});

test('I1: a page started without start.env does not lock after its first write', async (t) => {
  const s = bau(t);
  fs.writeFileSync(s.env, 'DJK_ZAHL="3"\n');
  s.o.seitenUmwelt.DJK_ZAHL = '3';   // EnvironmentFile gave it
  neuStart(s);
  await s.dienst.setze('programme.zahl', 4, 'andreas');
  const r = await s.dienst.setze('programme.zahl', 5, 'andreas');
  assert.deepEqual([r.wert, r.gesperrt, r.ausstehend], ['5', null, 'neustart_seite']);
  const z = await s.dienst.setze('programme.zahl', 3, 'andreas');
  assert.equal(z.ausstehend, null, 'back at the value the page started with: nothing pending');
});

test('I1: without start.env a page env value the file did not hold at page startup locks', async (t) => {
  const s = bau(t);
  s.o.seitenUmwelt.DJK_ZAHL = '9';
  neuStart(s);
  const z = sicht(s, 'programme.zahl');
  assert.deepEqual([z.wert, z.quelle], ['9', 'umgebung']);
  assert.match(z.gesperrt, /environment/);
  const x = await fehler(s.dienst.setze('programme.zahl', 4, 'andreas'));
  assert.deepEqual([x.code, x.grund], [409, 'gesperrt']);
});

test('I1: with start.env only GESPERRT locks, a page env value alone does not', (t) => {
  const s = bau(t);
  startEnv(s, "ARGS=()\nUMGEBUNG='x'\nGESPERRT='CYPHERDJ_UMGEBUNG'\n");
  s.o.seitenUmwelt.DJK_ZAHL = '9';
  neuStart(s);
  assert.equal(sicht(s, 'programme.zahl').gesperrt, null);
});

test('I2: a name the unit template injects (EINGESPEIST) is not locked, the file line can override it', async (t) => {
  const s = bau(t);
  startEnv(s, "ARGS=()\nUMGEBUNG='x'\nGESPERRT='CYPHERDJ_UMGEBUNG'\nEINGESPEIST='CYPHERDJ_STEMS_CPUS'\n");
  s.o.seitenUmwelt.CYPHERDJ_STEMS_CPUS = '2-5';
  neuStart(s);
  const z = sicht(s, 'leistung.stems_cpus');
  assert.deepEqual([z.gesperrt, z.wert, z.quelle], [null, '2-5', 'vorgabe']);
  const r = await s.dienst.setze('leistung.stems_cpus', '6-7', 'andreas');
  assert.deepEqual([r.wert, r.quelle, r.gesperrt], ['6-7', 'datei', null]);
  // a caller who set the name itself still locks it
  startEnv(s, "ARGS=()\nUMGEBUNG='x'\nGESPERRT='CYPHERDJ_UMGEBUNG CYPHERDJ_STEMS_CPUS'\nEINGESPEIST='CYPHERDJ_STEMS_CPUS'\n");
  assert.match(sicht(s, 'leistung.stems_cpus').gesperrt, /environment/);
});

test('I3: the restart repeats the instance chosen through the environment, the caller values and the PATH', async (t) => {
  const s = bau(t, { instanz: 'b', senken: () => ['alsa_a'] });
  studioStand(s, '--strudel --tempo 128 ');
  fs.appendFileSync(s.o.startEnv, "ENV_PATH='/opt/x/bin:/usr/bin'\nENV_CYPHERDJ_INSTANZ='b'\nENV_CYPHERDJ_FOO='a'\\''b c'\nENV_CYPHERDJ_UMGEBUNG='/elsewhere.env'\n");
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  await s.dienst.anwenden();
  const { cmd } = s.aufrufe[0];
  const k = path.join(s.o.djk, 'start');
  const skript = skriptVon(cmd);
  assert.ok(skript.includes(`'${k}/djk-stop' --instanz b`), skript);
  assert.ok(skript.includes(`'${k}/djk-start' --strudel --tempo 128 --instanz b`), skript);
  assert.ok(cmd.includes('--setenv=PATH=/opt/x/bin:/usr/bin'), cmd.join(' | '));
  assert.ok(cmd.includes('--setenv=CYPHERDJ_INSTANZ=b'));
  assert.ok(cmd.includes("--setenv=CYPHERDJ_FOO=a'b c"));
  assert.deepEqual(cmd.filter((c) => c.startsWith('--setenv=CYPHERDJ_UMGEBUNG')), [`--setenv=CYPHERDJ_UMGEBUNG=${s.env}`], 'the page decides the file, not the stored caller value');
});

test('I3: --instanz is not appended twice', async (t) => {
  const s = bau(t, { instanz: 'b' });
  studioStand(s, '--instanz b --strudel ');
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  await s.dienst.anwenden();
  assert.equal(skriptVon(s.aufrufe[0].cmd).split('--instanz').length, 3, 'once for djk-stop, once for djk-start');
});

test('I4: kern.toml and leitstand.toml are read and written where the start used them (start.env), not at the default path', async (t) => {
  const s = bau(t);
  const anders = path.join(s.d, 'anders'); fs.mkdirSync(anders);
  const kk = path.join(anders, 'k.toml'), lk = path.join(anders, 'l.toml');
  fs.writeFileSync(kk, 'speicher_budget_mib = 2000\n'); fs.writeFileSync(lk, 'fenster = 9\n');
  fs.writeFileSync(s.kern, 'speicher_budget_mib = 1111\n');
  startEnv(s, `ARGS=()\nUMGEBUNG='x'\nGESPERRT='CYPHERDJ_UMGEBUNG'\nKERN_KONFIG='${kk}'\nLEITSTAND_KONFIG='${lk}'\n`);
  assert.equal(sicht(s, 'leistung.speicher').wert, '2000');
  assert.equal(sicht(s, 'leistung.ls').wert, '9');
  await s.dienst.setze('leistung.speicher', 2500, 'andreas');
  await s.dienst.setze('leistung.ls', 5, 'andreas');
  assert.match(fs.readFileSync(kk, 'utf8'), /speicher_budget_mib = 2500/);
  assert.match(fs.readFileSync(lk, 'utf8'), /fenster = 5/);
  assert.equal(fs.readFileSync(s.kern, 'utf8'), 'speicher_budget_mib = 1111\n', 'the default file is untouched');
  assert.ok(!fs.existsSync(s.o.leitstandToml));
});

test('ton-frei: a real output chosen on the page adds --ton-frei, the silent sink does not, an existing one is not doubled', async (t) => {
  for (const [master, vorher, anzahl] of [['alsa_a', '--master playback_FL ', 1], ['alsa_a', '--master playback_FL --ton-frei ', 1], ['cypher_stumm', '--master alsa_a ', 0], ['cypher_stumm', '--master alsa_a --ton-frei ', 1]]) {
    const s = bau(t, { senken: () => ['alsa_a'] });
    studioStand(s, `--strudel ${vorher}--tempo 128 `);
    if (master === 'cypher_stumm') fs.writeFileSync(path.join(s.bei, 'umgebung.env'), 'CYPHERDJ_MASTER="alsa_a"\nCYPHERDJ_HEIM="/alt"\n');   // it started on a real output
    await s.dienst.setze('audio.master', master, 'andreas');
    await s.dienst.anwenden();
    const skript = skriptVon(s.aufrufe[0].cmd);
    assert.equal(skript.split('--ton-frei').length - 1, anzahl, `${master} / ${vorher}: ${skript}`);
    assert.ok(!skript.includes('--master'), skript);
  }
});

test('ton-frei: not added when audio.master is not pending', async (t) => {
  const s = bau(t, { senken: () => ['alsa_a'] });
  studioStand(s, '--master playback_FL --kit 4 ');
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  await s.dienst.anwenden();
  assert.ok(!skriptVon(s.aufrufe[0].cmd).includes('--ton-frei'));
});

test('M5: the unit script leaves the outcome in anwenden.ergebnis and the page reads it as letztes_anwenden', async (t) => {
  const s = bau(t);
  assert.equal(s.dienst.letztesAnwenden(), null);
  const k = path.join(s.o.djk, 'start'); fs.mkdirSync(k, { recursive: true });
  fs.writeFileSync(path.join(k, 'djk-stop'), '#!/bin/bash\necho stopped\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(k, 'djk-start'), '#!/bin/bash\necho "args: $*"\necho "djk-start: refused" >&2\nexit 3\n', { mode: 0o755 });
  studioStand(s, '--strudel --tempo 128 ');
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  await s.dienst.anwenden();
  const skript = skriptVon(s.aufrufe[0].cmd);
  let rc = 0;
  try { execFileSync('/bin/bash', ['-c', skript], { stdio: 'pipe' }); } catch (err) { rc = err.status; }
  assert.equal(rc, 1, 'the unit fails when djk-start failed');
  const l = s.dienst.letztesAnwenden();
  assert.deepEqual([l.stop, l.start], [0, 3]);
  assert.match(l.zeit, /^\d{4}-\d\d-\d\dT/);
  assert.ok(l.ausgabe.some((z) => /refused/.test(z)), JSON.stringify(l));
  assert.ok(l.ausgabe.some((z) => /args: --strudel --tempo 128/.test(z)));
  assert.equal(fs.readdirSync(s.lauf).filter((n) => n.startsWith('anwenden.ergebnis')).length, 1);
});

test('M5: when djk-stop fails djk-start is not run and the outcome says so', async (t) => {
  const s = bau(t);
  const k = path.join(s.o.djk, 'start'); fs.mkdirSync(k, { recursive: true });
  fs.writeFileSync(path.join(k, 'djk-stop'), '#!/bin/bash\necho "cannot stop" >&2\nexit 4\n', { mode: 0o755 });
  fs.writeFileSync(path.join(k, 'djk-start'), '#!/bin/bash\ntouch "$(dirname "$0")/gestartet"\nexit 0\n', { mode: 0o755 });
  studioStand(s, '--strudel ');
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  await s.dienst.anwenden();
  try { execFileSync('/bin/bash', ['-c', skriptVon(s.aufrufe[0].cmd)], { stdio: 'pipe' }); } catch { /* expected */ }
  const l = s.dienst.letztesAnwenden();
  assert.deepEqual([l.stop, l.start], [4, null]);
  assert.ok(!fs.existsSync(path.join(k, 'gestartet')));
});

test('M5: a new instance env folder is created with mode 0700', async (t) => {
  const s = bau(t, { instanz: 'b' });
  s.o.umgebungsDatei = path.join(s.d, 'cfg', 'cypherdj', 'instanz-b', 'umgebung.env');
  await s.dienst.setze('programme.zahl', 4, 'andreas');
  assert.equal(fs.statSync(path.dirname(s.o.umgebungsDatei)).mode & 0o777, 0o700);
  assert.equal(fs.readFileSync(s.o.umgebungsDatei, 'utf8'), 'DJK_ZAHL="4"\n');
});

test('vorgabe_anzeige: {HOME}, {KONFIG}, {HEIM} resolved for this instance, vorgabe itself unchanged', async (t) => {
  const s = bau(t);
  let z = sicht(s, 'orte.heim');
  assert.deepEqual([z.vorgabe, z.vorgabe_anzeige], ['{HOME}/cypherdj', path.join(s.d, 'cypherdj')]);
  assert.equal(sicht(s, 'orte.werke').vorgabe_anzeige, path.join(s.d, 'cypherdj', 'werke', 'sets'));
  assert.equal(sicht(s, 'programme.zahl').vorgabe_anzeige, 7);
  assert.equal(sicht(s, 'audio.master').vorgabe_anzeige, null);
  await s.dienst.setze('orte.heim', path.join(s.d, 'elsewhere'), 'andreas');
  z = sicht(s, 'orte.werke');
  assert.deepEqual([z.vorgabe, z.vorgabe_anzeige], ['{HEIM}/werke/sets', path.join(s.d, 'elsewhere', 'werke', 'sets')]);
});

// ---- systemd_enable (final review I1): systemctl is only ever the injected runner ----

const systemctlStub = (antworten) => {
  const aufrufe = [];
  const fuehreAus = async (cmd, env) => {
    aufrufe.push(cmd);
    if (cmd[0] !== 'systemctl') return { code: 0, aus: '' };
    const a = antworten[cmd[2]] ?? { code: 0, aus: '' };
    return typeof a === 'function' ? a(cmd) : a;
  };
  return { aufrufe, fuehreAus };
};

test('systemd_enable: is-enabled states map to on/off with the source', async (t) => {
  for (const [aus, code, wert, quelle] of [['enabled\n', 0, '1', 'datei'], ['enabled-runtime\n', 0, '1', 'datei'], ['disabled\n', 1, '0', 'vorgabe'], ['static\n', 0, '0', 'vorgabe'],
    ['Failed to get unit file state for cypherdj-pult.service: No such file or directory\n', 1, '0', 'vorgabe'], ['not-found\n', 4, '0', 'vorgabe']]) {
    const sc = systemctlStub({ 'is-enabled': { code, aus } });
    const s = bau(t, { fuehreAus: sc.fuehreAus });
    await s.dienst.aktualisiere();
    const z = sicht(s, 'bausteine.autostart_pult');
    assert.deepEqual([z.wert, z.quelle, z.gesperrt, z.fehler], [wert, quelle, null, null], aus);
    assert.deepEqual(sc.aufrufe[0], ['systemctl', '--user', 'is-enabled', 'cypherdj-pult.service']);
  }
});

test('systemd_enable: an answer systemctl cannot give is shown as unknown with the reason', async (t) => {
  const s = bau(t, { fuehreAus: systemctlStub({ 'is-enabled': { code: 1, aus: 'Failed to connect to bus: No medium found' } }).fuehreAus });
  await s.dienst.aktualisiere();
  const z = sicht(s, 'bausteine.autostart_pult');
  assert.equal(z.wert, null);
  assert.match(z.fehler, /No medium found/);
});

test('systemd_enable: PUT 1 enables, PUT 0 and reset disable; never --now; the entry answers with the state read afterwards', async (t) => {
  let an = false;
  const sc = systemctlStub({
    'is-enabled': () => ({ code: an ? 0 : 1, aus: an ? 'enabled\n' : 'disabled\n' }),
    enable: () => { an = true; return { code: 0, aus: '' }; },
    disable: () => { an = false; return { code: 0, aus: '' }; },
  });
  const s = bau(t, { fuehreAus: sc.fuehreAus });
  let r = await s.dienst.setze('bausteine.autostart_pult', '1', 'andreas');
  assert.deepEqual([r.wert, r.quelle, r.ausstehend], ['1', 'datei', null]);
  assert.ok(sc.aufrufe.some((c) => c.join(' ') === 'systemctl --user enable cypherdj-pult.service'));
  r = await s.dienst.setze('bausteine.autostart_pult', '0', 'andreas');
  assert.equal(r.wert, '0');
  r = await s.dienst.setze('bausteine.autostart_pult', '1', 'andreas');
  r = await s.dienst.setze('bausteine.autostart_pult', null, 'andreas');
  assert.equal(r.wert, '0');
  assert.deepEqual(sc.aufrufe.filter((c) => c[2] === 'enable' || c[2] === 'disable').map((c) => c[2]), ['enable', 'disable', 'enable', 'disable']);
  assert.ok(!sc.aufrufe.flat().includes('--now'));
});

test('systemd_enable: a test instance shows the value read-only and refuses writing, systemctl is not asked to change anything', async (t) => {
  const sc = systemctlStub({ 'is-enabled': { code: 0, aus: 'enabled\n' } });
  const s = bau(t, { instanz: 'b', fuehreAus: sc.fuehreAus });
  await s.dienst.aktualisiere();
  const z = sicht(s, 'bausteine.autostart_pult');
  assert.equal(z.wert, '1');
  assert.match(z.gesperrt, /test instance/);
  const x = await fehler(s.dienst.setze('bausteine.autostart_pult', '0', 'andreas'));
  assert.deepEqual([x.code, x.grund], [409, 'gesperrt']);
  assert.match(x.detail, /test instance/);
  assert.ok(!sc.aufrufe.some((c) => c[2] === 'enable' || c[2] === 'disable'));
});

test('systemd_enable: a failing enable is reported with systemctl\'s words, an invalid value is refused before', async (t) => {
  const sc = systemctlStub({ enable: { code: 1, aus: 'Failed to enable unit: Unit file cypherdj-pult.service does not exist.' }, 'is-enabled': { code: 1, aus: 'disabled\n' } });
  const s = bau(t, { fuehreAus: sc.fuehreAus });
  let x = await fehler(s.dienst.setze('bausteine.autostart_pult', '1', 'andreas'));
  assert.deepEqual([x.code, x.grund], [500, 'systemd_fehlgeschlagen']);
  assert.match(x.detail, /does not exist/);
  x = await fehler(s.dienst.setze('bausteine.autostart_pult', 'vielleicht', 'andreas'));
  assert.equal(x.code, 400);
  assert.equal(sc.aufrufe.filter((c) => c[2] === 'enable' || c[2] === 'disable').length, 1, 'only the first, valid one reached systemctl');
});

// werkstatt.toml: visible to the person (sicht nutzer), typed with limits, written through the line editor that keeps comments and CRLF
const werkDatei = (s) => s.o.werkstattToml;
test('werkstatt.toml: read shows file value and default, no restart pending', (t) => {
  const s = bau(t);
  fs.writeFileSync(werkDatei(s), '# workshop\nversion = 1\nthreads = 8  # four cores more\n');
  const th = sicht(s, 'programme.werk_threads'), luft = sicht(s, 'programme.werk_luft');
  assert.deepEqual([th.wert, th.quelle, th.ausstehend, th.fehler], ['8', 'datei', null, null]);
  assert.deepEqual([luft.wert, luft.quelle], ['-12', 'vorgabe']);
});

test('werkstatt.toml: write keeps comments, CRLF and multi-line arrays; an agent may write a nutzer entry', async (t) => {
  const s = bau(t);
  fs.writeFileSync(werkDatei(s), '# workshop\r\nversion = 1\r\nlisten = [\r\n  "a",\r\n  "b",\r\n]\r\nthreads = 4 # cores\r\n');
  const r = await s.dienst.setze('programme.werk_threads', 12, 'agent');
  assert.equal(r.wert, '12');
  assert.equal(fs.readFileSync(werkDatei(s), 'utf8'), '# workshop\r\nversion = 1\r\nlisten = [\r\n  "a",\r\n  "b",\r\n]\r\nthreads = 12 # cores\r\n');
  const l = await s.dienst.setze('programme.werk_luft', '-9.5', 'andreas');
  assert.equal(l.wert, '-9.5');
  assert.match(fs.readFileSync(werkDatei(s), 'utf8'), /luft_db = -9\.5\r?\n$/);
  const z = await s.dienst.setze('programme.werk_luft', null, 'andreas');
  assert.equal(z.quelle, 'vorgabe');
  assert.ok(!/luft_db/.test(fs.readFileSync(werkDatei(s), 'utf8')));
  assert.ok(!fs.existsSync(s.o.kernToml) && !fs.existsSync(s.o.leitstandToml), 'no other file touched');
});

test('werkstatt.toml: a new file starts with version = 1', async (t) => {
  const s = bau(t);
  await s.dienst.setze('programme.werk_threads', 2, 'andreas');
  assert.equal(fs.readFileSync(werkDatei(s), 'utf8'), 'version = 1\nthreads = 2\n');
});

test('werkstatt.toml: an invalid value is refused and the file stays as it was', async (t) => {
  const s = bau(t);
  const vorher = '# keep\nversion = 1\nthreads = 4\n';
  fs.writeFileSync(werkDatei(s), vorher);
  for (const roh of [0, 65, 'viele', 2.5]) {
    const x = await fehler(s.dienst.setze('programme.werk_threads', roh, 'andreas'));
    assert.equal(x.code, 400, String(roh));
  }
  assert.equal((await fehler(s.dienst.setze('programme.werk_luft', 5, 'andreas'))).code, 400);
  assert.equal(fs.readFileSync(werkDatei(s), 'utf8'), vorher);
});

test('the real registry shows the nine werkstatt.toml keys to the person, with limits, and refuses a value out of range', async (t) => {
  const { ladeRegister } = await import('../einstellungen/register.ts');
  const reg = ladeRegister(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'config', 'einstellungen.json'));
  const s = bau(t, { register: reg });
  s.dienst = new EinstellungenDienst(s.o);
  const werk = s.dienst.liste().filter((x) => x.speicher.art === 'toml' && x.speicher.datei === 'werkstatt.toml');
  assert.equal(werk.length, 9);
  assert.ok(werk.every((x) => x.sicht === 'nutzer'));
  assert.equal((await fehler(s.dienst.setze('programme.werkstatt_threads', 999, 'andreas'))).code, 400);
  assert.equal((await s.dienst.setze('programme.werkstatt_threads', 6, 'andreas')).wert, '6');
  assert.match(fs.readFileSync(s.o.werkstattToml, 'utf8'), /threads = 6/);
});

// ---- headphones (audio.cue) ----
const headphoneDienst = (t) => bau(t, { register: [...REG, e('audio.cue', 'headphones', { art: 'env', name: 'CYPHERDJ_CUE' }, { gruppe: 'audio' })], headphones: () => ['alsa_a', 'alsa_a:rear'] });

test('audio.cue: a listed choice and off are stored, the hand may not set it, another value is refused', async (t) => {
  const s = headphoneDienst(t);
  await s.dienst.setze('audio.cue', 'alsa_a:rear', 'andreas');
  assert.equal(sicht(s, 'audio.cue').wert, 'alsa_a:rear');
  assert.equal(sicht(s, 'audio.cue').fehler, null);
  await s.dienst.setze('audio.cue', 'off', 'andreas');
  assert.equal(sicht(s, 'audio.cue').wert, 'off');
  assert.equal((await fehler(s.dienst.setze('audio.cue', 'alsa_b', 'andreas'))).grund, 'ungueltig');
  assert.equal((await fehler(s.dienst.setze('audio.cue', 'off', 'cypher'))).grund, 'nur_mensch');
});

test('anwenden: a pending audio.cue replaces --cue and --ohne-cue with --cue-auto, a chosen sink brings --ton-frei', async (t) => {
  for (const [wert, form, tonFrei] of [['alsa_a:rear', '--cue x:playback_F ', true], ['alsa_a', '--ohne-cue ', true], ['off', '--cue=x:playback_F ', false], [null, '--ohne-cue ', false]]) {
    const s = headphoneDienst(t);
    studioStand(s, `--strudel ${form}--tempo 128 `);
    if (wert === null) {   // reset to automatic: the running start had a value
      fs.appendFileSync(path.join(s.bei, 'umgebung.env'), 'CYPHERDJ_CUE="off"\n'); fs.appendFileSync(s.env, 'CYPHERDJ_CUE="off"\n');
    }
    await s.dienst.setze('audio.cue', wert, 'andreas');
    await s.dienst.anwenden();
    const script = skriptVon(s.aufrufe[0].cmd);
    assert.ok(script.includes(`djk-start' --strudel --tempo 128 --cue-auto${tonFrei ? ' --ton-frei' : ''} `), `${wert}: ${script}`);
  }
});

test('anwenden: --cue stays when audio.cue is not pending', async (t) => {
  const s = headphoneDienst(t);
  studioStand(s, '--cue x:playback_F --kit 4 ');
  await s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas');
  await s.dienst.anwenden();
  const script = skriptVon(s.aufrufe.at(-1).cmd);
  assert.ok(script.includes('--cue x:playback_F') && !script.includes('--cue-auto'), script);
});

test('orte.heim on the main studio: djk-umzug creates the home with its marker and the source list goes along', async (t) => {
  const s = bau(t, { djk: path.resolve(import.meta.dirname, '../..'), fuehreAus: echteAusfuehrung2 });
  const alt = path.join(s.d, 'cypherdj'), neu = path.join(s.d, 'disk', 'cypher');
  fs.mkdirSync(alt);
  fs.writeFileSync(path.join(alt, 'quellen.toml'), 'schema = 1\n# chosen in step 1\n');
  await s.dienst.setze('orte.heim', neu, 'andreas');
  assert.ok(fs.existsSync(path.join(neu, '.cypherdj-heim')), 'the next start would refuse a home without its marker');
  assert.equal(fs.readFileSync(path.join(neu, 'quellen.toml'), 'utf8'), 'schema = 1\n# chosen in step 1\n');
  // a source list that is already there stays as it is
  fs.writeFileSync(path.join(alt, 'quellen.toml'), 'schema = 1\n# later\n');
  await s.dienst.setze('orte.heim', neu, 'andreas');
  assert.equal(fs.readFileSync(path.join(neu, 'quellen.toml'), 'utf8'), 'schema = 1\n# chosen in step 1\n');
});

test('orte.heim: a home djk-umzug refuses is not saved, its text is the detail', async (t) => {
  const s = bau(t, { fuehreAus: async () => ({ code: 6, aus: 'is the disk mounted?' }) });
  const x = await fehler(s.dienst.setze('orte.heim', path.join(s.d, 'neu'), 'andreas'));
  assert.equal(x.code, 400);
  assert.match(x.detail, /is the disk mounted/);
  assert.ok(!fs.existsSync(s.env), 'nothing was saved');
});
