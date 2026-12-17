// RAWLINE task 28 (m): the siblings stay byte for byte as they were. LOWLINE and the RB-338 are written and read as text, their cells are unrolled
// into windows and a MIDI file, and that file is planned for import again; the whole result is compared with a reference taken from main 9bc19e6d0
// (the merge base of the RAWLINE branch) in a git worktree: tests/golden/maschine_geschwister.json. Only functions that exist on main are used.
// Random and mutate (`maschine_zufall`, `maschine_mutiere`) and the MIDI cell export are new with RAWLINE: there is nothing on main to compare with.
// The reference is frozen: it is NOT rewritten by djk/tools/pins_nachziehen.sh. To rewrite it deliberately (only on main code, or after a decision to
// change a sibling): GESCHWISTER_GOLDEN_SCHREIBEN=1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { leseMaschinenText, maschinenTextBefehle, schreibeMusterText } from '../project/machine_text.ts';
import { ketteZuAbschnitten, fensterNoten } from '../project/machine_arrangement.ts';
import { schreibeSmf, leseSmf } from '../project/smf.ts';
import { planeImport } from '../project/midi_import.ts';
import { schritteAusZelle, zelleAusSchritten } from '../public/maschine/rb_schritte.js';

const ALLE = new Set(Array.from({ length: 64 }, (_, i) => i));   // every knob counts as latched
const GOLDEN = new URL('./golden/maschine_geschwister.json', import.meta.url);
const lauf = (p, ...b) => fuehreListeAus(p, b).projekt;
const live = () => { const p = neuesProjekt('live'); p.live = true; p.plaetze = [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' },
  { typ: 'leer' }]; return p; };
/** the same data without ids (they are generated) and with sorted keys, so that the file does not depend on the order of construction */
const rein = (x) => {
  if (Array.isArray(x)) return x.map(rein);
  if (x && typeof x === 'object') {
    return Object.fromEntries(Object.keys(x).filter((k) => k !== 'id' && k !== 'spur_id' && k !== 'gruppe_id').sort().map((k) => [k, rein(x[k])]));
  }
  return x;
};

const TEXTE = {
  rb338: `muster 1  1bar
spur 1  kit cutoff .4 env_mod .75
noten bass  1/16  c1! ~ . c1^ d#1 . . c2 | . . . . c1 . g1 ~
werte len  1/16  . . . . . . . .5 . . . . . . . .
retrig bass  1/16  . . . . . . . r9 . . . . . . . .

muster 2  2bar
spur 1
noten bass  1/8  c1 d1 e1 . g1^ a1 . | c2 . . . g1 . e1 .
`,
  lowline: `muster 1  1bar
spur 1
noten bass  1/16  c1 . d1 . . . e1 . c1! . . . g1^ a1 .
werte acc  1/16  1 . . . . . 1 . 1 . . . . . . .
werte slide  1/16  . . . . . . . . . . . . 1 . . .

muster 2  2bar
spur 1
noten bass  1/8  c1 d1 e1 . g1 . a1 . | c2 . . . g1 . e1 .
`,
};

function erfasse() {
  const aus = {};
  for (const typ of ['rb338', 'lowline']) {
    const a = {};
    let p = lauf(live(), { befehl: 'maschine_neu', platz: 1, typ });
    const text = TEXTE[typ];
    a.lesen = rein(leseMaschinenText(text, typ, 1));
    const b = maschinenTextBefehle(p, 1, text);
    assert.ok(Array.isArray(b), `${typ}: ${JSON.stringify(b)}`);
    p = lauf(p, ...b);
    assert.ok('projekt' in pruefeProjekt(JSON.parse(JSON.stringify(p))), `${typ}: the project is valid`);
    a.befehle = rein(b);
    a.text_1 = schreibeMusterText(p, 1, 1);
    a.text_2 = schreibeMusterText(p, 1, 2);
    // a second round trip: the written text, written again, gives the same text
    const p2 = lauf(lauf(live(), { befehl: 'maschine_neu', platz: 1, typ }), ...maschinenTextBefehle(lauf(live(), { befehl: 'maschine_neu', platz: 1, typ }),
      1, a.text_1));
    a.text_1_nochmal = schreibeMusterText(p2, 1, 1);
    const g = p.gruppen.find((x) => x.id === p.plaetze[0].gruppe);
    const spuren = p.spuren.filter((s) => s.ausgang?.id === g.id);
    a.zellen = rein(spuren.map((s) => ({ name: s.name, mzellen: s.mzellen })));
    // the cells as windows of the arrangement, as a MIDI file, and the file planned for import
    const m = p.plaetze[0].maschine ?? g.maschine ?? { typ, raster: 'takt' };
    const abschnitte = ketteZuAbschnitten(m, spuren, [1, 1, 2]);
    const fenster = fensterNoten(m, spuren, abschnitte, { rastend: () => ALLE });
    a.fenster = rein(fenster.map((f) => ({ fenster: f.fenster.map((w) => ({ start: w.start, laenge: w.laenge, loop_beats: w.loop_beats, muster: w.muster,
      noten: w.noten })) })));
    const noten = fenster[0].fenster.flatMap((w) => w.noten.map((n) => ({ ...n, beat: w.start + n.beat })));
    const roh = schreibeSmf({ titel: 'golden', tempo_bpm: 120, taktart: [4, 4], teile: [{ name: 'Bass', noten }] });
    a.midi_hex = Buffer.from(roh).toString('hex');
    const d = leseSmf(roh);
    a.midi_gelesen = rein({ teile: d.teile, tempi: d.tempi, hinweise: d.hinweise });
    const ctx = { gmKit: { name: 'gm', noten: new Set([36, 38, 40, 42, 46]) }, kitDa: (n) => n === 'gm', graphArt: () => null };
    const plan = planeImport(d, neuesProjekt('t'), {}, ctx);
    a.import = rein({ befehle: plan.befehle, bericht: plan.bericht });
    aus[typ] = a;
  }
  // the RB-338 step face: a line of 16 steps to a cell and back
  const P = () => ({ gate: 'pause', taste: 0, oktave: 0, akzent: false, slide: false });
  const s = Array.from({ length: 16 }, P);
  s[0] = { ...P(), gate: 'note', akzent: true };
  s[2] = { ...P(), gate: 'note', taste: 3, slide: true };
  s[4] = { ...P(), gate: 'note', taste: 7 };
  s[5] = { ...P(), gate: 'halten' };
  s[8] = { ...P(), gate: 'note', taste: 2, oktave: 1, slide: true };
  s[15] = { ...P(), gate: 'note', taste: 11, oktave: -1, slide: true };
  const z = zelleAusSchritten(s, null, { name: 'P1', farbe: 3 });
  aus.rb_schritte = { zelle: rein(z), zurueck: schritteAusZelle(z, 16) };
  return aus;
}

test('LOWLINE and RB-338: text, cells, windows, MIDI file and import plan equal the reference of main 9bc19e6d0', (t) => {
  // the graphs the machines read (the real voice of LOWLINE with its latched knobs, the delay return every machine owns), in a folder of their own
  const bk = fs.mkdtempSync(path.join(os.tmpdir(), 'geschwister-'));
  for (const n of ['lowline-stimme', 'fx-delay-sync']) fs.copyFileSync(new URL(`../../instruments/modular_dsp/demos/${n}.json`, import.meta.url), path.join(bk,
    `${n}.json`));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => {
    fs.rmSync(bk, { recursive: true, force: true });
    if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const ist = JSON.parse(JSON.stringify(erfasse()));
  if (process.env.GESCHWISTER_GOLDEN_SCHREIBEN === '1') { fs.writeFileSync(GOLDEN, `${JSON.stringify(ist, null, 1)}\n`); return; }
  const soll = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  for (const k of Object.keys(soll)) assert.deepEqual(ist[k], soll[k], `${k} differs from the reference of main 9bc19e6d0`);
  assert.deepEqual(Object.keys(ist).sort(), Object.keys(soll).sort());
});
