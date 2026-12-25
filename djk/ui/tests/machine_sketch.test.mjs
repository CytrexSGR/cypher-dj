// SKETCH (project/machine_sketch.ts): every factory box becomes a song of the wanted length, in whole phrases, with no silent bar, an intro and an outro
// without bass, section markers and slow knob moves; the route writes it as one undo step.
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { tmpOrdner } from './support/project.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { boxProject, readBoxes, BOX_FOLDER } from '../areas/live/machine_box_data.ts';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { kopienVon } from '../project/playback.ts';
import { FORMS, formFor, sketchArrangement, patternRoles, trackKinds, layOut, startBeat } from '../project/machine_sketch.ts';

const DEMOS = new URL('../../instruments/modular_dsp/demos/', import.meta.url);
const CATEGORIES = JSON.parse(fs.readFileSync(new URL('../kategorien.json', DEMOS), 'utf8'));
const categoryOf = (graph) => CATEGORIES[graph]?.kategorie ?? CATEGORIES[graph] ?? null;
const rastend = () => new Set(Array.from({ length: 64 }, (_, k) => k));
const LOW = ['bass', 'acid'];
// factory boxes across the genres: techno, hypnotic, tech house, schranz, acid on two voices, drum and bass, a break box, dub, the sixteen track box
const BOXES = ['peaktime-139', 'hypnotic-129', 'th-roll-133', 'schranz-147', 'acid-136-rb338', 'acid-138-rawline', 'dnb-rolling-172',
  'breaks-jungle-168', 'dub-techno-124', 'takt-warehouse-138'];

// the boxes loaded as the studio loads them, each onto an empty song of its own (once for the whole file)
let loaded;
const boxen = () => loaded;
async function loadBoxes(t) {
  const bk = maschinenGraphen(t);
  for (const dir of [DEMOS, new URL('recipes/', DEMOS)]) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) fs.copyFileSync(new URL(f, dir), path.join(bk, f));
  }
  fs.mkdirSync(path.join(bk, 'panels'), { recursive: true });
  fs.copyFileSync(new URL('../kategorien.json', DEMOS), path.join(bk, 'panels', 'kategorien.json'));
  fs.mkdirSync(path.join(bk, 'samples'), { recursive: true });
  fs.writeFileSync(path.join(bk, 'samples', 'amiga-rauschen.f32'), Buffer.alloc(4800 * 8));
  const z = await liveAufbau(t);
  const ctx = { ...z.ctx, sende: () => 1, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false,
    quelle: () => 'andreas', verteile: () => {} };
  const tmp = tmpOrdner(t);
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false,
    samplerOrdner: () => path.join(tmp, 'sampler'), erlaubt: () => [], standardKit: null });
  const host = bereich.boxHost();
  return readBoxes(BOX_FOLDER).filter((box) => BOXES.includes(box.id)).map((box) => {
    const leer = neuesProjekt(box.name);
    leer.werkbank = { schema: 1 };
    const p = boxProject(leer, box, { kontext: host.kontext(), ordner: host.ordner() }).projekt;
    const g = p.gruppen.find((x) => x.maschine);
    const spuren = p.spuren.filter((s) => s.ausgang?.id === g.id).sort((a, b) => a.nr - b.nr);
    let song = neuesProjekt('sketch');
    song = fuehreListeAus(song, [{ befehl: 'tempo_setzen', bpm: p.tempo_bpm }]).projekt;
    return { box, song, source: { maschine: g.maschine, spuren, name: box.name, projekt: p }, kontext: host.kontext() };
  });
}

const build = (b, o = {}, song = b.song) => {
  const form = o.form ?? formFor(b.box.genre, song.tempo_bpm);
  const r = sketchArrangement(song, b.source, { form, rastend, category: categoryOf, ...o });
  return { ...r, p: fuehreListeAus(song, r.befehle, b.kontext).projekt };
};
// the tracks the sketch wrote, with their kind
const written = (r) => {
  const g = [...r.p.gruppen].reverse().find((x) => x.name === r.bericht.gruppe_name);
  return r.bericht.tracks.map((t) => ({ ...t, spur: r.p.spuren.find((s) => s.ausgang?.id === g.id && s.name === t.name) }));
};
// the beats at which a note of the track starts in the arrangement
const starts = (spur) => spur.clips.flatMap((c) => kopienVon(c).flatMap(([at, len]) => (c.noten ?? [])
  .filter((n) => n.beat < len - 1e-9).map((n) => c.start_beat + at + n.beat)));

function check(b, r, minutes) {
  const id = `${b.box.id} ${r.bericht.form} ${minutes} min`;
  const { bars, sections, ab_beat: ab } = r.bericht;
  const wanted = minutes * b.song.tempo_bpm / 4;
  assert.ok(Math.abs(bars - wanted) <= 12, `${id}: ${bars} bars, wanted about ${Math.round(wanted)}`);
  let bar = ab / 4 + 1;
  for (const s of sections) {
    assert.equal(s.bar, bar, `${id}: ${s.name} follows without a gap`);
    assert.equal(s.bars % 8, 0, `${id}: ${s.name} has ${s.bars} bars`);
    bar += s.bars;
  }
  assert.equal(bar - ab / 4 - 1, bars, `${id}: the sections add up`);
  const tracks = written(r);
  const sounding = new Set(tracks.flatMap((t) => starts(t.spur).map((x) => Math.floor((x - ab) / 4 + 1e-9))));
  const silent = Array.from({ length: bars }, (_, i) => i).filter((i) => !sounding.has(i));
  assert.deepEqual(silent, [], `${id}: bars without a note start`);
  assert.ok(Math.max(...tracks.flatMap((t) => t.spur.clips.map((c) => c.start_beat + c.laenge_beats))) <= ab + bars * 4 + 1e-6, `${id}: nothing behind the end`);
  assert.equal(sections[0].name, 'INTRO');
  assert.equal(sections.at(-1).name, 'OUTRO');
  assert.ok(sections.some((s) => /BREAK/.test(s.name) && s.bars === 32), `${id}: a break of 32 bars`);
  for (const s of [sections[0], sections.at(-1)]) {
    const von = (s.bar - 1) * 4, bis = von + s.bars * 4;
    for (const t of tracks.filter((x) => LOW.includes(x.kind))) {
      assert.deepEqual(t.spur.clips.filter((c) => c.start_beat < bis - 1e-9 && c.start_beat + c.laenge_beats > von + 1e-9), [],
        `${id}: ${s.name} without bass, but ${t.name} plays`);
    }
  }
  for (const s of sections) assert.ok(r.p.marker.some((m) => m.beat === (s.bar - 1) * 4 && m.name === s.name), `${id}: marker ${s.name}`);
  assert.doesNotThrow(() => pruefeProjekt(r.p), id);
}

test('SKETCH from the factory boxes', async (top) => {
  loaded = await loadBoxes(top);
  await top.test('ten factory boxes become songs: whole phrases, no silent bar, intro and outro without bass, section markers, knob moves', (t) => {
    const all = boxen();
    assert.equal(all.length, BOXES.length);
    all.forEach((b, i) => {
      const minutes = FORMS.minutes[i % FORMS.minutes.length];
      const cpu = process.cpuUsage();
      const r = build(b, { minutes });
      const ms = Math.round(process.cpuUsage(cpu).user / 1000);
      check(b, r, minutes);
      assert.ok(r.bericht.moves.length >= 2 && r.bericht.moves.length <= 3, `${b.box.id}: ${r.bericht.moves.join(', ')} | ${r.bericht.hinweise.join(' | ')}`);
      const roles = patternRoles(b.source.spuren, trackKinds(b.source.maschine, b.source.spuren, categoryOf));
      t.diagnostic(`${b.box.id} ${b.song.tempo_bpm} ${r.bericht.form} ${minutes} min ${r.bericht.bars} bars, ${r.befehle.length} commands, ${ms} ms cpu, `
        + `roles=${JSON.stringify(roles)} kinds=${r.bericht.tracks.map((x, n) => `${x.kind}(${b.box.tracks[n]?.role ?? '?'})`).join(' ')} `
        + `moves=${r.bericht.moves.join(';')}`);
    });
  });

  await top.test('every form works, at another length, on a box of another genre', () => {
    const b = boxen().find((x) => x.box.id === 'hypnotic-129');
    Object.keys(FORMS.forms).forEach((form, i) => {
      const minutes = FORMS.minutes[(i + 2) % FORMS.minutes.length];
      check(b, build(b, { form, minutes }), minutes);
    });
  });

  await top.test('a song that holds clips keeps them: the sketch starts behind them and says so; wrong asks are refused', () => {
  const all = boxen();
  const b = all.find((x) => x.box.id === 'hypnotic-129');
  const first = build(b, { minutes: 4 });
  const second = build(b, { minutes: 4 }, first.p);
  assert.equal(second.bericht.ab_beat, startBeat(first.p));
  assert.ok(second.bericht.ab_beat >= first.bericht.bars * 4);
  assert.match(second.bericht.hinweise[0], /^The song holds clips: the sketch starts at bar \d+, behind them$/);
  for (const s of first.p.spuren) assert.deepEqual(second.p.spuren.find((x) => x.id === s.id).clips, s.clips, `${s.name} is untouched`);
  assert.throws(() => build(b, { form: 'polka' }), /form: one of/);
  assert.throws(() => build(b, { minutes: 5 }), /minutes: one of 4, 6, 7/);
  });
});

test('the lengths grow in blocks and never past what a section holds', () => {
  for (const [name, form] of Object.entries(FORMS.forms)) {
    for (const minutes of FORMS.minutes) {
      for (const bpm of [124, 132, 147, 160, 172]) {
        const s = layOut(form, minutes, bpm);
        const bars = s.reduce((a, x) => a + x.bars, 0);
        const used = form.sections.filter((x) => (x.from ?? 0) <= minutes);
        // a slow tempo cannot go under the shortest layout of a form, a fast one not over its longest
        const [least, most] = [used.reduce((a, x) => a + x.bars, 0), used.reduce((a, x) => a + x.max, 0)];
        const want = Math.min(most, Math.max(least, minutes * bpm / 4));
        assert.ok(Math.abs(bars - want) <= 12, `${name} ${minutes} min at ${bpm}: ${bars} bars`);
        for (const x of s) assert.ok(x.bars <= form.sections.find((y) => y.id === x.id).max, `${name}: ${x.id}`);
      }
    }
  }
});
