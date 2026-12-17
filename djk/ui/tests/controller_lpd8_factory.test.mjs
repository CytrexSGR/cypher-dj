// Factory LPD8 presets (areas/controller/werk/lpd8, built by werk/build_pages.py): pad n steps the choice field that button n of the
// Launch Control 3 preset steps, as a note entry with stufen, for every program and page; the shipped files resolve without skipped entries.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loese } from '../areas/controller/preset_aufloesen.ts';
import { alsPreset } from '../areas/controller/preset_store.ts';

const WERK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'areas', 'controller', 'werk');
const GRAPHEN = ['synth-mono', 'synth-poly', 'synth-neuro', 'wavetable-reese', 'wavetable-supersaw', 'wavetable-chor'];
const lies = (modell, g) => JSON.parse(fs.readFileSync(path.join(WERK, modell, `${g}.json`), 'utf8'));
// which synth knob each pad drives. The option counts (stufen) are not compared with the lc3 files (both come from the same panel via build_pages.py).
const tasten = (l) => l.filter((e) => e.regler.startsWith('Btn ')).map((e) => ({ regler: 'Pad ' + e.regler.slice(4), knopf: e.knopf }));
const ohneStufen = (l) => l.map((e) => ({ regler: e.regler, knopf: e.knopf }));
// the pad notes of the four LPD8 programs (catalog.ts baenke), by program channel: the resolver writes one entry per program for a pad
const NOTEN = { 1: [36, 37, 38, 39, 40, 41, 42, 43], 2: [35, 36, 42, 39, 37, 38, 46, 44], 3: [60, 62, 64, 65, 67, 69, 71, 72], 4: [36, 38, 40, 41, 43, 45, 47, 48] };

test('lpd8 factory presets: pads carry the button entries of the lc3 preset, per program and page, and no encoder entry', () => {
  for (const g of GRAPHEN) {
    const lc3 = lies('lc3', g), lpd = lies('lpd8', g);
    assert.ok(alsPreset(lpd), `${g} is a well-formed preset`);
    // no Page up/down on the LPD8: entries and a page show the first program (of the page) that HAS pads, so no choice field becomes unreachable
    const mitPads = (progs) => progs.map((p) => tasten(p.eintraege)).find((l) => l.length) ?? [];
    assert.deepEqual(ohneStufen(lpd.eintraege), mitPads(lc3.programme), `${g} entries`);
    assert.deepEqual(Object.fromEntries(Object.entries(lpd.seiten).map(([s, l]) => [s, ohneStufen(l)])), Object.fromEntries(Object.keys(lc3.seiten).map((s) => [s, mitPads(lc3.programme.filter((p) => p.seite === s))])), `${g} pages`);
    assert.deepEqual(lpd.programme.map((p) => [p.name, p.seite]), lc3.programme.map((p) => [p.name, p.seite]), `${g} programs`);
    lpd.programme.forEach((p, i) => assert.deepEqual(ohneStufen(p.eintraege), tasten(lc3.programme[i].eintraege), `${g} program ${i + 1}`));
    for (const e of [...lpd.eintraege, ...lpd.programme.flatMap((p) => p.eintraege)]) {
      assert.match(e.regler, /^Pad [1-8]$/);
      assert.ok(e.stufen >= 2 && e.stufen <= 16, `${g} ${e.regler} has stufen`);
    }
  }
});

test('lpd8 factory presets: every program resolves to note entries with art taste + stufen on the track base, nothing skipped', () => {
  let gesamt = 0;
  for (const g of GRAPHEN) {
    const p = alsPreset(lies('lpd8', g));
    p.programme.forEach((prog, i) => {
      const r = loese(p, 'spur/1/bk/', new Set(), false, null, i);
      assert.deepEqual(r.uebersprungen, [], `${g} program ${i + 1}`);
      assert.equal(r.eintraege.length, prog.eintraege.length * 4, 'a pad is one entry per LPD8 program');
      for (const e of r.eintraege) {
        const pad = Number(prog.eintraege.find((x) => `spur/1/bk/${x.knopf}` === e.pfad).regler.slice(4));
        assert.deepEqual([e.typ, e.art, e.nr], ['note', 'taste', NOTEN[e.kanal][pad - 1]], 'the note of that pad in the program of its channel');
        assert.ok(e.kanal >= 1 && e.kanal <= 4);
        assert.ok(e.stufen >= 2);
        gesamt++;
      }
    });
  }
  assert.ok(gesamt > 0);
});

test('lpd8 factory presets: a synth without choice fields has a file without entries (no fall back to the default knob bank)', () => {
  const p = alsPreset(lies('lpd8', 'wavetable-chor'));
  assert.deepEqual(p.programme.map((x) => x.eintraege.length > 0), [false, true]);
  assert.deepEqual(loese(p, 'spur/1/bk/', new Set(), false, null, 0).eintraege, []);
});
