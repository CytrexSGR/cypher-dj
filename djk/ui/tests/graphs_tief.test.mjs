// Wave 31 G5: graphen {name} lists the knobs that add a sub of their own as tief_regler [{nr, name, wert}], read from the graph file by name. Level knobs only
// (Sub, Sub level, Sub 1, Clean sub): what shapes or tunes the sub adds none; an effect graph is not an instrument. Nothing is listed for a graph without one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { istTiefKnopf, tiefKnoepfe, tiefFeld } from '../graphs_tief.ts';

const DEMOS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'instruments', 'modular_dsp', 'demos');
const lies = (n) => JSON.parse(fs.readFileSync(path.join(DEMOS, `${n}.json`), 'utf8'));
const G = (regler, namen, extra = []) => ({ format: 'baukasten/2', name: 'g', stimmen: 1, regler_namen: namen, knoten: [...extra, ...regler.map(([nr, vorgabe]) => ({ id: `k${nr}`, art: 'regler', nr, min: 0, max: 1, vorgabe })), { id: 'aus', art: 'ausgang' }], kanten: [] });

test('names of a sub level knob are found, names that shape or tune the sub are not', () => {
  for (const n of ['Sub', 'Sub level', 'Sub Level', 'Sub 1', 'Clean sub', 'sub']) assert.equal(istTiefKnopf(n), true, n);
  for (const n of ['Sub Shape', 'Sub Octave', 'Sub wave', 'Sub tune', 'Sub fine', 'Submarine', 'Cutoff', 'Bass', 'Subtle']) assert.equal(istTiefKnopf(n), false, n);
});

test('juno-pad-hall: the Sub knob 7 with its default 0.25 (the case of the session)', () => {
  const k = tiefKnoepfe(lies('juno-pad-hall'));
  assert.deepEqual(k.map(({ nr, name, wert }) => ({ nr, name, wert })), [{ nr: 7, name: 'Sub', wert: 0.25 }]);
  assert.equal(k[0].norm, 0.5, 'the knob runs 0..0.5, so the default 0.25 stands at the middle of the knob');
  assert.equal(k[0].anzeige(0), 0);
  assert.equal(k[0].anzeige(1), 0.5);
});

test('the repo graphs with a sub level knob', () => {
  const mit = fs.readdirSync(DEMOS).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((n) => { try { return tiefKnoepfe(lies(n)).length > 0; } catch { return false; } }).sort();
  assert.deepEqual(mit, [
    'bass-banddrive', 'bass-wobble-mod', 'bassmusik', 'engine-room', 'hartsync-bass', 'juno-pad', 'juno-pad-hall', 'lowline-stimme', 'pad-jitter',
    'rumble-kick',
    'synth-greif', 'synth-greif2', 'synth-mono', 'synth-neuro', 'synth-poly', 'wavetable-reese',
  ]);
});

test('an effect graph (it has an input block) is left out, an instrument without such a knob lists nothing', () => {
  assert.deepEqual(tiefKnoepfe(G([[4, 0.5]], { 4: 'Sub' }, [{ id: 'ein', art: 'eingang' }])), []);
  assert.deepEqual(tiefKnoepfe(G([[1, 0.5]], { 1: 'Cutoff' })), []);
  assert.deepEqual(tiefKnoepfe(null), []);
  assert.deepEqual(tiefKnoepfe({ knoten: 'x' }), []);
});

test('a knob that exists in the names but not as a regler block is not listed; two knobs come in knob order', () => {
  assert.deepEqual(tiefKnoepfe(G([[2, 0.5]], { 2: 'Sub', 5: 'Sub 2' })).map((k) => k.nr), [2]);
  assert.deepEqual(tiefKnoepfe(G([[9, 0], [3, 1]], { 9: 'Sub 2', 3: 'Sub 1' })).map((k) => [k.nr, k.wert]), [[3, 1], [9, 0]]);
});

test('tiefFeld: the key of the panel answer, only present when there is a knob', () => {
  const ordner = fs.mkdtempSync(path.join(process.env.TMPDIR ?? '/tmp', 'tief-'));
  fs.writeFileSync(path.join(ordner, 'mit.json'), JSON.stringify(G([[7, 0.25]], { 7: 'Sub' })));
  fs.writeFileSync(path.join(ordner, 'ohne.json'), JSON.stringify(G([[1, 0.5]], { 1: 'Cutoff' })));
  assert.deepEqual(tiefFeld('mit', ordner), { tief_regler: [{ nr: 7, name: 'Sub', wert: 0.25 }] });
  assert.deepEqual(tiefFeld('ohne', ordner), {});
  assert.deepEqual(tiefFeld('gibt-es-nicht', ordner), {});
  assert.deepEqual(tiefFeld('../x', ordner), {});
  fs.rmSync(ordner, { recursive: true, force: true });
});
